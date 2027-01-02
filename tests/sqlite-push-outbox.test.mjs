// P0-G (E27): Durable SQLite post-commit push outbox — crash-after-commit recovery, rollback atomicity,
// deduplication, stale/cancelled/lapsed suppression, exponential retry -> dead-letter review, and operator visibility.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultSettings, quote } from '../src/model.ts';
import { sanitizeOutboxReason } from '../server/domain/sqlite-outbox.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-p0g-outbox-'));
process.env.DB_PATH = join(dir, 'outbox.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-p0g-suite@example.invalid';
delete process.env.OSRM_URL;

const { shutdown, server, promote, db, persistence, sqliteOutbox, expireStaleDemand } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const realFetch = globalThis.fetch;
const sent = [];
let webPushStatus = 201;
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
  sent.push({ url: String(url), headers: init.headers });
  return Promise.resolve(new Response(null, { status: webPushStatus }));
};

const call = apiCaller(() => base, realFetch);
const b = s => Buffer.from(s, 'base64url');
const browserKeys = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  return {
    p256dh: Buffer.concat([Buffer.from([4]), b(jwk.x), b(jwk.y)]).toString('base64url'),
    auth: Buffer.alloc(16, 9).toString('base64url'),
    bindSession: true,
  };
};
const parcelBody = {
  service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
  pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599570002', detail: 'Box',
};

try {
  // Pause automatic post-commit nudges so we control crash/restart/drain timing deterministically.
  sqliteOutbox.setPaused(true);

  const adminReg = await call('/auth/register', { body: { phone: '0599570001', name: 'Admin', password: 'secret1' } });
  await promote('0599570001');
  const admin = await call('/auth/login', { body: { phone: '0599570001', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599570002', name: 'Lina', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599570003', name: 'Omar', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  await call('/push/subscribe', { token: customer.token, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/p0g-customer', ...browserKeys(), lang: 'en' } });
  await call('/push/subscribe', { token: driver.token, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/p0g-driver', ...browserKeys(), lang: 'en' } });

  // 1. Crash-after-commit recovery: booking commits with nudge suppressed -> persisted pending row -> restart drain delivers.
  const order1 = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  const pending1 = db.prepare("SELECT * FROM push_outbox WHERE order_id = ? AND kind = 'job'").all(order1.id);
  assert.equal(pending1.length, 1, 'job push intent persisted inside order commit');
  assert.equal(pending1[0].status, 'pending');
  assert.equal(sent.length, 0, 'nudge suppressed (simulating crash right after COMMIT)');

  // Simulate expired in-flight lease left by a dead worker, recover it, and drain.
  db.prepare("UPDATE push_outbox SET status = 'processing', lease_owner = 'dead-worker', lease_until = ? WHERE id = ?").run(Date.now() - 1000, pending1[0].id);
  assert.equal(await sqliteOutbox.recoverExpiredLeases(), 1, 'expired lease recovered');
  await sqliteOutbox.drainBatch();
  assert.equal(sent.length, 1, 'recovered push delivered once');
  assert.equal(db.prepare('SELECT status FROM push_outbox WHERE id = ?').get(pending1[0].id).status, 'delivered');

  // 2. Rollback safety: an enqueue inside a rolled-back transaction persists zero rows.
  await persistence.scope(async () => {
    await persistence.exec('BEGIN IMMEDIATE');
    await sqliteOutbox.enqueue([driver.user.id], 'job', order1.id, undefined, { eventRef: 'rollback-test' });
    await persistence.exec('ROLLBACK');
  });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM push_outbox WHERE dedup_key LIKE '%rollback-test%'").get().n, 0, 'rolled-back tx leaves zero outbox rows');

  // 3. Deduplication: double-enqueue of same deterministic key inserts only once.
  const firstIns = await sqliteOutbox.enqueue([driver.user.id], 'assigned', order1.id, undefined, { changeId: 42 });
  const secondIns = await sqliteOutbox.enqueue([driver.user.id], 'assigned', order1.id, undefined, { changeId: 42 });
  assert.equal(firstIns, 1);
  assert.equal(secondIns, 0, 'duplicate deterministic intent ignored');
  db.prepare("DELETE FROM push_outbox WHERE order_id = ? AND kind = 'assigned'").run(order1.id);

  // 4. Stale / cancelled suppression: cancel order before drain -> marked obsolete with 0 sends.
  sent.length = 0;
  const order2 = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  await call(`/orders/${order2.id}/cancel`, { token: customer.token, body: { requestId: randomUUID() } });
  await sqliteOutbox.drainBatch();
  assert.equal(sent.length, 0, 'cancelled order suppresses queued job alert');
  assert.equal(db.prepare("SELECT status FROM push_outbox WHERE order_id = ? AND kind = 'job'").get(order2.id).status, 'obsolete');

  // 5. Lapsed captain doc suppression: revoke captain before drain -> marked obsolete (document_invalid) with 0 sends.
  sent.length = 0;
  const order3 = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  await call(`/admin/driver-docs/${driver.user.id}/revoke`, {
    token: admin.token,
    body: { kind: 'driver_license', evidenceRef: 'REV-P0G-1', reason: 'License suspended before push drain' },
  });
  await sqliteOutbox.drainBatch();
  assert.equal(sent.length, 0, 'lapsed captain doc suppresses queued job alert');
  const lapsedRow = db.prepare("SELECT status, last_error FROM push_outbox WHERE order_id = ? AND kind = 'job'").get(order3.id);
  assert.equal(lapsedRow.status, 'obsolete');
  assert.equal(lapsedRow.last_error, 'document_invalid');

  // Reinstate driver docs for retry/dead-letter test.
  const now = Date.now();
  await call(`/admin/driver-docs/${driver.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0G-CAR-1', vehicleClass: 'car', validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0G-1', reason: 'Reinstated captain papers for outbox retry test',
      checks: [
        { kind: 'driver_license', outcome: 'approved', validFrom: now - 10_000, expiresAt: now + 7 * 86_400_000 },
        { kind: 'vehicle_registration', outcome: 'approved', validFrom: now - 10_000, expiresAt: now + 7 * 86_400_000 },
        { kind: 'vehicle_inspection', outcome: 'approved', validFrom: now - 10_000, expiresAt: now + 7 * 86_400_000 },
      ],
    },
  });

  // 6. Retry backoff -> dead-letter review -> /api/admin/runtime + /api/admin/outbox/review (no PII) + dismiss.
  sent.length = 0;
  webPushStatus = 503;
  const order4 = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  const row4 = db.prepare("SELECT id, expires_at FROM push_outbox WHERE order_id = ? AND kind = 'job'").get(order4.id);
  // First attempt fails 503 -> moves back to pending with exponential backoff.
  await sqliteOutbox.drainBatch(Date.now());
  const after1 = db.prepare('SELECT status, attempts, next_attempt_at FROM push_outbox WHERE id = ?').get(row4.id);
  assert.equal(after1.status, 'pending');
  assert.equal(after1.attempts, 1);
  assert.ok(after1.next_attempt_at > Date.now() - 500, 'backoff scheduled in future');

  // Exhaust remaining attempts cleanly by forcing next_attempt_at due each step.
  for (let i = 0; i < 8; i++) {
    db.prepare("UPDATE push_outbox SET next_attempt_at = 0 WHERE id = ? AND status = 'pending'").run(row4.id);
    await sqliteOutbox.drainBatch(Date.now());
  }
  const dead = db.prepare('SELECT status, attempts, last_error FROM push_outbox WHERE id = ?').get(row4.id);
  assert.equal(dead.status, 'review', 'exhausted retries land in review dead-letter state');
  assert.equal(dead.last_error, 'provider_http_503');

  // Operator visibility & authz: non-admin gets 403; admin sees summary & redacted review list (no phone/endpoint/token).
  await call('/admin/outbox/review', { token: customer.token, expect: 403 });
  await call(`/admin/outbox/${row4.id}/dismiss`, { token: driver.token, body: {}, expect: 403 });
  const runtime = await call('/admin/runtime', { token: admin.token });
  assert.equal(runtime.outbox.review, 1);
  const review = await call('/admin/outbox/review', { token: admin.token });
  assert.equal(review.items.length, 1);
  assert.equal(review.items[0].id, row4.id);
  assert.ok(!JSON.stringify(review).includes('fcm.googleapis.com'), 'review endpoint leaks no push endpoint');
  assert.ok(!/(?<!\d)0599\d{6}(?!\d)/.test(JSON.stringify(review)), 'review endpoint leaks no phone number');

  // Dismiss dead-letter item -> obsolete + audited.
  await call(`/admin/outbox/${row4.id}/dismiss`, { token: admin.token, body: {} });
  assert.equal((await call('/admin/outbox/review', { token: admin.token })).items.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE action = 'OUTBOX_REVIEW_DISMISSED'").get().n, 1);

  // 7. Structural zero-PII redaction of last_error + permanent 4xx native failure -> obsolete (not retried) + shop_step mismatch -> obsolete.
  assert.equal(sanitizeOutboxReason('https://secret.endpoint/token=123 phone 0599123456'), 'delivery_error');
  assert.equal(sanitizeOutboxReason('provider_http_503'), 'provider_http_503');
  assert.equal(sanitizeOutboxReason('superseded_shop_step'), 'superseded_shop_step');
  db.prepare(`INSERT INTO push_outbox (dedup_key, order_id, assignment_epoch, user_id, transport, destination, kind, path, occurred_at, expires_at, attempts, next_attempt_at, status, last_error)
    VALUES ('pii-check-row', ?, 0, ?, 'webpush', 'https://fcm.googleapis.com/fcm/send/secret', 'job', '/driver', ?, ?, 8, 0, 'review', 'leaked 0599570002 https://evil.test')`)
    .run(order4.id, driver.user.id, now, now + 60_000);
  const redacted = await call('/admin/outbox/review', { token: admin.token });
  assert.equal(redacted.items[0].lastError, 'delivery_error', 'review response structurally redacts arbitrary last_error');

  // Shop step mismatch marks delayed merchant notification obsolete without sending.
  sent.length = 0;
  webPushStatus = 201;
  await sqliteOutbox.enqueue([customer.user.id], 'assigned', order1.id, '/merchant/order/' + order1.id, { shopStep: 'requested', eventRef: 'shop-step-test' });
  await sqliteOutbox.drainBatch(Date.now());
  assert.equal(sent.length, 0, 'mismatched shop_step suppresses delayed push');
  assert.equal(db.prepare("SELECT last_error FROM push_outbox WHERE dedup_key LIKE '%shop-step-test%'").get().last_error, 'superseded_shop_step');

  // 8. The notice commits with its change. When it cannot be written, the change rolls back too, so a retry still tells everyone.
  const second = await call('/auth/register', { body: { phone: '0599570004', name: 'Sami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${second.user.id}/approve`, { token: admin.token, body: {} });
  await call('/push/subscribe', { token: second.token, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/p0g-second', ...browserKeys(), lang: 'en' } });
  await call('/push/subscribe', { token: admin.token, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/p0g-admin', ...browserKeys(), lang: 'en' } });
  const notices = (order, kind) => db.prepare('SELECT user_id FROM push_outbox WHERE order_id = ? AND kind = ? ORDER BY user_id').all(order, kind).map(r => Number(r.user_id));
  const failThenRetry = async (request, unchanged) => {
    db.exec("CREATE TRIGGER notice_fails BEFORE INSERT ON push_outbox BEGIN SELECT RAISE(ABORT, 'notice write failed'); END");
    try { await call(request.path, { ...request, expect: 500 }); } finally { db.exec('DROP TRIGGER notice_fails'); }
    unchanged();
    return call(request.path, request);
  };
  const book = () => call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  const state = id => db.prepare('SELECT status, driver_id FROM orders WHERE id = ?').get(id);
  const forget = id => db.prepare('DELETE FROM push_outbox WHERE order_id = ?').run(id);

  db.exec("DELETE FROM request_limits WHERE key LIKE 'job-push:%'"); // the bookings above used this customer's five job alerts
  const released = await book();
  await call(`/jobs/${released.id}/accept`, { token: driver.token, body: {} });
  forget(released.id);
  await failThenRetry({ path: `/orders/${released.id}/release`, token: driver.token, body: {} },
    () => assert.equal(state(released.id).status, 'assigned', 'the captain still has the trip'));
  assert.equal(state(released.id).status, 'searching');
  assert.deepEqual(notices(released.id, 'released'), [customer.user.id], 'the customer hears the captain left');
  assert.deepEqual(notices(released.id, 'job'), [second.user.id], 'the trip is offered to the other captain');
  await call(`/orders/${released.id}/release`, { token: driver.token, body: {} });
  assert.equal(notices(released.id, 'job').length, 1, 'a resend repeats nothing');

  const talk = await call(`/jobs/${released.id}/accept`, { token: second.token, body: {} });
  const message = { path: `/orders/${talk.id}/messages`, token: customer.token,
    body: { body: 'At the gate', requestId: randomUUID(), expectedAssignment: `${talk.driverId}:${talk.assignedAt}` } };
  await failThenRetry(message, () => assert.equal(db.prepare('SELECT COUNT(*) n FROM order_messages WHERE order_id = ?').get(talk.id).n, 0));
  assert.deepEqual(notices(talk.id, 'message'), [second.user.id]);
  await call(message.path, message);
  assert.equal(notices(talk.id, 'message').length, 1);

  // Blocking a captain who has not collected yet puts the trip back and tells the customer, or changes nothing.
  forget(talk.id);
  await failThenRetry({ path: `/admin/users/${second.user.id}`, method: 'PATCH', token: admin.token, body: { status: 'blocked', recovery: 'return' } }, () => {
    assert.equal(state(talk.id).driver_id, second.user.id);
    assert.equal(db.prepare('SELECT status FROM users WHERE id = ?').get(second.user.id).status, 'active');
  });
  assert.equal(state(talk.id).status, 'searching');
  assert.deepEqual(notices(talk.id, 'released'), [customer.user.id]);

  // A problem report reaches support, even when the first try failed.
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, driver_id = ? WHERE id = ?").run(Date.now(), driver.user.id, talk.id);
  await failThenRetry({ path: `/orders/${talk.id}/dispute`, token: customer.token, body: { reason: 'The box arrived open' } },
    () => assert.equal(db.prepare('SELECT COUNT(*) n FROM order_disputes WHERE order_id = ?').get(talk.id).n, 0));
  assert.deepEqual(notices(talk.id, 'attention'), [admin.user.id]);

  // So does a support answer.
  await call('/support/messages', { token: customer.token, body: { body: 'Where is my box?', requestId: randomUUID() } });
  const thread = db.prepare('SELECT id FROM support_threads WHERE user_id = ?').get(customer.user.id).id;
  const answers = () => db.prepare("SELECT COUNT(*) n FROM push_outbox WHERE kind = 'support_reply' AND user_id = ?").get(customer.user.id).n;
  await failThenRetry({ path: `/admin/support/${thread}/reply`, token: admin.token, body: { body: 'We are calling the captain', requestId: randomUUID() } },
    () => assert.equal(db.prepare('SELECT COUNT(*) n FROM support_messages WHERE from_staff = 1').get().n, 0));
  assert.equal(answers(), 1);
  // And a plan request.
  await failThenRetry({ path: '/subscriptions', token: customer.token, body: {} }, () => assert.equal(db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n, 0));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM push_outbox WHERE path = '/admin/subscriptions'").get().n, 1);

  // And a background job: an order is never cancelled for waiting too long without its sender hearing it.
  const stale = await book();
  db.prepare('UPDATE orders SET created_at = 1, job_alerted_at = 1, updated_at = 1 WHERE id = ?').run(stale.id);
  db.exec("CREATE TRIGGER notice_fails BEFORE INSERT ON push_outbox BEGIN SELECT RAISE(ABORT, 'notice write failed'); END");
  try { await assert.rejects(expireStaleDemand()); } finally { db.exec('DROP TRIGGER notice_fails'); }
  assert.equal(state(stale.id).status, 'searching');
  assert.equal(await expireStaleDemand(), 1);
  assert.equal(state(stale.id).status, 'cancelled');
  assert.deepEqual(notices(stale.id, 'cancelled'), [customer.user.id]);

  await sqliteOutbox.drainBatch(Date.now());
  assert.equal((await sqliteOutbox.summary()).pending, 0, 'every notice above settles');

  // 9. Empty/not-yet-due claimBatch takes zero SQLite write locks (must succeed even while an external writer holds BEGIN IMMEDIATE).
  const holder = new DatabaseSync(process.env.DB_PATH);
  try {
    holder.exec('PRAGMA busy_timeout = 2000');
    holder.exec('BEGIN IMMEDIATE');
    const idleBatch = await sqliteOutbox.claimBatch(8, Date.now());
    assert.deepEqual(idleBatch, [], 'idle outbox sweep stays read-only and never blocks on an external writer lock');
    holder.exec('ROLLBACK');
  } finally {
    holder.close();
  }

  // Verify user_version stays 3.
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
  console.log('sqlite-push-outbox: ok (crash recovery, rollback safety, dedup, stale/lapsed/shop_step suppression, backoff->review, structural redaction, shutdown drain)');
} finally {
  sqliteOutbox.setPaused(false);
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
