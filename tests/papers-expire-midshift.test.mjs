// P0 B: a captain's paper runs out during a shift, with nobody stopping it. Every way to give them new work refuses,
// work they already carry goes on, and a renewal opens the board again.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-midshift-'));
process.env.DB_PATH = join(dir, 'midshift.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-midshift@example.invalid';
const { shutdown, server, promote, db } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const MIN = 60_000, DAY = 86_400_000, realNow = Date.now;

try {
  const register = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, password: 'secret1', ...extra } });
  await register('0599610001', 'Admin');
  await promote('0599610001');
  const admin = await call('/auth/login', { body: { phone: '0599610001', password: 'secret1' } });
  const customer = await register('0599610002', 'Lina'), other = await register('0599610003', 'Omar'); // one person may only keep a few orders searching
  const captain = async (phone, name) => {
    const made = await register(phone, name, { role: 'driver', vehicle: 'car' });
    await call(`/admin/users/${made.user.id}/approve`, { token: admin.token, body: {} });
    return made;
  };
  const record = (who, plate, endsAt) => call(`/admin/driver-docs/${who.user.id}`, { token: admin.token, body: {
    plate, vehicleClass: 'car', validUntil: Date.now() + 400 * DAY, evidenceRef: `DOC-${plate}`, reason: 'Checked at the office',
    checks: ['driver_license', 'vehicle_registration', 'vehicle_inspection'].map(kind =>
      ({ kind, validFrom: Date.now() - MIN, expiresAt: kind === 'vehicle_inspection' ? endsAt : Date.now() + 400 * DAY })) } });
  const lapsing = await captain('0599610010', 'Lapsing'), steady = await captain('0599610011', 'Steady');
  await record(lapsing, 'MID-100', Date.now() + MIN);
  await record(steady, 'MID-200', Date.now() + 400 * DAY);

  const parcel = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599610002', detail: 'Box', pricing: 'smart' };
  const book = who => call('/orders', { token: who.token, body: { ...parcel, quotedPrice: quote(defaultSettings, parcel) } });
  const accept = (who, order, expect) => call(`/jobs/${order.id}/accept`, { token: who.token, body: {}, ...(expect && { expect }) });
  const advance = (who, order, extra = {}) => call(`/orders/${order.id}/advance`, { token: who.token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

  const carried = await book(other), released = await book(other), elsewhere = await book(other);
  const offered = await book(customer), scheduled = await book(customer), open = await book(customer);
  let job = await accept(lapsing, carried);
  await accept(lapsing, released);
  await accept(steady, elsewhere);
  await call(`/jobs/${offered.id}/offer`, { token: lapsing.token, body: { price: offered.recommendedPrice } });
  db.prepare('UPDATE orders SET scheduled_for = ? WHERE id = ?').run(Date.now() + 20 * MIN, scheduled.id); // already on the board
  const board = async who => (await call('/jobs', { token: who.token })).map(j => j.id).sort((a, b) => a - b);
  assert.deepEqual(await board(lapsing), [offered.id, scheduled.id, open.id], 'all three are offered to them until the paper ends');

  Date.now = () => realNow() + MIN + 1_000; // the inspection ran out a second ago; no admin did anything

  assert.deepEqual(await board(lapsing), [], 'the board is empty');
  for (const [what, order] of [['open', open], ['scheduled', scheduled]]) {
    assert.equal((await accept(lapsing, order, 409)).error, 'vehicle_document_invalid', `${what}: accept`);
    assert.equal((await call(`/jobs/${order.id}/offer`, { token: lapsing.token, body: { price: order.recommendedPrice }, expect: 409 })).error, 'vehicle_document_invalid', `${what}: price offer`);
    assert.equal((await call(`/admin/orders/${order.id}/assign`, { token: admin.token, body: { driverId: lapsing.user.id, reason: 'Cover this trip' }, expect: 409 })).error, 'vehicle_document_invalid', `${what}: admin assignment`);
  }
  assert.equal((await call(`/admin/orders/${elsewhere.id}/assign`, { token: admin.token, body: { driverId: lapsing.user.id, reason: 'Cover this trip', expectedDriverId: steady.user.id }, expect: 409 })).error,
    'vehicle_document_invalid', 'moving another captain\'s trip to them');
  assert.equal(db.prepare('SELECT driver_id FROM orders WHERE id = ?').get(elsewhere.id).driver_id, steady.user.id, 'that trip stays where it was');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_offers WHERE order_id = ?').get(offered.id).n, 1, 'the price they offered earlier is still stored');
  assert.deepEqual((await call(`/orders/${offered.id}`, { token: customer.token })).offers, [], 'but the customer no longer sees it');
  assert.equal((await call('/admin/stats', { token: admin.token })).papersEnding[0]?.driverId, lapsing.user.id, 'the Dashboard names them');

  // What they already carry is a customer's parcel: it is delivered, or handed back, as on any day.
  while (job.status !== 'in_transit') job = await advance(lapsing, job);
  assert.equal((await advance(lapsing, job, { code: carried.handoverCode })).status, 'completed', 'a carried parcel is delivered');
  await call(`/orders/${released.id}/release`, { token: lapsing.token, body: { reason: 'car_breakdown' } });
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(released.id).status, 'searching', 'a trip not yet collected goes back to the board');

  // With nothing else on board, only the paper stands between the customer and that earlier price: refused now, accepted once renewed.
  assert.equal((await call(`/orders/${offered.id}/offers/${lapsing.user.id}/accept`, { token: customer.token, body: {}, expect: 409 })).error, 'offer_expired', 'the customer cannot accept it, and is not told why');

  // Two captains claim one trip at once, and only one gets it. The other captain's papers changed nothing for this one.
  await record(lapsing, 'MID-100', Date.now() + 400 * DAY);
  assert.ok((await board(lapsing)).includes(open.id), 'renewed: the board is back');
  assert.equal((await call(`/orders/${offered.id}`, { token: customer.token })).offers.length, 1, 'and the price they offered is back');
  assert.equal((await call(`/orders/${offered.id}/offers/${lapsing.user.id}/accept`, { token: customer.token, body: {} })).status, 'assigned');
  const claims = await Promise.all([lapsing, steady].map(who => fetch(`http://127.0.0.1:${server.address().port}/api/jobs/${open.id}/accept`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` }, body: '{}' }).then(async r => [r.status, (await r.json()).error])));
  assert.deepEqual(claims.map(([status]) => status).sort(), [200, 404], 'one claim wins');
  assert.equal(claims.find(([status]) => status === 404)[1], 'not_found', 'a taken trip leaves the other captain\'s view');

  // A stop and an accept that arrive together: the trip is either theirs or still open, never half given, and nothing is given once the stop has answered.
  const [stop, late] = await Promise.all([
    call(`/admin/driver-docs/${lapsing.user.id}/revoke`, { token: admin.token, body: { kind: 'driver_license', evidenceRef: 'REV-MID-1', reason: 'Licence withdrawn today' } }),
    fetch(`http://127.0.0.1:${server.address().port}/api/jobs/${scheduled.id}/accept`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${lapsing.token}` }, body: '{}' }).then(async r => ({ status: r.status, body: await r.json() })),
  ]);
  assert.equal(stop.refusal, 'driver_document_invalid');
  const row = db.prepare('SELECT status, driver_id FROM orders WHERE id = ?').get(scheduled.id);
  if (late.status === 200) assert.deepEqual([row.status, row.driver_id], ['assigned', lapsing.user.id], 'the accept came first');
  else { assert.equal(late.body.error, 'driver_document_invalid'); assert.deepEqual([row.status, row.driver_id], ['searching', null], 'the stop came first'); }
  const after = await book(other);
  assert.equal((await accept(lapsing, after, 409)).error, 'driver_document_invalid', 'nothing new once the stop has answered');

  // The customer can still cancel a trip that a captain without valid papers holds, and it does not come back to that captain.
  assert.equal((await call(`/orders/${offered.id}/cancel`, { token: customer.token, body: {} })).status, 'cancelled');
  assert.deepEqual(await board(lapsing), []);
  console.log('papers-expire-midshift: ok (board, accept, offer, scheduled, assign, reassign, customer accept refused; carried work kept; renewal, races and cancellation)');
} finally {
  Date.now = realNow;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
