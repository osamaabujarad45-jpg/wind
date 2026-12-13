import assert from 'node:assert/strict';
import { etaProjection, fareAmounts, acceptedFareChange, validFareChange, offerFailure } from '../server/domain/journey.ts';
import { readEta, readJourney } from '../src/wire-contracts.ts';
import { deadlineSeconds, noteResponseClock, noteServerDate } from '../src/api-clock.ts';
import { PARCEL_JOURNEY_TRANSITIONS, JOURNEY_COMMAND_CONTRACTS, canTransitionParcel, isTerminalJourneyStatus } from '../src/journey-contracts.ts';
const eta = etaProjection(120, 1000, 31000, 1001);
assert.deepEqual([eta.minSeconds,eta.maxSeconds,eta.accuracy], [120,300,'unknown']);
assert.equal(etaProjection(120,1000,31000,31000), undefined, 'exact validity boundary expires');
for (const raw of [-1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) assert.equal(etaProjection(raw,1000,31000,1001),undefined);
assert.equal(etaProjection(null,1000,31000,1001,'quote_band',[60,120]).rawSeconds,null);
assert.equal(etaProjection(10,1000,31000,1001,'heuristic',[20,30]),undefined);
assert.equal(readEta(eta),eta);
assert.throws(()=>readEta({...eta,validity:{...eta.validity,expiresAt:1}}));
noteResponseClock(eta,100,500);
assert.equal(deadlineSeconds(31000,eta,0,500),30);
assert.equal(deadlineSeconds(31000,eta,9999999999,30500),0);
assert.equal(deadlineSeconds(31000,eta,-9999999999,30500),0,'wall clock cannot extend an anchored deadline');
const jobClock = { serverTime: 1001 };
noteResponseClock({ jobs: [{ journey: jobClock }] },100,500);
assert.equal(deadlineSeconds(31000,jobClock,-9999999999,30500),0,'paginated cards retain monotonic validity too');
const serverNow = Date.UTC(2026, 10, 28, 12);
for (const skew of [-120_000, 120_000]) {
  const deviceNow = serverNow + skew;
  noteServerDate(new Date(serverNow).toUTCString(), deviceNow);
  assert.equal(deadlineSeconds(serverNow + 30_000, undefined, deviceNow), 30);
  assert.equal(deadlineSeconds(serverNow + 30_000, undefined, deviceNow + 30_000), 0);
}
noteServerDate(new Date(serverNow).toUTCString(), serverNow);
assert.deepEqual(fareAmounts(20,5),{grossMinor:2000,discountMinor:500,dueMinor:1500});
for(const args of [[1,2],[-1,0],[Infinity,0],[Number.MAX_SAFE_INTEGER,0]]) assert.throws(()=>fareAmounts(...args));
const change=acceptedFareChange('11111111-1111-4111-8111-111111111111',1000,fareAmounts(20,5),fareAmounts(20,10));
assert.equal(validFareChange(change),true,'discount-only change is a fare event');
assert.equal(acceptedFareChange(change.changeId,1000,change.before,change.before),undefined);
assert.equal(readJourney({schemaVersion:1,serverTime:1001,lastFareChange:change}).lastFareChange,change);
assert.throws(()=>readJourney({schemaVersion:1,serverTime:1001,boarding:{policy:'all_trips',reason:'provider_setting',required:true,locked:true,shouldShow:true,isVerified:false,pinIssuedAt:1000,pinRevision:1,pin:'1234'}}));
assert.equal(offerFailure('decline','not_found',404).recovery,'stop');
assert.equal(offerFailure('accept','offer_expired',409).recovery,'refresh');
assert.equal(offerFailure('accept','unauthorized',401).recovery,'sign_in');
assert.equal(offerFailure('accept','server_error',503).recovery,'reconcile');
// Q04: every published edge is actor-tested, and terminal parcel states cannot be reopened.
for (const [from, contract] of Object.entries(PARCEL_JOURNEY_TRANSITIONS)) {
  assert.deepEqual(contract.allowedNextStates, Object.keys(contract.actors));
  for (const to of contract.allowedNextStates) {
    for (const actor of contract.actors[to]) assert.equal(canTransitionParcel(from, to, actor), true, `${actor} may ${from}->${to}`);
    for (const actor of ['customer', 'driver', 'admin', 'system'])
      if (!contract.actors[to].includes(actor)) assert.equal(canTransitionParcel(from, to, actor), false, `${actor} may not ${from}->${to}`);
  }
  assert.equal(isTerminalJourneyStatus(from), contract.terminal);
  if (contract.terminal) for (const to of Object.keys(PARCEL_JOURNEY_TRANSITIONS))
    assert.equal(canTransitionParcel(from, to, 'system'), false, `${from} is terminal`);
}
assert.equal(canTransitionParcel('searching', 'assigned', 'customer'), true);
assert.equal(canTransitionParcel('searching', 'assigned', 'system'), false);
assert.equal(canTransitionParcel('searching', 'in_transit', 'customer'), false);
assert.equal(canTransitionParcel('assigned', 'cancelled', 'driver'), false);
assert.equal(canTransitionParcel('assigned', 'searching', 'admin'), true);
assert.equal(canTransitionParcel('at_pickup', 'assigned', 'admin'), true);
assert.equal(canTransitionParcel('at_pickup', 'searching', 'admin'), true);
assert.equal(canTransitionParcel('at_pickup', 'cancelled', 'driver'), true);
assert.equal(canTransitionParcel('in_transit', 'on_hold', 'admin'), true);
assert.equal(canTransitionParcel('in_transit', 'completed', 'customer'), false);
assert.equal(canTransitionParcel('on_hold', 'in_transit', 'driver'), false);
for (const [verb, contract] of Object.entries(JOURNEY_COMMAND_CONTRACTS)) {
  assert.equal(contract.conflictHttpCode, 409, `${verb} conflict contract`);
  assert.ok(['request_id', 'command_id', 'cas'].includes(contract.idempotency));
  assert.ok(['reconcile_authoritative_read', 'retry_with_key'].includes(contract.uncertainResponse));
}
assert.equal(JOURNEY_COMMAND_CONTRACTS.book.idempotency, 'request_id');
assert.equal(JOURNEY_COMMAND_CONTRACTS.accept.idempotency, 'cas');
assert.equal(JOURNEY_COMMAND_CONTRACTS.return_decide.uncertainResponse, 'reconcile_authoritative_read');
assert.equal(JOURNEY_COMMAND_CONTRACTS.return_complete.idempotency, 'request_id');
assert.deepEqual(JOURNEY_COMMAND_CONTRACTS.return_complete.actorRoles, ['driver']);
assert.equal(JOURNEY_COMMAND_CONTRACTS.admin_confirm_return.idempotency, 'cas');
assert.deepEqual(JOURNEY_COMMAND_CONTRACTS.admin_confirm_return.actorRoles, ['admin']);
console.log('Journey ETA validity, monotonic deadlines, safe money and per-verb failure projections passed');
