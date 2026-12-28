// One HTTP scenario for the boarding-off ride clock on both real database backends.
// The HTTP suites supply their own disposable database; only fixture GPS/clock setup uses SQL.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RideLifecycle, RIDE_GRACE_MS, RIDE_GRACE_EXTENSION_MS } from '../server/domain/ride-lifecycle.ts';

export async function checkRideClock({ db, call, base, secondBase = base, customer, driver, secondDriver, admin, assigned, prepareReassignment }) {
  const { one, run } = { one: db.one.bind(db), run: db.run.bind(db) };
  const svc = new RideLifecycle(db, (status, message) => { throw Object.assign(new Error(message), { status }); });
  const state = id => one('SELECT * FROM orders WHERE id=?', id);
  const read = async (id, user = customer) => svc.summary(id, user.user, await state(id));
  const post = (id, verb, user, body = {}, expect = 200) => call('/orders/'+id+'/'+verb, { token: user.token, body, expect });
  const raw = async (at, id, verb, user, body) => {
    const r = await fetch(at + '/orders/'+id+'/'+verb, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+user.token }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const count = async (id, action) => Number((await one('SELECT COUNT(*) AS n FROM security_events WHERE order_id=? AND action=?', id, action)).n);
  const cash = async () => Number((await one('SELECT COUNT(*) AS n FROM cash_entries')).n);
  const fix = async (user, lat = 31.9, lng = 35.19, at = Date.now()) => run(
    `INSERT INTO driver_locations(driver_id,lat,lng,updated_at,good_lat,good_lng,good_at) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(driver_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,updated_at=excluded.updated_at,
       good_lat=excluded.good_lat,good_lng=excluded.good_lng,good_at=excluded.good_at`,
    user.user.id,lat,lng,at,lat,lng,at);
  const age = (id, ms) => run('UPDATE ride_lifecycle SET arrived_at=? WHERE order_id=?', Date.now()-ms, id);
  const miss = epoch => ({ reason: 'absent', expectedAssignmentEpoch: epoch });
  const extension = epoch => ({ expectedAssignmentEpoch: epoch });
  const checkNoBoarding = row => {
    assert.equal(row.boardingRequired, false); assert.equal(row.boardingLocked, false);
    assert.equal(Object.hasOwn(row, 'boardingCode'), false);
  };

  const { id } = await assigned();
  const epoch = Number((await state(id)).assignment_epoch);
  const preCash = await cash();
  assert.equal((await post(id, 'ride/no-show', driver, miss(epoch), 409)).error, 'arrival_required');
  assert.equal((await post(id, 'ride/grace-extension', customer, extension(epoch), 409)).error, 'ride_grace_not_running');
  assert.equal((await post(id, 'arrive', customer, {}, 403)).error, 'forbidden');
  assert.equal((await post(id, 'arrive', secondDriver, {}, 409)).error, 'cannot_arrive');
  assert.equal((await post(id, 'arrive', driver, {latitude:31.9}, 400)).error, 'invalid_input');
  await run('DELETE FROM driver_locations WHERE driver_id=?', driver.user.id);
  assert.equal((await post(id, 'arrive', driver, {}, 409)).error, 'arrival_fix_missing');
  await fix(driver,31.9,35.19,Date.now()-125_000);
  assert.equal((await post(id, 'arrive', driver, {}, 409)).error, 'arrival_fix_stale');
  await fix(driver); await run('UPDATE driver_locations SET accuracy=3000,good_acc=3000 WHERE driver_id=?', driver.user.id);
  assert.equal((await post(id, 'arrive', driver, {}, 409)).error, 'arrival_fix_missing', 'a 3 km circle does not show a 300 m arrival');
  await run('UPDATE driver_locations SET accuracy=200,good_acc=200 WHERE driver_id=?', driver.user.id);
  await fix(driver,32.2,35.6);
  assert.equal((await post(id, 'arrive', driver, {}, 409)).error, 'arrival_too_far');
  assert.equal(await count(id, 'RIDE_ARRIVED'), 0); assert.equal((await read(id))?.arrivedAt ?? null, null);
  console.log('ride-clock 1: ownership, input and GPS gates');

  await fix(driver);
  const arrivals = await Promise.all([base, secondBase].map(at => raw(at, id, 'arrive', driver, {})));
  assert.deepEqual(arrivals.map(v=>v.status), [200,200]);
  const first = arrivals[0].data.ride; checkNoBoarding(first);
  assert.deepEqual(arrivals[1].data.ride, first);
  assert.equal(first.arrivalSource, 'gps'); assert.equal(first.graceExtended, false);
  assert.equal(first.graceUntil, first.arrivedAt+RIDE_GRACE_MS); assert.equal(await count(id, 'RIDE_ARRIVED'), 1);
  checkNoBoarding(await read(id)); assert.equal((await state(id)).status, 'assigned');
  assert.equal((await post(id, 'ride/no-show', driver, miss(epoch), 409)).error, 'ride_grace_active');
  console.log('ride-clock 2: concurrent arrivals produce one free clock and no boarding PIN');

  assert.equal((await post(id, 'ride/grace-extension', driver, extension(epoch), 403)).error, 'forbidden');
  assert.equal((await post(id, 'ride/grace-extension', customer, extension(epoch+1), 409)).error, 'assignment_changed');
  const extensions = await Promise.all([base, secondBase].map(at => raw(at, id, 'ride/grace-extension', customer, extension(epoch))));
  assert.deepEqual(extensions.map(v=>v.status), [200,200]); assert.deepEqual(extensions[0].data,extensions[1].data);
  assert.equal(extensions[0].data.ride.graceUntil, first.graceUntil+RIDE_GRACE_EXTENSION_MS);
  assert.equal((await read(id, driver)).graceExtended, true);
  assert.equal(await count(id, 'RIDE_GRACE_EXTENDED'), 1);
  await age(id, RIDE_GRACE_MS+1_000);
  assert.equal((await post(id, 'ride/no-show', driver, miss(epoch), 409)).error, 'ride_grace_active');
  console.log('ride-clock 3: concurrent rider resends extend once; the extension delays no-show');

  await age(id, RIDE_GRACE_MS+RIDE_GRACE_EXTENSION_MS+1_000);
  await post(id,'sos',customer,{kind:'other',note:'Synthetic pickup safety check'});
  assert.equal((await post(id,'ride/no-show',driver,miss(epoch),409)).error,'safety_hold');
  assert.equal((await post(id,'arrive',driver,{},409)).error,'safety_hold');
  assert.equal(await count(id,'RIDE_NO_SHOW'),0);
  const incident = await one("SELECT id FROM safety_incidents WHERE order_id=? AND status='open'",id);
  await call('/admin/incidents/'+incident.id+'/resolve',{token:admin.token,body:{resolution:'Synthetic pickup safety check cleared'}});
  console.log('ride-clock safety: no-show and arrival replays cannot override an open incident');
  const cashBefore = await cash();
  const ended = await Promise.all([base, secondBase].map(at => raw(at, id, 'ride/no-show', driver, miss(epoch))));
  assert.deepEqual(ended.map(v=>v.status), [200,200]); assert.deepEqual(ended[0].data, ended[1].data);
  assert.equal(await count(id,'RIDE_NO_SHOW'), 1); assert.equal((await state(id)).status,'cancelled');
  assert.equal((await state(id)).commission,null); assert.equal(await cash(), cashBefore); assert.equal(cashBefore, preCash);
  assert.equal((await post(id, 'ride/grace-extension', customer, extension(epoch))).ride.graceExtended,true);
  console.log('ride-clock 4: duplicate no-shows cancel once; no commission, cash entry or second extension');

  const next = (await assigned()).id, oldEpoch=Number((await state(next)).assignment_epoch);
  const reason = 'Synthetic GPS unavailable at pickup';
  const support = (body, expect = 200) => call('/admin/orders/'+next+'/arrival/override',{token:admin.token,body,expect});
  assert.equal(oldEpoch,1,'first assignment accepts the older reason-only support client');
  assert.equal((await support({reason,expectedAssignmentEpoch:oldEpoch+1},409)).error,'assignment_changed');
  const oldReply = await support({reason});
  assert.equal(oldReply.ride.arrivalSource,'operator_override');
  assert.deepEqual(await support({reason,expectedAssignmentEpoch:oldEpoch}),oldReply);
  await post(next,'ride/grace-extension',customer,extension(oldEpoch));
  await post(next,'release',driver);
  assert.equal(await one('SELECT order_id FROM ride_lifecycle WHERE order_id=?', next), undefined);
  await prepareReassignment?.(next);
  await call('/jobs/'+next+'/accept', {token:secondDriver.token,body:{}});
  const newEpoch=Number((await state(next)).assignment_epoch); assert.ok(newEpoch>oldEpoch);
  assert.equal((await read(next))?.arrivedAt ?? null,null);
  assert.equal((await post(next, 'ride/grace-extension', customer, extension(oldEpoch), 409)).error, 'assignment_changed');
  assert.equal((await post(next, 'ride/no-show', secondDriver, miss(oldEpoch), 409)).error, 'assignment_changed');
  assert.equal((await post(next, 'arrive', driver, {}, 409)).error, 'cannot_arrive');
  assert.equal((await support({reason,expectedAssignmentEpoch:String(newEpoch)},400)).error,'invalid_input');
  for (const stale of [{reason}, {reason,expectedAssignmentEpoch:oldEpoch}])
    assert.equal((await support(stale,409)).error,'assignment_changed');
  assert.equal((await read(next))?.arrivedAt ?? null,null,'a stale support retry cannot start the new captain’s wait');
  assert.equal((await post(next,'ride/no-show',secondDriver,miss(newEpoch),409)).error,'arrival_required');
  assert.equal(await count(next,'RIDE_ARRIVAL_OVERRIDE'),1);
  const currentOverride = {reason,expectedAssignmentEpoch:newEpoch};
  const override = await support(currentOverride);
  assert.equal(override.ride.arrivalSource,'operator_override'); assert.equal(override.ride.graceExtended,false); checkNoBoarding(override.ride);
  assert.deepEqual(await support(currentOverride),override);
  assert.equal((await support({reason,expectedAssignmentEpoch:oldEpoch},409)).error,'assignment_changed','never replay the successor’s response to the old request');
  assert.equal((await post(next,'arrive',secondDriver,{},409)).error,'assignment_changed');
  assert.deepEqual((await post(next,'arrive',secondDriver,{expectedAssignmentEpoch:newEpoch})).ride,override.ride);
  assert.equal(await count(next,'RIDE_ARRIVAL_OVERRIDE'),2,'one audited override per actual assignment');
  console.log('ride-clock 5: real release and reassignment; stale rider, driver and support replays fenced; valid current override audited exactly once');

  await post(next,'advance',secondDriver,{expectedStatus:'assigned',requestId:randomUUID()});
  await age(next,RIDE_GRACE_MS+1_000);
  assert.equal((await post(next, 'ride/grace-extension', customer, extension(newEpoch), 409)).error, 'ride_grace_not_running');
  const opponents = await Promise.all([
    raw(base,next,'ride/no-show',secondDriver,miss(newEpoch)),
    raw(secondBase,next,'advance',secondDriver,{expectedStatus:'at_pickup',requestId:randomUUID()}),
  ]);
  assert.deepEqual(opponents.map(v=>v.status).sort(),[200,409]);
  const final=await state(next);
  assert.equal(final.status, opponents[0].status===200 ? 'cancelled' : 'in_transit');
  assert.equal(await count(next,'RIDE_NO_SHOW'),final.status==='cancelled' ? 1 : 0);
  if (final.status==='cancelled') assert.equal(final.commission,null);
  console.log('ride-clock 6: boarding-off start vs expired no-show has exactly one custody outcome');

  // 7: a ride booked ahead. The wait starts at the later of the arrival and the booked time; the one extension adds 2 minutes to that.
  // Fixture times are set by SQL, in minutes from now. `margin` keeps a request on its side of the boundary while it travels.
  const minute = 60_000, margin = 30_000, G = RIDE_GRACE_MS, X = RIDE_GRACE_EXTENSION_MS;
  for (const [name, booked, arrived] of [
    ['early, long before', now => now + 20 * minute, now => now - 10 * minute],
    ['early, booked time just past', now => now - G + margin, now => now - 30 * minute],
    ['exactly on time', now => now - G + margin, now => now - G + margin],
    ['late', now => now - 30 * minute, now => now - G + margin],
    ['no booked time', () => null, now => now - G + margin],
  ]) {
    const ride = (await assigned()).id, current = Number((await state(ride)).assignment_epoch);
    await fix(driver); await post(ride, 'arrive', driver, { expectedAssignmentEpoch: current });
    const from = Date.now(), first = { at: booked(from), here: arrived(from) }, wait = Math.max(first.here, first.at ?? 0);
    const set = async start => { // moves both times together, so that the wait starts at `start`
      const moved = start - wait;
      await run('UPDATE orders SET scheduled_for=? WHERE id=?', first.at === null ? null : first.at + moved, ride);
      await run('UPDATE ride_lifecycle SET arrived_at=? WHERE order_id=?', first.here + moved, ride);
      return start;
    };
    let start = await set(wait);
    for (const who of [customer, driver]) { // both screens count down to the moment the server uses
      const seen = await call('/orders/' + ride + '?journeyProtocol=1', { token: who.token });
      assert.equal(seen.ride.graceUntil, start + G, name); assert.equal(seen.journey.waiting.waitingEndsAt, start + G, name);
      assert.equal(seen.journey.waiting.state, 'waiting', name);
    }
    assert.equal((await post(ride, 'ride/no-show', driver, miss(current), 409)).error, 'ride_grace_active', name);
    const more = await post(ride, 'ride/grace-extension', customer, extension(current));
    assert.equal(more.ride.graceUntil, start + G + X, name); assert.equal(more.ride.graceExtended, true, name);
    start = await set(Date.now() + margin - G - X); // just before the extended wait ends
    assert.equal((await read(ride)).graceUntil, start + G + X, name);
    assert.equal((await post(ride, 'ride/no-show', driver, miss(current), 409)).error, 'ride_grace_active', name);
    await run('UPDATE ride_lifecycle SET grace_extended_at=NULL WHERE order_id=?', ride);
    assert.equal((await post(ride, 'ride/grace-extension', customer, extension(current), 409)).error, 'ride_grace_not_running', `${name}: over without the extension`);
    await run('UPDATE ride_lifecycle SET grace_extended_at=? WHERE order_id=?', Date.now(), ride);
    await set(Date.now() - 1_000 - G - X); // just after it
    await post(ride, 'ride/no-show', driver, miss(current));
    assert.equal((await state(ride)).status, 'cancelled', name);
  }
  console.log('ride-clock 7: a ride booked ahead waits from the later of arrival and booked time, on both screens and in every refusal');
}


// An arrival refused for its location leaves nothing behind: the ride goes on exactly as if it had not been tried.
export async function checkRefusedArrival({db,call,customer,captain,book}) {
  const {id} = await book(), token = captain.token;
  await call('/jobs/'+id+'/accept',{token,body:{}});
  await call('/location',{token,body:{latitude:32.2,longitude:35.19,accuracy:15}});
  const expectedAssignmentEpoch = Number((await db.one('SELECT assignment_epoch FROM orders WHERE id=?',id)).assignment_epoch);
  assert.equal((await call('/orders/'+id+'/arrive',{token,body:{expectedAssignmentEpoch},expect:409})).error,'arrival_too_far');
  assert.equal(await db.one('SELECT order_id FROM ride_lifecycle WHERE order_id=?',id) ?? null,null);
  for (const [expectedStatus,next] of [['assigned','at_pickup'],['at_pickup','in_transit']])
    assert.equal((await call('/orders/'+id+'/advance',{token,body:{requestId:randomUUID(),expectedStatus}})).status,next);
  const code = (await call('/orders/'+id,{token:customer.token})).handoverCode;
  await call('/orders/'+id+'/advance',{token,body:{requestId:randomUUID(),expectedStatus:'in_transit',code}});
  console.log('ride-clock refused arrival: nothing written, the ride still goes on');
}

// A captain who gets the very same order back still needs a new, assignment-bound arrival.
export async function checkReturningCaptain({db,call,customer,admin,a,b,book}) {
  const {id} = await book();
  const epoch = async()=>Number((await db.one('SELECT assignment_epoch FROM orders WHERE id=?',id)).assignment_epoch);
  const arrivals = async()=>Number((await db.one("SELECT COUNT(*) AS n FROM security_events WHERE order_id=? AND action='RIDE_ARRIVED'",id)).n);
  const arrive=(actor,body,expect=200)=>call('/orders/'+id+'/arrive',{token:actor.token,body,expect});
  const fix=actor=>call('/location',{token:actor.token,body:{latitude:31.9,longitude:35.19,accuracy:15}});
  const reassign=(from,to)=>call('/admin/orders/'+id+'/assign',{token:admin.token,body:{
    driverId:to.user.id, expectedDriverId:from.user.id, expectedStatus:'assigned', reason:'Synthetic captain change before pickup',
  }});
  await call('/jobs/'+id+'/accept',{token:a.token,body:{}});
  const first=await epoch(); assert.equal(first,1); await fix(a);
  await arrive(a,{}); assert.equal(await arrivals(),1);
  await reassign(a,b); const middle=await epoch(); assert.ok(middle>first);
  await fix(b); assert.equal((await arrive(b,{},409)).error,'assignment_changed');
  await arrive(b,{expectedAssignmentEpoch:middle}); assert.equal(await arrivals(),2);
  await reassign(b,a); const current=await epoch(); assert.ok(current>middle); await fix(a);
  assert.equal((await arrive(a,{},409)).error,'assignment_changed');
  assert.equal((await arrive(a,{expectedAssignmentEpoch:first},409)).error,'assignment_changed');
  assert.equal((await arrive(a,{expectedAssignmentEpoch:String(current)},400)).error,'invalid_input');
  assert.equal(await arrivals(),2,'the old captain’s unfenced and stale retries create no new evidence even with fresh GPS');
  const noShow=await call('/orders/'+id+'/ride/no-show',{token:a.token,body:{reason:'absent',expectedAssignmentEpoch:current},expect:409});
  assert.equal(noShow.error,'arrival_required','a stale command must not start the new no-show clock');
  const reply=await arrive(a,{expectedAssignmentEpoch:current}); assert.equal(reply.ride.arrivalSource,'gps');
  assert.deepEqual(await arrive(a,{expectedAssignmentEpoch:current}),reply);
  assert.equal((await arrive(a,{expectedAssignmentEpoch:first},409)).error,'assignment_changed'); assert.equal(await arrivals(),3);
  await call('/orders/'+id+'/cancel',{token:customer.token,body:{}});
  console.log('ride-clock returning captain: real A→B→A assignments; no stale no-show clock; current GPS arrival replay counted once');
}
