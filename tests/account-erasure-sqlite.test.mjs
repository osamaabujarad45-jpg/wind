// Ticket #46 (ACC-08, NFR-04): SQLite account erasure, exact holds, in-flight quotes, crash retry, and restore replay.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  cancelPendingDeletion,
  readDeletionLedger,
  readDeletionLedgerState,
  recordDeletionEntry,
  resolveDeletionLedgerPath,
} from '../server/domain/account-erasure.ts';
import { sqliteQuoteGuard } from '../server/db/sqlite-schema.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-erasure-sqlite-'));
const dbPath = join(dir, 'test.db');
const ledgerPath = join(dir, 'deletions.jsonl');

// 1. Unit checks for ledger path resolution and tombstone parsing.
{
  assert.equal(resolveDeletionLedgerPath({ env: { WIND_DELETION_LEDGER_PATH: ' /custom/l.jsonl ' }, backend: 'postgres', production: true }), '/custom/l.jsonl');
  assert.equal(resolveDeletionLedgerPath({ env: { DB_PATH: '/data/wind.db' }, backend: 'sqlite', production: true }), resolve(dirname('/data/wind.db'), 'deletions.jsonl'));
  assert.equal(resolveDeletionLedgerPath({ env: { DB_PATH: '/data/wind.db' }, backend: 'postgres', production: true }), null);
  assert.equal(resolveDeletionLedgerPath({ env: { DB_PATH: '/data/wind.db' }, backend: 'sqlite', production: false }), null);

  const unitLedger = join(dir, 'unit-deletions.jsonl');
  const logged = [];
  recordDeletionEntry({ ledgerPath: unitLedger, entry: { userId: 7, createdAt: 1000, reason: 'self' } });
  recordDeletionEntry({ ledgerPath: unitLedger, entry: { userId: 7, createdAt: 1000, reason: 'not_deleted' } });
  recordDeletionEntry({ ledgerPath: unitLedger, entry: { userId: 9, createdAt: 2000, reason: 'admin' } });
  appendFileSync(unitLedger, '\n{"schemaVersion":2,"trunc');
  const isDeleted = readDeletionLedger({ ledgerPath: unitLedger, logServerError: kind => logged.push(kind) });
  assert.equal(isDeleted({ id: 7, created_at: 1000 }), false, 'last tombstone wins');
  assert.equal(isDeleted({ id: 9, created_at: 2000 }), true);
  assert.equal(isDeleted({ id: 9, created_at: 2001 }), false, 'created_at prevents reused-ID collisions');
  assert.deepEqual(logged, ['deletion_ledger_corrupt_line']);
  assert.equal(readDeletionLedger({ ledgerPath: join(dir, 'missing.jsonl'), logServerError: () => {} })({ id: 1, created_at: 1 }), false);

  // 2-phase ledger state: matching rollback clears pending; stale rollback for another attempt is ignored.
  const twoPhaseLedger = join(dir, 'two-phase.jsonl');
  recordDeletionEntry({ ledgerPath: twoPhaseLedger, entry: { type: 'pending', attemptId: 'att-2', userId: 11, createdAt: 3000, reason: 'self' } });
  recordDeletionEntry({ ledgerPath: twoPhaseLedger, entry: { type: 'not_deleted', attemptId: 'att-1', userId: 11, createdAt: 3000, reason: 'not_deleted' } });
  let phaseState = readDeletionLedgerState({ ledgerPath: twoPhaseLedger, logServerError: () => {} });
  assert.equal(phaseState.isPending({ id: 11, created_at: 3000 }), true, 'stale attemptId rollback must not cancel newer pending intent');
  assert.equal(phaseState.hasPending(), true);
  recordDeletionEntry({ ledgerPath: twoPhaseLedger, entry: { type: 'not_deleted', attemptId: 'att-2', userId: 11, createdAt: 3000, reason: 'not_deleted' } });
  phaseState = readDeletionLedgerState({ ledgerPath: twoPhaseLedger, logServerError: () => {} });
  assert.equal(phaseState.isPending({ id: 11, created_at: 3000 }), false);
  assert.equal(phaseState.isDeleted({ id: 11, created_at: 3000 }), false);
  assert.equal(phaseState.hasPending(), false);

  // Monotonic deleted state: pending(A) -> pending(B) -> deleted(B) -> not_deleted(A) must stay deleted.
  const monoLedger = join(dir, 'monotonic.jsonl');
  recordDeletionEntry({ ledgerPath: monoLedger, entry: { type: 'pending', attemptId: 'att-a', userId: 12, createdAt: 4000, reason: 'self' } });
  recordDeletionEntry({ ledgerPath: monoLedger, entry: { type: 'pending', attemptId: 'att-b', userId: 12, createdAt: 4000, reason: 'self' } });
  recordDeletionEntry({ ledgerPath: monoLedger, entry: { type: 'deleted', attemptId: 'att-b', userId: 12, createdAt: 4000, reason: 'self' } });
  recordDeletionEntry({ ledgerPath: monoLedger, entry: { type: 'not_deleted', attemptId: 'att-a', userId: 12, createdAt: 4000, reason: 'not_deleted' } });
  const monoState = readDeletionLedgerState({ ledgerPath: monoLedger, logServerError: () => {} });
  assert.equal(monoState.isDeleted({ id: 12, created_at: 4000 }), true, 'late not_deleted(A) must never downgrade confirmed deleted(B)');
  assert.equal(monoState.hasPending(), false);

  // Terminal deleted state: deleted(A) -> pending(B, recorded_later) -> not_deleted(B) must remain deleted.
  const retryLedger = join(dir, 'retry-terminal.jsonl');
  recordDeletionEntry({ ledgerPath: retryLedger, entry: { type: 'deleted', attemptId: 'att-a', userId: 13, createdAt: 5000, reason: 'self' } });
  const retryPending = { type: 'pending', attemptId: 'att-b', userId: 13, createdAt: 5000, reason: 'recorded_later' };
  recordDeletionEntry({ ledgerPath: retryLedger, entry: retryPending });
  cancelPendingDeletion({ ledgerPath: retryLedger, pending: retryPending });
  recordDeletionEntry({ ledgerPath: retryLedger, entry: { type: 'not_deleted', attemptId: 'att-b', userId: 13, createdAt: 5000, reason: 'not_deleted' } });
  const retryState = readDeletionLedgerState({ ledgerPath: retryLedger, logServerError: () => {} });
  assert.equal(retryState.isDeleted({ id: 13, created_at: 5000 }), true, 'confirmed deleted(A) must never be revived by later recorded_later pending/rollback');
  assert.equal(retryState.isPending({ id: 13, created_at: 5000 }), false);
  assert.equal(retryState.hasPending(), false);
  assert.equal(readFileSync(retryLedger, 'utf8').includes('not_deleted","attemptId":"att-b"'), false, 'cancelPendingDeletion must skip recorded_later');
}

process.env.DB_PATH = dbPath;
process.env.WIND_DELETION_LEDGER_PATH = ledgerPath;
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight';
process.env.WIND_SQLITE_QUOTES = '1';
process.env.WIND_DRIVER_PRESENCE = 'off';
delete process.env.WIND_DATABASE_URL;
delete process.env.OSRM_URL;

const { server, db, persistence, promote, replayDeletions, shutdown } = await import('../server/main.ts');
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const base = () => `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(base);

async function postRaw(path, { token, body }) {
  const res = await fetch(base() + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

function assertScrubbedQuoteRow(row, expectedPriceMinor) {
  assert.deepEqual(
    {
      contact: row.contact,
      pickup_note: row.pickup_note,
      dropoff_note: row.dropoff_note,
      detail: row.detail,
      pickup_lat: row.pickup_lat,
      pickup_lng: row.pickup_lng,
      dropoff_lat: row.dropoff_lat,
      dropoff_lng: row.dropoff_lng,
      recipient_name: row.recipient_name,
      recipient_phone: row.recipient_phone,
      itinerary_hash: row.itinerary_hash,
    },
    {
      contact: '',
      pickup_note: '',
      dropoff_note: '',
      detail: '',
      pickup_lat: null,
      pickup_lng: null,
      dropoff_lat: null,
      dropoff_lng: null,
      recipient_name: null,
      recipient_phone: null,
      itinerary_hash: '',
    },
  );
  assert.equal(Number(row.price_minor), expectedPriceMinor);
}

const register = (phone, name, extra = {}) =>
  call('/auth/register', { body: { phone, name, password: 'Synthetic-password', ...extra } });

const login = (phone) =>
  call('/auth/login', { body: { phone, password: 'Synthetic-password' } });

const parcelInput = (contact) => ({
  service: 'parcel',
  pickupCity: 'ramallah',
  dropoffCity: 'nablus',
  option: 'small',
  shared: false,
  pickupNote: 'Private Gate',
  dropoffNote: 'Apartment 4',
  contact,
  recipientName: 'Nadia',
  recipientPhone: '0599911122',
  detail: 'Glass box',
  pickupPoint: { latitude: 31.905, longitude: 35.205 },
  dropoffPoint: { latitude: 32.221, longitude: 35.254 },
});

function restoreQuoteGuards(targetDb) {
  for (const trigger of sqliteQuoteGuard.split(/;\s*(?=CREATE TRIGGER)/)) {
    targetDb.exec(trigger);
  }
}

try {
  const admin = await register('0599460001', 'Admin');
  await promote('0599460001');
  admin.token = (await login('0599460001')).token;

  // 2. Exact hold reasons: live custody (customer, merchant) and outstanding cash (driver remittance, merchant ledger).
  const heldCustomer = await register('0599460002', 'Held Customer');
  const heldQuote = await call('/price', { token: heldCustomer.token, body: parcelInput('0599460002') });
  const heldOrder = await call('/orders', { token: heldCustomer.token, body: { ...parcelInput('0599460002'), quoteId: heldQuote.quoteId } });
  const holdCust = await call('/me/delete', { token: heldCustomer.token, body: { password: 'Synthetic-password' }, expect: 409 });
  assert.equal(holdCust.error, 'active_orders');
  await call(`/orders/${heldOrder.id}/cancel`, { token: heldCustomer.token, body: {} });

  const heldDriver = await register('0599460003', 'Held Driver', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${heldDriver.user.id}/approve`, { token: admin.token, body: {} });
  db.prepare("INSERT INTO cash_entries (driver_id, kind, amount_cents, note, status, recorded_by, created_at) VALUES (?, 'remittance', 1500, 'Pending drop', 'pending', ?, ?)")
    .run(heldDriver.user.id, admin.user.id, Date.now());
  const holdDriver = await call('/me/delete', { token: heldDriver.token, body: { password: 'Synthetic-password' }, expect: 409 });
  assert.equal(holdDriver.error, 'cash_outstanding');

  const merchantOwner = await register('0599460004', 'Shop Owner');
  const now = Date.now();
  db.prepare(`INSERT INTO merchants (id, owner_user_id, name, category, city, lat, lng, phone, status, min_order_agorot, delivery_fee_agorot, service_fee_agorot, commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at)
    VALUES (46, ?, 'Hold Shop', 'grocery', 'ramallah', 31.9, 35.2, '0599460004', 'active', 0, 0, 0, 0, 20, 'LIC-46', ?, ?, ?)`)
    .run(merchantOwner.user.id, now + 86_400_000, now, now);
  const buyer = await register('0599460005', 'Buyer');
  const shopOrderRes = db.prepare(`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, created_at, updated_at)
    VALUES (?, 'shop', 0, 'ramallah', 'ramallah', 'Shop', 'Door', '0599460005', '0599460004', 'Bag', 'small', 0, 30, 'requested', ?, ?)`)
    .run(buyer.user.id, now, now);
  const shopOrderId = Number(shopOrderRes.lastInsertRowid);
  db.prepare(`INSERT INTO shop_orders (order_id, merchant_id, accept_deadline, goods_estimate_agorot, goods_cap_agorot, delivery_fee_agorot, service_fee_agorot, agree_limit, pickup_code)
    VALUES (?, 46, ?, 1000, 1000, 0, 0, 0, '1122')`).run(shopOrderId, now + 600_000);
  assert.equal((await call('/me/delete', { token: merchantOwner.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'active_orders');
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(now, shopOrderId);
  db.prepare("INSERT INTO shop_ledger (book, merchant_id, order_id, kind, amount_agorot, note, actor_id, business_ref, created_at) VALUES ('merchant', 46, ?, 'goods', 1000, 'Owed goods', ?, 'ref-46-owed', ?)")
    .run(shopOrderId, admin.user.id, now);
  assert.equal((await call('/me/delete', { token: merchantOwner.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');

  // 3. Eligible deletion revokes other devices, push tokens, share links, quotes, and retained copies while keeping financial rows.
  const leaver = await register('0599460006', 'Leaver');
  const secondDevice = await login('0599460006');
  await call('/push/native/register', {
    token: secondDevice.token,
    body: { expoPushToken: 'ExponentPushToken[erasure-sqlite-dev2]', deviceId: randomUUID(), platform: 'android', lang: 'en' },
  });
  db.prepare("INSERT INTO place_code_shares (token_hash, owner_user_id, place_code, city_id, lat, lng, label, expires_at, created_at) VALUES (?, ?, 'RM-1234', 'ramallah', 31.9, 35.2, 'Home', ?, ?)")
    .run('hash-place-share-46', leaver.user.id, now + 86_400_000, now);
  db.prepare("INSERT INTO push_outbox (dedup_key, order_id, user_id, transport, destination, kind, occurred_at, expires_at, next_attempt_at) VALUES ('outbox-46', 0, ?, 'native', 'ExponentPushToken[x]', 'info', ?, ?, ?)")
    .run(leaver.user.id, now, now + 86_400_000, now);
  db.prepare("INSERT INTO referral_codes (user_id, code, active) VALUES (?, 'REF46', 1)").run(leaver.user.id);
  db.prepare("INSERT INTO support_threads (user_id, status, last_from, created_at, updated_at) VALUES (?, 'open', 'user', ?, ?)").run(leaver.user.id, now, now);
  const threadId = Number(db.prepare('SELECT id FROM support_threads WHERE user_id = ?').get(leaver.user.id).id);
  db.prepare("INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at) VALUES (?, ?, 0, 'My private note', ?)").run(threadId, leaver.user.id, now);

  const leaveInput = parcelInput('0599460006');
  const leaveQuote = await call('/price', { token: leaver.token, body: leaveInput });
  const leaveOrder = await call('/orders', { token: leaver.token, body: { ...leaveInput, quoteId: leaveQuote.quoteId } });
  const share = await call(`/orders/${leaveOrder.id}/share`, { token: leaver.token, body: {} });
  await call(`/orders/${leaveOrder.id}/cancel`, { token: leaver.token, body: {} });
  assert.equal((await call(`/track/${share.token}`)).id, leaveOrder.id, 'share link active before deletion');

  // Race an in-flight quote against deletion: only 200 (fully scrubbed) or 401/403 (rejected) are allowed.
  const [delResult, quoteRace] = await Promise.all([
    call('/me/delete', { token: leaver.token, body: { password: 'Synthetic-password' } }),
    postRaw('/price', { token: secondDevice.token, body: leaveInput }),
  ]);
  assert.deepEqual(delResult, { ok: true });
  assert.ok([200, 401, 403].includes(quoteRace.status), `unexpected quote race status ${quoteRace.status}: ${JSON.stringify(quoteRace.data)}`);
  if (quoteRace.status === 200) {
    assert.ok(quoteRace.data.quoteId, 'accepted racing quote must include quoteId');
    const racedQuote = db.prepare('SELECT contact, pickup_note, dropoff_note, detail, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, recipient_name, recipient_phone, itinerary_hash, price_minor FROM quotes WHERE id = ?').get(quoteRace.data.quoteId);
    assert.ok(racedQuote, 'accepted racing quote must exist before scrub');
    assertScrubbedQuoteRow(racedQuote, quoteRace.data.priceMinor);
  } else {
    assert.ok(['unauthorized', 'forbidden', 'account_pending'].includes(quoteRace.data.error), `unexpected quote race error: ${JSON.stringify(quoteRace.data)}`);
  }

  await call('/me', { token: leaver.token, expect: 401 });
  await call('/me', { token: secondDevice.token, expect: 401 });
  await call(`/track/${share.token}`, { expect: 404 });
  await call('/price', { token: secondDevice.token, body: leaveInput, expect: 401 });

  const orderRow = db.prepare('SELECT price, status, contact, pickup_note, dropoff_note, recipient_name, recipient_phone, share_token_hash, share_created_at FROM orders WHERE id = ?').get(leaveOrder.id);
  assert.equal(orderRow.price, leaveOrder.price, 'financial record preserved');
  assert.equal(orderRow.contact, '');
  assert.equal(orderRow.pickup_note, '');
  assert.equal(orderRow.dropoff_note, '');
  assert.equal(orderRow.recipient_phone, null);
  assert.equal(orderRow.share_token_hash, null);
  assert.equal(orderRow.share_created_at, null);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(leaver.user.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM native_push_tokens WHERE user_id = ?').get(leaver.user.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_outbox WHERE user_id = ?').get(leaver.user.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?').get(leaver.user.id).n, 0);
  assert.equal(db.prepare('SELECT active FROM referral_codes WHERE user_id = ?').get(leaver.user.id).active, 0);
  assert.equal(db.prepare('SELECT status FROM support_threads WHERE id = ?').get(threadId).status, 'closed');
  assert.equal(db.prepare('SELECT body FROM support_messages WHERE thread_id = ?').get(threadId).body, '—');

  const quotesLeft = db.prepare('SELECT contact, pickup_note, dropoff_note, detail, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, recipient_name, recipient_phone, itinerary_hash, price_minor FROM quotes WHERE customer_id = ?').all(leaver.user.id);
  assert.ok(quotesLeft.length >= 1);
  for (const q of quotesLeft) assertScrubbedQuoteRow(q, leaveQuote.priceMinor);

  // 4. Crash-retry idempotency:
  // (a) Pre-commit crash: ledger written before commit while DB still open -> replayDeletions warns, retry finishes cleanly.
  const crashPre = await register('0599460007', 'Crash Pre');
  const crashPreRow = db.prepare('SELECT id, created_at FROM users WHERE id = ?').get(crashPre.user.id);
  recordDeletionEntry({ ledgerPath, entry: { userId: Number(crashPreRow.id), createdAt: Number(crashPreRow.created_at), reason: 'self' } });
  assert.equal(await persistence.scope(replayDeletions), 0, 'ordinary start never silently erases');
  assert.ok(!String(db.prepare('SELECT phone FROM users WHERE id = ?').get(crashPre.user.id).phone).startsWith('deleted-'));
  await call('/me/delete', { token: crashPre.token, body: { password: 'Synthetic-password' } });
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = ?').get(crashPre.user.id).phone, `deleted-${crashPre.user.id}`);

  // (b) Partial post-commit scrub: user row marked deleted-* with unscrubbed quote and missing ledger entry.
  const partial = await register('0599460008', 'Partial');
  const partialQuote = await call('/price', { token: partial.token, body: parcelInput('0599460008') });
  db.prepare("UPDATE users SET phone = ?, status = 'blocked' WHERE id = ?").run(`deleted-${partial.user.id}`, partial.user.id);
  await call(`/admin/users/${partial.user.id}`, { token: admin.token, method: 'DELETE' });
  assert.equal(db.prepare('SELECT contact FROM quotes WHERE id = ?').get(partialQuote.quoteId).contact, '');
  const partialLedger = readFileSync(ledgerPath, 'utf8').split('\n').filter(l => l.includes(`"userId":${partial.user.id}`)).map(l => JSON.parse(l));
  assert.equal(partialLedger.at(-1)?.reason, 'recorded_later');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM security_events WHERE action = 'ACCOUNT_DELETED_BY_ADMIN' AND detail LIKE ?").get(`%"targetId":${partial.user.id}%`).n, 0);

  // 5. Restore an earlier backup with the deletion ledger: erased account never revives, reused ID stays safe.
  const living = await register('0599460009', 'Living Reused');
  recordDeletionEntry({ ledgerPath, entry: { userId: living.user.id, createdAt: 123, reason: 'self' } });
  const backupPath = join(dir, 'backup.db');
  db.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
  assert.ok(existsSync(backupPath));

  // Simulate restoring an older backup containing leaver's PII, share link, and quote PII.
  db.prepare("UPDATE users SET phone = '0599460006', name = 'Revived', status = 'active' WHERE id = ?").run(leaver.user.id);
  db.prepare("UPDATE orders SET contact = '0599460006', share_token_hash = ?, share_created_at = ? WHERE id = ?")
    .run('revived-share-hash', now, leaveOrder.id);
  db.exec('DROP TRIGGER quotes_immutable; DROP TRIGGER quotes_consumed_once');
  try {
    db.prepare("UPDATE quotes SET contact = '0599460006', pickup_note = 'Revived Gate' WHERE id = ?").run(leaveQuote.quoteId);
  } finally {
    restoreQuoteGuards(db);
  }
  db.exec('CREATE TABLE deletion_replay (id INTEGER)');
  const replayed = await persistence.scope(replayDeletions);
  assert.equal(replayed, 1, 'restored deleted account re-erased');
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = ?').get(leaver.user.id).phone, `deleted-${leaver.user.id}`);
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = ?').get(living.user.id).phone, '0599460009', 'living user with reused ID untouched');
  assert.equal(db.prepare('SELECT share_token_hash FROM orders WHERE id = ?').get(leaveOrder.id).share_token_hash, null);
  assert.equal(db.prepare('SELECT contact FROM quotes WHERE id = ?').get(leaveQuote.quoteId).contact, '');
  assert.equal(db.prepare('SELECT price FROM orders WHERE id = ?').get(leaveOrder.id).price, leaveOrder.price);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'deletion_replay'").get().n, 0);

  // Restore must fail closed on a corrupt/truncated ledger line, keeping deletion_replay intact.
  const corruptBackup = join(dir, 'deletions.corrupt-backup.jsonl');
  renameSync(ledgerPath, corruptBackup);
  writeFileSync(ledgerPath, `${readFileSync(corruptBackup, 'utf8')}\n{"schemaVersion":2,"partial`);
  db.exec('CREATE TABLE deletion_replay (id INTEGER)');
  try {
    await assert.rejects(() => persistence.scope(replayDeletions), /deletion_ledger_corrupt/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'deletion_replay'").get().n, 1);
  } finally {
    db.exec('DROP TABLE IF EXISTS deletion_replay');
    renameSync(corruptBackup, ledgerPath);
  }

  // Open dispute and safety incident holds must block deletion with review_pending until resolved.
  const reviewUser = await register('0599460010', 'Review Hold');
  const reviewQuote = await call('/price', { token: reviewUser.token, body: parcelInput('0599460010') });
  const reviewOrder = await call('/orders', { token: reviewUser.token, body: { ...parcelInput('0599460010'), quoteId: reviewQuote.quoteId } });
  await call(`/orders/${reviewOrder.id}/cancel`, { token: reviewUser.token, body: {} });
  db.prepare("INSERT INTO order_disputes (order_id, customer_id, reason, status, created_at) VALUES (?, ?, 'Missing box', 'open', ?)")
    .run(reviewOrder.id, reviewUser.user.id, now);
  assert.equal((await call('/me/delete', { token: reviewUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'review_pending');
  db.prepare("UPDATE order_disputes SET status = 'resolved', resolved_at = ? WHERE order_id = ?").run(now, reviewOrder.id);

  db.prepare("INSERT INTO safety_incidents (order_id, reporter_id, reporter_role, kind, note, status, created_at) VALUES (?, ?, 'customer', 'other', 'Issue', 'open', ?)")
    .run(reviewOrder.id, reviewUser.user.id, now);
  assert.equal((await call('/me/delete', { token: reviewUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'review_pending');
  db.prepare("UPDATE safety_incidents SET status = 'resolved', resolved_at = ? WHERE order_id = ?").run(now, reviewOrder.id);

  // Generic savepoint(): failed ROLLBACK TO SAVEPOINT must NOT fire onRollback until an actual outer rollback succeeds.
  let rollbackFired = false;
  let firedBeforeOuterRollback = false;
  const origRun = persistence.run.bind(persistence);
  await persistence.scope(async () => {
    await persistence.exec('BEGIN IMMEDIATE');
    try {
      await assert.rejects(() => persistence.savepoint(async () => {
        persistence.onRollback(() => { rollbackFired = true; });
        persistence.run = async (sql, ...args) => {
          if (String(sql).startsWith('ROLLBACK TO SAVEPOINT')) throw new Error('forced_savepoint_rollback_failure');
          return origRun(sql, ...args);
        };
        throw new Error('inner_failure');
      }), /inner_failure/);
      firedBeforeOuterRollback = rollbackFired;
    } finally {
      persistence.run = origRun;
      await persistence.exec('ROLLBACK');
    }
  });
  assert.equal(firedBeforeOuterRollback, false, 'failed ROLLBACK TO SAVEPOINT must not run onRollback');
  assert.equal(rollbackFired, true, 'definite outer ROLLBACK still runs retained onRollback effect');

  // Sanity check that the backup file itself was untouched.
  const backupCheck = new DatabaseSync(backupPath, { readOnly: true });
  assert.equal(backupCheck.prepare('SELECT phone FROM users WHERE id = ?').get(leaver.user.id).phone, `deleted-${leaver.user.id}`);
  backupCheck.close();

  // Restore must fail closed when the deletion ledger file is missing, leaving deletion_replay intact.
  const movedLedger = join(dir, 'deletions.moved.jsonl');
  renameSync(ledgerPath, movedLedger);
  db.exec('CREATE TABLE deletion_replay (id INTEGER)');
  try {
    await assert.rejects(() => persistence.scope(replayDeletions), /Deletion ledger missing/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'deletion_replay'").get().n, 1);
  } finally {
    db.exec('DROP TABLE IF EXISTS deletion_replay');
    renameSync(movedLedger, ledgerPath);
  }

  console.log('Account erasure (SQLite): holds, revocations, quote race, crash retries, and backup-restore ledger replay passed');
} finally {
  await shutdown();
  writeFileSync(join(dir, 'done'), '');
  rmSync(dir, { recursive: true, force: true });
}
