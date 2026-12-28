import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Eligibility } from '../server/domain/eligibility.ts';
import { DurableWorker } from '../server/worker.ts';
import { acceptOffer, addDriver, bookRide, myOffer } from './dispatch-support.mjs';

import { fixture } from './eligibility-support.mjs';

// Use the launch corridor for the entire measured run, including the vehicles and coverage polygons.
const dispatchFixture = label => fixture(label, { WIND_DISPATCH_TEST_ONLY: '1' }, 'tulkarm');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const measuredGuard = async (fixture, driver, order, expected, expectedStatus = 409) => {
  const eligibility = new Eligibility(fixture.db, fail);
  const req = await fixture.db.one('SELECT revision FROM order_requirements WHERE order_id=?', order.id);
  if (expected === null) return fixture.db.atomic({ purpose: 'pg_pooling_guard' }, () => eligibility.guard(driver.user.id, order.id, 'accept', 1, undefined, req.revision));
  await assert.rejects(
    () => fixture.db.atomic({ purpose: 'pg_pooling_guard' }, () => eligibility.guard(driver.user.id, order.id, 'accept', 1, undefined, req.revision)),
    error => error.status === expectedStatus && error.message === expected,
  );
};
const assessFor = async (fixture, order, vehicle, seats) => {
  await fixture.assess(order, { items: [], seats });
  await fixture.approach(order, { vehicleId: vehicle.id });
};

// Two shared rides use the reservation seat demand, and a third ride is rejected by both
// the measured guard and WP10's shortlist before an offer can be issued.
const f = await dispatchFixture('pool1');
try {
  await f.setupCoverage();
  for (const path of ['/price', '/orders']) {
    const body = { service: 'ride', option: '1', shared: true, pickupCity: 'ramallah', dropoffCity: 'nablus',
      pickupNote: 'Origin', dropoffNote: 'Destination', contact: f.customer.user.phone };
    assert.equal((await f.call(path, { token: f.customer.token, body, expect: 409 })).error, 'pooling_unavailable');
  }
  // A captain of their own: a licence decision also ends their dispatch session until they go online again.
  const lapsed = await addDriver(f, { latitude: 32.3105, longitude: 35.025 });
  const nearby = async () => (await f.call('/drivers/nearby?service=ride&near=32.31,35.02', { token: f.customer.token })).count;
  await f.call('/jobs?near=32.31,35.02', { token: lapsed.driver.token });
  assert.equal(await nearby(), 1);
  await f.check('driver_license', { driverId: lapsed.driver.user.id }, { outcome: 'suspended' });
  assert.equal(await nearby(), 0, 'the most recent license decision applies during the map TTL');
  const driver = await addDriver(f, { latitude: 32.3105, longitude: 35.025 });
  const first = await bookRide(f, { shared: true, option: '2' });
  await assessFor(f, first, driver.vehicle, 2);
  await f.call(`/orders/${first.id}/dispatch/retry`, { token: f.customer.token, body: {} });
  await acceptOffer(f, first.id, driver.driver, await myOffer(f, first.id, driver.driver));

  const secondRider = await f.account();
  const second = await bookRide(f, { shared: true, option: '2' }, secondRider);
  await assessFor(f, second, driver.vehicle, 2);
  await f.call(`/orders/${second.id}/dispatch/retry`, { token: secondRider.token, body: {} });
  await acceptOffer(f, second.id, driver.driver, await myOffer(f, second.id, driver.driver));
  const reservations = await f.db.one('SELECT SUM(seats) seats, COUNT(*) count FROM capacity_reservations WHERE driver_id=? AND vehicle_id=?', driver.driver.user.id, driver.vehicle.id);
  assert.equal(Number(reservations.seats), 4);
  assert.equal(Number(reservations.count), 2);

  const thirdRider = await f.account();
  const third = await bookRide(f, { shared: true, option: '1' }, thirdRider);
  await assessFor(f, third, driver.vehicle, 1);
  const exhausted = await f.call(`/orders/${third.id}/dispatch/retry`, { token: thirdRider.token, body: {} });
  assert.equal(exhausted.dispatch.offersIssued, 0);
  await measuredGuard(f, driver.driver, third, 'seats_unavailable');
} finally { await f.close(); }

// A measured parcel may share with a shared ride, and a private ride remains exclusive.
const g = await dispatchFixture('poolmodes');
try {
  await g.setupCoverage();
  const driver = await addDriver(g, { latitude: 32.3105, longitude: 35.025 });
  const smallParcel = { items: [{ count: 1, gramsEach: 3000, lengthMm: 100, widthMm: 100, heightMm: 100 }] };
  const activeParcel = await g.book();
  await g.assess(activeParcel, smallParcel);
  await g.approach(activeParcel, { vehicleId: driver.vehicle.id });
  await measuredGuard(g, driver.driver, activeParcel, null);
  await g.db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?", driver.driver.user.id, activeParcel.id);
  const shared = await bookRide(g, { shared: true, option: '1' });
  await assessFor(g, shared, driver.vehicle, 1);
  await g.call(`/orders/${shared.id}/dispatch/retry`, { token: g.customer.token, body: {} });
  await acceptOffer(g, shared.id, driver.driver, await myOffer(g, shared.id, driver.driver));

  const parcel = await g.book();
  await g.assess(parcel, smallParcel);
  await g.approach(parcel, { vehicleId: driver.vehicle.id });
  await measuredGuard(g, driver.driver, parcel, null);
  assert.equal(Number((await g.db.one('SELECT seats FROM capacity_reservations WHERE order_id=?', parcel.id)).seats), 0);

  const privateRider = await g.account();
  const privateRide = await bookRide(g, { shared: false }, privateRider);
  await assessFor(g, privateRide, driver.vehicle, 1);
  await measuredGuard(g, driver.driver, privateRide, 'shared_vehicle_busy');
} finally { await g.close(); }

// A private ride also keeps the vehicle exclusive against an incoming shared ride.
const p = await dispatchFixture('poolpriv');
try {
  await p.setupCoverage();
  const driver = await addDriver(p, { latitude: 32.3105, longitude: 35.025 });
  const privateRide = await bookRide(p, { shared: false });
  await assessFor(p, privateRide, driver.vehicle, 1);
  await p.call(`/orders/${privateRide.id}/dispatch/retry`, { token: p.customer.token, body: {} });
  await acceptOffer(p, privateRide.id, driver.driver, await myOffer(p, privateRide.id, driver.driver));
  const rider = await p.account();
  const sharedRide = await bookRide(p, { shared: true, option: '1' }, rider);
  await assessFor(p, sharedRide, driver.vehicle, 1);
  await measuredGuard(p, driver.driver, sharedRide, 'shared_vehicle_busy');
} finally { await p.close(); }

// A physical vehicle cannot be driven by two different enrolled drivers concurrently.
const h = await dispatchFixture('poolveh');
try {
  await h.setupCoverage();
  const firstDriver = await addDriver(h, { latitude: 32.3105, longitude: 35.025 });
  const secondDriver = await h.account('driver');
  await h.verify(secondDriver, firstDriver.vehicle.id);
  const deviceId = randomUUID();
  const online = await h.call('/driver/presence/online', { token: secondDriver.token, body: { commandId: randomUUID(), deviceId, consentVersion: 1 } });
  await h.call('/driver/presence/location', { token: secondDriver.token, body: { deviceId, sessionId: online.sessionId, seq: 1, ageMs: 0, latitude: 32.32, longitude: 35.03, accuracy: 20 } });
  const first = await bookRide(h, { shared: true, option: '1' });
  await assessFor(h, first, firstDriver.vehicle, 1);
  await h.call(`/orders/${first.id}/dispatch/retry`, { token: h.customer.token, body: {} });
  await acceptOffer(h, first.id, firstDriver.driver, await myOffer(h, first.id, firstDriver.driver));
  await h.call('/driver/presence/offline', { token: firstDriver.driver.token, body: { commandId: randomUUID(), deviceId: firstDriver.deviceId, sessionId: firstDriver.sessionId } });
  const rider = await h.account();
  const second = await bookRide(h, { shared: true, option: '1' }, rider);
  await assessFor(h, second, firstDriver.vehicle, 1);
  const blocked = await h.call(`/orders/${second.id}/dispatch/retry`, { token: rider.token, body: {} });
  assert.equal(blocked.dispatch.offersIssued, 0);
  await measuredGuard(h, secondDriver, second, 'shared_vehicle_busy');
} finally { await h.close(); }

// Physical-vehicle exclusivity holds even when the first driver's driver_eligibility row
// switches to a second vehicle while an active measured reservation or an unmeasured legacy
// order remains linked to the original physical vehicle.
const s = await dispatchFixture('poolsw');
try {
  await s.setupCoverage();
  const firstDriver = await addDriver(s, { latitude: 32.3105, longitude: 35.025 });
  const otherVehicle = await s.post('/vehicles', { ...s.vehicleBody, class: 'car', seats: 4, plate: `SYN-ALT-${firstDriver.driver.user.id}` });
  const secondDriver = await s.account('driver');
  await s.verify(secondDriver, firstDriver.vehicle.id);
  const deviceId = randomUUID();
  const online = await s.call('/driver/presence/online', { token: secondDriver.token, body: { commandId: randomUUID(), deviceId, consentVersion: 1 } });
  await s.call('/driver/presence/location', { token: secondDriver.token, body: { deviceId, sessionId: online.sessionId, seq: 1, ageMs: 0, latitude: 32.32, longitude: 35.03, accuracy: 20 } });

  const first = await bookRide(s, { shared: true, option: '1' });
  await assessFor(s, first, firstDriver.vehicle, 1);
  await s.call(`/orders/${first.id}/dispatch/retry`, { token: s.customer.token, body: {} });
  await acceptOffer(s, first.id, firstDriver.driver, await myOffer(s, first.id, firstDriver.driver));
  await s.call('/driver/presence/offline', { token: firstDriver.driver.token, body: { commandId: randomUUID(), deviceId: firstDriver.deviceId, sessionId: firstDriver.sessionId } });
  // Simulate a switched current vehicle link while the active measured reservation remains on vehicle 1.
  await s.db.run('UPDATE driver_eligibility SET vehicle_id=?,revision=revision+1 WHERE driver_id=?', otherVehicle.id, firstDriver.driver.user.id);

  const rider = await s.account();
  const second = await bookRide(s, { shared: true, option: '1' }, rider);
  await assessFor(s, second, firstDriver.vehicle, 1);
  const blocked = await s.call(`/orders/${second.id}/dispatch/retry`, { token: rider.token, body: {} });
  assert.equal(blocked.dispatch.offersIssued, 0);
  await measuredGuard(s, secondDriver, second, 'shared_vehicle_busy');
  // DB assignment guard also rejects direct co-driver ride assignment on the shared physical vehicle.
  await assert.rejects(
    () => s.db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?", secondDriver.user.id, second.id),
    error => /shared vehicle incompatible commitment/i.test(String(error?.message ?? error)),
  );
} finally { await s.close(); }

// An active unmeasured legacy order (no capacity_reservations row) on a driver historically
// linked to a physical vehicle via driver_vehicles still fails closed on that vehicle.
const l = await dispatchFixture('poolleg');
try {
  await l.setupCoverage();
  const firstDriver = await addDriver(l, { latitude: 32.3105, longitude: 35.025 });
  const otherVehicle = await l.post('/vehicles', { ...l.vehicleBody, class: 'car', seats: 4, plate: `SYN-LEG-${firstDriver.driver.user.id}` });
  const secondDriver = await l.account('driver');
  await l.verify(secondDriver, firstDriver.vehicle.id);
  const deviceId = randomUUID();
  const online = await l.call('/driver/presence/online', { token: secondDriver.token, body: { commandId: randomUUID(), deviceId, consentVersion: 1 } });
  await l.call('/driver/presence/location', { token: secondDriver.token, body: { deviceId, sessionId: online.sessionId, seq: 1, ageMs: 0, latitude: 32.32, longitude: 35.03, accuracy: 20 } });

  // Switch firstDriver to otherVehicle (retaining driver_vehicles history for vehicle 1)
  // and place an active unmeasured legacy order on firstDriver with no capacity_reservations row.
  await l.call('/driver/presence/offline', { token: firstDriver.driver.token, body: { commandId: randomUUID(), deviceId: firstDriver.deviceId, sessionId: firstDriver.sessionId } });
  await l.db.run('UPDATE driver_eligibility SET vehicle_id=?,enrolled=0,revision=revision+1 WHERE driver_id=?', otherVehicle.id, firstDriver.driver.user.id);
  const legacyParcel = await l.book();
  await l.db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?", firstDriver.driver.user.id, legacyParcel.id);

  const rider = await l.account();
  const shared = await bookRide(l, { shared: true, option: '1' }, rider);
  await assessFor(l, shared, firstDriver.vehicle, 1);
  const blocked = await l.call(`/orders/${shared.id}/dispatch/retry`, { token: rider.token, body: {} });
  assert.equal(blocked.dispatch.offersIssued, 0);
  await measuredGuard(l, secondDriver, shared, 'legacy_load_inspection_required');
} finally { await l.close(); }

// A stale open offer whose driver subsequently loses seat capacity is hidden from summary,
// revoked by the dispatch expiry worker, and immediately advanced to the next eligible driver.
const r = await dispatchFixture('poolstale');
try {
  await r.setupCoverage();
  const near = await addDriver(r, { latitude: 32.3105, longitude: 35.025 });
  const far = await addDriver(r, { latitude: 32.33, longitude: 35.04 });

  const firstRide = await bookRide(r, { shared: true, option: '2' });
  await assessFor(r, firstRide, near.vehicle, 2);
  await r.approach(firstRide, { vehicleId: far.vehicle.id });
  const started = await r.call(`/orders/${firstRide.id}/dispatch/retry`, { token: r.customer.token, body: {} });
  assert.equal(started.dispatch.offersIssued, 1);
  const nearOffer = await myOffer(r, firstRide.id, near.driver);
  assert.ok(nearOffer, 'nearest driver receives the initial shared ride offer');
  assert.equal(await myOffer(r, firstRide.id, far.driver), null);

  // Before near responds, near commits 3 seats on another shared ride (leaving only 1 free seat).
  const otherRider = await r.account();
  const blockingRide = await bookRide(r, { shared: true, option: '3' }, otherRider);
  await assessFor(r, blockingRide, near.vehicle, 3);
  await measuredGuard(r, near.driver, blockingRide, null);
  await r.db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?", near.driver.user.id, blockingRide.id);

  // Summary immediately hides the now-incompatible offer; worker revokes it and advances to far.
  assert.equal(await myOffer(r, firstRide.id, near.driver), null, 'incompatible open offer is hidden from summary');
  assert.equal(await new DurableWorker(r.db).processDispatchExpiries(), 1, 'expiry worker revokes incompatible offer and advances round');
  const revoked = await r.db.one('SELECT state FROM dispatch_offers WHERE id=?::uuid', nearOffer.id);
  assert.equal(revoked.state, 'revoked');
  const farOffer = await myOffer(r, firstRide.id, far.driver);
  assert.ok(farOffer && farOffer.id !== nearOffer.id, 'round advances immediately to the next eligible driver');
  await acceptOffer(r, firstRide.id, far.driver, farOffer);
} finally { await r.close(); }

console.log('PostgreSQL pooling parity: shared seats, parcel pooling, exclusive rides, switched-vehicle/legacy guards, and stale-offer advancement passed');
