// Shiply-pattern parcel sender tools (SPEC-rea-competitor-analysis.md): the sender edits the
// recipient name/phone after booking and can request a return once the parcel is picked up.
// Money, route and custody flow are untouched; support still decides on held parcels.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-recipient-return-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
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
  console.log('Recipient-edit and return-request checks passed: sender-only edits, pickup-gated idempotent return ask, finished orders closed.');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
