// A paid Google approach is an overlay on the free route: it shows only while its own ETA is valid, and the free route
// carries the line and minutes otherwise. Runs the real useRoad with its real renderer, clock and ETA rules; React, useApi,
// useMapMode and native modules are replaced. Whether a request really repeats is api-focus.test.mjs's job.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';
const require = createRequire(import.meta.url);
const realNow = Date.now, realMonotonic = performance.now;

function harness(mode) {
  const world = { now: 1_800_000_000_000, monotonic: 1_000_000, app: 'active', seen: [], reloads: [], answer: () => undefined };
  Date.now = () => world.now;
  performance.now = () => world.monotonic;
  const slots = [], pending = [], appListeners = new Set(), intervals = new Set();
  let cursor = 0, dirty = false;
  const react = {
    useState(value) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { const value = typeof next === 'function' ? next(slots[i].value) : next;
        if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; } }]; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index])))
        pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  // Like the real hook, the same answer keeps its identity between renders.
  const held = new Map(), reloaders = new Map();
  const stable = (path, answer) => {
    const key = JSON.stringify(answer ?? null), old = held.get(path);
    if (old?.key === key) return old.answer;
    held.set(path, { key, answer });
    return answer;
  };
  const reloader = path => {
    let fn = reloaders.get(path);
    if (!fn) { fn = async () => { world.reloads.push(path); }; reloaders.set(path, fn); }
    return fn;
  };
  const useApi = (path, pollMs, options) => {
    if (path) world.seen.push({ path, pollMs, options });
    return { ...(path ? stable(path, world.answer(path)) : {}), reload: reloader(path) };
  };
  const modules = {
    react,
    'react/jsx-runtime': {},
    'react-native': { Platform: { OS: 'android' }, View: 'View',
      AppState: { get currentState() { return world.app; }, addEventListener: (_event, fn) => { appListeners.add(fn); return { remove: () => appListeners.delete(fn) }; } } },
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: { googleMaps: { android: true } } } } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './api': { useApi },
    './map-mode': { useMapMode: () => [mode] },
    './ui': {},
    ...themeModules('./'),
  };
  const compiled = ts.transpileModule(readFileSync(new URL('../src/road.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'setInterval', 'clearInterval', compiled)(
    name => modules[name] ?? require(`../src/${name.slice(2)}.ts`), module, module.exports,
    fn => { intervals.add(fn); return fn; }, fn => intervals.delete(fn));
  const render = (order, language) => {
    for (let pass = 0; pass < 25; pass++) {
      cursor = 0; dirty = false;
      const mark = world.seen.length;
      const result = module.exports.useRoad(order, language);
      if (dirty) world.seen.length = mark; // React throws away a pass that set state, so nothing it asked for is requested
      const effects = pending.splice(0);
      if (!dirty) for (const effect of effects) effect();
      if (!dirty) return result;
    }
    throw new Error('useRoad never settled');
  };
  const advance = ms => { world.now += ms; world.monotonic += ms; for (const fn of intervals) fn(); };
  const setApp = state => { world.app = state; for (const fn of appListeners) fn(state); };
  return { world, render, advance, setApp };
}

const pickup = { latitude: 31.9, longitude: 35.2 }, dropoff = { latitude: 32.2, longitude: 35.26 };
const freeEnd = [35.2001, 31.9001], paidEnd = [35.2002, 31.9002];
const start = { latitude: 31.85, longitude: 35.15 };
const eta = (seconds, issuedAt) => ({ schemaVersion: 1, rawSeconds: seconds, minSeconds: seconds, maxSeconds: seconds, basis: 'heuristic', accuracy: 'unknown',
  serverTime: issuedAt, validity: { issuedAt, expiresAt: issuedAt + 30_000, expiresInSeconds: 30 } });
const free = (seconds, issuedAt, extra = {}) => ({ data: { km: 9, minutes: 5, line: [[35.15, 31.85], [35.17, 31.87], freeEnd], provider: 'osrm', eta: eta(seconds, issuedAt), ...extra } });
const paid = (seconds, issuedAt) => ({ data: { km: 8, minutes: 3, line: [[35.15, 31.85], [35.18, 31.88], paidEnd],
  provider: { provider: 'google-routes', upstream: true }, eta: eta(seconds, issuedAt) } });
const order = (world, position = start, extra = {}) => ({ id: 7, status: 'assigned', driverId: 3, assignedAt: 1, pickupPoint: pickup, dropoffPoint: dropoff,
  pickupCity: 'ramallah', dropoffCity: 'nablus', driverLocation: { ...position, heading: 0, updatedAt: world.now }, ...extra });
const paidPaths = world => [...new Set(world.seen.map(item => item.path).filter(path => path.includes('/route/google')))];
const shows = (result, end) => result.approach?.at(-1)?.[0] === end[0] && result.approach?.at(-1)?.[1] === end[1];
const minutes = seconds => [Math.ceil(seconds / 60), Math.ceil(seconds / 60)];

try {
  {
    const { world, render, advance } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : free(600, issued);
    assert.ok(shows(render(order(world), 'ar'), paidEnd));
    advance(5_000);
    const arrived = render(order(world, start, { status: 'at_pickup' }), 'ar');
    assert.ok(shows(arrived, paidEnd), 'arriving at the same stop preserves the unexpired paid line');
    assert.equal(paidPaths(world).length, 1);
  }
  {
    const { world, render } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('heading=') ? free(600, issued) : undefined;
    assert.equal(render(order(world)).onRoute, true, 'the driver is on the current road');
    const away = render(order(world, { ...start, latitude: start.latitude + 0.002 }));
    assert.ok(away.approach, 'the earlier line still exists during rerouting');
    assert.equal(away.onRoute, false, 'a wrong turn exits focus');
    assert.equal(render(order(world, start, { sharedRun: true })).onRoute, false);
  }
  {
    const { world, render } = harness('baseline');
    const position = { latitude: 31.9038, longitude: 35.2034 };
    const line = [[35.20342, 31.90379], [35.20329, 31.90352], [35.2544, 32.2211]];
    world.answer = path => path.includes('heading=') ? free(600, world.now, { line }) : undefined;
    assert.equal(render(order(world, position), null).onRoute, true);
    assert.ok(world.seen.some(({ path }) => path.includes('from=31.90380,35.20340') && path.includes('heading=') && !path.includes('steps=')),
      'the rider requests the same precise road origin as the captain');
    assert.equal(render(order(world, position), 'ar').onRoute, true);
    const away = render(order(world, { ...position, longitude: 35.2044 }), null);
    assert.equal(away.onRoute, false, 'no focus away from the returned road');
    assert.notDeepEqual(away.approach[0], [35.2044, 31.9038], 'do not draw a connector to a raw GPS fix');
  }
  // Google map: the paid line is an overlay on the free baseline.
  {
    const { world, render, advance, setApp } = harness('google');
    // Answers are per path: the real useApi hides the previous path's data the moment the path changes.
    const paidAnswers = new Map(), answerPaid = answer => paidAnswers.set(paidPaths(world).at(-1), answer);
    let freeIssued = world.now;
    world.answer = path => path.includes('/route/google') ? paidAnswers.get(path) : path.includes('heading=') ? free(600, freeIssued) : undefined;
    let road = render(order(world));
    assert.ok(shows(road, freeEnd), 'while the paid answer is on its way the free route shows');
    assert.deepEqual(road.eta, minutes(600), 'and so do its minutes');
    assert.equal(paidPaths(world).length, 1, 'the first approach for a stop buys one route');
    assert.match(paidPaths(world)[0], /trigger=preview&shown=1/);
    assert.ok(world.seen.filter(item => item.path.includes('/route/google')).every(item => item.options?.refetchOnFocus === false), 'a paid route never refetches on focus');
    assert.ok(world.seen.filter(item => item.path.includes('/route/google')).every(item => !item.pollMs), 'a paid route is never polled');

    answerPaid(paid(180, world.now));
    road = render(order(world));
    assert.ok(shows(road, paidEnd), 'the paid line shows once it arrives');
    assert.deepEqual(road.eta, minutes(180), 'with its own minutes');

    advance(29_000); freeIssued = world.now;
    road = render(order(world));
    assert.ok(shows(road, paidEnd), 'the paid line still shows while its ETA is valid');
    assert.deepEqual(road.eta, minutes(180));

    // The owner-visible gap: a stationary driver used to lose the line and minutes here until a 250 m move.
    advance(2_000); freeIssued = world.now;
    road = render(order(world));
    assert.ok(shows(road, freeEnd), 'once the paid ETA lapses the free line takes over');
    assert.deepEqual(road.eta, minutes(600), 'and its minutes');

    for (let i = 0; i < 20; i++) { advance(30_000); freeIssued = world.now; road = render(order(world)); }
    assert.ok(shows(road, freeEnd), 'a driver waiting ten minutes keeps a line');
    assert.deepEqual(road.eta, minutes(600), 'and minutes');
    assert.equal(paidPaths(world).length, 1, 'waiting never buys another route');
    assert.ok(!world.reloads.some(path => path?.includes('/route/google')), 'and never reloads the paid one');

    road = render(order(world, { latitude: 31.8508, longitude: 35.15 }));
    assert.equal(paidPaths(world).length, 1, 'a move under 250 m buys nothing');
    const moved = { latitude: 31.853, longitude: 35.15 };
    road = render(order(world, moved));
    assert.equal(paidPaths(world).length, 2, 'a significant move buys one new route');
    assert.match(paidPaths(world)[1], /trigger=movement&foreground=1&metres=\d{3}/);
    assert.ok(shows(road, freeEnd), 'the old paid line does not follow the driver while the new one is on its way');

    // A failed paid call leaves the free route showing, with no error hiding it. useApi keeps the last data on a failure.
    answerPaid({ ...paid(180, world.now), error: 'maps_unavailable' });
    road = render(order(world, moved));
    assert.ok(shows(road, freeEnd), 'a failed paid route falls back to the free line');
    assert.deepEqual(road.eta, minutes(600), 'and its minutes');
    assert.equal(paidPaths(world).length, 2, 'and does not retry the paid call');

    // Backgrounded: the paid path is gone, and coming back asks for the same route.
    const before = paidPaths(world).length;
    world.seen.length = 0;
    setApp('background');
    road = render(order(world, moved));
    assert.equal(paidPaths(world).length, 0, 'nothing paid is asked for in the background');
    setApp('active');
    render(order(world, moved));
    assert.equal(new Set(paidPaths(world)).size, 1, 'coming back names one route');
    assert.ok(before >= 1);
  }
  // A background fix is not a billed baseline: resume measures the latest fix from the last shown route.
  {
    const { world, render, setApp } = harness('google');
    render(order(world, start));
    setApp('background');
    render(order(world, { ...start, latitude: start.latitude + 0.003 }));
    render(order(world, { ...start, latitude: start.latitude + 0.004 }));
    assert.equal(paidPaths(world).length, 1, 'background movement cannot request a paid route');
    setApp('active');
    render(order(world, { ...start, latitude: start.latitude + 0.004 }));
    const url = new URL(paidPaths(world).at(-1), 'https://wind.example');
    assert.equal(url.searchParams.get('from'), '31.85400,35.15000', 'resume uses the latest location');
    assert.equal(url.searchParams.get('metres'), '442', 'movement starts at the last foreground request');
  }
  {
    const { world, render, setApp } = harness('google');
    render(order(world, start));
    setApp('background');
    render(order(world, { ...start, latitude: start.latitude + 0.003 }));
    const returned = { ...start, latitude: start.latitude + 0.0005 };
    render(order(world, returned));
    setApp('active'); render(order(world, returned));
    assert.equal(paidPaths(world).length, 1, 'a background excursion which returns near the paid baseline buys no route');
  }
  // A lapsed free ETA reloads the free route, on a Google map too, and never the paid one.
  {
    const { world, render, advance } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('heading=') ? free(600, issued) : undefined;
    render(order(world));
    advance(31_000);
    const road = render(order(world));
    assert.equal(road.eta, null, 'an expired free ETA is not shown');
    assert.ok(world.reloads.length >= 1, 'it refreshes itself');
    assert.ok(world.reloads.every(path => !path.includes('/route/google')), 'only the free route reloads');
    // If the server returned the same cached snapshot right at expiry, retry boundedly until a fresh route arrives.
    const beforeRetries = world.reloads.length;
    for (let i = 0; i < 6; i++) { advance(1_500); render(order(world)); }
    assert.equal(world.reloads.length, beforeRetries + 3, 'bounded retry caps at 3 extra reloads while expired');
    const fresh = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('heading=') ? free(600, fresh) : undefined;
    const recovered = render(order(world));
    assert.deepEqual(recovered.eta, minutes(600), 'fresh route restores ETA after bounded retry');
    const afterRecovery = world.reloads.length;
    advance(1_500); render(order(world));
    assert.equal(world.reloads.length, afterRecovery, 'retry timer clears once the route recovers');
  }
  // Old fixes hide everything, paid or free.
  {
    const { world, render, advance } = harness('google');
    const issued = world.now, moving = order(world);
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('heading=') ? free(600, issued) : undefined;
    assert.ok(shows(render(moving), paidEnd));
    advance(31_000);
    const road = render(moving);
    assert.equal(road.approach, null, 'a driver with no recent fix has no approach line');
    assert.equal(road.eta, null, 'and no minutes');
  }
  // A paid answer with no ETA has no expiry, so it never shows as current.
  {
    const { world, render } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? { data: { ...paid(180, issued).data, eta: undefined } } : path.includes('heading=') ? free(600, issued) : undefined;
    const road = render(order(world));
    assert.ok(shows(road, freeEnd), 'a paid answer without an ETA falls back to the free line');
    assert.deepEqual(road.eta, minutes(600), 'and its minutes');
  }
  // Approach-leg checkpoint notices read the free route, so they do not vanish while a paid line is valid.
  {
    const { world, render } = harness('google');
    const issued = world.now, closed = [{ latitude: 32.1, longitude: 35.2 }];
    world.answer = path => path.includes('/route/google') ? paid(180, issued)
      : path.includes('heading=') ? free(600, issued, { through: ['Huwwara'], avoids: ['Zaatara'], closed }) : undefined;
    const road = render(order(world));
    assert.ok(shows(road, paidEnd), 'the paid line draws');
    assert.deepEqual(road.through, ['Huwwara'], 'and the crossing notice stays');
    assert.deepEqual(road.avoids, ['Zaatara'], 'with the detour notice');
    assert.deepEqual(road.closed, closed, 'and the closed marker');
  }
  // Navigating on a Google map, leaving the free line reroutes the free route and buys nothing.
  {
    const { world, render, advance } = harness('google');
    let issued = world.now;
    const paidIssued = () => issued;
    world.answer = path => path.includes('/route/google') ? paid(180, paidIssued()) : path.includes('steps=1') ? free(600, issued, { steps: [{ distance: 100 }] }) : undefined;
    const stepPaths = () => new Set(world.seen.map(item => item.path).filter(path => path.includes('steps=1')));
    let road = render(order(world), 'en');
    assert.equal(stepPaths().size, 1);
    assert.equal(paidPaths(world).length, 1, 'the stop buys its one preview');
    assert.ok(shows(road, paidEnd), 'its line draws');
    const off = { latitude: 31.8495, longitude: 35.1508 }; // about 90 m away and off the line
    advance(10_000); issued = world.now;
    render(order(world, off), 'en');
    assert.equal(stepPaths().size, 1, 'not before 30 s, so an unmapped track cannot spend the budget');
    advance(21_000); issued = world.now;
    road = render(order(world, off), 'en');
    assert.equal(stepPaths().size, 2, 'then the free route follows the driver');
    assert.equal(paidPaths(world).length, 1, 'and the paid route is not touched');
    assert.ok(!paidPaths(world).at(-1).includes('metres='), 'nor rebuilt from the small move');
    assert.ok(shows(road, freeEnd), 'the line follows the free route the turn banner now reads, though the paid ETA is still valid');
    assert.deepEqual(road.eta, minutes(600), 'and so do the minutes');
    // A later significant move buys a new route, and it shows again.
    const far = { latitude: 31.853, longitude: 35.1508 };
    advance(1_000); issued = world.now;
    road = render(order(world, far), 'en');
    assert.equal(paidPaths(world).length, 2, 'a significant move buys one more');
    assert.ok(shows(road, paidEnd), 'and that line draws');
  }
  // The baseline map reroutes a navigating driver who leaves the line, with nothing paid.
  {
    const { world, render, advance } = harness('baseline');
    let issued = world.now;
    world.answer = path => path.includes('steps=1') ? free(600, issued, { steps: [{ distance: 100 }] }) : undefined;
    const stepPaths = () => new Set(world.seen.map(item => item.path).filter(path => path.includes('steps=1')));
    render(order(world), 'en');
    const off = { latitude: 31.8495, longitude: 35.1508 };
    advance(31_000); issued = world.now;
    render(order(world, off), 'en');
    assert.equal(stepPaths().size, 2, 'the baseline keeps its reroute');
    assert.equal(paidPaths(world).length, 0, 'and buys nothing');
  }
  // A new stop starts both anchors from the driver's current fix.
  {
    const { world, render } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('steps=1') ? free(600, issued, { steps: [{ distance: 100 }] }) : undefined;
    render(order(world), 'en');
    assert.equal(paidPaths(world).length, 1);
    const moved = { latitude: 31.8508, longitude: 35.1508 };
    world.seen.length = 0;
    render(order(world, moved, { dropoffPoint: { latitude: 32.3, longitude: 35.3 }, status: 'in_transit', pickedUpAt: 1 }), 'en');
    const stepPath = world.seen.map(item => item.path).find(path => path.includes('steps=1'));
    assert.match(stepPath, /31.8508/, 'the free steps route starts from where the driver is now');
    assert.equal(new Set(paidPaths(world)).size, 1, 'the new stop buys one preview');
    assert.match(paidPaths(world)[0], /31.8508/, 'from that same fix');
    assert.match(paidPaths(world)[0], /trigger=preview&shown=1/);
  }
  // A navigating driver's turns come from the free route, which has them, even while a paid line shows.
  {
    const { world, render } = harness('google');
    const steps = [{ distance: 100 }], issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('steps=1') ? free(600, issued, { steps }) : undefined;
    const road = render(order(world), 'en');
    assert.ok(shows(road, paidEnd), 'the paid line draws');
    assert.equal(road.steps, steps, 'and the turn banner keeps its steps');
    assert.equal(road.navLine.at(-1), freeEnd, 'measured along the line those steps belong to');
  }
  // A status change at the same stop buys nothing; a new stop buys its one preview.
  {
    const { world, render } = harness('google');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('heading=') ? free(600, issued) : undefined;
    render(order(world));
    assert.equal(paidPaths(world).length, 1);
    render(order(world, start, { status: 'at_pickup' }));
    assert.equal(paidPaths(world).length, 1, 'arriving at the same pickup is not a new route');
    assert.match(paidPaths(world)[0], /trigger=preview&shown=1/);
    render(order(world, start, { status: 'in_transit' }));
    assert.equal(paidPaths(world).length, 2, 'heading for the dropoff is');
  }
  // A fast road keeps the route budget: 120 calls per 10 minutes, shared with the 25 s poll, or the ETA vanishes on a 429.
  {
    const { world, render, advance } = harness('baseline');
    const issued = () => world.now;
    world.answer = path => path.includes('heading=') ? free(600, issued()) : undefined;
    const freePaths = () => new Set(world.seen.map(item => item.path).filter(path => path.includes('heading=')));
    let road;
    for (let i = 0; i < 120; i++) { // ten minutes at 100 km/h, a fix every 5 s, on a winding road
      road = render(order(world, { latitude: 31.85 + i * 0.00125, longitude: 35.15 }, { driverLocation: { latitude: 31.85 + i * 0.00125, longitude: 35.15, heading: (i * 37) % 360, updatedAt: world.now } }));
      advance(5_000);
    }
    assert.ok(freePaths().size <= 96, `${freePaths().size} route URLs leave no room for the 24 polls`);
    assert.ok(road.approach && road.eta, 'and the driver still has a line and minutes');
  }
  // The baseline map never asks for anything paid, and Google content never reaches it.
  {
    const { world, render } = harness('baseline');
    const issued = world.now;
    world.answer = path => path.includes('/route/google') ? paid(180, issued) : path.includes('heading=') ? free(600, issued) : undefined;
    const road = render(order(world));
    assert.equal(paidPaths(world).length, 0, 'the baseline map buys nothing');
    assert.ok(shows(road, freeEnd));
    assert.deepEqual(road.eta, minutes(600));
  }
  // A courier with other stops first has no direct approach, free or paid (SPEC-courier-run-eta.md).
  {
    const { world, render } = harness('google');
    world.answer = () => undefined;
    const road = render(order(world, start, { sharedRun: true }));
    assert.equal(paidPaths(world).length, 0, 'a shared run buys nothing');
    assert.equal(road.approach, null);
    assert.equal(road.eta, null);
  }
  console.log('Road approach: paid Google line overlays the free route, lapses and failures fall back with no paid call');
} finally { Date.now = realNow; performance.now = realMonotonic; }
