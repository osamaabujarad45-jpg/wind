import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture } from './eligibility-support.mjs';
import { acceptOffer, addDriver, assessRide, bookRide, myOffer } from './dispatch-support.mjs';
import { checkRideClock, checkRefusedArrival, checkReturningCaptain } from './ride-lifecycle-clock.mjs';
import { Dispatch } from '../server/domain/dispatch.ts';
import { Eligibility } from '../server/domain/eligibility.ts';
import { RideLifecycle } from '../server/domain/ride-lifecycle.ts';
import { NON_LEGACY_TABLES } from '../server/migrate.ts';

const rideFixture = label => fixture(label, { WIND_DISPATCH_TEST_ONLY: '1', WIND_BOARDING_TEST_ONLY: '1' });
// D-7: a ride ends with the rider's trip code (handoverCode), separate from the boarding PIN.
const tripCode = async (f, id) => ({ code: (await f.call(`/orders/${id}`, { token: f.customer.token })).handoverCode });
const advance = (f, token, id, expectedStatus, extra = {}, expect = 200) =>
  f.call(`/orders/${id}/advance`, { token, body: { requestId: randomUUID(), expectedStatus, ...extra }, expect });
const wrongFor = code => (code === '0000' ? '0001' : '0000');

async function dispatchAssigned(f, who, order, vehicles = [who.vehicle]) {
  await assessRide(f, order, vehicles);
  await f.call(`/orders/${order.id}/dispatch/retry`, { token: f.customer.token, body: {} });
  const offer = await myOffer(f, order.id, who.driver);
  assert.ok(offer?.leaseNonce, 'dispatch offer issued');
  const accepted = await acceptOffer(f, order.id, who.driver, offer);
  assert.equal(accepted.status, 'assigned');
  return accepted;
}

// --- Migration 14, arrival evidence, grace clock, boarding success path -----
const f = await rideFixture('ridelife');
try {
  assert.equal((await f.db.one('SELECT version FROM schema_migrations WHERE version=14'))?.version, 14, 'migration 14 is the WP11 ride migration');
  const tables = (await f.db.all("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('ride_lifecycle','ride_boarding_attempts') ORDER BY table_name")).map(r => r.table_name);
  assert.deepEqual(tables, ['ride_boarding_attempts', 'ride_lifecycle']);
  for (const table of tables) assert.ok(NON_LEGACY_TABLES.has(table), `${table} is PG-only in legacy import`);
  const lifecycleColumns = (await f.db.all("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ride_lifecycle'")).map(r => r.column_name);
  for (const column of ['arrived_at', 'arrival_source', 'boarding_code', 'boarding_required', 'assignment_epoch']) assert.ok(lifecycleColumns.includes(column), `ride_lifecycle.${column}`);

  await f.setupCoverage();
  const who = await addDriver(f, { latitude: 31.9, longitude: 35.19 });
  const booked = await bookRide(f);
  await assessRide(f, booked, [who.vehicle]);
  await f.call(`/orders/${booked.id}/dispatch/retry`, { token: f.customer.token, body: {} });
  const offer = await myOffer(f, booked.id, who.driver);
  assert.ok(offer?.leaseNonce);
  const preDriver = await f.call(`/orders/${booked.id}`, { token: who.driver.token });
  assert.equal(preDriver.ride, undefined, 'no boarding state exists before assignment');
  assert.ok(!JSON.stringify(preDriver).includes('boardingCode'), 'pre-assignment drivers never see a boarding code');
  assert.equal((await f.call(`/orders/${booked.id}`, { token: f.customer.token })).ride, undefined);

  const accepted = await acceptOffer(f, booked.id, who.driver, offer);
  assert.equal(accepted.ride.boardingRequired, true);
  assert.equal(accepted.ride.arrivedAt, null);
  assert.equal(accepted.ride.graceUntil, null, 'the grace clock has not started before arrival');
  assert.equal(accepted.ride.boardingCode, undefined, 'the assigned driver must obtain the code from the passenger');
  const customerView = await f.call(`/orders/${booked.id}`, { token: f.customer.token });
  const code = customerView.ride.boardingCode;
  assert.match(code, /^\d{4}$/, 'only the customer holds the boarding code');
  const adminView = await f.call(`/orders/${booked.id}`, { token: f.admin.token });
  assert.equal(adminView.ride.boardingCode, undefined, 'the code is serialized only to the customer');
  const foreign = await f.account();
  await f.call(`/orders/${booked.id}`, { token: foreign.token, expect: 404 });

  assert.equal((await advance(f, who.driver.token, booked.id, 'assigned', {}, 409)).error, 'arrival_required', 'a cohort ride cannot reach pickup without arrival evidence');
  await f.call(`/orders/${booked.id}/arrive`, { token: f.customer.token, body: {}, expect: 403 });
  const arrived = await f.call(`/orders/${booked.id}/arrive`, { token: who.driver.token, body: {} });
  assert.equal(arrived.ride.arrivalSource, 'gps');
  assert.ok(Number.isSafeInteger(arrived.ride.arrivedAt));
  assert.equal(arrived.ride.graceUntil, arrived.ride.arrivedAt + 300_000, 'arrival starts the five-minute grace clock');
  assert.equal((await f.call(`/orders/${booked.id}`, { token: f.customer.token })).status, 'assigned', 'arrival does not change the legacy status');
  const arrivedAgain = await f.call(`/orders/${booked.id}/arrive`, { token: who.driver.token, body: {} });
  assert.equal(arrivedAgain.ride.arrivedAt, arrived.ride.arrivedAt, 'a repeated arrival keeps the original grace clock');

  const pickupRequest = { requestId: randomUUID(), expectedStatus: 'assigned' };
  const atPickup = await f.call(`/orders/${booked.id}/advance`, { token: who.driver.token, body: pickupRequest });
  assert.equal(atPickup.status, 'at_pickup');
  assert.equal((await f.call(`/orders/${booked.id}/advance`, { token: who.driver.token, body: pickupRequest })).status, 'at_pickup', 'a duplicate advance replays');

  for (let attempt = 1; attempt <= 4; attempt++)
    assert.equal((await advance(f, who.driver.token, booked.id, 'at_pickup', { boardingCode: wrongFor(code) }, 400)).error, 'wrong_boarding_code');
  assert.equal(Number((await f.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', booked.id)).failures), 4);
  assert.equal(await f.db.one('SELECT failures FROM proof_attempts WHERE order_id=?', booked.id), undefined, 'boarding attempts never touch the parcel proof counter');
  const boardingView = () => f.call(`/orders/${booked.id}?journeyProtocol=1`, { token: who.driver.token });
  const boarding = await boardingView();
  await f.call(`/orders/${booked.id}/sos`, { token: f.customer.token, body: { kind: 'other' } });
  const stopped = await boardingView();
  const [incident] = await f.call('/admin/incidents', { token: f.admin.token });
  await f.call(`/admin/incidents/${incident.id}/resolve`, { token: f.admin.token, body: { resolution: 'Checked both sides' } });
  const resumed = await boardingView();
  const oldProof = { boardingCode: code, expectedPinRevision: boarding.journey.boarding.pinRevision, expectedProofVersion: boarding.proofVersion ?? null };
  assert.equal((await advance(f, who.driver.token, booked.id, 'at_pickup', oldProof, 409)).error, 'order_changed');
  assert.equal((await advance(f, who.driver.token, booked.id, 'at_pickup', { ...oldProof, expectedProofVersion: resumed.proofVersion }, 409)).error, 'boarding_challenge_changed');
  assert.ok(stopped.journey.boarding.pinRevision > boarding.journey.boarding.pinRevision);
  assert.ok(resumed.journey.boarding.pinRevision > stopped.journey.boarding.pinRevision);
  assert.equal((await f.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', booked.id)).failures, 4, 'stale proof neither spends nor resets attempts');
  const started = await advance(f, who.driver.token, booked.id, 'at_pickup', { boardingCode: code,
    expectedProofVersion: resumed.proofVersion, expectedPinRevision: resumed.journey.boarding.pinRevision });
  assert.equal(started.status, 'in_transit', 'the correct code after four misses still starts the ride');
  assert.equal((await f.call(`/orders/${booked.id}`, { token: f.customer.token })).ride.boardingCode, undefined,
    'the customer no longer receives the PIN once boarding is complete');

  // The rider's trip code ends the ride once they have paid (owner, 23 Nov 2026); boarding used its own PIN above.
  const tripCode = (await f.call(`/orders/${booked.id}`, { token: f.customer.token })).handoverCode;
  assert.match(tripCode, /^\d{4}$/, 'a ride carries a trip code for its owner');
  assert.equal((await advance(f, who.driver.token, booked.id, 'in_transit', { expectedProofVersion: started.proofVersion }, 400)).error, 'wrong_code', 'a ride cannot end without the trip code');
  const completionRequest = { requestId: randomUUID(), expectedStatus: 'in_transit', expectedProofVersion: started.proofVersion, code: tripCode };
  const completed = await f.call(`/orders/${booked.id}/advance`, { token: who.driver.token, body: completionRequest });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.ride.arrivedAt, arrived.ride.arrivedAt);
  assert.equal((await f.call(`/orders/${booked.id}/advance`, { token: who.driver.token, body: completionRequest })).status, 'completed', 'a duplicate completion replays');
  assert.equal((await advance(f, who.driver.token, booked.id, 'in_transit', {}, 409)).error, 'cannot_advance');
  console.log('WP11 ride-lifecycle: migration 14, GPS arrival, grace clock, boarding attempts and duplicate advance/completion passed');
} finally { await f.close(); }

// --- Far / stale / missing fixes, wrong driver, audited operator override ---
const g = await rideFixture('ridenogps');
try {
  await g.setupCoverage();
  const who = await addDriver(g, { latitude: 31.99, longitude: 35.19 });
  const order = await dispatchAssigned(g, who, await bookRide(g));
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: {}, expect: 409 })).error, 'arrival_too_far');
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: g.d2.token, body: {}, expect: 409 })).error, 'cannot_arrive', 'a non-matched driver cannot arrive the ride');
  // The newest fix decides: a precise older one at the pickup never stands in for a newer vague one.
  const [lat, lng] = [31.9, 35.19], older = Date.now() - 20_000;
  await g.db.run('UPDATE driver_locations SET lat=?,lng=?,good_lat=?,good_lng=?,updated_at=?,good_at=?,accuracy=15,good_acc=15 WHERE driver_id=?', lat, lng, lat, lng, older, older, who.driver.user.id);
  await g.db.run('UPDATE driver_latest_locations SET good_lat=?,good_lng=?,good_at=?,good_accuracy=3000 WHERE driver_id=?', lat, lng, older + 10_000, who.driver.user.id);
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: {}, expect: 409 })).error, 'arrival_fix_missing');
  await g.db.run('UPDATE driver_latest_locations SET good_accuracy=15 WHERE driver_id=?', who.driver.user.id);
  await g.db.run('UPDATE driver_latest_locations SET good_at=?,effective_at=? WHERE driver_id=?', Date.now() - 121_000, Date.now() - 121_000, who.driver.user.id);
  await g.db.run('DELETE FROM driver_locations WHERE driver_id=?', who.driver.user.id);
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: {}, expect: 409 })).error, 'arrival_fix_stale');
  await g.db.run('DELETE FROM driver_latest_locations WHERE driver_id=?', who.driver.user.id);
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: {}, expect: 409 })).error, 'arrival_fix_missing');
  assert.equal((await g.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: { override: true }, expect: 400 })).error, 'invalid_input', 'a client flag alone never authorizes arrival');
  assert.equal((await g.db.one('SELECT arrived_at FROM ride_lifecycle WHERE order_id=?', order.id)).arrived_at, null);
  assert.equal((await g.call(`/admin/orders/${order.id}/arrival/override`, { token: who.driver.token, body: { reason: 'Synthetic poor GPS at pickup' }, expect: 403 })).error, 'forbidden');
  assert.equal((await g.call(`/admin/orders/${order.id}/arrival/override`, { token: g.admin.token, body: { reason: 'no' }, expect: 400 })).error, 'reason_required');
  const overridden = await g.call(`/admin/orders/${order.id}/arrival/override`, { token: g.admin.token, body: { reason: 'Synthetic poor GPS at pickup' } });
  assert.equal(overridden.ride.arrivalSource, 'operator_override');
  assert.equal(overridden.ride.graceUntil, overridden.ride.arrivedAt + 300_000);
  const event = await g.db.one("SELECT * FROM security_events WHERE order_id=? AND action='RIDE_ARRIVAL_OVERRIDE'", order.id);
  assert.equal(Number(event.actor_id), g.admin.user.id);
  assert.match(event.detail, /Synthetic poor GPS at pickup/);
  const view = await g.call(`/orders/${order.id}`, { token: g.customer.token });
  assert.equal((await advance(g, who.driver.token, order.id, 'assigned')).status, 'at_pickup');
  assert.equal((await advance(g, who.driver.token, order.id, 'at_pickup', { boardingCode: view.ride.boardingCode })).status, 'in_transit');
  // SRS §2.1 / DRV-17: a courier block ends the boarded ride unpaid for the rider; the captain's trip so far waits on a second admin's review.
  await g.call(`/admin/users/${who.driver.user.id}`, { token: g.admin.token, method: 'PATCH', body: { status: 'blocked', recovery: 'return' } });
  assert.equal((await g.call(`/orders/${order.id}`, { token: g.customer.token })).status, 'cancelled');
  const review = (await g.call(`/orders/${order.id}`, { token: g.admin.token })).blockReview;
  const fare = Number((await g.db.one('SELECT price, discount FROM orders WHERE id=?', order.id)).price);
  assert.equal(review.tripPayCents, Math.floor(Math.round(fare * 100) / 2), 'trip so far is half the booked fare');
  assert.equal(review.decidedAt, null);
  assert.ok(review.dueAt >= Date.now() + 2 * 86_400_000 - 5_000, 'two working days at least');
  assert.equal((await g.call(`/orders/${order.id}`, { token: g.customer.token })).blockReview, undefined, 'only support sees the review');
  const reviewPath = `/admin/orders/${order.id}/block-review`;
  assert.equal((await g.call(reviewPath, { token: g.admin.token, body: { cleared: true, note: 'Synthetic same admin' }, expect: 409 })).error, 'second_admin_required');
  const auditor = await g.account('admin');
  assert.equal((await g.call(reviewPath, { token: auditor.token, body: { cleared: true, note: 'no' }, expect: 400 })).error, 'invalid_input');
  await g.db.run(`INSERT INTO cash_entries (driver_id, kind, amount_cents, note, status, recorded_by, created_at) VALUES (?, 'adjustment', ?, 'Synthetic owed commission', 'confirmed', ?, ?)`,
    who.driver.user.id, 100, g.admin.user.id, Date.now());
  const decided = await g.call(reviewPath, { token: auditor.token, body: { cleared: true, note: 'Synthetic review cleared the captain' } });
  assert.equal(decided.cleared, true);
  assert.equal(decided.paidCents, review.tripPayCents, 'a cleared review pays the full trip so far (owner 19 Nov: owed may go below zero)');
  assert.deepEqual(await g.call(reviewPath, { token: auditor.token, body: { cleared: true, note: 'Synthetic review cleared the captain' } }), decided, 'a lost reply replays');
  assert.equal((await g.call(reviewPath, { token: auditor.token, body: { cleared: false, note: 'Synthetic change of mind' }, expect: 409 })).error, 'review_decided');
  assert.equal(Number((await g.db.one('SELECT COALESCE(SUM(amount_cents),0) s FROM cash_entries WHERE driver_id=? AND note=?', who.driver.user.id, `DRV-17 trip pay order ${order.id}`)).s), -decided.paidCents);
  assert.equal(Number((await g.db.one("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='BLOCK_REVIEW_DECIDED'", order.id)).n), 1);
  console.log('WP11 ride-lifecycle: far/stale/missing fix rejection, audited operator override and courier block review passed');
} finally { await g.close(); }

// --- Five boarding misses lock; an audited admin reset recovers --------------
const h = await rideFixture('ridelock');
try {
  await h.setupCoverage();
  const who = await addDriver(h, { latitude: 31.9, longitude: 35.19 });
  const order = await dispatchAssigned(h, who, await bookRide(h));
  await h.call(`/orders/${order.id}/arrive`, { token: who.driver.token, body: {} });
  await advance(h, who.driver.token, order.id, 'assigned');
  const code = (await h.call(`/orders/${order.id}`, { token: h.customer.token })).ride.boardingCode;
  assert.equal((await advance(h, h.d2.token, order.id, 'at_pickup', { boardingCode: code }, 404)).error, 'not_found', 'a wrong driver cannot start the ride even with the code');
  for (let attempt = 1; attempt <= 5; attempt++)
    assert.equal((await advance(h, who.driver.token, order.id, 'at_pickup', { boardingCode: wrongFor(code) }, 400)).error, 'wrong_boarding_code');
  assert.equal(Number((await h.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', order.id)).failures), 5);
  assert.equal((await h.call(`/orders/${order.id}`, { token: h.customer.token })).ride.boardingLocked, true);
  assert.equal((await advance(h, who.driver.token, order.id, 'at_pickup', { boardingCode: code }, 409)).error, 'boarding_locked', 'the correct code cannot bypass the lock');
  assert.ok(await h.db.one("SELECT 1 FROM security_events WHERE order_id=? AND action='BOARDING_LOCKED'", order.id));
  assert.equal((await h.call(`/admin/orders/${order.id}/boarding-reset`, { token: who.driver.token, body: { reason: 'Synthetic support recovery' }, expect: 403 })).error, 'forbidden');
  if (await h.db.one('SELECT version FROM schema_migrations WHERE version=18')) {
    await h.db.run("UPDATE users SET staff_role='finance' WHERE id=?", h.admin.user.id);
    for (const action of ['boarding-reset', 'arrival/override'])
      assert.equal((await h.call(`/admin/orders/${order.id}/${action}`, { token: h.admin.token, body: { reason: 'Synthetic finance attempt' }, expect: 403 })).error, 'forbidden', `${action} needs support duty`);
    await h.db.run("UPDATE users SET staff_role='support' WHERE id=?", h.admin.user.id);
  }
  await h.call(`/admin/orders/${order.id}/boarding-reset`, { token: h.admin.token, body: { reason: 'Synthetic support verified the passenger' } });
  assert.equal(Number((await h.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', order.id)).failures), 0);
  assert.equal((await advance(h, who.driver.token, order.id, 'at_pickup', { boardingCode: code })).status, 'in_transit', 'an audited reset recovers boarding');
  assert.equal(await h.db.one('SELECT failures FROM proof_attempts WHERE order_id=?', order.id), undefined);
  const boardedEpoch = Number((await h.db.one('SELECT assignment_epoch FROM orders WHERE id=?', order.id)).assignment_epoch);
  assert.equal((await h.call(`/orders/${order.id}/ride/no-show`, { token: who.driver.token, body: { reason: 'absent', expectedAssignmentEpoch: boardedEpoch }, expect: 409 })).error, 'cannot_arrive');
  await advance(h, who.driver.token, order.id, 'in_transit', await tripCode(h, order.id));
  const missedOrder = await dispatchAssigned(h, who, await bookRide(h));
  const seenEpoch = Number((await h.db.one('SELECT assignment_epoch FROM orders WHERE id=?', missedOrder.id)).assignment_epoch);
  assert.equal((await h.call(`/orders/${missedOrder.id}/ride/grace-extension`, { token: h.customer.token, body: {}, expect: 400 })).error, 'invalid_input', 'the extension names the assignment the rider saw (Haiku M2)');
  assert.equal((await h.call(`/orders/${missedOrder.id}/ride/grace-extension`, { token: h.customer.token, body: { expectedAssignmentEpoch: seenEpoch }, expect: 409 })).error, 'ride_grace_not_running', 'no extension before the captain arrives');
  await h.call(`/orders/${missedOrder.id}/arrive`, { token: who.driver.token, body: {} });
  const noShow = (token, body, expect = 200) => h.call(`/orders/${missedOrder.id}/ride/no-show`, { token, body, expect });
  const epoch = Number((await h.db.one('SELECT assignment_epoch FROM orders WHERE id=?', missedOrder.id)).assignment_epoch);
  const missed = { reason: 'absent', expectedAssignmentEpoch: epoch };
  assert.equal((await noShow(who.driver.token, missed, 409)).error, 'ride_grace_active');
  // RIDE-06/A11Y-08: the rider adds 2 minutes once, during the grace; the captain's no-show waits for the new end.
  const extend = (token, expect = 200) => h.call(`/orders/${missedOrder.id}/ride/grace-extension`, { token, body: { expectedAssignmentEpoch: epoch }, expect });
  assert.equal((await extend(who.driver.token, 403)).error, 'forbidden');
  const before = await h.call(`/orders/${missedOrder.id}`, { token: h.customer.token });
  assert.equal(before.ride.graceExtended, false);
  assert.equal((await h.call(`/orders/${missedOrder.id}/ride/grace-extension`, { token: h.customer.token, body: { expectedAssignmentEpoch: epoch + 1 }, expect: 409 })).error,
    'assignment_changed', 'a tap from another assignment never extends this one (Sol R2-M2)');
  const extended = await h.call(`/orders/${missedOrder.id}/ride/grace-extension`, { token: h.customer.token, body: { expectedAssignmentEpoch: epoch } });
  assert.equal(extended.ride.graceExtended, true);
  assert.equal(extended.ride.graceUntil, before.ride.graceUntil + 120_000);
  assert.equal((await extend(h.customer.token)).ride.graceUntil, extended.ride.graceUntil, 'a repeated request is a replay, not a second extension');
  assert.equal(Number((await h.db.one("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='RIDE_GRACE_EXTENDED'", missedOrder.id)).n), 1);
  assert.equal((await h.call(`/orders/${missedOrder.id}`, { token: who.driver.token })).ride.graceUntil, extended.ride.graceUntil, 'the captain sees the new end time');
  await h.db.run('UPDATE ride_lifecycle SET arrived_at=? WHERE order_id=?', Date.now() - 302_000, missedOrder.id);
  assert.equal((await noShow(who.driver.token, missed, 409)).error, 'ride_grace_active', 'the extension holds the no-show past the base 5 minutes');
  await h.db.run('UPDATE ride_lifecycle SET arrived_at=? WHERE order_id=?', Date.now() - 422_000, missedOrder.id);
  assert.equal((await noShow(h.d2.token, missed, 404)).error, 'not_found');
  assert.equal((await noShow(who.driver.token, { ...missed, expectedAssignmentEpoch: epoch - 1 }, 409)).error, 'assignment_changed');
  assert.equal((await noShow(who.driver.token, missed)).ok, true);
  assert.equal((await noShow(who.driver.token, missed)).ok, true);
  const ended = await h.call(`/orders/${missedOrder.id}`, { token: h.customer.token });
  assert.equal(ended.status, 'cancelled');
  assert.equal(ended.cancelledBy, 'no_show', 'the rider learns why the ride ended');
  const replayed = await extend(h.customer.token);
  assert.equal(replayed.ride.graceExtended, true, 'the previously accepted extension can still be acknowledged after no-show');
  assert.equal(replayed.ride.graceUntil, ended.ride.graceUntil);
  assert.equal(replayed.ride.boardingCode, undefined, 'a replay after cancellation never reveals a boarding code');
  assert.equal(Number((await h.db.one("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='RIDE_GRACE_EXTENDED'", missedOrder.id)).n), 1);
  assert.equal((await h.db.one('SELECT commission FROM orders WHERE id=?', missedOrder.id)).commission, null);
  assert.equal(Number((await h.db.one("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='RIDE_NO_SHOW'", missedOrder.id)).n), 1);
  assert.ok(await h.db.one("SELECT 1 FROM domain_events WHERE order_id=? AND type='order.changed' AND payload->>'status'='cancelled'", missedOrder.id));
  console.log('WP11 ride-lifecycle: boarding lock, audited recovery, rider grace extension and fee-free no-show passed');
} finally { await h.close(); }

// --- Release clears custody of the challenge; a stale epoch cannot start ----
const k = await rideFixture('rideepoch');
try {
  await k.setupCoverage();
  const first = await addDriver(k, { latitude: 31.9, longitude: 35.19 });
  const second = await addDriver(k, { latitude: 31.9, longitude: 35.19 });
  const order = await dispatchAssigned(k, first, await bookRide(k), [first.vehicle, second.vehicle]);
  const epochBefore = Number((await k.db.one('SELECT assignment_epoch FROM orders WHERE id=?', order.id)).assignment_epoch);
  await k.call(`/orders/${order.id}/arrive`, { token: first.driver.token, body: {} });
  await k.call(`/orders/${order.id}/release`, { token: first.driver.token, body: {} });
  const released = await k.call(`/orders/${order.id}`, { token: k.customer.token });
  assert.equal(released.status, 'searching');
  assert.equal(released.ride, undefined, 'release leaves no arrival or boarding state behind');
  assert.equal(await k.db.one('SELECT order_id FROM ride_lifecycle WHERE order_id=?', order.id), undefined);
  const secondOffer = await myOffer(k, order.id, second.driver);
  assert.ok(secondOffer?.leaseNonce, 'release re-dispatches to the next driver, excluding the releaser');
  const reassigned = await acceptOffer(k, order.id, second.driver, secondOffer);
  assert.equal(reassigned.driverId, second.driver.user.id);
  const epochAfter = Number((await k.db.one('SELECT assignment_epoch FROM orders WHERE id=?', order.id)).assignment_epoch);
  assert.ok(epochAfter > epochBefore, 'reassignment advances the assignment epoch');
  assert.equal((await advance(k, first.driver.token, order.id, 'assigned', {}, 404)).error, 'not_found', 'the previous driver cannot move the reassigned ride');
  // 10 s old, not Date.now(): arrive rejects future fixes (a Windows clock step made an exactly-now fix "future" on k5); the window is 120 s.
  await k.db.run('UPDATE driver_latest_locations SET good_at=?,effective_at=? WHERE driver_id=?', Date.now() - 10_000, Date.now() - 10_000, second.driver.user.id);
  await k.call(`/orders/${order.id}/arrive`, { token: second.driver.token, body: { expectedAssignmentEpoch: epochAfter } });
  await advance(k, second.driver.token, order.id, 'assigned');
  const code = (await k.call(`/orders/${order.id}`, { token: k.customer.token })).ride.boardingCode;
  await k.db.run('UPDATE ride_lifecycle SET assignment_epoch=? WHERE order_id=?', epochBefore, order.id);
  assert.equal((await advance(k, second.driver.token, order.id, 'at_pickup', { boardingCode: code }, 409)).error, 'assignment_changed', 'a stale assignment epoch cannot start the ride');
  const reset = () => k.call(`/admin/orders/${order.id}/boarding-reset`, { token: k.admin.token, body: { reason: 'Synthetic support recovery' }, expect: 409 });
  assert.equal((await reset()).error, 'boarding_challenge_changed', 'support cannot unlock a code of an earlier assignment');
  assert.ok(!(await k.call(`/orders/${order.id}`, { token: k.customer.token })).ride, 'the rider never sees the arrival or code of an earlier captain');
  await k.db.run('UPDATE ride_lifecycle SET assignment_epoch=? WHERE order_id=?', epochAfter, order.id);
  assert.equal((await advance(k, second.driver.token, order.id, 'at_pickup', { boardingCode: code })).status, 'in_transit');
  assert.equal((await reset()).error, 'boarding_challenge_changed', 'a ride that started has no code to unlock');
  console.log('WP11 ride-lifecycle: release/reassignment custody and stale-epoch start rejection passed');
} finally { await k.close(); }

// --- Ticket #28: offer expiry -> next offer acceptance, third-party boarding PIN & account-mode isolation ---
const t28 = await rideFixture('ridet28');
try {
  await t28.setupCoverage();
  const near = await addDriver(t28, { latitude: 31.9, longitude: 35.19 });
  const backup = await addDriver(t28, { latitude: 31.905, longitude: 35.195 });
  const riderPhone = '0599800098';
  const order = await bookRide(t28, { pickupContact: riderPhone, riderConsent: true });
  await assessRide(t28, order, [near.vehicle, backup.vehicle]);
  await t28.call(`/orders/${order.id}/dispatch/retry`, { token: t28.customer.token, body: {} });
  const firstOffer = await myOffer(t28, order.id, near.driver);
  assert.ok(firstOffer?.id, 'first driver received an offer');

  // Expire the first offer (keeping issued_at < expires_at < now) and verify the first driver cannot accept it; processExpiries dispatches the next driver.
  const expireAt = Date.now() - 1000;
  await t28.db.run('UPDATE dispatch_offers SET issued_at=?, expires_at=? WHERE id=?::uuid', expireAt - 20_000, expireAt, firstOffer.id);
  assert.equal((await acceptOffer(t28, order.id, near.driver, firstOffer, {}, 409)).error, 'offer_expired');
  const httpFail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const dispatcher = new Dispatch(t28.db, new Eligibility(t28.db, httpFail), httpFail);
  await dispatcher.processExpiries(10, Date.now());
  assert.equal((await t28.db.one('SELECT state FROM dispatch_offers WHERE id=?::uuid', firstOffer.id)).state, 'expired');
  const secondOffer = await myOffer(t28, order.id, backup.driver);
  assert.ok(secondOffer?.id && secondOffer.id !== firstOffer.id, 'next eligible driver receives a new offer');

  const accepted = await acceptOffer(t28, order.id, backup.driver, secondOffer);
  assert.equal(accepted.status, 'assigned');
  assert.equal(accepted.driverId, backup.driver.user.id);
  assert.equal(accepted.pickupContact, riderPhone);
  assert.equal(accepted.ride.boardingCode, undefined, 'captain never sees third-party boarding PIN');

  const bookerView = await t28.call(`/orders/${order.id}?journeyProtocol=1`, { token: t28.customer.token });
  const pin = bookerView.ride.boardingCode;
  assert.match(pin, /^\d{4}$/, 'booker sees boarding PIN for ride booked for someone else');
  assert.equal(bookerView.journey.boarding.pin, pin);
  const adminView = await t28.call(`/orders/${order.id}?journeyProtocol=1`, { token: t28.admin.token });
  assert.equal(adminView.ride.boardingCode, undefined, 'admin never sees boarding PIN');
  assert.equal(adminView.journey.boarding.shouldShow, false);
  const unrelated = await t28.account('customer');
  await t28.call(`/orders/${order.id}`, { token: unrelated.token, expect: 404 });

  // Account-mode isolation on boarding PIN visibility.
  const row = await t28.db.one('SELECT * FROM orders WHERE id=?', order.id);
  const svc = new RideLifecycle(t28.db, httpFail);
  assert.equal((await svc.summary(order.id, { id: t28.customer.user.id, role: 'customer', accountMode: 'captain' }, row)).boardingCode, undefined, 'captain profile hides personal boarding PIN');
  assert.equal((await svc.boardingInfo(order.id, { id: t28.customer.user.id, role: 'customer', accountMode: 'captain' }, row)).shouldShow, false);
  assert.equal((await svc.summary(order.id, { id: t28.customer.user.id, role: 'driver', accountMode: 'personal' }, row)).boardingCode, pin, 'dual-role personal profile sees own boarding PIN');
  assert.equal((await svc.boardingInfo(order.id, { id: t28.customer.user.id, role: 'driver', accountMode: 'personal' }, row)).pin, pin);

  // Complete the trip and reconcile a single completed ride.
  await t28.call('/location', { token: backup.driver.token, body: { latitude: 31.9, longitude: 35.19, accuracy: 20 } });
  await t28.call(`/orders/${order.id}/arrive`, { token: backup.driver.token, body: {} });
  // Profile-specific grace-extension + replay: captain mode is forbidden; dual-role personal profile extends and keeps boarding PIN on both fresh and replayed replies.
  const epoch = Number(row.assignment_epoch);
  await assert.rejects(() => svc.extendGrace({ id: t28.customer.user.id, role: 'customer', status: 'active', accountMode: 'captain' }, order.id, { expectedAssignmentEpoch: epoch }), { status: 403, message: 'forbidden' });
  const personalGrace = await svc.extendGrace({ id: t28.customer.user.id, role: 'driver', status: 'active', accountMode: 'personal' }, order.id, { expectedAssignmentEpoch: epoch });
  assert.equal(personalGrace.ride.graceExtended, true);
  assert.equal(personalGrace.ride.boardingCode, pin, 'fresh grace-extension preserves accountMode and boarding PIN');
  const personalGraceReplay = await svc.extendGrace({ id: t28.customer.user.id, role: 'driver', status: 'active', accountMode: 'personal' }, order.id, { expectedAssignmentEpoch: epoch });
  assert.equal(personalGraceReplay.ride.graceExtended, true);
  assert.equal(personalGraceReplay.ride.boardingCode, pin, 'replayed grace-extension preserves accountMode and boarding PIN');
  await advance(t28, backup.driver.token, order.id, 'assigned');
  await advance(t28, backup.driver.token, order.id, 'at_pickup', { boardingCode: pin });
  assert.equal((await t28.call(`/orders/${order.id}`, { token: t28.customer.token })).ride.boardingCode, undefined, 'PIN hidden after boarding');
  const endCode = await tripCode(t28, order.id);
  const done = await advance(t28, backup.driver.token, order.id, 'in_transit', endCode);
  assert.equal(done.status, 'completed');
  assert.notEqual(done.commission, null);
  assert.ok(Number.isSafeInteger(done.completedAt));
  console.log('WP11 ride-lifecycle: ticket #28 offer expiry/next-offer, third-party PIN & account-mode isolation passed');
} finally { await t28.close(); }

// --- Legacy PG rides without the boarding gate keep the legacy flow ---------
const legacy = await fixture('ridelegacy');
try {
  await legacy.setupCoverage();
  await legacy.verify();
  const ride = await legacy.book({ service: 'ride', option: '1' });
  await legacy.assess(ride, { items: [], seats: 1 });
  const assigned = await legacy.call(`/jobs/${ride.id}/accept`, { token: legacy.d1.token, body: {} });
  assert.equal(assigned.status, 'assigned');
  assert.equal(assigned.ride, undefined, 'a legacy assignment gains no boarding state');
  assert.equal((await advance(legacy, legacy.d1.token, ride.id, 'assigned')).status, 'at_pickup');
  assert.equal((await advance(legacy, legacy.d1.token, ride.id, 'at_pickup')).status, 'in_transit', 'legacy rides start without arrival or boarding outside the gate');
  assert.equal((await advance(legacy, legacy.d1.token, ride.id, 'in_transit', await tripCode(legacy, ride.id))).status, 'completed');
  console.log('WP11 ride-lifecycle: legacy PG advance/release flow unchanged without the test gate passed');
  // A measured PG reassign is intentionally refused; exercise the same A→B→A HTTP API on
  // an ordinary (unmeasured) PG ride with two eligible legacy captains, as on SQLite.
  await checkRefusedArrival({db:legacy.db,call:legacy.call,customer:legacy.customer,captain:await legacy.account('driver'),book:()=>legacy.book({service:'ride',option:'1'})});
  await checkReturningCaptain({db:legacy.db,call:legacy.call,customer:legacy.customer,admin:legacy.admin,
    a:await legacy.account('driver'),b:await legacy.account('driver'),book:()=>legacy.book({service:'ride',option:'1'})});
  const secondVehicle = await legacy.post('/vehicles', { ...legacy.vehicleBody, plate:'SYN-CLOCK-SECOND' });
  await legacy.verify(legacy.d2,secondVehicle.id);
  await checkRideClock({db:legacy.db,call:legacy.call,base:legacy.a.base,secondBase:legacy.b.base,customer:legacy.customer,
    driver:legacy.d1,secondDriver:legacy.d2,admin:legacy.admin,
    prepareReassignment:id=>legacy.approach({id},{vehicleId:secondVehicle.id}),
    assigned:async()=>{
      const order=await legacy.book({service:'ride',option:'1'});
      await legacy.assess(order,{items:[],seats:1});
      return legacy.call('/jobs/'+order.id+'/accept',{token:legacy.d1.token,body:{}});
    }});
} finally { await legacy.close(); }


