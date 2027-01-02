import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './eligibility-support.mjs';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';
import { Eligibility, openToDriver } from '../server/domain/eligibility.ts';
const eligibility=fx=>new Eligibility(fx.db,(status,message)=>{throw Object.assign(new Error(message),{status});});
const f=await fixture('eligibility');
const {db,call,d1,admin}=f;
try {
  await f.setupCoverage();await f.reviewDriver();
  const order=await f.book();await f.assess(order);
  const activate=()=>call('/driver/eligibility/activate',{token:d1.token,body:{vehicleId:f.vehicle.id,expectedRevision:999},expect:409});
  await activate();
  let d=await db.one('SELECT revision FROM driver_eligibility WHERE driver_id=?',d1.user.id);
  assert.equal((await call('/driver/eligibility/activate',{token:d1.token,body:{vehicleId:f.vehicle.id,expectedRevision:d.revision},expect:409})).error,'driver_document_invalid');
  await f.check('driver_license',{driverId:d1.user.id},{outcome:'invalid'});
  assert.equal((await call(`/jobs/${order.id}/accept`,{token:d1.token,body:{capacityProtocol:1,expectedRequirementsRevision:1},expect:409})).error,'measured_cohort_required');
  await f.check('driver_license',{driverId:d1.user.id},{validFrom:f.now-10000,validUntil:f.now-1});
  d=await db.one('SELECT revision FROM driver_eligibility WHERE driver_id=?',d1.user.id);
  assert.equal((await call('/driver/eligibility/activate',{token:d1.token,body:{vehicleId:f.vehicle.id,expectedRevision:d.revision},expect:409})).error,'driver_document_invalid');
  await f.verify();
  await call('/admin/eligibility/checks',{token:admin.token,body:{...f.evidence,driverId:d1.user.id,kind:'driver_license',outcome:'approved',validFrom:f.now,validUntil:f.until,method:'manual_in_person',issuer:'Synthetic',identityScan:'should never be accepted'},expect:400});
  const noLoad=await f.book();assert.equal((await call(`/jobs/${noLoad.id}/accept`,{token:d1.token,body:{},expect:409})).error,'measured_requirements_missing');
  // A newer failed review overrides an older approved license without touching custody.
  await f.check('driver_license',{driverId:d1.user.id},{outcome:'rejected'});
  assert.equal((await call(`/jobs/${order.id}/accept`,{token:d1.token,body:{},expect:409})).error,'driver_document_invalid');
  await f.check('driver_license',{driverId:d1.user.id});
  // Existing negotiated offer TTL remains ten minutes, while new measured evidence revisions fence acceptance.
  const freight=await f.book({service:'ride',option:'1',pricing:'smart'});await f.assess(freight,{items:[],seats:1});
  const price=(await db.one('SELECT price FROM orders WHERE id=?',freight.id)).price;
  await call(`/jobs/${freight.id}/offer`,{token:d1.token,body:{price}});
  const offer=await db.one('SELECT * FROM eligibility_offers WHERE order_id=?',freight.id);
  const edited=await call(`/admin/eligibility/vehicles/${f.vehicle.id}`,{token:admin.token,method:'PATCH',body:{...f.vehicleBody,...f.evidence,expectedRevision:f.vehicle.revision,seats:3}});
  for(const kind of ['vehicle_registration','vehicle_inspection'])await f.check(kind,{vehicleId:f.vehicle.id});
  await call(`/jobs/${freight.id}/offer`,{token:d1.token,body:{price:0},expect:400});
  assert.deepEqual(await db.one('SELECT * FROM eligibility_offers WHERE order_id=?',freight.id),offer,'invalid offer must not refresh a stale evidence snapshot');
  assert.equal((await call(`/orders/${freight.id}/offers/${d1.user.id}/accept`,{token:f.customer.token,body:{},expect:409})).error,'eligibility_changed');
  assert.equal(offer.vehicle_revision+1,edited.revision);
  await f.approach(freight);
  await call(`/jobs/${freight.id}/offer`,{token:d1.token,body:{price}});
  await db.run('UPDATE order_offers SET created_at=? WHERE order_id=?',Date.now()-9*60000,freight.id);
  assert.equal((await call(`/orders/${freight.id}/offers/${d1.user.id}/accept`,{token:f.customer.token,body:{}})).status,'assigned','ten-minute negotiated window preserved');
  // Read-only self view does not advertise SQLite implementation of measured eligibility.
  const dir=await mkdtemp(join(tmpdir(),'fastship-wp05-sqlite-')),sqlite=await startApiProcess({DB_PATH:join(dir,'legacy.sqlite')});
  try {
    const sc=apiCaller(()=>sqlite.base),sqliteDb=new DatabaseSync(join(dir,'legacy.sqlite')),salt=randomBytes(16).toString('hex');
    sqliteDb.prepare('INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES(?,?,?,?,?,?,?)').run('0598800101','Synthetic',`${salt}:${scryptSync('Synthetic-password',salt,32).toString('hex')}`,'driver','active','car',Date.now());sqliteDb.close();
    const driver=await sc('/auth/login',{body:{phone:'0598800101',password:'Synthetic-password'}});
    const view=await sc('/driver/eligibility',{token:driver.token});assert.equal(view.available,false);assert.equal(view.defaults.legacyCapacityMeasured,false);
    await sc('/driver/eligibility/activate',{token:driver.token,body:{vehicleId:1,expectedRevision:1},expect:409});
  }finally{await sqlite.stop();}
  console.log('WP05 eligibility: separate approval/documents, latest invalid/expired evidence, no scan ingestion, missing measurements, vehicle edit fences and legacy ten-minute offers, SQLite fail-closed passed');
} finally {await f.close();}

// P63.3: an enrolled captain whose licence lapses loses the open board and every new-work path, never the load already carried.
const g=await fixture('docexpiry');
try {
  await g.setupCoverage();await g.verify();
  const offeredBefore=await g.book({pricing:'smart'});await g.assess(offeredBefore);
  const offerCmd=randomUUID(),offeredVer=(await g.db.one('SELECT version FROM orders WHERE id=?',offeredBefore.id)).version;
  await g.call(`/jobs/${offeredBefore.id}/offer`,{token:g.d1.token,body:{price:offeredBefore.price,commandId:offerCmd,expectedVersion:offeredVer}});
  const carried=await g.book();await g.assess(carried);
  await g.call(`/jobs/${carried.id}/accept`,{token:g.d1.token,body:{}});
  const open=await g.book();await g.assess(open);
  for(const driver of [g.d1,g.d2]) await g.call('/push/native/register',{token:driver.token,body:{expoPushToken:`ExpoPushToken[synthetic-p63-${driver.user.id}]`,deviceId:randomUUID(),platform:'android',lang:'en'}});
  assert.ok((await g.call('/jobs',{token:g.d1.token})).some(job=>job.id===open.id),'current papers: the open job is listed');
  await g.call(`/orders/${open.id}/scope`,{token:g.d1.token});
  assert.equal(await eligibility(g).documentRefusal(g.d1.user.id),null);
  assert.equal(await eligibility(g).documentRefusal(g.d2.user.id),null,'a driver outside the measured cohort is never checked');
  await g.check('driver_license',{driverId:g.d1.user.id},{validFrom:g.now-10000,validUntil:g.now-1});
  assert.equal(await eligibility(g).documentRefusal(g.d1.user.id),'driver_document_invalid','the latest licence record has expired');
  assert.equal(await eligibility(g).documentExpired(g.d1.user.id),true);
  assert.deepEqual(await g.call('/jobs',{token:g.d1.token}),[],'no open work to browse');
  assert.deepEqual(await g.call('/jobs?page=1',{token:g.d1.token}),{version:1,jobs:[],nextCursor:null});
  await g.call(`/orders/${open.id}`,{token:g.d1.token,expect:404});
  await g.call(`/orders/${open.id}/live`,{token:g.d1.token,expect:404});
  await g.call(`/jobs/${offeredBefore.id}/offer`,{token:g.d1.token,body:{price:offeredBefore.price,commandId:offerCmd,expectedVersion:offeredVer},expect:404});
  const openVer=(await g.db.one('SELECT version FROM orders WHERE id=?',open.id)).version;
  assert.equal((await g.call(`/jobs/${open.id}/accept`,{token:g.d1.token,body:{commandId:randomUUID(),expectedVersion:openVer},expect:409})).error,'driver_document_invalid');
  const open2=await g.book();
  assert.equal((await g.db.one(`SELECT count(*) n FROM outbox o JOIN domain_events e ON e.id=o.event_id WHERE e.order_id=? AND o.destination LIKE ?`,open2.id,`expon:${g.d1.user.id}:%`)).n,0,'lapsed enrolled captain receives no job push');
  assert.equal((await g.db.one(`SELECT count(*) n FROM outbox o JOIN domain_events e ON e.id=o.event_id WHERE e.order_id=? AND o.destination LIKE ?`,open2.id,`expon:${g.d2.user.id}:%`)).n,1,'legacy captain still receives the job push');
  assert.equal((await g.call(`/orders/${carried.id}`,{token:g.d1.token})).id,carried.id,'the carried order stays readable');
  await g.call(`/orders/${open.id}/scope`,{token:g.d1.token,expect:404});
  assert.equal((await g.call(`/jobs/${open.id}/accept`,{token:g.d1.token,body:{},expect:409})).error,'driver_document_invalid');
  assert.equal((await g.call(`/jobs/${open.id}/offer`,{token:g.d1.token,body:{price:open.price},expect:409})).error,'driver_document_invalid');
  assert.equal((await g.call(`/admin/orders/${open.id}/assign`,{token:g.admin.token,body:{driverId:g.d1.user.id,reason:'Synthetic stuck search'},expect:409})).error,'driver_document_invalid');
  const listed=await g.call(`/admin/orders/${open.id}/assignable-drivers`,{token:g.admin.token});
  assert.deepEqual(listed.filter(d=>[g.d1.user.id,g.d2.user.id].includes(d.id)).map(d=>[d.id,d.eligible,d.reason]).sort((a,b)=>a[0]-b[0]),
    [[g.d1.user.id,false,'driver_document_invalid'],[g.d2.user.id,true,null]],'the lapsed captain is marked ineligible; the legacy driver is untouched');
  assert.equal((await g.db.one('SELECT status FROM orders WHERE id=?',open.id)).status,'searching');
  assert.equal((await g.db.one('SELECT count(*) n FROM eligibility_offers WHERE order_id=?',open.id)).n,0,'the refused offer wrote no evidence snapshot');
  // The carried parcel still reaches its recipient: advancing custody never asks about documents.
  for(const expectedStatus of ['assigned','at_pickup'])await g.call(`/orders/${carried.id}/advance`,{token:g.d1.token,body:{requestId:randomUUID(),expectedStatus}});
  assert.equal((await g.call(`/orders/${carried.id}/advance`,{token:g.d1.token,body:{requestId:randomUUID(),expectedStatus:'in_transit',code:carried.handoverCode}})).status,'completed');
  // Vehicle papers follow the same rules: a newer rejected inspection lapses them, a renewed licence alone does not restore the board.
  await g.check('driver_license',{driverId:g.d1.user.id});
  await g.check('vehicle_inspection',{vehicleId:g.vehicle.id},{outcome:'rejected'});
  assert.equal(await eligibility(g).documentRefusal(g.d1.user.id),'vehicle_document_invalid');
  assert.equal((await g.call(`/jobs/${open.id}/accept`,{token:g.d1.token,body:{},expect:409})).error,'vehicle_document_invalid');
  await g.check('vehicle_inspection',{vehicleId:g.vehicle.id});
  assert.equal(await eligibility(g).documentRefusal(g.d1.user.id),null);
  assert.equal((await g.call(`/orders/${open.id}`,{token:g.d1.token})).id,open.id,'renewed papers restore direct order reads');
  assert.ok((await g.call('/jobs',{token:g.d1.token})).some(job=>job.id===open.id),'renewed papers restore the board');
  // CON-02: openToDriver rejects oversized rides whose seat demand exceeds the vehicle's seat capacity.
  const prevEnabled = process.env.WIND_ENABLED_SERVICES;
  process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
  try {
    const motoActor = { id: g.d2.user.id, role: 'driver', status: 'active', vehicle: 'motorcycle' };
    assert.equal(await openToDriver(g.db, motoActor, { id: open.id, service: 'ride', option: '4', status: 'searching', pickup_city: 'ramallah', dropoff_city: 'ramallah' }), false, 'motorcycle cannot view 4-seat ride scope');
    assert.equal(await openToDriver(g.db, motoActor, { id: open.id, service: 'ride', option: '1', status: 'searching', pickup_city: 'ramallah', dropoff_city: 'ramallah' }), true, 'motorcycle can view 1-seat ride scope');
  } finally {
    if (prevEnabled === undefined) delete process.env.WIND_ENABLED_SERVICES;
    else process.env.WIND_ENABLED_SERVICES = prevEnabled;
  }
  console.log('P63.3 document expiry: enrolled captain loses board, scope, offer, accept and admin assign, keeps custody to completion; legacy driver untouched passed');
} finally {await g.close();}

