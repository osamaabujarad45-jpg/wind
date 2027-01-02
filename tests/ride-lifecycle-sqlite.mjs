// Optional SQLite arrivals and free waits never turn on boarding or change city-only legacy trip completion.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { Persistence } from '../server/db/persistence.ts';
import { RideLifecycle } from '../server/domain/ride-lifecycle.ts';
import { checkRideClock, checkReturningCaptain } from './ride-lifecycle-clock.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';

const dir = await mkdtemp(join(tmpdir(), 'wp11-sqlite-')), path = join(dir, 'synthetic.sqlite');
const storage = { DB_PATH: path, WIND_BOARDING_TEST_ONLY: '1', WIND_DISPATCH_TEST_ONLY: '1' };
const api = await startApiProcess(storage);
let peer;
const db = new DatabaseSync(path);
const call = apiCaller(() => api.base);
const seed = (phone, role, vehicle = null) => {
  const salt = randomBytes(16).toString('hex');
  const id = Number(db.prepare('INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(phone, 'Synthetic WP11', `${salt}:${scryptSync('Synthetic-password', salt, 32).toString('hex')}`, role, 'active', vehicle, Date.now()).lastInsertRowid);
  return id;
};
const advance = (token, order, extra = {}, expect = 200) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra }, expect });
try {
  seed('0599800004', 'driver', 'car');
  seed('0599800001', 'customer'); const driverId = seed('0599800002', 'driver', 'car'); seed('0599800003', 'admin');
  const customer = await call('/auth/login', { body: { phone: '0599800001', password: 'Synthetic-password' } });
  const driver = await call('/auth/login', { body: { phone: '0599800002', password: 'Synthetic-password' } });
  const admin = await call('/auth/login', { body: { phone: '0599800003', password: 'Synthetic-password' } });
  const secondDriver = await call('/auth/login', { body: { phone: '0599800004', password: 'Synthetic-password' } });
  const book = (extra = {}) => call('/orders', { token: customer.token, body: { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false, contact: '0599800001', detail: '', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff', ...extra } });
  const order = await book();
  assert.equal(order.ride, undefined, 'an unassigned booking exposes no ride clock');

  assert.equal((await call(`/orders/${order.id}/arrive`, { token: driver.token, body: {}, expect: 409 })).error, 'cannot_arrive');
  assert.equal((await call(`/admin/orders/${order.id}/arrival/override`, { token: admin.token, body: { reason: 'Synthetic poor GPS at pickup' }, expect: 409 })).error, 'cannot_arrive');
  assert.equal((await call(`/admin/orders/${order.id}/boarding-reset`, { token: admin.token, body: { reason: 'Synthetic support recovery' }, expect: 409 })).error, 'ride_lifecycle_unavailable');

  // The legacy accept and advance flow is byte-for-byte the old behaviour.
  let current = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  assert.equal(current.status, 'assigned');
  assert.equal(current.driverId, driverId);
  assert.equal(current.ride, undefined);
  current = await advance(driver.token, current);
  assert.equal(current.status, 'at_pickup');
  current = await advance(driver.token, current);
  assert.equal(current.status, 'in_transit', 'SQLite rides start without arrival or boarding');
  // Owner, 23 Nov 2026: a ride ends with the rider's trip code, given after payment; a missing or wrong one is refused.
  assert.match(order.handoverCode, /^\d{4}$/);
  assert.equal((await advance(driver.token, current, {}, 400)).error, 'wrong_code');
  assert.equal((await advance(driver.token, current, { code: '0000' === order.handoverCode ? '1111' : '0000' }, 400)).error, 'wrong_code');
  current = await advance(driver.token, current, { code: order.handoverCode });
  assert.equal(current.status, 'completed');
  assert.equal(current.ride, undefined);
  // A cancelled ride owes nothing: the commission set at acceptance goes with it.
  const dropped = await call('/orders', { token: customer.token, body: { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false, contact: '0599800001', detail: '', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff' } });
  await call(`/jobs/${dropped.id}/accept`, { token: driver.token, body: {} });
  const commission = () => db.prepare('SELECT commission FROM orders WHERE id = ?').get(dropped.id).commission;
  assert.notEqual(commission(), null);
  assert.equal((await call(`/orders/${dropped.id}/cancel`, { token: customer.token, body: {} })).status, 'cancelled');
  assert.equal(commission(), null);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,3);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ride_boarding_attempts'").get(),undefined);
  assert.equal(db.prepare('PRAGMA table_info(ride_lifecycle)').all().some(c=>c.name.startsWith('boarding') || c.name.startsWith('pin_')),false);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const reader = new Persistence({ sqlite:db });
  const svc = new RideLifecycle(reader, (status,message)=>{throw Object.assign(new Error(message),{status});});
  const assigned = async () => {
    const ride = await book({ pickupPoint:{ latitude:31.9, longitude:35.19 },dropoffPoint:{ latitude:32.22,longitude:35.26 } });
    const accepted = await call('/jobs/'+ride.id+'/accept',{token:driver.token,body:{}});
    const row = await reader.one('SELECT * FROM orders WHERE id=?',ride.id);
    assert.equal(accepted.ride,undefined,'the captain keeps the ordinary arrived step');
    assert.deepEqual(await svc.summary(ride.id,admin.user,row),{arrivedAt:null,graceUntil:null,graceExtended:false,arrivalSource:null,boardingRequired:false,boardingLocked:false});
    assert.equal(await svc.boardingInfo(ride.id,customer.user,row),undefined,'even test activation cannot issue a SQLite boarding PIN');
    return accepted;
  };
  // This older client never consumes the additional ride object, even with a precise pickup pin.
  let older = await assigned();
  older = await advance(driver.token,older); older = await advance(driver.token,older);
  assert.equal(older.status,'in_transit');
  const owner = await call('/orders/'+older.id,{token:customer.token});
  assert.equal((await advance(driver.token,older,{code:owner.handoverCode})).status,'completed');
  console.log('ride-clock SQLite: unchanged city-only and pinned legacy clients, handover code, additive v3 schema and no boarding');
  // A second independent API connection reopens the same v3 database: additive DDL must be idempotent.
  peer = await startApiProcess(storage);
  await checkReturningCaptain({db:reader,call,customer,admin,a:driver,b:secondDriver,
    book:()=>book({pickupPoint:{latitude:31.9,longitude:35.19},dropoffPoint:{latitude:32.22,longitude:35.26}})});
  // The ordinary "arrived" step starts the clock when GPS agrees, on the first assignment and on a later one, and never stops the captain when it does not.
  const at = (actor,latitude,longitude=35.19) => reader.run(`INSERT INTO driver_locations(driver_id,lat,lng,updated_at,good_lat,good_lng,good_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(driver_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,updated_at=excluded.updated_at,good_lat=excluded.good_lat,good_lng=excluded.good_lng,good_at=excluded.good_at`,
  actor.user.id,latitude,longitude,Date.now(),latitude,longitude,Date.now());
  const flags = '?recoveryProtocol=1&capacityProtocol=1&journeyProtocol=1';
  const arrivedEvents = id => db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='RIDE_ARRIVED'").get(id).n;
  {
    const far = await assigned(); await at(driver,32.2);
    const stuck = await advance(driver.token,far);
    assert.deepEqual([stuck.status,stuck.ride,arrivedEvents(far.id)],['at_pickup',undefined,0],'GPS elsewhere: the step succeeds without a clock');
    assert.equal((await call('/orders/'+far.id,{token:admin.token})).ride.arrivedAt,null,'support can still record it by hand');
    const farEpoch = (await call('/orders/'+far.id+flags,{token:driver.token})).recovery.assignmentEpoch, start = expect => call('/orders/'+far.id+'/arrive',{token:driver.token,body:{expectedAssignmentEpoch:farEpoch},expect});
    assert.equal((await start(409)).error,'arrival_too_far','the captain is told what is missing');
    await at(driver,31.9); assert.equal((await start(200)).ride.arrivalSource,'gps','and starts the wait once at the pickup'); assert.equal(arrivedEvents(far.id),1);
    await call('/orders/'+far.id+'/cancel',{token:customer.token,body:{}});

    // A vague fix proves nothing (the step succeeds, no clock runs); a precise one from just before the assignment is an arrival.
    for (const [change,clock] of [['good_acc=3000',0],['good_at=(SELECT MAX(assigned_at) FROM orders)-1000',1]]) {
      const there = await assigned(); await at(driver,31.9); await reader.run(`UPDATE driver_locations SET ${change} WHERE driver_id=?`,driver.user.id);
      const reply = await advance(driver.token,there);
      assert.deepEqual([reply.status,!!reply.ride?.arrivedAt,arrivedEvents(there.id)],['at_pickup',!!clock,clock],change);
      await reader.run('DELETE FROM driver_locations'); await call('/orders/'+there.id+'/cancel',{token:customer.token,body:{}});
    }
    const ride = await assigned(); await at(driver,31.9);
    await call('/orders/'+ride.id+'/release',{token:driver.token,body:{}});
    await call('/jobs/'+ride.id+'/accept',{token:secondDriver.token,body:{}}); await at(secondDriver,31.9);
    // What the installed captain apps send: the assignment time they saw, and no epoch.
    const recovery = async (id,actor) => { const seen = await call('/orders/'+id+flags,{token:actor.token}), now = Date.now();
      return {expectedStatus:'assigned',recoveryProtocol:1,expectedAssignedAt:seen.assignedAt,expectedProofVersion:seen.proofVersion ?? null,attemptCreatedAt:now,attemptExpiresAt:now+60_000,
        ...(seen.recovery.version != null && {expectedVersion:seen.recovery.version})}; };
    const body = {...await recovery(ride.id,secondDriver),requestId:randomUUID()}, step = () => call('/orders/'+ride.id+'/advance',{token:secondDriver.token,body});
    const there = await step(); await step();
    assert.equal(there.status,'at_pickup'); assert.equal(there.ride.arrivalSource,'gps'); assert.equal(arrivedEvents(ride.id),1,'a resent step records one arrival');
    for (const actor of [customer,secondDriver]) {
      const detail = await call('/orders/'+ride.id+flags,{token:actor.token});
      assert.equal(detail.ride.graceUntil,detail.ride.arrivedAt+5*60_000); assert.equal(detail.journey.waiting.state,'waiting');
      assert.equal(detail.journey.waiting.waitingEndsAt,detail.ride.graceUntil); assert.equal(detail.journey.boarding,undefined);
      const listed = await call('/orders'+flags,{token:actor.token});
      assert.deepEqual((listed.orders ?? listed.items ?? listed).find(o=>o.id===ride.id).ride,detail.ride,'the list says the same');
      assert.ok(Number.isSafeInteger(detail.recovery.assignmentEpoch));
    }
    const epoch = (await call('/orders/'+ride.id+flags,{token:secondDriver.token})).recovery.assignmentEpoch;
    assert.ok(epoch > 1);
    db.prepare('UPDATE ride_lifecycle SET arrived_at=? WHERE order_id=?').run(Date.now()-6*60_000,ride.id);
    await call('/orders/'+ride.id+'/ride/no-show',{token:secondDriver.token,body:{reason:'absent',expectedAssignmentEpoch:epoch}});
    assert.equal((await call('/orders/'+ride.id,{token:customer.token})).status,'cancelled');
    // A step delayed from before a reassignment (A, B, A again) never starts the new assignment's wait.
    for (const late of ['plain','first epoch']) {
      const back = await assigned(); await at(driver,31.9);
      for (const [from,to] of [[driver,secondDriver],[secondDriver,driver]])
        await call('/admin/orders/'+back.id+'/assign',{token:admin.token,body:{driverId:to.user.id,expectedDriverId:from.user.id,expectedStatus:'assigned',reason:'Synthetic captain change before pickup'}});
      const reply = await call('/orders/'+back.id+'/advance',{token:driver.token,body:{expectedStatus:'assigned',requestId:randomUUID(),...(late==='first epoch' && {expectedAssignmentEpoch:1})}});
      assert.deepEqual([reply.status,arrivedEvents(back.id)],['at_pickup',0],late);
      await call('/orders/'+back.id+'/cancel',{token:customer.token,body:{}});
    }
    await reader.run('DELETE FROM driver_locations');
    console.log('ride-clock SQLite: the ordinary arrived step starts the wait when GPS agrees; detail, list and journey match; a reassigned captain can use it');
  }
  await checkRideClock({db:reader,call,base:api.base,secondBase:peer.base,customer,driver,secondDriver,admin,assigned});
  {
    // Ticket #28 (RIDE-01..15): third-party rider privacy, trip-code lockout, reset authority, no-code fallback,
    // single completed trip reconciliation, and nearby-car privacy.
    seed('0599800005', 'customer');
    const unrelated = await call('/auth/login', { body: { phone: '0599800005', password: 'Synthetic-password' } });
    const riderPhone = '0599800099';
    const thirdParty = await book({ pickupContact: riderPhone, riderConsent: true,
      pickupPoint: { latitude: 31.9, longitude: 35.19 }, dropoffPoint: { latitude: 32.22, longitude: 35.26 } });
    assert.equal(thirdParty.pickupContact, riderPhone);
    assert.match(thirdParty.handoverCode, /^\d{4}$/);
    await call(`/orders/${thirdParty.id}`, { token: unrelated.token, expect: 404 });
    const card = (await call('/jobs', { token: driver.token })).find(job => job.id === thirdParty.id);
    assert.ok(card, 'unassigned captain sees the open third-party ride card');
    assert.equal(card.pickupContact, null, 'unassigned captain never sees third-party rider phone');
    assert.ok(!JSON.stringify(card).includes(riderPhone));

    let trip = await call(`/jobs/${thirdParty.id}/accept`, { token: driver.token, body: {} });
    assert.equal(trip.pickupContact, riderPhone, 'assigned captain sees third-party rider phone in window');
    assert.equal(trip.handoverCode, null, 'assigned captain never receives the trip code');
    assert.equal(trip.ride, undefined, 'SQLite keeps no boarding secret');
    assert.equal((await call(`/orders/${thirdParty.id}`, { token: admin.token })).pickupContact, riderPhone);
    await call(`/orders/${thirdParty.id}`, { token: unrelated.token, expect: 404 });

    trip = await advance(driver.token, trip);
    trip = await advance(driver.token, trip);
    assert.equal(trip.status, 'in_transit');

    // Lock trip code after 5 wrong tries; fallback noCode must not bypass the lock.
    const badCode = thirdParty.handoverCode === '0000' ? '1111' : '0000';
    for (let i = 0; i < 5; i++)
      assert.equal((await advance(driver.token, trip, { code: badCode }, 400)).error, 'wrong_code');
    assert.equal((await call(`/orders/${thirdParty.id}`, { token: customer.token })).proofLocked, true);
    assert.equal((await advance(driver.token, trip, { noCode: true }, 409)).error, 'proof_locked');

    // Reset authority: driver and customer refused; short reason refused; support/admin succeeds.
    assert.equal((await call(`/admin/orders/${thirdParty.id}/proof-reset`, { token: driver.token, body: { reason: 'Attempted captain self reset' }, expect: 403 })).error, 'forbidden');
    assert.equal((await call(`/admin/orders/${thirdParty.id}/proof-reset`, { token: customer.token, body: { reason: 'Attempted customer self reset' }, expect: 403 })).error, 'forbidden');
    assert.equal((await call(`/admin/orders/${thirdParty.id}/proof-reset`, { token: admin.token, body: { reason: 'no' }, expect: 400 })).error, 'invalid_input');
    await call(`/admin/orders/${thirdParty.id}/proof-reset`, { token: admin.token, body: { reason: 'Verified rider on phone' } });

    // Audited no-code fallback completes once and reconciles a single trip.
    const noCodeReq = { expectedStatus: 'in_transit', requestId: randomUUID(), noCode: true };
    const finished = await call(`/orders/${thirdParty.id}/advance`, { token: driver.token, body: noCodeReq });
    assert.equal(finished.status, 'completed');
    assert.ok(Number.isSafeInteger(finished.completedAt));
    assert.notEqual(finished.commission, null);
    const replayedFinish = await call(`/orders/${thirdParty.id}/advance`, { token: driver.token, body: noCodeReq });
    assert.equal(replayedFinish.completedAt, finished.completedAt);
    assert.equal(replayedFinish.commission, finished.commission);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='RIDE_ENDED_WITHOUT_CODE'").get(thirdParty.id).n, 1);
    const stats = await call('/admin/stats', { token: admin.token });
    assert.ok(stats.ridesWithoutCode.some(entry => entry.orderId === thirdParty.id), 'no-code ride is surfaced on dashboard');
    assert.ok(stats.ridesWithoutCodeCount >= 1);

    // Nearby-car privacy: malformed coordinates rejected; rounded unnamed cars only; logout removes car immediately.
    assert.equal((await call('/drivers/nearby?service=ride&near=31.9,', { token: customer.token, expect: 400 })).error, 'invalid_location');
    assert.equal((await call('/drivers/nearby?service=ride&near=,35.19', { token: customer.token, expect: 400 })).error, 'invalid_location');
    const nearbySession = await call('/auth/login', { body: { phone: '0599800002', password: 'Synthetic-password' } });
    await call('/jobs?near=31.9012,35.1912', { token: nearbySession.token });
    const nearby = await call('/drivers/nearby?service=ride&near=31.9012,35.1912', { token: customer.token });
    assert.equal(nearby.count, 1);
    assert.deepEqual(Object.keys(nearby.cars[0]).sort(), ['latitude', 'longitude', 'vehicle']);
    // 0.002° grid rounds 31.9012, 35.1912 to 31.902, 35.192 (exact rounded spot, never precise coordinates).
    assert.equal(nearby.cars[0].latitude, 31.902);
    assert.equal(nearby.cars[0].longitude, 35.192);
    assert.notEqual(nearby.cars[0].latitude, 31.9012);
    assert.notEqual(nearby.cars[0].longitude, 35.1912);
    assert.ok(!JSON.stringify(nearby).includes('0599800002'));
    await call('/auth/logout', { token: nearbySession.token, body: {} });
    assert.equal((await call('/drivers/nearby?service=ride&near=31.9012,35.1912', { token: customer.token })).count, 0);
    console.log('ride-clock SQLite: ticket #28 third-party privacy, lockout/reset, no-code fallback, reconciliation and nearby privacy passed');
  }
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
} finally { await peer?.stop(); db.close(); await api.stop(); await rm(dir,{recursive:true,force:true}); }
