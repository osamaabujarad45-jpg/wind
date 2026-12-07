import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Eligibility } from '../server/domain/eligibility.ts';
import { acceptOffer, addDriver, bookRide, dispatchFixture, myOffer } from './dispatch-support.mjs';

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
const f = await dispatchFixture('pgpooling');
try {
  await f.setupCoverage();
  const driver = await addDriver(f, { latitude: 31.9005, longitude: 35.195 });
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
const g = await dispatchFixture('pgpoolingmodes');
try {
  await g.setupCoverage();
  const driver = await addDriver(g, { latitude: 31.9005, longitude: 35.195 });
  const activeParcel = await g.book();
  await g.assess(activeParcel, {});
  await g.approach(activeParcel, { vehicleId: driver.vehicle.id });
  await measuredGuard(g, driver.driver, activeParcel, null);
  await g.db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?", driver.driver.user.id, activeParcel.id);
  const shared = await bookRide(g, { shared: true, option: '1' });
  await assessFor(g, shared, driver.vehicle, 1);
  await g.call(`/orders/${shared.id}/dispatch/retry`, { token: g.customer.token, body: {} });
  await acceptOffer(g, shared.id, driver.driver, await myOffer(g, shared.id, driver.driver));

  const parcel = await g.book();
  await g.assess(parcel, {});
  await g.approach(parcel, { vehicleId: driver.vehicle.id });
  await measuredGuard(g, driver.driver, parcel, null);
  assert.equal(Number((await g.db.one('SELECT seats FROM capacity_reservations WHERE order_id=?', parcel.id)).seats), 0);

  const privateRider = await g.account();
  const privateRide = await bookRide(g, { shared: false }, privateRider);
  await assessFor(g, privateRide, driver.vehicle, 1);
  await measuredGuard(g, driver.driver, privateRide, 'shared_vehicle_busy');
} finally { await g.close(); }

// A private ride also keeps the vehicle exclusive against an incoming shared ride.
const p = await dispatchFixture('pgpoolingprivate');
try {
  await p.setupCoverage();
  const driver = await addDriver(p, { latitude: 31.9005, longitude: 35.195 });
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
const h = await dispatchFixture('pgpoolingvehicle');
try {
  await h.setupCoverage();
  const firstDriver = await addDriver(h, { latitude: 31.9005, longitude: 35.195 });
  const secondDriver = await h.account('driver');
  await h.verify(secondDriver, firstDriver.vehicle.id);
  const deviceId = randomUUID();
  const online = await h.call('/driver/presence/online', { token: secondDriver.token, body: { commandId: randomUUID(), deviceId, consentVersion: 1 } });
  await h.call('/driver/presence/location', { token: secondDriver.token, body: { deviceId, sessionId: online.sessionId, seq: 1, ageMs: 0, latitude: 31.91, longitude: 35.2, accuracy: 20 } });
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

console.log('PostgreSQL pooling parity: shared seats, parcel pooling, exclusive rides, and one-driver-per-vehicle passed');
