import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture } from './eligibility-support.mjs';
const f=await fixture('legacy');
const {db,call,d1,d2}=f;
try {
  await f.setupCoverage();
  // Installed acceptance with no enrollment/requirements remains explicit compatibility mode.
  const legacy=await f.book();await call(`/jobs/${legacy.id}/accept`,{token:d1.token,body:{}});
  for(const expectedStatus of ['assigned','at_pickup'])await call(`/orders/${legacy.id}/advance`,{token:d1.token,body:{requestId:randomUUID(),expectedStatus}});
  await call(`/orders/${legacy.id}/advance`,{token:d1.token,body:{requestId:randomUUID(),expectedStatus:'in_transit',code:'invalid'},expect:400});
  await db.run("UPDATE orders SET cash_payer='sender',collected_cents=1700 WHERE id=?",legacy.id); // the sender paid the captain at pickup
  const before=await db.one('SELECT * FROM orders WHERE id=?',legacy.id),proof=await db.one('SELECT * FROM proof_attempts WHERE order_id=?',legacy.id),cash=await db.all('SELECT * FROM cash_entries');
  await f.reviewDriver();await f.check('driver_license',{driverId:d1.user.id});
  for(const kind of ['vehicle_registration','vehicle_inspection'])await f.check(kind,{vehicleId:f.vehicle.id});
  assert.equal((await db.one('SELECT inspection_required FROM vehicles WHERE id=?',f.vehicle.id)).inspection_required,1,'document approval cannot fabricate unknown physical load');
  let d=await db.one('SELECT revision FROM driver_eligibility WHERE driver_id=?',d1.user.id);
  assert.equal((await call('/driver/eligibility/activate',{token:d1.token,body:{vehicleId:f.vehicle.id,expectedRevision:d.revision},expect:409})).error,'legacy_load_inspection_required');
  const candidate=await f.book();await f.assess(candidate);
  assert.equal((await call(`/jobs/${candidate.id}/accept`,{token:d1.token,body:{capacityProtocol:1,expectedRequirementsRevision:1},expect:409})).error,'measured_cohort_required');
  assert.deepEqual(await db.one('SELECT * FROM orders WHERE id=?',legacy.id),before,'enrollment failure preserves custody and all order fields');
  assert.deepEqual(await db.one('SELECT * FROM proof_attempts WHERE order_id=?',legacy.id),proof);assert.deepEqual(await db.all('SELECT * FROM cash_entries'),cash);
  // After acceptance only the inspection inserts a certificate, and only the one it measured: a direct writer cannot attach an
  // arbitrary reservation or stops to active custody (which would also block the real inspection on the primary key).
  const link=await db.one('SELECT revision FROM driver_eligibility WHERE driver_id=?',d1.user.id),veh=await db.one('SELECT revision FROM vehicles WHERE id=?',f.vehicle.id);
  const liveRun=await db.one('SELECT revision FROM vehicle_runs WHERE vehicle_id=?',f.vehicle.id),pol=await db.one('SELECT revision FROM eligibility_policy WHERE id=1');
  for(const kind of ['legacy_inspection','new_acceptance'])
    await assert.rejects(db.run(`INSERT INTO capacity_reservations(order_id,vehicle_id,driver_id,vehicle_revision,driver_revision,policy_revision,requirements_revision,run_revision,
      grams,cm3,pieces,seats,service,planned_end,created_at,evidence_kind) VALUES(?,?,?,?,?,?,1,?,1,1,1,0,?,?,0,?)`,
      legacy.id,f.vehicle.id,d1.user.id,veh.revision,link.revision,pol.revision,liveRun.revision,before.service,f.until,kind),
    {code:'23514',message:/active physical certificate is immutable/},`active custody gains no unmeasured ${kind} reservation`);
  await assert.rejects(db.run(`INSERT INTO capacity_stops(order_id,position,kind,not_before,not_after,service_seconds,grams_delta,cm3_delta,pieces_delta)
    VALUES(?,0,'pickup',0,1,0,1,1,1)`,legacy.id),{code:'23514',message:/active capacity stop is immutable/},'active custody gains no stop without its inspected reservation');
  assert.equal((await db.one('SELECT count(*) n FROM capacity_stops WHERE order_id=?',legacy.id)).n,0);
  // A measurement alone on active custody cannot commit: it could never be replaced, so the real inspection would stay blocked.
  await assert.rejects(db.run(`INSERT INTO order_requirements(order_id,grams,cm3,pieces,seats,items,equipment,rotation_policy,route,route_seconds,service_seconds,
      pickup_after,pickup_before,dropoff_before,reviewer_id,evidence_ref,reason,created_at)
    VALUES(?,1,1,1,0,'[{"count":1,"gramsEach":1,"lengthMm":1,"widthMm":1,"heightMm":1}]'::jsonb,'[]'::jsonb,'fixed_axes_no_stacking',
      ST_SetSRID(ST_GeomFromText('LINESTRING(35.19 31.9,35.26 32.22)'),4326),600,0,0,1,2,?,'synthetic:partial','Synthetic partial inspection',0)`,legacy.id,f.admin.user.id),
  {code:'23514',message:/commits only with its inspected reservation/},'a standalone measurement on active custody rolls back at commit');
  assert.ok(!(await db.one('SELECT order_id FROM order_requirements WHERE order_id=?',legacy.id)),'no measurement was left to block the inspection below');
  // Nor can it commit by ending the custody in the same transaction: a terminal order cannot keep a measurement it never inspected.
  const measurement=(gramsEach)=>`INSERT INTO order_requirements(order_id,grams,cm3,pieces,seats,items,equipment,rotation_policy,route,route_seconds,service_seconds,
      pickup_after,pickup_before,dropoff_before,reviewer_id,evidence_ref,reason,created_at)
    VALUES(${legacy.id},1,1,1,0,'[{"count":1,"gramsEach":${gramsEach},"lengthMm":1,"widthMm":1,"heightMm":1}]'::jsonb,'[]'::jsonb,'fixed_axes_no_stacking',
      ST_SetSRID(ST_GeomFromText('LINESTRING(35.19 31.9,35.26 32.22)'),4326),600,0,0,1,2,${f.admin.user.id},'synthetic:direct','Synthetic direct inspection',0);`;
  await assert.rejects(db.run(`DO $$ BEGIN ${measurement(1)} UPDATE orders SET status='completed',completed_at=1 WHERE id=${legacy.id}; END $$`),
    {code:'23514',message:/commits only with its inspected reservation/},'a standalone measurement cannot commit by terminalizing the custody');
  assert.equal((await db.one('SELECT status FROM orders WHERE id=?',legacy.id)).status,before.status);
  // A direct inspection records totals that are its items': an understated measurement and its matching reservation are refused, while the
  // same certificate with honest totals passes this guard and stops only at commit for want of its two stops.
  const directInspection=(gramsEach)=>db.run(`DO $$ BEGIN ${measurement(gramsEach)}
    INSERT INTO capacity_reservations(order_id,vehicle_id,driver_id,vehicle_revision,driver_revision,policy_revision,requirements_revision,run_revision,
      grams,cm3,pieces,seats,service,planned_end,created_at,evidence_kind)
    VALUES(${legacy.id},${f.vehicle.id},${d1.user.id},${veh.revision},${link.revision},${pol.revision},1,${liveRun.revision},1,1,1,0,'${before.service}',2,0,'legacy_inspection');
  END $$`);
  await assert.rejects(directInspection(5000),{code:'23514',message:/active physical certificate is immutable/},'an understated direct inspection is refused');
  await assert.rejects(directInspection(1),{code:'23514',message:/certificate and its stops diverged/},'the honest one reaches the commit-time stop check');
  assert.ok(!(await db.one('SELECT order_id FROM order_requirements WHERE order_id=?',legacy.id)),'neither left a measurement behind');
  // Inspect retained over-capacity custody in place. Never shrink/drop it to make a constraint pass.
  await f.assess(legacy,{items:[{count:1,gramsEach:11000,lengthMm:100,widthMm:100,heightMm:100}]});
  assert.equal((await db.one('SELECT grams,evidence_kind FROM capacity_reservations WHERE order_id=?',legacy.id)).grams,11000);
  assert.equal((await db.one('SELECT evidence_kind FROM capacity_reservations WHERE order_id=?',legacy.id)).evidence_kind,'legacy_inspection');
  await f.check('vehicle_inspection',{vehicleId:f.vehicle.id});await f.enroll();
  assert.equal((await call(`/jobs/${candidate.id}/accept`,{token:d1.token,body:{},expect:409})).error,'measured_capacity_exceeded','known retained overload blocks insertion');
  // The same physical overload is visible to the other driver, not just the original custodian.
  await f.verify(d2);
  assert.equal((await call(`/jobs/${candidate.id}/accept`,{token:d2.token,body:{},expect:409})).error,'measured_capacity_exceeded');
  assert.deepEqual(await db.one('SELECT * FROM orders WHERE id=?',legacy.id),before);
  assert.deepEqual(await db.one('SELECT * FROM proof_attempts WHERE order_id=?',legacy.id),proof);
  // Explicit expiry blocks new work without ending current proof/return authority.
  d=await db.one('SELECT revision FROM driver_eligibility WHERE driver_id=?',d1.user.id);
  await f.post(`/drivers/${d1.user.id}`,{vehicleId:f.vehicle.id,state:'expired',validUntil:f.now-1,expectedRevision:d.revision});
  assert.equal((await call(`/jobs/${candidate.id}/accept`,{token:d1.token,body:{},expect:409})).error,'driver_ineligible');
  const recover=async(action)=>f.post(`/orders/${legacy.id}/recovery`,{action,...(action==='confirm_return'&&{carrier:'support'}),expectedVersion:(await db.one('SELECT version FROM orders WHERE id=?',legacy.id)).version});
  await recover('return');await recover('confirm_return');
  const after=await db.one('SELECT * FROM orders WHERE id=?',legacy.id);
  assert.equal(after.id,before.id);assert.equal(after.driver_id,before.driver_id);assert.equal(after.status,'returned');assert.equal(after.handover_code,before.handover_code);assert.equal(Number(after.commission),0);assert.equal(after.price,before.price);assert.ok(after.completed_at);
  const tripPay = await db.all("SELECT driver_id, kind, amount_cents, status FROM cash_entries WHERE note=?", `DRV-17 trip pay order ${legacy.id}`);
  assert.deepEqual(tripPay,[{driver_id:before.driver_id,kind:'adjustment',amount_cents:-Math.round(Number(before.price)*100),status:'confirmed'}]);
  // The goods came back by support, but the captain still holds what the sender paid: he owes it, once.
  assert.deepEqual(await db.all("SELECT driver_id, kind, amount_cents, status FROM cash_entries WHERE note=?", `Sender fare held order ${legacy.id}`),
    [{driver_id:before.driver_id,kind:'adjustment',amount_cents:1700,status:'confirmed'}]);
  assert.deepEqual((await db.all("SELECT detail FROM security_events WHERE order_id=? AND action='RETURN_CASH'",legacy.id)).map(row=>JSON.parse(row.detail)),[{cents:1700,from:'office'}]);
  assert.equal((await db.one('SELECT count(*) n FROM cash_entries')).n,cash.length+2);
  assert.equal((await db.one('SELECT count(*) n FROM capacity_reservations WHERE order_id=?',legacy.id)).n,1);
  console.log('WP05 legacy: unknown load inspection gate, custody/proof/cash preserved, in-place measured overload, shared vehicle accounting, expiry and audited same-order return passed');
}finally{await f.close();}

