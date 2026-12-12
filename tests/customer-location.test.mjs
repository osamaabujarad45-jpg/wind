import assert from 'node:assert/strict';
import { browserPickupWatch, cachedPickup, findPickup, HERE_PICKUP_MS, pickupFromFix, pickupMemory, pickupPermission, pickupErrorKey, withPickupPermission } from '../src/customer-location.ts';

const now = Date.now();
const fix = (extra = {}) => ({ timestamp: now, coords: { latitude: 32.312773, longitude: 35.048039, accuracy: 52.4 }, ...extra });
assert.equal(pickupFromFix(fix(), now).city, 'tulkarm', 'a Tulkarm fix selects Tulkarm, independently of the previous pickup city');
assert.equal(pickupFromFix(fix({ timestamp: now - 31_000 }), now).error, 'inaccurate');
for (const accuracy of [null, -1, 101, NaN]) {
  assert.equal(pickupFromFix(fix({ coords: { ...fix().coords, accuracy } }), now).error, 'inaccurate');
}
assert.equal(pickupFromFix(fix({ coords: { latitude: 0, longitude: 0, accuracy: 5 } }), now).error, 'outside');

let stopped = 0;
const result = await findPickup(async receive => {
  receive(fix({ timestamp: now - 60_000 })); // an old first callback must not become the pickup
  receive(fix());
  return { remove() { stopped++; } };
});
assert.equal(result.city, 'tulkarm');
await new Promise(resolve => setImmediate(resolve));
assert.equal(stopped, 1, 'stop GPS even if a fix arrives before subscription registration resolves');

let finishRegistration;
await assert.rejects(findPickup(() => new Promise(resolve => { finishRegistration = resolve; }), undefined, 5), /timeout/);
finishRegistration({ remove() { stopped++; } });
await new Promise(resolve => setImmediate(resolve));
assert.equal(stopped, 2, 'a subscription arriving after timeout is immediately removed');

const abort = new AbortController();
const cancelled = findPickup(async () => ({ remove() { stopped++; } }), abort.signal);
await new Promise(resolve => setImmediate(resolve));
abort.abort();
await assert.rejects(cancelled, /cancelled/);
assert.equal(stopped, 3, 'leaving the screen cancels location collection');
await assert.rejects(findPickup(async (_receive, fail) => { fail('provider unavailable'); return { remove() { stopped++; } }; }), /^Error: unavailable$/); // native free-text reason
// Browser watch: high accuracy and no cached fix, provider errors reach the caller, cleanup clears the browser's own ID.
const cleared = [];
let browserFail;
const browser = { watchPosition(receive, fail, options) {
  assert.deepEqual(options, { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
  browserFail = fail; setImmediate(() => receive(fix())); return 41;
}, clearWatch(id) { cleared.push(id); } };
assert.equal((await findPickup(browserPickupWatch(browser))).city, 'tulkarm');
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(cleared, [41]);
const denied = findPickup(browserPickupWatch({ ...browser, watchPosition(_receive, fail) { browserFail = fail; return 42; } }));
await new Promise(resolve => setImmediate(resolve));
browserFail({ code: 1 });
await assert.rejects(denied, /permission/);
assert.deepEqual(cleared, [41, 42]);
await assert.rejects(findPickup(browserPickupWatch(undefined)), /unavailable/);
let grant, nativeStarts = 0;
const nativeWatch = async receive => { nativeStarts++; receive(fix()); return { remove() {} }; };
await assert.rejects(findPickup(withPickupPermission(() => new Promise(resolve => { grant = resolve; }), nativeWatch), undefined, 5), /timeout/);
grant({ granted: true });
await new Promise(resolve => setImmediate(resolve));
assert.equal(nativeStarts, 0, 'late permission cannot start GPS after the form timed out');
await assert.rejects(findPickup(withPickupPermission(async () => ({ granted: false }), nativeWatch)), /permission/);
assert.equal(nativeStarts, 0, 'denied permission cannot start GPS');
assert.equal((await findPickup(withPickupPermission(async () => ({ granted: true }), nativeWatch))).city, 'tulkarm');
assert.equal(nativeStarts, 1);
let permissionPrompts = 0;
const requestPermission = async () => { permissionPrompts++; return { granted: true }; };
const permissionSignal = new AbortController();
await assert.rejects(pickupPermission(async () => ({ granted: false, canAskAgain: true }), requestPermission, false, permissionSignal.signal), /prompt/);
assert.equal(permissionPrompts, 0, 'opening the map never prompts without the explicit location action');
assert.equal((await pickupPermission(async () => ({ granted: false, canAskAgain: true }), requestPermission, true, permissionSignal.signal)).granted, true);
assert.equal(permissionPrompts, 1, 'explicit action asks the operating system');
await pickupPermission(async () => ({ granted: true }), requestPermission, false, permissionSignal.signal);
assert.equal(permissionPrompts, 1, 'existing consent detects location without a repeated prompt');
await assert.rejects(pickupPermission(async () => ({ granted: false, canAskAgain: false }), requestPermission, true, permissionSignal.signal), /blocked/);
await assert.rejects(findPickup(withPickupPermission(async () => ({ granted: false, canAskAgain: false }), nativeWatch)), /blocked/);
assert.equal(permissionPrompts, 1, 'permanent denial requires a user-chosen Settings action');
let finishPermissionRead;
const slowPermission = findPickup(withPickupPermission(signal => pickupPermission(() => new Promise(resolve => { finishPermissionRead = resolve; }), requestPermission, true, signal), nativeWatch), undefined, 5);
await assert.rejects(slowPermission, /timeout/);
finishPermissionRead({ granted: false, canAskAgain: true });
await new Promise(resolve => setImmediate(resolve));
assert.equal(permissionPrompts, 1, 'permission read completing after timeout cannot show a late system prompt');
for (const [reason, key] of [['prompt', 'locationPurpose'], ['permission', 'locationPermissionDenied'], ['blocked', 'locationPermissionBlocked'], ['disabled', 'locationServicesDisabled'], ['timeout', 'locationTimeout'], ['inaccurate', 'locationInaccurate']]) {
  assert.equal(pickupErrorKey(new Error(reason)), key);
}
const cacheSignal = new AbortController();
assert.deepEqual(await cachedPickup(async () => fix(), cacheSignal.signal), { latitude: 32.312773, longitude: 35.048039 });
assert.equal(await cachedPickup(async () => fix({ timestamp: Date.now() - 31_000 }), cacheSignal.signal), null);
assert.equal(await cachedPickup(async () => fix({ coords: { ...fix().coords, accuracy: 101 } }), cacheSignal.signal), null);
assert.equal(await cachedPickup(async () => { throw new Error('permission'); }, cacheSignal.signal), null);
let lateCache;
assert.equal(await cachedPickup(() => new Promise(resolve => { lateCache = resolve; }), cacheSignal.signal, 5), null);
lateCache(fix()); // Late native completion cannot change the already chosen fallback.
const closedPicker = new AbortController();
const cancelledCache = cachedPickup(() => new Promise(() => {}), closedPicker.signal);
closedPicker.abort();
assert.equal(await cancelledCache, null);
// No persistent GPS data or account fallback. Use the provider capture timestamp, not promise resolution.
const memory = pickupMemory();
const fixedTime = now + HERE_PICKUP_MS;
const realNow = Date.now;
try {
  Date.now = () => fixedTime;
  const current = pickupFromFix(fix({ timestamp: fixedTime - 3000 }), fixedTime);
  assert.equal(current.capturedAt, fixedTime - 3000);
  memory.remember(7, current);
  const preview = memory.read(7);
  assert.equal(preview.accuracy, 52.4);
  preview.point.latitude = 0;
  assert.equal(memory.read(7).point.latitude, current.point.latitude, 'callers cannot change the cached fix');
  memory.remember(7, { ...current, capturedAt: current.capturedAt - 1000, accuracy: 99 });
  assert.equal(memory.read(7).accuracy, 52.4, 'late older fix cannot replace the current sample');
  assert.equal(memory.read(8), null, 'another account never sees the hint');
  assert.equal(memory.read(7), null, 'cross-account read retires the old hint');
  for (const capturedAt of [fixedTime - HERE_PICKUP_MS, fixedTime + 1, Infinity, NaN]) {
    memory.remember(7, { ...current, capturedAt });
    assert.equal(memory.read(7), null);
  }
  memory.remember(null, current);
  assert.equal(memory.read(null), null, 'anonymous mode cannot store or read a hint');
  memory.remember(7, current);
  Date.now = () => current.capturedAt + HERE_PICKUP_MS;
  assert.equal(memory.read(7), null, 'old hint expires even if a suspended app delayed its timer');
  Date.now = () => fixedTime;
  memory.remember(7, current);
  Date.now = () => current.capturedAt - 1;
  assert.equal(memory.read(7), null, 'clock rollback does not extend hint life');
} finally {
  Date.now = realNow;
  memory.clear();
}

console.log('Customer pickup location: Tulkarm selection, freshness, accuracy, bounds, timeout and cancellation passed');
