// Shiply-pattern parcel sender tools (SPEC-rea-competitor-analysis.md): the sender edits the
// recipient name/phone after booking and can request a return once the parcel is picked up.
// Money, route and custody flow are untouched; support still decides on held parcels.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { registerOrderRecipientRoutes } from '../server/domain/order-recipient.ts';
import { copy } from '../src/copy.ts';
import { apiCaller } from './support/api.mjs';

// Force the read/write interleaving even if a test machine runs requests serially.
// Execute the handler's real SQL against a tiny SQLite fixture. The test injection
// bypasses the outer lock on purpose to prove the compare-and-set is independent.
for (const [attempt, laterAsk] of [[1, true], [2, false]]) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, service TEXT, status TEXT, exception_reason TEXT,
      updated_at INTEGER, resend_requested_at INTEGER);
      CREATE TABLE security_events (order_id INTEGER, action TEXT, created_at INTEGER);
      INSERT INTO orders VALUES (1, 'parcel', 'on_hold', 'absent', 1, NULL)`);
    const failure = db.prepare("INSERT INTO security_events VALUES (1, 'DELIVERY_EXCEPTION', ?)");
    for (let i = 1; i <= attempt; i++) failure.run(i);
    const policy = async () => {
      const n = db.prepare('SELECT COUNT(*) AS n FROM security_events').get().n;
      return { attempt: n, allowed: n < 3, since: n };
    };
    let ask;
    const sender = { id: 7 };
    registerOrderRecipientRoutes((_method, path, fn) => { if (path.endsWith('/resend-request')) ask = fn; }, {
      serializeResend: fn => fn(),
      deliveryPolicy: policy,
      fail: (_status, code) => { throw new Error(code); },
      getOrder: async () => ({ id: 1, customerId: sender.id, service: 'parcel', status: 'on_hold', exceptionReason: 'absent',
        resendHold: await policy(), resendRequestedAt: db.prepare('SELECT resend_requested_at AS at FROM orders').get().at }),
      run: async (sql, ...args) => {
        failure.run(attempt + 1); // support resumed delivery, then the same reason was reported again
        if (laterAsk) db.exec('UPDATE orders SET resend_requested_at = 9');
        return db.prepare(sql).run(...args);
      },
      wakeOrderLive: () => assert.fail('a stale ask cannot notify observers'),
    });
    await assert.rejects(ask({ params: ['1'], user: sender, body: {} }), /order_changed/);
    assert.equal(db.prepare('SELECT resend_requested_at AS at FROM orders').get().at, laterAsk ? 9 : null);
  } finally { db.close(); }
}

const dir = mkdtempSync(join(tmpdir(), 'wind-recipient-return-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight';
delete process.env.OSRM_URL;
const { shutdown, server, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

try {
  for (const language of ['ar', 'en']) for (const key of ['err_cannot_edit_recipient', 'err_cannot_request_return', 'err_cannot_resend', 'editRecipient', 'returnRequest', 'returnRequested', 'resendRequested'])
    assert.ok(copy[language][key]?.trim(), `${language} ${key}`);

  const admin = await call('/auth/register', { body: { phone: '0599800001', name: 'Admin', password: 'secret1' } });
  await promote('0599800001');
  admin.token = (await call('/auth/login', { body: { phone: '0599800001', password: 'secret1' } })).token;
  const sender = await call('/auth/register', { body: { phone: '0599800002', name: 'Sender', password: 'secret1' } });
  const other = await call('/auth/register', { body: { phone: '0599800003', name: 'Other', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599800004', name: 'Driver', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  const parcel = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupPoint: { latitude: 31.9022, longitude: 35.2063 }, pickupNote: 'Shop', dropoffNote: 'Square', contact: '0599800002', detail: 'Shoes' };
  const { price } = await call('/price', { token: sender.token, body: { ...parcel, recipientName: 'Huda', recipientPhone: '0599800009' } });
  const booked = await call('/orders', { token: sender.token, body: { ...parcel, quotedPrice: price, requestId: randomUUID(), recipientName: 'Huda', recipientPhone: '0599800009' } });
  assert.deepEqual([booked.recipientName, booked.recipientPhone], ['Huda', '0599800009']);

  // ---- recipient edit: sender only, validated, replay-safe shape ----
  const edited = await call(`/orders/${booked.id}/recipient`, { token: sender.token, body: { recipientName: ' Omar ', recipientPhone: '+970 59 980 0010' } });
  assert.deepEqual([edited.recipientName, edited.recipientPhone], ['Omar', '0599800010']);
  assert.equal((await call(`/orders/${booked.id}/recipient`, { token: other.token, expect: 404, body: { recipientPhone: '0599800011' } })).error, 'not_found', 'a stranger cannot even see the order');
  assert.equal((await call(`/orders/${booked.id}/recipient`, { token: sender.token, expect: 400, body: { recipientPhone: '0512345678' } })).error, 'invalid_phone');
  assert.equal((await call(`/orders/${booked.id}/recipient`, { token: sender.token, expect: 400, body: {} })).error, 'invalid_input');
  const cleared = await call(`/orders/${booked.id}/recipient`, { token: sender.token, body: { recipientPhone: '' } });
  assert.deepEqual([cleared.recipientName, cleared.recipientPhone], ['', null], 'clearing the phone clears the name, as at booking');
  await call(`/orders/${booked.id}/recipient`, { token: sender.token, body: { recipientName: 'Omar', recipientPhone: '0599800010' } });

  // ---- return request: only after pickup, sender only, idempotent ----
  assert.equal((await call(`/orders/${booked.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return', 'searching: cancel covers it');
  let order = await call(`/jobs/${booked.id}/accept`, { token: driver.token, body: {} });
  assert.equal(order.recipientPhone, '0599800010', 'the assigned captain sees the edited recipient');
  assert.equal((await call(`/orders/${booked.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return', 'assigned is still pre-pickup');
  const advance = async o => call(`/orders/${o.id}/advance`, { token: driver.token, body: { expectedStatus: o.status, requestId: randomUUID(), ...(o.status === 'in_transit' && { code: booked.handoverCode }) } });
  order = await advance(order); // at_pickup
  const requested = await call(`/orders/${booked.id}/return-request`, { token: sender.token, body: {} });
  assert.ok(requested.returnRequestedAt > 0, 'recorded once picked up');
  const replay = await call(`/orders/${booked.id}/return-request`, { token: sender.token, body: {} });
  assert.equal(replay.returnRequestedAt, requested.returnRequestedAt, 'a lost reply replays, never double-records');
  assert.equal((await call(`/orders/${booked.id}/return-request`, { token: other.token, expect: 404, body: {} })).error, 'not_found');
  const nameOnly = await call(`/orders/${booked.id}/recipient`, { token: sender.token, body: { recipientName: 'Sara' } });
  assert.deepEqual([nameOnly.recipientName, nameOnly.recipientPhone], ['Sara', '0599800010'], 'name-only edit keeps the phone');
  assert.equal((await call(`/orders/${booked.id}/recipient`, { token: driver.token, expect: 409, body: { recipientPhone: '0599800013' } })).error, 'cannot_edit_recipient', 'the assigned captain can see the order but cannot edit its recipient');

  // A recorded ask replays only while the order is open.
  order = await advance({ ...order, status: 'at_pickup' });
  assert.equal(order.status, 'in_transit');
  const replayInTransit = await call(`/orders/${booked.id}/return-request`, { token: sender.token, body: {} });
  assert.equal(replayInTransit.returnRequestedAt, requested.returnRequestedAt, 'replay at in_transit returns the recorded ask');
  order = await advance(order);
  assert.equal(order.status, 'completed');
  assert.equal((await call(`/orders/${booked.id}/recipient`, { token: sender.token, expect: 409, body: { recipientPhone: '0599800012' } })).error, 'cannot_edit_recipient');
  assert.equal((await call(`/orders/${booked.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return', 'finished orders are closed even to a replay');

  // ---- in_transit fresh success, ride refusal, cancelled refusal ----
  const bookParcel = async () => {
    const p = await call('/price', { token: sender.token, body: parcel });
    return call('/orders', { token: sender.token, body: { ...parcel, quotedPrice: p.price, requestId: randomUUID() } });
  };
  const second = await bookParcel();
  let order2 = await call(`/jobs/${second.id}/accept`, { token: driver.token, body: {} });
  const advance2 = async o => call(`/orders/${o.id}/advance`, { token: driver.token, body: { expectedStatus: o.status, requestId: randomUUID(), ...(o.status === 'in_transit' && { code: second.handoverCode }) } });
  order2 = await advance2(order2);
  order2 = await advance2(order2);
  assert.equal(order2.status, 'in_transit');
  const freshAsk = await call(`/orders/${second.id}/return-request`, { token: sender.token, body: {} });
  assert.ok(freshAsk.returnRequestedAt > 0, 'fresh return ask succeeds at in_transit, not only at_pickup');
  assert.equal((await call(`/orders/${second.id}/resend-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_resend', 'resend needs a failed attempt first');
  await call(`/orders/${second.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'Synthetic unanswered handoff' } });
  const held = await call(`/orders/${second.id}`, { token: sender.token });
  assert.deepEqual([held.status, held.exceptionReason], ['on_hold', 'absent']);
  const resent = await call(`/orders/${second.id}/resend-request`, { token: sender.token, body: {} });
  assert.ok(resent.resendRequestedAt > 0, 'resend ask recorded on a held parcel');
  const resentReplay = await call(`/orders/${second.id}/resend-request`, { token: sender.token, body: {} });
  assert.equal(resentReplay.resendRequestedAt, resent.resendRequestedAt, 'resend replay returns the recorded ask');
  assert.equal((await call(`/orders/${second.id}/resend-request`, { token: other.token, expect: 404, body: {} })).error, 'not_found');

  // The same scenario runs against real SQLite and PostgreSQL. A support decision resolves
  // one hold; a later failure by the same captain with the same reason is a distinct decision.
  const ask = (body, expect = 200) => call(`/orders/${second.id}/resend-request`, { token: sender.token, body, expect });
  const decide = (expect = 200) => call(`/admin/orders/${second.id}/resolve`, {
    token: admin.token, body: { action: 'reattempt', reason: 'Try again after calling' }, expect,
  });
  const failAgain = () => call(`/orders/${second.id}/exception`, { token: driver.token,
    body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'No answer' } });
  assert.deepEqual(held.resendHold, { attempt: 1, allowed: true });
  await decide();
  assert.equal((await ask({ attempt: 1 })).resendRequestedAt, resent.resendRequestedAt, 'lost reply after a decision');
  await failAgain();
  const hold2 = await call(`/orders/${second.id}`, { token: sender.token });
  assert.deepEqual(hold2.resendHold, { attempt: 2, allowed: true });
  assert.equal(hold2.resendRequestedAt, null);
  assert.equal((await ask({ attempt: 1 }, 409)).error, 'order_changed', 'a delayed first request cannot apply to hold two');
  const pair = await Promise.all([ask({ attempt: 2 }), ask({ attempt: 2 })]);
  assert.ok(pair[0].resendRequestedAt > 0);
  assert.equal(pair[0].resendRequestedAt, pair[1].resendRequestedAt);
  const support = await call(`/orders/${second.id}`, { token: admin.token });
  assert.equal(support.reattemptAllowed, true);
  assert.equal(support.resendRequestedAt, pair[0].resendRequestedAt);
  assert.equal(support.returnRequestedAt, freshAsk.returnRequestedAt);
  assert.equal(support.resendHold, undefined);
  await decide();
  await failAgain();
  const hold3 = await call(`/orders/${second.id}`, { token: sender.token });
  assert.deepEqual(hold3.resendHold, { attempt: 3, allowed: false });
  assert.equal(hold3.resendRequestedAt, null);
  for (const denied of await Promise.all([ask({}, 409), ask({ attempt: 3 }, 409)]))
    assert.equal(denied.error, 'reattempt_limit');
  assert.equal((await decide(409)).error, 'reattempt_limit');
  assert.equal((await call(`/orders/${second.id}`, { token: admin.token })).resendRequestedAt, null);
  assert.equal((await call(`/orders/${second.id}`, { token: driver.token })).resendHold, undefined);

  const ride = { service: 'ride', option: '1', dropoffPoint: { latitude: 32.2211, longitude: 35.2544 } };
  const { price: ridePrice } = await call('/price', { token: sender.token, body: { ...parcel, ...ride } });
  const rideOrder = await call('/orders', { token: sender.token, body: { ...parcel, ...ride, pricing: 'smart', quotedPrice: ridePrice, requestId: randomUUID() } });
  assert.equal((await call(`/orders/${rideOrder.id}/recipient`, { token: sender.token, expect: 409, body: { recipientPhone: '0599800014' } })).error, 'cannot_edit_recipient', 'rides have no recipient');

  const third = await bookParcel();
  const assigned = await call(`/jobs/${third.id}/accept`, { token: driver.token, body: {} });
  await advance(assigned);
  await call(`/orders/${third.id}/return-request`, { token: sender.token, body: {} });
  await call(`/orders/${third.id}/cancel`, { token: sender.token, body: {} });
  assert.equal((await call(`/orders/${third.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return',
    'an old return request cannot be acknowledged after pickup was cancelled');
  assert.equal((await call(`/orders/${third.id}/recipient`, { token: sender.token, expect: 409, body: { recipientPhone: '0599800015' } })).error, 'cannot_edit_recipient', 'a cancelled parcel keeps its recipient');
  // ---- Ticket #29: freight parity, multi-piece 5-strike lock, proof-reset cap, damaged return & custody ----
  const vanDriver = await call('/auth/register', { body: { phone: '0599800005', name: 'VanDriver', password: 'secret1', role: 'driver', vehicle: 'van' } });
  await call(`/admin/users/${vanDriver.user.id}/approve`, { token: admin.token, body: {} });
  const freightInput = { service: 'freight', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupPoint: { latitude: 31.9022, longitude: 35.2063 }, dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
    pickupNote: 'Warehouse', dropoffNote: 'Site', contact: '0599800002', detail: 'Pallets', recipientName: 'Nadia', recipientPhone: '0599800020' };
  const { price: freightPrice } = await call('/price', { token: sender.token, body: freightInput });
  let freightOrder = await call('/orders', { token: sender.token, body: { ...freightInput, quotedPrice: freightPrice, requestId: randomUUID() } });
  const freightEdited = await call(`/orders/${freightOrder.id}/recipient`, { token: sender.token, body: { recipientName: 'Tamer', recipientPhone: '0599800021' } });
  assert.deepEqual([freightEdited.recipientName, freightEdited.recipientPhone], ['Tamer', '0599800021'], 'freight sender can edit recipient');
  assert.equal((await call(`/orders/${freightOrder.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return', 'freight return gated after pickup');
  freightOrder = await call(`/jobs/${freightOrder.id}/accept`, { token: vanDriver.token, body: {} });
  freightOrder = await call(`/orders/${freightOrder.id}/advance`, { token: vanDriver.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
  freightOrder = await call(`/orders/${freightOrder.id}/advance`, { token: vanDriver.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID() } });
  const freightReturnAsk = await call(`/orders/${freightOrder.id}/return-request`, { token: sender.token, body: {} });
  assert.ok(freightReturnAsk.returnRequestedAt > 0, 'freight sender can request return in transit');
  await call(`/orders/${freightOrder.id}/exception`, { token: vanDriver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'No receiver' } });
  const freightHeld = await call(`/orders/${freightOrder.id}`, { token: sender.token });
  assert.deepEqual(freightHeld.resendHold, { attempt: 1, allowed: true }, 'freight sender sees resendHold on hold');
  const freightResent = await call(`/orders/${freightOrder.id}/resend-request`, { token: sender.token, body: { attempt: 1 } });
  assert.ok(freightResent.resendRequestedAt > 0, 'freight sender can ask for reattempt');

  // Multi-piece parcel: 5 failed codes -> proof_locked -> support reset (capped at 2) -> damaged exception -> return completion -> custody chain.
  const multiInput = { ...parcel, pieceCount: 3, recipientName: 'Mona', recipientPhone: '0599800022' };
  const { price: multiPrice } = await call('/price', { token: sender.token, body: multiInput });
  let multi = await call('/orders', { token: sender.token, body: { ...multiInput, quotedPrice: multiPrice, requestId: randomUUID() } });
  assert.equal(multi.pieceCount, 3, 'multi-piece count stored');
  const multiHandoverCode = multi.handoverCode;
  multi = await call(`/jobs/${multi.id}/accept`, { token: driver.token, body: {} });
  multi = await call(`/orders/${multi.id}/advance`, { token: driver.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
  multi = await call(`/orders/${multi.id}/advance`, { token: driver.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID() } });
  for (let i = 0; i < 5; i++) {
    assert.equal((await call(`/orders/${multi.id}/advance`, { token: driver.token, expect: 400, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: '0000' } })).error, 'wrong_code');
  }
  assert.equal((await call(`/orders/${multi.id}`, { token: sender.token })).proofLocked, true, 'sender sees proofLocked after 5 misses');
  assert.equal((await call(`/orders/${multi.id}`, { token: driver.token })).proofLocked, true, 'assigned captain sees proofLocked after 5 misses');
  assert.equal((await call(`/orders/${multi.id}`, { token: admin.token })).proofLocked, true, 'support sees proofLocked after 5 misses');
  assert.equal((await call(`/orders/${multi.id}/advance`, { token: driver.token, expect: 409, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: multiHandoverCode } })).error, 'proof_locked');
  assert.equal((await call(`/admin/orders/${multi.id}/proof-reset`, { token: driver.token, expect: 403, body: { reason: 'Driver cannot self reset' } })).error, 'forbidden');
  await call(`/admin/orders/${multi.id}/proof-reset`, { token: admin.token, body: { reason: 'Sender confirmed code by phone' } });
  assert.equal((await call(`/orders/${multi.id}`, { token: driver.token })).proofLocked, undefined, 'proofLocked cleared after support reset');
  await call(`/admin/orders/${multi.id}/proof-reset`, { token: admin.token, body: { reason: 'Second verified support reset' } });
  assert.equal((await call(`/admin/orders/${multi.id}/proof-reset`, { token: admin.token, expect: 409, body: { reason: 'Third reset must fail' } })).error, 'proof_reset_limit');
  await call(`/orders/${multi.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'damaged', note: 'Broken seal on box' } });
  assert.equal((await call(`/orders/${multi.id}/resend-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_resend', 'damaged parcel cannot request resend');
  await call(`/admin/orders/${multi.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Damaged seal requires return' } });
  const multiReturning = await call(`/orders/${multi.id}`, { token: sender.token });
  assert.equal(multiReturning.status, 'returning');
  assert.match(multiReturning.returnCode, /^\d{4}$/);
  assert.equal((await call(`/orders/${multi.id}/recipient`, { token: sender.token, expect: 409, body: { recipientPhone: '0599800023' } })).error, 'cannot_edit_recipient', 'returning parcel cannot edit recipient');
  assert.equal((await call(`/orders/${multi.id}/return-request`, { token: sender.token, expect: 409, body: {} })).error, 'cannot_request_return', 'returning parcel rejects return-request');
  const multiReturned = await call(`/orders/${multi.id}/advance`, { token: driver.token, body: { expectedStatus: 'returning', requestId: randomUUID(), code: multiReturning.returnCode } });
  assert.equal(multiReturned.status, 'returned');
  assert.equal((await call(`/orders/${multi.id}`, { token: sender.token })).returnCode, null, 'returnCode cleared after return completes');
  const senderCustody = await call(`/orders/${multi.id}/custody`, { token: sender.token });
  assert.ok(senderCustody.steps.some(s => s.kind === 'held' && s.reason === 'damaged'), 'custody chain records damaged hold');
  assert.ok(senderCustody.steps.some(s => s.kind === 'returned'), 'custody chain records return completion');
  assert.equal((await call(`/orders/${multi.id}/custody`, { token: driver.token, expect: 404 })).error, 'not_found', 'driver cannot read custody chain');
  assert.equal((await call(`/orders/${multi.id}/custody`, { token: other.token, expect: 404 })).error, 'not_found', 'stranger cannot read custody chain');

  console.log('Recipient-edit and return-request checks passed: sender-only edits, freight parity, 5-strike lock/reset cap, damaged return, custody chain, finished orders closed.');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
