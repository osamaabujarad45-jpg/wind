// Standard builds have no background location. DriverWorkProvider then owns one foreground watcher per active order:
// it opens it, and closes it on every way out. The provider really runs here; only React and the native modules are stand-ins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('../src/driver-work.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const captain = id => ({ user: { id, role: 'driver', status: 'active' } });
const job = (id, driverId = 9) => ({ id, driverId, status: 'in_transit' });
const fix = { timestamp: 1, coords: { latitude: 32, longitude: 35, accuracy: 8, speed: 0 } };

async function mount(options = {}) {
  const h = {
    me: captain(9), orders: [job(1)], armed: true, state: 'starting', background: false, services: true,
    permissionGranted: true, apiPaths: [], presenceStops: 0, presenceSubscribers: [],
    watchers: [], starts: [], stops: 0, delivered: 0, osPrompts: 0, timers: new Map(), ...options,
  };
  const slots = [];
  let cursor = 0, effects = [], dirty = false, listeners = [], nextTimer = 0;
  const effect = (fn, deps) => { const i = cursor++, old = slots[i]; if (!old || !same(old.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); };
  const react = {
    createContext: () => ({ Provider: 'Provider' }), useContext: () => null,
    useRef: value => slots[cursor++] ??= { current: value },
    useState(value) {
      const slot = slots[cursor++] ??= (() => {
        const made = { value: typeof value === 'function' ? value() : value };
        made.set = next => { const v = typeof next === 'function' ? next(made.value) : next; if (!Object.is(v, made.value)) { made.value = v; dirty = true; } };
        return made;
      })();
      return [slot.value, slot.set];
    },
    useCallback(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, fn }; return slots[i].fn; },
    useMemo(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
    useEffect: effect, useLayoutEffect: effect,
  };
  const getPermission = async () => h.permissionGranted
    ? { granted: true, status: 'granted', canAskAgain: true, expires: 'never' }
    : { granted: false, status: 'denied', canAskAgain: false, expires: 'never' };
  const osPrompt = async () => { h.osPrompts++; return { granted: false }; };
  const modules = {
    react: { ...react, __esModule: true, default: react },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active', addEventListener: (_, fn) => { listeners.push(fn); return { remove() { listeners = listeners.filter(l => l !== fn); } }; } } },
    'expo-location': {
      Accuracy: { High: 4 }, useForegroundPermissions: () => [null, getPermission, getPermission],
      hasServicesEnabledAsync: async () => h.services, enableNetworkProviderAsync: async () => {},
      getBackgroundPermissionsAsync: osPrompt, requestBackgroundPermissionsAsync: osPrompt, getProviderStatusAsync: osPrompt,
      getCurrentPositionAsync: opts => h.getCurrentPositionAsync ? h.getCurrentPositionAsync(opts) : Promise.resolve(fix),
      watchPositionAsync(opts, onFix, onError) {
        const watcher = { opts, onFix, onError, removed: 0 };
        h.watchers.push(watcher);
        const subscription = { remove() { watcher.removed++; } };
        return h.holdWatch ? h.holdWatch.promise.then(() => subscription) : h.watchFails ? Promise.reject(new Error('no provider')) : Promise.resolve(subscription);
      },
    },
    './api': { api: async path => { h.apiPaths.push(path); return h.orders; }, ApiError: class extends Error {}, apiSessionRevision: () => 0, errorCode: () => 'server_error' },
    './model': { activeStatuses: ['assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning'] },
    './session': { useSession: () => ({ me: h.me, ready: true, signingOut: !!h.signingOut, locationCleanupRequired: false, language: 'ar' }) },
    './background-location': {
      activeGpsTestEnabled: false, backgroundLocationEnabled: () => h.background,
      deliverForegroundDriverFix: async () => { h.delivered++; },
      backgroundLocationDiagnostics: async () => ({}), backgroundLocationState: () => h.holdState ? h.holdState.promise : Promise.resolve(h.state),
      startBackgroundLocation: async (actor, orderId) => { h.starts.push([actor, orderId]); return h.armed; },
      stopBackgroundLocation: async () => { h.stops++; },
    },
    './location-delivery': { MIN_GAP: 1000, clockProblem: () => undefined, fixAge: () => 0, locationCadence: () => 5000, movingHeading: () => null },
    './api-clock': { serverNow: () => Date.now() },
    './driver-location-diagnostics': { driverLocationDiagnostics: () => ({}), sameDiagnostics: () => true },
    './driver-presence-runtime': {
      deliverPresenceFix: async () => { h.presenceDelivered = (h.presenceDelivered ?? 0) + 1; },
      startPresence: async () => { h.presenceSubscribers.forEach(cb => cb('online')); return true; },
      stopPresence: async () => { h.presenceStops++; h.presenceSubscribers.forEach(cb => cb('offline')); },
      subscribePresence: cb => {
        h.presenceSubscribers.push(cb);
        if (h.initialPresence) cb(h.initialPresence);
        return () => { h.presenceSubscribers = h.presenceSubscribers.filter(fn => fn !== cb); };
      },
      subscribePresenceError: () => () => {}, suspendPresence() {},
    },
    './background-permission': { requestBackgroundTracking: async () => { h.osPrompts++; return 'granted'; } },
    './presence-start-guard': { createPresenceStartGuard: () => ({ invalidate() {}, snapshot: () => 0, allows: () => false }) },
    './location-web-clock': { createLocationWebClock: () => ({}) },
    './location-permission-timeout': { boundedPermission: (fn, ms) => h.boundedPermission ? h.boundedPermission(fn, ms) : fn() },
    './keep-screen-on': { keepScreenOn: () => { h.screenHeld = (h.screenHeld ?? 0) + 1; return () => { h.screenHeld--; }; } },
    './driver-work-context': { DriverWorkContext: { Provider: 'DriverWorkProvider' }, useDriverWork: () => null },
  };
  const sandbox = {
    exports: {}, Promise, Date, Error,
    require: name => { assert.ok(name in modules, name); return modules[name]; },
    setInterval: (fn, ms) => { h.timers.set(++nextTimer, { fn, ms }); return nextTimer; }, clearInterval: id => h.timers.delete(id),
    setTimeout: () => 1, clearTimeout() {},
  };
  runInNewContext(source, sandbox);
  const render = () => { cursor = 0; effects = []; dirty = false; h.work = sandbox.exports.DriverWorkProvider({ children: null }).props.value; effects.forEach(fn => fn()); };
  // Render, let promises settle, and render again until nothing changes any more.
  h.settle = async () => {
    render();
    for (let turn = 0; turn < 50; turn++) {
      await new Promise(done => setImmediate(done));
      if (dirty) render(); else if (turn > 3) return;
    }
    assert.fail('the provider never settled');
  };
  h.appState = async state => { listeners.forEach(fn => fn(state)); await h.settle(); };
  h.tick = async ms => { for (const timer of [...h.timers.values()]) if (timer.ms === ms) timer.fn(); await h.settle(); };
  h.unmount = () => slots.forEach(slot => slot?.cleanup?.());
  h.live = () => h.watchers.filter(w => !w.removed).length;
  await h.settle();
  return h;
}

test('the screen stays on only while a job is being shared from the open app', async () => {
  const h = await mount({ state: 'sharing' });
  await h.tick(3_000);
  assert.equal(h.screenHeld, 1);
  await h.tick(3_000); await h.settle();
  assert.equal(h.screenHeld, 1, 're-renders do not stack holds');
  await h.appState('background');
  assert.equal(h.screenHeld, 0);
  await h.appState('active'); await h.tick(3_000);
  assert.equal(h.screenHeld, 1);
  h.unmount();
  assert.equal(h.screenHeld, 0);
  assert.ok(!(await mount({ orders: [], state: 'off' })).screenHeld, 'no job, no hold');
  assert.ok(!(await mount({ background: true, state: 'sharing' })).screenHeld, 'the captain build shares with the screen locked');
});

test('an active order opens exactly one foreground watcher, and re-renders do not add another', async () => {
  const h = await mount();
  assert.deepEqual(h.starts, [[9, 1]]);
  assert.equal(h.watchers.length, 1);
  assert.equal(h.watchers[0].opts.mayShowUserSettingsDialog, false, 'only a tap may raise a system dialog');
  await h.tick(10_000); await h.tick(3_000); await h.settle();
  assert.equal(h.watchers.length, 1);
  h.state = 'sharing';
  h.watchers[0].onFix(fix); await h.settle();
  assert.equal(h.delivered, 1);
  assert.equal(h.work.tracking, 'sharing');
});

const exits = {
  'the app leaves the foreground': h => h.appState('background'),
  'the order finishes': h => { h.orders = []; return h.tick(10_000); },
  'sign-out begins, while the account is still loaded': h => { h.signingOut = true; return h.settle(); },
  'the captain signs out': h => { h.me = null; return h.settle(); },
  'the captain switches to the personal profile': h => { h.me = { ...captain(9), accountProfile: { mode: 'personal' } }; return h.settle(); },
  'location services go off': async h => { h.services = false; h.orders = [job(1)]; await h.work.prepareTracking(); await h.settle(); },
  'the provider unmounts': h => h.unmount(),
};
for (const [name, leave] of Object.entries(exits)) test(`the watcher closes when ${name}`, async () => {
  const h = await mount(), stops = h.stops;
  await leave(h);
  assert.equal(h.watchers.length, 1);
  assert.equal(h.watchers[0].removed, 1);
  assert.ok(h.stops > stops, 'upload authority is withdrawn too');
  assert.equal(h.starts.length, 1, 'and nothing starts it again');
  h.watchers[0].onFix(fix);
  assert.equal(h.delivered, 0, 'a late fix is not sent');
  assert.equal([...h.timers.values()].filter(t => t.ms === 3_000).length, 0, 'the status poll stops');
});

test('coming back to the app opens a fresh watcher', async () => {
  const h = await mount();
  await h.appState('background'); await h.appState('active');
  assert.equal(h.watchers.length, 2);
  assert.equal(h.live(), 1);
});

test('a different order, or a different captain, replaces the watcher', async () => {
  const h = await mount();
  h.orders = [job(2)]; await h.tick(10_000);
  assert.deepEqual(h.starts.at(-1), [9, 2]);
  assert.equal(h.watchers.length, 2); assert.equal(h.live(), 1);
  h.me = captain(10); h.orders = [job(3, 10)]; await h.settle();
  assert.deepEqual(h.starts.at(-1), [10, 3]);
  assert.equal(h.watchers.length, 3); assert.equal(h.live(), 1);
});

test('a watcher that opens after the captain has left is closed at once', async () => {
  const h = await mount({ holdWatch: deferred() });
  assert.equal(h.watchers.length, 1);
  h.unmount();
  assert.equal(h.watchers[0].removed, 0, 'the platform has not handed it over yet');
  h.holdWatch.resolve(); await new Promise(done => setImmediate(done));
  assert.equal(h.watchers[0].removed, 1);
});

test('no authority means no watcher', async () => {
  const h = await mount({ armed: false });
  assert.equal(h.watchers.length, 0);
  assert.equal(h.work.tracking, 'off');
});

test('a refused or broken watcher reads off, withdraws authority, and a tap tries again', async () => {
  const h = await mount({ watchFails: true });
  assert.equal(h.work.tracking, 'off');
  assert.ok(h.stops > 0);
  h.watchFails = false;
  assert.equal(await h.work.prepareTracking(), true); await h.settle();
  assert.equal(h.watchers.length, 2);
  const stops = h.stops;
  h.holdState = deferred(); await h.tick(3_000); // a status read is under way when the provider is lost
  h.watchers[1].onError('provider lost'); await h.settle();
  assert.equal(h.watchers[1].removed, 1);
  assert.equal(h.stops, stops + 1);
  assert.equal(h.work.tracking, 'off');
  h.holdState.resolve('sharing'); await h.settle();
  assert.equal(h.work.tracking, 'off', 'the late answer does not turn it back on');
  h.unmount();
  assert.equal(h.watchers[1].removed, 1, 'closed once'); assert.equal(h.stops, stops + 1, 'withdrawn once');
});

test('a tap while sharing works leaves the healthy watcher alone', async () => {
  const h = await mount(), stops = h.stops;
  assert.equal(await h.work.prepareTracking(), true); await h.settle();
  assert.equal(h.watchers.length, 1); assert.equal(h.watchers[0].removed, 0); assert.equal(h.stops, stops);
});

// What a failed send and a refusal do to the authority itself is proved on the real module in background-registration.test.mjs.
test('the watcher lives while the authority does, and ends when a send finds it gone', async () => {
  const h = await mount();
  h.watchers[0].onFix(fix); await h.settle();
  assert.equal(h.live(), 1);
  h.state = 'off';
  h.watchers[0].onFix(fix); await h.settle();
  assert.equal(h.delivered, 2);
  assert.equal(h.watchers[0].removed, 1);
  assert.equal(h.work.tracking, 'off');
});

test('the standard build never asks for background permission', async () => {
  const h = await mount();
  assert.equal(await h.work.requestBackgroundTracking(), 'unavailable');
  assert.equal(h.osPrompts, 0);
});

test('a build with background location opens no foreground watcher', async () => {
  const h = await mount({ background: true });
  assert.deepEqual(h.starts, [[9, 1]]);
  assert.equal(h.watchers.length, 0);
});

test('CL-05: presence fallback getCurrentPositionAsync is bounded at 10s so a hanging GPS never locks refreshing forever', async () => {
  const timeouts = [];
  let calls = 0;
  let resolveSecond;
  const h = await mount({
    orders: [],
    initialPresence: 'online',
    boundedPermission: (fn, ms) => {
      timeouts.push(ms);
      const run = fn();
      if (calls === 1) return Promise.resolve(null); // simulates 10s timeout returning null
      return run;
    },
    getCurrentPositionAsync: () => {
      calls++;
      if (calls === 1) return new Promise(() => {}); // hangs indoors indefinitely
      return new Promise(resolve => { resolveSecond = () => resolve(fix); });
    },
  });
  await h.tick(15_000);
  assert.equal(calls, 1, 'first 15s tick calls getCurrentPositionAsync');
  assert.deepEqual(timeouts, [10_000], 'boundedPermission is invoked with 10_000 ms');
  assert.equal(h.presenceDelivered ?? 0, 0, 'timeout null result does not call publish');
  await h.tick(15_000);
  assert.equal(calls, 2, 'refreshing resets after timeout so subsequent ticks retry GPS');
  resolveSecond();
  await h.settle();
  assert.equal(h.presenceDelivered, 1, 'subsequent successful fix is delivered');
  h.unmount();
});

test('Ticket #24: DriverWorkProvider polls /orders?active=1 and drops ended/released jobs immediately to stop GPS', async () => {
  const h = await mount({ orders: [] });
  assert.deepEqual(h.apiPaths, ['/orders?active=1'], 'initial assignment poll requests active orders only');
  await h.tick(10_000);
  assert.deepEqual(h.apiPaths, ['/orders?active=1', '/orders?active=1'], '10s idle poll stays on /orders?active=1');
  assert.equal(h.watchers.length, 0, 'idle offline captain opens no GPS watcher');
  h.unmount();

  // Active -> completed / cancelled / returned via work.update drops the job and stops GPS immediately.
  for (const ended of [
    { ...job(1), status: 'completed' },
    { ...job(1), status: 'cancelled' },
    { ...job(1), status: 'returned' },
    { ...job(1), status: 'searching', driverId: null },
    { ...job(1), status: 'assigned', driverId: 99 },
  ]) {
    const active = await mount();
    const stopsBefore = active.stops;
    assert.equal(active.live(), 1);
    // Negative control: an unrelated order update does not drop the captain's active job.
    active.work.update({ id: 999, driverId: 99, status: 'assigned' });
    await active.settle();
    assert.equal(active.live(), 1, 'unrelated order leaves active watcher running');
    active.work.update(ended);
    await active.settle();
    assert.deepEqual(active.work.orders, [], `status=${ended.status} driverId=${ended.driverId} dropped immediately`);
    assert.equal(active.work.tracking, 'idle');
    assert.equal(active.live(), 0, 'active GPS watcher closes immediately');
    assert.ok(active.stops > stopsBefore, 'background authority withdrawn immediately');
    active.unmount();
  }
});

test('DRV-01: presence GPS stops on offline, background, and GPS-denied transitions', async () => {
  // Online -> Offline stops presence watch immediately.
  const online = await mount({ orders: [], initialPresence: 'online' });
  assert.equal(online.watchers.length, 1, 'online idle captain opens presence watcher');
  online.watchers[0].onFix(fix);
  assert.equal(online.presenceDelivered, 1);
  await online.work.disablePresence();
  await online.settle();
  assert.equal(online.work.presenceState, 'offline');
  assert.equal(online.live(), 0, 'going offline closes presence watcher');
  online.watchers[0].onFix(fix);
  assert.equal(online.presenceDelivered, 1, 'no fixes delivered after going offline');
  online.unmount();

  // Online -> Background calls stopPresence and closes presence watcher.
  const bg = await mount({ orders: [], initialPresence: 'online' });
  assert.equal(bg.live(), 1);
  await bg.appState('background');
  assert.ok(bg.presenceStops > 0, 'backgrounding stops presence session');
  assert.equal(bg.live(), 0, 'backgrounding closes presence watcher');
  bg.unmount();

  // GPS permission denied stops presence and opens zero watchers (idle or active).
  const deniedIdle = await mount({ orders: [], initialPresence: 'online', permissionGranted: false });
  assert.equal(deniedIdle.live(), 0, 'denied permission opens zero presence watchers');
  assert.equal(deniedIdle.work.presenceState, 'permission_denied');
  assert.ok(deniedIdle.presenceStops > 0);
  deniedIdle.unmount();

  const deniedActive = await mount({ orders: [job(1)], permissionGranted: false });
  assert.equal(deniedActive.live(), 0, 'denied permission opens zero active-job watchers');
  assert.equal(deniedActive.work.tracking, 'off');
  assert.ok(deniedActive.stops > 0);
  deniedActive.unmount();
});
