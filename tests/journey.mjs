import { saveAdminSettings } from './support/admin-settings.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fixture } from './eligibility-support.mjs';
import { acceptOffer, addDriver, assessRide, bookRide, myOffer } from './dispatch-support.mjs';
import { RideLifecycle } from '../server/domain/ride-lifecycle.ts';
const f=await fixture('journey',{WIND_DISPATCH_TEST_ONLY:'1',WIND_BOARDING_TEST_ONLY:'1'});
try {
  await f.setupCoverage();
  const who=await addDriver(f,{latitude:31.9,longitude:35.19}), order=await bookRide(f);
  await assessRide(f,order,[who.vehicle]);
  await f.call(`/orders/${order.id}/dispatch/retry`,{token:f.customer.token,body:{}});
  const offer=await myOffer(f,order.id,who.driver);
  const offered=await f.call(`/orders/${order.id}?journeyProtocol=1`,{token:who.driver.token});
  assert.equal(offered.journey.offer.acceptWindowSeconds,(offer.expiresAt-offer.issuedAt)/1000);
  assert.equal(offered.journey.offer.eta.accuracy,offer.etaEstimated?'low':'unknown');
  assert.equal('leaseNonce' in offered.journey.offer,false);
  const jobs=await f.call('/jobs?page=1&capacityProtocol=1&journeyProtocol=1',{token:who.driver.token});
  assert.equal(jobs.jobs.find(card=>card.id===order.id).journey.offer.offerId,offer.offerId,'paginated cards consume the same negotiated journey contract');
  await acceptOffer(f,order.id,who.driver,offer);
  const get=token=>f.call(`/orders/${order.id}?journeyProtocol=1&recoveryProtocol=1`,{token});
  const customer=await get(f.customer.token), challenge=customer.journey.boarding;
  for (const journey of ['', '&journeyProtocol=1']) {
    const snapshot=await f.call(`/orders/${order.id}?protocol=1&recoveryProtocol=1${journey}`,{token:who.driver.token});
    assert.equal(snapshot.recovery.version,snapshot.protocol.version,'cursor and recovery use one PostgreSQL snapshot');
    assert.equal(snapshot.recovery.assignmentEpoch,snapshot.protocol.assignmentEpoch);
    assert.equal(snapshot.pickupNote,customer.pickupNote);
  }
  assert.equal(challenge.shouldShow,true); assert.match(challenge.pin,/^\d{4}$/);
  assert.ok(challenge.pinIssuedAt); assert.ok(challenge.pinRevision>0);
  assert.equal((await get(who.driver.token)).journey.boarding.pin,undefined);
  assert.equal((await get(f.admin.token)).journey.boarding.pin,undefined);
  assert.equal('journey' in await f.call(`/orders/${order.id}`,{token:f.customer.token}),false);
  await f.call(`/orders/${order.id}/arrive`,{token:who.driver.token,body:{}});
  const arrived=await get(f.customer.token);
  assert.equal(arrived.journey.waiting.waitingEndsAt,arrived.ride.graceUntil);
  const advance=(code,revision,expect=200)=>f.call(`/orders/${order.id}/advance?journeyProtocol=1`,{token:who.driver.token,expect,
    body:{requestId:randomUUID(),expectedStatus:'at_pickup',code,expectedPinRevision:revision}});
  await f.call(`/orders/${order.id}/advance`,{token:who.driver.token,body:{requestId:randomUUID(),expectedStatus:'assigned'}});
  await advance(challenge.pin==='0000'?'0001':'0000',challenge.pinRevision,400);
  const service=new RideLifecycle(f.db,(status,message)=>{throw Object.assign(new Error(message),{status});});
  await f.db.atomic({purpose:'synthetic_same_assignment'},()=>service.ensureAssignment(order.id,who.driver.user.id,'dispatch'));
  assert.equal((await f.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?',order.id)).failures,1);
  const reset={reason:'Synthetic verified operator rotation',rotate:true,expectedAssignmentEpoch:customer.recovery.assignmentEpoch,expectedPinRevision:challenge.pinRevision};
  await f.call(`/admin/orders/${order.id}/boarding-reset`,{token:f.admin.token,body:reset,expect:409});
  await f.call(`/admin/orders/${order.id}/boarding-reset?journeyProtocol=1`,{token:f.admin.token,body:reset});
  const rotated=(await get(f.customer.token)).journey.boarding;
  assert.notEqual(rotated.pin,challenge.pin); assert.equal(rotated.pinRevision,challenge.pinRevision+1);
  await advance(challenge.pin,challenge.pinRevision,409);
  assert.equal((await f.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?',order.id)).failures,0,'old challenge cannot spend new attempts');
  await f.call(`/orders/${order.id}/advance`,{token:who.driver.token,expect:409,body:{requestId:randomUUID(),expectedStatus:'at_pickup',code:challenge.pin}});
  assert.equal((await f.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?',order.id)).failures,0,'a legacy client without revisions cannot spend new attempts with the replaced code');
  const started=await advance(rotated.pin,rotated.pinRevision);
  assert.equal(started.status,'in_transit'); assert.equal(started.journey.boarding.isVerified,true);
  assert.equal(started.journey.boarding.pin,undefined); assert.equal(started.journey.waiting.state,'ended');
  await f.call(`/admin/orders/${order.id}/boarding-reset?journeyProtocol=1`,{token:f.admin.token,body:{...reset,expectedPinRevision:rotated.pinRevision},expect:409});
  const audit=await f.db.all("SELECT detail FROM security_events WHERE order_id=? AND action='BOARDING_RESET'",order.id);
  assert.ok(!JSON.stringify(audit).includes(rotated.pin));
  // Existing destination consent owns fare changes on PostgreSQL too.
  await saveAdminSettings(f.call, f.admin.token, {rideBase:50});
  const proposal=await f.call(`/orders/${order.id}/destination/quote`,{token:f.customer.token,body:{city:'hebron',note:'Synthetic accepted destination'}});
  await f.call(`/orders/${order.id}/destination/propose`,{token:f.customer.token,body:{id:proposal.id}});
  const decision={id:proposal.id,decision:'accept'};
  const changed=await f.call(`/orders/${order.id}/destination/decision?journeyProtocol=1`,{token:who.driver.token,body:decision});
  const fare=changed.journey.lastFareChange;
  assert.ok(fare); assert.equal(fare.changeId,proposal.id);
  await f.call(`/orders/${order.id}/destination/decision`,{token:who.driver.token,body:decision});
  const events=await f.db.all("SELECT * FROM domain_events WHERE order_id=? AND type='fare.changed'",order.id);
  assert.equal(events.length,1,'duplicate consent cannot append a second fare event');
  const oldFeed=await f.call(`/orders/${order.id}?protocol=1`,{token:f.customer.token});
  assert.equal(oldFeed.protocol.events.some(e=>e.type==='fare.changed'),false,'installed event family stays unchanged');
  const newFeed=await f.call(`/orders/${order.id}?protocol=1&journeyProtocol=1`,{token:f.customer.token});
  assert.equal(newFeed.protocol.events.filter(e=>e.type==='fare.changed').length,1);
  assert.equal(oldFeed.protocol.nextCursor,newFeed.protocol.nextCursor,'filtered events still advance the installed cursor');
  await f.db.one("SELECT append_domain_event(?, 'fare.changed', ?::jsonb) AS id",order.id,JSON.stringify({...events[0].payload,assignmentEpoch:Number(events[0].payload.assignmentEpoch)-1}));
  const fares=async token=>(await f.call(`/orders/${order.id}?protocol=1&journeyProtocol=1`,{token})).protocol.events.filter(e=>e.type==='fare.changed').length;
  assert.equal(await fares(f.customer.token),2);
  assert.equal(await fares(who.driver.token),1,'a driver sees fare changes from their own assignment only');
  // A decline never reads fare amounts, so a malformed legacy row (discount above price) cannot make it a 500.
  await f.db.run('UPDATE orders SET discount=price+1 WHERE id=?',order.id); // malformed before the proposal, as legacy rows are
  const second=await f.call(`/orders/${order.id}/destination/quote`,{token:f.customer.token,body:{city:'nablus',note:'Synthetic declined destination'}});
  await f.call(`/orders/${order.id}/destination/propose`,{token:f.customer.token,body:{id:second.id}});
  await f.call(`/orders/${order.id}/destination/decision`,{token:who.driver.token,body:{id:second.id,decision:'decline'}});
  // Accepting on that row still applies; it just has no typed fare record, so it cannot hide the last real one.
  const third=await f.call(`/orders/${order.id}/destination/quote`,{token:f.customer.token,body:{city:'jenin',note:'Synthetic legacy-row destination'}});
  await f.call(`/orders/${order.id}/destination/propose`,{token:f.customer.token,body:{id:third.id}});
  await f.call(`/orders/${order.id}/destination/decision`,{token:who.driver.token,body:{id:third.id,decision:'accept'}});
  assert.equal((await f.db.one('SELECT dropoff_city FROM orders WHERE id=?',order.id)).dropoff_city,'jenin');
  assert.equal((await get(f.customer.token)).journey.lastFareChange?.changeId,proposal.id,'the newest fare-changing accept is shown');
  await f.db.run(readFileSync(new URL('../server/db/postgres-boarding-metadata.sql',import.meta.url),'utf8'));
  assert.equal((await get(f.customer.token)).journey.boarding.pinRevision,rotated.pinRevision);
  await f.db.run('DELETE FROM schema_migrations WHERE version=29');
  assert.equal((await get(f.customer.token)).journey.boarding,undefined,'partial migration omits unsupported metadata');
  console.log('PG journey offer, PIN privacy/rotation/revision, verification, waiting and rolling migration passed');
} finally {await f.close();}
