// Wave 1B map speed: the delta-diffed bridge, the persistent map host (FLOWS D7), the reverse-geocode cache, and map.html's
// 3D buildings, live Day/Night, place taps and GPU cars. The page's own functions run against a fake MapLibre.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';
import { aloud } from '../src/model.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('../public/map.html');
const segment = (from, to) => {
  const start = page.indexOf(from), end = page.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} must be present`);
  return page.slice(start, end);
};
const plain = value => JSON.parse(JSON.stringify(value)); // objects made inside a vm context have its prototypes
const compile = (source, fileName) => ts.transpileModule(source, { fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;

// Hooks that run effects synchronously after each render, like the other map harnesses.
function hooks() {
  const slots = [], pending = [];
  let cursor = 0;
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }]; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  return { react, run(fn) { cursor = 0; const out = fn(); while (pending.length) pending.shift()(); return out; },
    unmount() { for (const slot of slots) slot?.cleanup?.(); } };
}
function load(file, modules, extra = {}) {
  const module = { exports: {} };
  runInNewContext(compile(read(`../src/${file}`), file), { module, exports: module.exports, require: name => {
    if (name in modules) return modules[name];
    throw new Error(`Unexpected import ${name} in ${file}`);
  }, setTimeout, clearTimeout, AbortController, ...extra }, { filename: file });
  return module.exports;
}

// Bridge diagnostics use the initial mount as their clock, reset only for a real reload, and never report after unmount.
{
  let now = 1_000;
  const timers = [], diagnostics = [];
  const h = hooks();
  const bridge = load('map-bridge.ts', { react: h.react, './runtime-config': { mapReadyMs: () => 20 }, './client-diagnostics.ts': { clientDiagnostics: { record: (category, detail) => diagnostics.push({ category, ...detail }) } } }, {
    Date: { now: () => now }, setTimeout: (fn, delay) => { const timer = { fn, delay, cleared: false }; timers.push(timer); return timer; }, clearTimeout: timer => { if (timer) timer.cleared = true; },
  });
  let api, failed = 0, ready = 0;
  const render = () => h.run(() => { api = bridge.useMapBridge(undefined, () => {}, { onFail: () => failed++, onReady: () => ready++ }); });
  render(); now = 1_100; api.receive(JSON.stringify({ type: 'drawing' })); render(); now = 1_400; api.receive(JSON.stringify({ type: 'ready' })); render();
  assert.equal(ready, 1); assert.deepEqual(diagnostics[0], { category: 'map_ready', durationMs: 400, provider: 'maplibre', outcome: 'ok' });
  now = 1_500; api.receive(JSON.stringify({ type: 'drawing' })); render(); now = 1_700; api.receive(JSON.stringify({ type: 'ready' }));
  assert.equal(diagnostics.filter(item => item.category === 'map_ready').length, 2); assert.equal(diagnostics[1].durationMs, 200);
  const late = timers.at(-1); h.unmount(); now = 2_000; late.fn();
  assert.equal(diagnostics.length, 2, 'unmount suppresses late diagnostics');
  const timeoutTimers = [], timeoutDiagnostics = [], timeoutHooks = hooks();
  const timeoutBridge = load('map-bridge.ts', { react: timeoutHooks.react, './runtime-config': { mapReadyMs: () => 20 }, './client-diagnostics.ts': { clientDiagnostics: { record: (category, detail) => timeoutDiagnostics.push({ category, ...detail }) } } }, {
    Date: { now: () => now }, setTimeout: (fn, delay) => { const timer = { fn, delay, cleared: false }; timeoutTimers.push(timer); return timer; }, clearTimeout: timer => { if (timer) timer.cleared = true; },
  });
  let timeoutFailed = 0; timeoutHooks.run(() => timeoutBridge.useMapBridge(undefined, () => {}, { onFail: () => timeoutFailed++ })); now = 2_100; timeoutTimers[0].fn();
  assert.equal(timeoutFailed, 1); assert.deepEqual(timeoutDiagnostics[0], { category: 'map_failed', durationMs: 100, provider: 'maplibre', outcome: 'error' });
}



// 1. The bridge sends only the fields that changed; a large unchanged road never crosses again.
{
  const h = hooks();
  const bridge = load('map-bridge.ts', { react: h.react, './runtime-config': { mapReadyMs: () => 20_000 }, './client-diagnostics.ts': { clientDiagnostics: { record() {} } } });
  const { changed, seen } = bridge.changedFields({ a: 1, road: [[1, 2]] }, null);
  assert.deepEqual(Object.keys(changed), ['a', 'road'], 'the first crossing is the whole snapshot');
  assert.deepEqual(Object.keys(bridge.changedFields({ a: 2, road: [[1, 2]] }, seen).changed), ['a'], 'an unchanged field stays behind');

  const sent = [], places = [];
  let api;
  const road = Array.from({ length: 400 }, (_, i) => [35.2 + i / 1e4, 31.9 + i / 1e4]);
  const render = update => h.run(() => { api = bridge.useMapBridge(update, json => sent.push(JSON.parse(json)), { onFail() {}, onPoi: place => places.push(place) }); });
  const base = { mode: 'route', pickup: { latitude: 31.9, longitude: 35.2 }, dropoff: { latitude: 32.2, longitude: 35.3 }, road, label: 'Route', driver: null, padding: 56, theme: 'day' };
  render(base);
  assert.equal(sent.length, 0, 'nothing crosses before the page parses its style');
  api.receive(JSON.stringify({ type: 'drawing' })); render(base);
  assert.deepEqual(sent.at(-1).road.length, 400, 'the first message after drawing carries the full snapshot');
  render({ ...base, driver: { latitude: 31.95, longitude: 35.22 } });
  assert.deepEqual(Object.keys(sent.at(-1)), ['driver'], 'a driver fix sends the driver alone, not the 400-point road');
  render({ ...base, driver: { latitude: 31.95, longitude: 35.22 }, theme: 'night' });
  assert.deepEqual(sent.at(-1), { theme: 'night' }, 'a theme change crosses as one field (the page restyles in place)');
  const count = sent.length;
  render({ ...base, driver: { latitude: 31.95, longitude: 35.22 }, theme: 'night' });
  assert.equal(sent.length, count, 'an identical render (a 15 s clock tick) sends nothing');
  render({ ...base, mode: 'browse', center: { latitude: 31.9, longitude: 35.2 }, driver: { latitude: 31.95, longitude: 35.22 }, theme: 'night' });
  assert.ok(sent.at(-1).mode === 'browse' && sent.at(-1).label === 'Route' && sent.at(-1).center, 'entering a mode re-sends its label and camera');
  // A page that draws again (reload) is a new page: the full snapshot crosses once more.
  api.receive(JSON.stringify({ type: 'drawing' }));
  render({ ...base, mode: 'browse', center: { latitude: 31.9, longitude: 35.2 }, driver: { latitude: 31.95, longitude: 35.22 }, theme: 'night' });
  assert.equal(sent.at(-1).road?.length, 400, 'a reloaded page is resynchronised with every field');
  // A shared host hands the page to another screen: its camera crosses even when the mode is the same.
  const sceneA = { mode: 'browse', center: { latitude: 31.9, longitude: 35.2 }, scene: 1 };
  render(sceneA); render({ ...sceneA, scene: 2 });
  assert.ok(sent.at(-1).center && sent.at(-1).scene === 2, 'a new scene re-sends the camera');
  // Ignore malformed messages without breaking subsequent place taps.
  for (const message of ['null', null, 'not JSON', '[]', 'false']) api.receive(message);
  api.receive(JSON.stringify({ type: 'poi', name: 'x', latitude: 91, longitude: 35.21 }));
  api.receive(JSON.stringify({ type: 'poi', name: 'x', latitude: 31.9, longitude: -181 }));
  api.receive([JSON.stringify({ type: 'poi', name: 'wrapped', latitude: 31.9, longitude: 35.21 })]);
  // P-Place taps cross with a bounded name and a finite point only.
  api.receive(JSON.stringify({ type: 'poi', name: '  Al-Bireh Pharmacy ', latitude: 31.9, longitude: 35.21, class: 'pharmacy' }));
  api.receive(JSON.stringify({ type: 'poi', name: '', latitude: 31.9, longitude: 35.21 }));
  api.receive(JSON.stringify({ type: 'poi', name: 'x', latitude: 'NaN', longitude: 35.21 }));
  assert.deepEqual(plain(places), [{ name: 'Al-Bireh Pharmacy', latitude: 31.9, longitude: 35.21, class: 'pharmacy' }]);
  h.unmount();
}
{ // Stale viewports are dropped until expectedCenter arrives, after which a keyboard arrow pan (moving -> center without gesture) settles cleanly.
  const h = hooks();
  const bridge = load('map-bridge.ts', { react: h.react, './runtime-config': { mapReadyMs: () => 20_000 }, './client-diagnostics.ts': { clientDiagnostics: { record() {} } } });
  const centers = [];
  let moving = false, api;
  const render = update => h.run(() => {
    api = bridge.useMapBridge(update, () => {}, {
      onFail() {},
      onMoving: () => { moving = true; },
      onCenter: p => { moving = false; centers.push(p); },
    });
  });
  const target = { latitude: 32.11472, longitude: 35.07559 };
  const shifted = { latitude: 32.11572, longitude: 35.07659 };
  render({ mode: 'pin', center: target, zoom: 16 });
  api.receive(JSON.stringify({ type: 'drawing' }));
  render({ mode: 'pin', center: target, zoom: 16 });
  api.receive(JSON.stringify({ type: 'center', latitude: 31.9038, longitude: 35.2034 }));
  assert.equal(centers.length, 0, 'stale pre-arrival viewport is dropped while target center crosses the bridge');
  api.receive(JSON.stringify({ type: 'center', ...target }));
  assert.deepEqual(plain(centers), [target], 'target center arrives and clears the arrival guard');
  api.receive(JSON.stringify({ type: 'moving' }));
  assert.equal(moving, true, 'keyboard arrow pan starts moving without emitting gesture');
  api.receive(JSON.stringify({ type: 'center', latitude: 91, longitude: 35.21 }));
  api.receive(JSON.stringify({ type: 'center', latitude: 31.9, longitude: -181 }));
  api.receive([JSON.stringify({ type: 'center', ...shifted })]);
  assert.equal(moving, true, 'invalid centers cannot settle a pan and re-enable Confirm');
  assert.deepEqual(plain(centers), [target]);
  api.receive(JSON.stringify({ type: 'center', ...shifted }));
  assert.equal(moving, false, 'first keyboard arrow pan settles and re-enables Confirm');
  assert.deepEqual(plain(centers), [target, shifted], 'keyboard arrow pan reports the shifted center');
  // No-echo case: Locate re-arms expectedCenter within 1e-6 (so map.html skips jumpTo/center echo);
  // a programmatic stale center is still dropped, while user-only moving (keyboard arrow pan) disarms it so Confirm settles.
  const microShift = { latitude: shifted.latitude + 0.0000004, longitude: shifted.longitude };
  const afterArrow = { latitude: shifted.latitude + 0.001, longitude: shifted.longitude + 0.001 };
  render({ mode: 'pin', center: microShift, zoom: 16 });
  api.receive(JSON.stringify({ type: 'center', latitude: 31.9038, longitude: 35.2034 }));
  assert.equal(centers.length, 2, 'stale pre-arrival viewport is still dropped while microShift is armed');
  api.receive(JSON.stringify({ type: 'moving' }));
  assert.equal(moving, true, 'keyboard arrow pan starts moving even with no prior center echo');
  api.receive(JSON.stringify({ type: 'center', ...afterArrow }));
  assert.equal(moving, false, 'no-echo keyboard arrow pan settles and re-enables Confirm');
  assert.deepEqual(plain(centers), [target, shifted, afterArrow], 'no-echo keyboard arrow pan reports the new center');
  h.unmount();
}

// 2. Reverse geocoding: one request per ~11 m cell and language, 64 cells kept, an aborted answer never cached.
{
  const calls = [];
  const reverse = load('reverse-place.ts', { './api': { api: async (path, _body, _method, signal) => { calls.push({ path, signal }); return { name: `n${calls.length}`, detail: '', latitude: 0, longitude: 0 }; } } });
  const p = { latitude: 31.90001, longitude: 35.20004 };
  assert.equal(reverse.reverseKey(p, 'ar'), '31.9000,35.2000,ar');
  const first = await reverse.reversePlace(p, 'en');
  assert.match(calls[0].path, /^\/places\/reverse\?at=31\.900010,35\.200040&lang=en$/);
  assert.equal(await reverse.reversePlace({ latitude: 31.90003, longitude: 35.20001 }, 'en'), first, 'the same cell answers from the cache');
  await reverse.reversePlace(p, 'ar');
  assert.equal(calls.length, 2, 'each language is its own entry');
  const aborted = new AbortController();
  const pending = reverse.reversePlace({ latitude: 31.5, longitude: 35.5 }, 'en', aborted.signal);
  assert.equal(calls.at(-1).signal, aborted.signal, 'the request carries the abort signal');
  aborted.abort(); await pending;
  await reverse.reversePlace({ latitude: 31.5, longitude: 35.5 }, 'en');
  assert.equal(calls.length, 4, 'an aborted answer is not cached');
  reverse.clearPlaceCache(); calls.length = 0;
  for (let i = 0; i < 65; i++) await reverse.reversePlace({ latitude: 31 + i / 100, longitude: 35 }, 'en');
  await reverse.reversePlace({ latitude: 31.64, longitude: 35 }, 'en');
  assert.equal(calls.length, 65, 'the newest cells stay');
  await reverse.reversePlace({ latitude: 31, longitude: 35 }, 'en');
  assert.equal(calls.length, 66, 'the 65th cell evicted the least recently used one');
  assert.equal(reverse.REVERSE_CACHE, 64);
}

// 3. The persistent host: the stack's top screen owns the page, an older one cannot steal it, and leaving hands it back.
{
  const h = hooks(), state = load('map-host-state.ts', {});
  const timers = [];
  const host = load('map-host.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: s => s, absoluteFill: { position: 'absolute' } }, View: 'View' },
    './map-host-state': state, './scene-map': { SceneMapView: 'SceneMapView' }, ...themeModules('./'),
  }, { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = () => {}; } });
  let tree;
  const render = () => { tree = h.run(() => host.MapHostProvider({ children: 'screens', enabled: true })); };
  const map = () => tree.props.children[0]?.props.children;
  render();
  const hub = state.currentMapHost();
  assert.ok(hub && state.mapHostActive(), 'an enabled host registers while rendering, before the screens run their effects');
  assert.ok(!tree.props.children[0], 'no page until a screen asks for one');
  let homeReady = 0, bookReady = 0, orderReady = 0;
  tree.props.onLayout({ nativeEvent: { layout: { height: 1138 } } });
  hub.claim(1, { mode: 'browse', label: 'Home', sceneHeight: 1056, insets: { top: 80, bottom: 350 }, onReady: () => homeReady++ }); render();
  assert.deepEqual(plain(map().props.insets), { top: 80, bottom: 432 }, 'host includes the measured tab area once, even on edge-to-edge Android');
  assert.equal(map().type, 'SceneMapView'); assert.equal(map().props.label, 'Home'); assert.equal(map().props.scene, 1);
  map().props.onReady(); render();
  assert.equal(homeReady, 1);
  hub.release(1); hub.claim(2, { mode: 'browse', label: 'Book', onReady: () => bookReady++ }); render();
  assert.equal(map().props.label, 'Book', 'Book takes the same page');
  assert.equal(map().props.insets, undefined, 'no Home tab clearance follows the camera into Book');
  assert.equal(bookReady, 1, 'a page that is already drawn tells the new screen at once');
  hub.claim(3, { mode: 'route', label: 'Order', onReady: () => orderReady++ }); render();
  hub.claim(2, { mode: 'route', label: 'Book again' }); render();
  assert.equal(map().props.label, 'Order', 'a screen under the top one never steals the page');
  hub.release(3); render();
  assert.equal(map().props.label, 'Book again', 'leaving the top screen hands the page back with the latest props underneath');
  hub.release(2); render();
  assert.notDeepEqual(plain(tree.props.children[0].props.style.at(-1)), { opacity: 0 }, 'still shown during the handover grace');
  const hide = timers.findLast(t => t.ms === host.HANDOVER_MS); hide.fn(); render();
  assert.deepEqual(plain(tree.props.children[0].props.style.at(-1)), { opacity: 0 }, 'unclaimed, the page is parked: alive, unseen');
  assert.equal(tree.props.children[0].props.pointerEvents, 'none', 'and untouchable');
  hub.claim(4, { mode: 'browse', label: 'Home' }); render();
  assert.equal(tree.props.children[0].props.pointerEvents, 'box-none', 'a returning screen gets the live page back, no reboot');
  h.unmount();
  assert.equal(state.currentMapHost(), null, 'unmounting the provider unregisters it');
}

// 3a. The host is enabled on Android: the stack wrapper and map screens now pass empty-area touches through (A53).
{
  const h = hooks(), state = load('map-host-state.ts', {});
  const host = load('map-host.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: s => s, absoluteFill: { position: 'absolute' } }, View: 'View' },
    './map-host-state': state, './scene-map': { SceneMapView: 'SceneMapView' }, ...themeModules('./'),
  });
  assert.equal(host.mapHostSupported(), true, 'Android uses the shared map host');
  const tree = h.run(() => host.MapHostProvider({ children: 'screens' }));
  assert.ok(state.currentMapHost(), 'Android registers the shared host');
  assert.ok(state.mapHostActive() && !tree.props.children[0], 'the host has no hidden page until a map screen claims it');
  h.unmount();
}

// 4. SceneMap uses the host only for a full-screen shared map; the coordinate remount key is gone for the baseline renderer.
{
  const scene = read('../src/scene-map.tsx'), boundary = read('../src/map-provider-boundary.tsx');
  assert.match(scene, /const host = props\.shared && props\.fill \? currentMapHost\(\) : null;/);
  assert.match(boundary, /const stops = route && choice\.renderer === 'google' \?/, 'only the Google web renderer restarts for new stops');
  assert.match(boundary, /<Map key=\{`\$\{stops\}\$\{attemptKey\}`\}/);
  for (const file of ['../src/app/(customer)/index.tsx', '../src/app/book.tsx']) assert.match(read(file), /<SceneMap fill shared/, `${file} draws on the shared host`);
  assert.match(read('../src/app/order/[id].tsx'), /<RouteMap fill shared tilt/, 'a live order draws on the shared host');
  assert.match(read('../src/app/_layout.tsx'), /<MapHostProvider><Stack/, 'the host sits under the stack');
  const home = read('../src/app/(customer)/index.tsx');
  assert.match(home, /sceneHeight=\{sceneHeight\}[\s\S]*?bottom: peek,/, 'Home supplies its scene height and unmodified peek to the shared host');
  const map = read('../public/map.html');
  assert.match(map, /\.maplibregl-ctrl-attrib\.maplibregl-compact \{[^}]*transform: none/, 'fixed credits position against the map instead of the transformed toggle');
  assert.match(map, /#map \.maplibregl-ctrl-attrib-inner \{\s*position: fixed; top: calc\(var\(--inset-top\)/, 'expanded credits clear the address and bottom pin action');
}

// 5. Booking pin: abortable, cached reverse geocoding 100 ms after the map settles.
{
  const book = read('../src/app/book.tsx');
  const start = book.indexOf('  const pinPhone =');
  const end = book.indexOf('  function confirmPinSpot()', start);
  assert.ok(start >= 0 && end > start, 'booking reverse lookup belongs to the pin effect');
  const effect = book.slice(start, end);
  assert.match(effect, /if \(step !== 'pin' \|\| !pinPoint \|\| pinMoving \|\| \(localityPin && !pinMoved\)\) return;/,
    'untouched localities skip reverse lookup; moved and other pin flows keep it');
  assert.match(effect, /const request = new AbortController\(\);/);
  assert.match(effect, /describe\(pinPoint, request\.signal\)/);
  assert.match(effect, /\}, 100\);/, 'moveend already waits for inertia: 100 ms, not 200');
  assert.match(effect, /return \(\) => \{ request\.abort\(\); clearTimeout\(timer\); \};/, 'dragging again or leaving aborts the request');
  assert.match(book, /const describe = \(point: Point, signal\?: AbortSignal\) => reversePlace\(point, language, signal\);/);
}

// 6. Full-screen PinSheet (Uber-style): the map mounts at once with no bottom slide covering it; one panel of a fixed height holds the address and Confirm.
{
  const sheet = read('../src/pin-sheet.tsx');
  assert.doesNotMatch(sheet, /mapHeight/, 'the map is not delayed until a layout pass');
  assert.match(sheet, /<PinMap fill height=\{height\}/);
  assert.match(sheet, /const panel = pinPanel\(\{ scale, width, height, bottom: safe\?\.bottom \?\? 0, horizontal: \(safe\?\.left \?\? 0\) \+ \(safe\?\.right \?\? 0\), labels: \[c\.confirmPin\] \}\), pinFloat = panel\.height;/, 'the panel keeps one height, from the text size, safe area and window only');
  assert.match(sheet, /insets=\{\{ top: topHeight, bottom: pinFloat, left: safe\?\.left, right: safe\?\.right \}\}/, 'the pin sits at the centre of the free area');
  assert.match(sheet, /reversePlace\(point, language, request\.signal\)/, 'what is under the pin is named, abortably');
  assert.match(sheet, /return \(\) => \{ request\.abort\(\); clearTimeout\(timer\); \};/, 'a new drag or closing aborts the request');
  assert.match(sheet, /const label = settled && answer\?\.key === spot \? answer\.hit : null;/, 'a moved pin never shows the last spot’s name');
  assert.match(sheet, /c\.pinZoomIn[\s\S]*c\.pinZoomOut/, 'zoom controls');
  assert.match(sheet, /dragging && styles\.hidden/, 'the control strip recedes while dragging');
}

// 6b. P-Place: the reverse answer belongs to the tapped place only, and is aborted when another place is tapped or the sheet closes.
{
  const sheet = read('../src/place-sheet.tsx');
  assert.match(sheet, /reversePlace\(place, language, request\.signal\)/);
  assert.match(sheet, /return \(\) => request\.abort\(\);/);
  assert.match(sheet, /const hit = answer\?\.place === place && answer\.language === language \? answer\.hit : null;/, 'a new place never borrows the last one’s phone or hours');
  assert.match(sheet, /fold\(hit\.name\) === fold\(tap\.name\) && distanceKm\(tap, hit\) <= 0\.06/, 'contacts and hours only for the same place');
}

// 7. map.html: preload, no finger tilt, 3D gating, live theme, place taps, GPU cars, MAP-2 frame wait.
assert.match(page, /<link rel="preload" href="\/vendor\/mapbox-gl-rtl-text\.js" as="fetch" crossorigin>/);
assert.match(page, /dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 45,/, 'north up; only the 3D control pitches, at most 45°');
assert.match(page, /@media \(prefers-reduced-motion: reduce\) \{ html\.pin-snap #pin, #pin, #pin-base \{ transition: none; \} \}/);
assert.doesNotMatch(segment('function drawCars()', 'function drawUser()'), /drop-shadow|ml\.Marker/, 'nearby cars are a GPU layer, not DOM markers with CSS shadows');
{
  const calls = [], layout = {}, paint = {}, lights = [];
  let pitch = 0;
  const map = { getLayer: id => id === 'building-3d' || id === 'structures-3d', setLayoutProperty: (id, k, v) => { layout[`${id}.${k}`] = v; }, setLayerZoomRange: (id, a, b) => calls.push(['zoom', id, a, b]),
    setPaintProperty: (id, k, v) => { paint[`${id}.${k}`] = v; }, setLight: l => lights.push(plain(l)), getPitch: () => pitch, easeTo: o => { calls.push(['ease', o.pitch]); pitch = o.pitch; }, jumpTo: o => { calls.push(['jump', o.pitch]); pitch = o.pitch; } };
  const tilt = { style: {}, setAttribute(k, v) { this[k] = v; } };
  const ctx = { map, state: { mode: 'browse', tilt: true }, M: { building: '#DFDACD', buildingOpacity: 0.72 }, buildingLayers: ['building-3d', 'structures-3d'], night: false, ready: true, webglLost: false, failed: false,
    announcedReady: true, reduced: false, config: { language: 'en', buildings: '3D buildings', flat: 'Flat map' }, document: { getElementById: () => tilt } };
  ctx.still = () => ctx.reduced; ctx.pinning = () => ctx.state.mode === 'pin';
  runInNewContext(`${segment('let threeD = false;', 'tilt.onclick')} globalThis.on = v => { threeD = v; }; globalThis.apply = applyThreeD;`, ctx);
  ctx.apply();
  assert.equal(layout['building-3d.visibility'], 'none', 'buildings stay flat until the 3D control is on');
  assert.equal(layout['structures-3d.visibility'], 'none');
  assert.equal(lights.at(-1).anchor, 'viewport', '2D uses the neutral viewport light');
  assert.equal(tilt.hidden, false); assert.equal(tilt.textContent, '3D'); assert.equal(tilt['aria-label'], '3D buildings'); assert.equal(tilt['aria-pressed'], 'false');
  ctx.on(true); ctx.apply();
  assert.equal(layout['building-3d.visibility'], 'visible');
  assert.equal(layout['structures-3d.visibility'], 'visible', 'every collected building extrusion layer turns on together');
  assert.deepEqual(plain(calls.filter(c => c[0] === 'zoom')[0]), ['zoom', 'building-3d', 15, 24], 'buildings from zoom 15');
  assert.deepEqual(plain(paint['building-3d.fill-extrusion-opacity']), ['interpolate', ['linear'], ['zoom'], 15, 0, 16, 0.72], 'Day limestone fades in from 15 to 16');
  assert.equal(paint['building-3d.fill-extrusion-color'], '#DFDACD');
  assert.equal(paint['building-3d.fill-extrusion-vertical-gradient'], true);
  assert.equal(lights.at(-1).color, '#FFE4BD', 'Day 3D selects the warm limestone directional light');
  assert.deepEqual(plain(calls.at(-1)), ['ease', 40], 'the control eases to a 40° pitch');
  assert.equal(tilt.textContent, '2D'); assert.equal(tilt['aria-label'], '3D buildings'); assert.equal(tilt['aria-pressed'], 'true');
  ctx.night = true; ctx.apply(false);
  assert.equal(lights.at(-1).color, '#A9C4D8', 'Night 3D selects the night directional light');
  ctx.night = false;
  ctx.state.mode = 'pin'; ctx.apply(false);
  assert.equal(layout['building-3d.visibility'], 'none', 'pin mode is flat');
  assert.equal(lights.at(-1).anchor, 'viewport', 'pin mode restores neutral viewport light');
  assert.deepEqual(plain(calls.at(-1)), ['jump', 0], 'pin mode drops the pitch at once');
  assert.equal(tilt.hidden, true, 'no 3D control in pin mode');
  ctx.state.mode = 'route'; ctx.reduced = true; ctx.apply();
  assert.equal(layout['building-3d.visibility'], 'none', 'reduced motion is flat');
  assert.equal(pitch, 0); assert.equal(tilt.hidden, true);
  ctx.reduced = false; ctx.webglLost = true; ctx.apply();
  assert.equal(layout['building-3d.visibility'], 'none', 'a lost GPU context is flat');
  ctx.webglLost = false; ctx.buildingLayers = []; ctx.apply(false);
  assert.equal(tilt.hidden, true, 'tilt hides when the loaded style has no building extrusion layers');
}
{ // Day after Night gives every layer back the style's own paint and visibility.
  const props = { 'water.fill-color': '#a0c8f0', 'aeroway.fill-color': '#e0e0e0' }, vis = { 'texture.visibility': 'visible' }, layoutCalls = [];
  const layers = [{ id: 'water', type: 'fill' }, { id: 'aeroway', type: 'fill' }, { id: 'texture', type: 'fill', paint: { 'fill-pattern': 'x' } }, { id: 'poi_pharmacy', type: 'symbol', layout: { 'text-field': ['get', 'name'] } }, { id: 'cars', type: 'symbol' }, { id: 'building-3d', type: 'fill-extrusion' }, { id: 'structures', type: 'fill-extrusion', 'source-layer': 'building' }];
  const map = { getStyle: () => ({ layers }), getLayer: () => true, getPaintProperty: (id, k) => props[`${id}.${k}`], setPaintProperty: (id, k, v) => { props[`${id}.${k}`] = v; },
    getLayoutProperty: (id, k) => vis[`${id}.${k}`], setLayoutProperty: (id, k, v) => { layoutCalls.push([id, k, v]); vis[`${id}.${k}`] = v; } };
  const ctx = { map, config: { language: 'en' }, M: { water: '#0B1C24', resid: '#132019', blockLine: '#0A1411' }, labelField: () => 'name' };
  runInNewContext(`let night = true; ${segment('const stylePaint = new Map()', '// Day ↔ Night on the running map')} globalThis.restyle = restyle; globalThis.setNight = v => { night = v; }; globalThis.buildings = () => buildingLayers;`, ctx);
  ctx.restyle();
  assert.equal(props['water.fill-color'], '#0B1C24'); assert.equal(props['aeroway.fill-color'], '#132019', 'Night paints the rest of the ground');
  assert.equal(vis['texture.visibility'], 'none', 'Night hides Day textures');
  assert.equal(vis['building-3d.visibility'], 'none'); assert.deepEqual(plain(ctx.buildings()), ['building-3d', 'structures'], 'every building extrusion layer (by id or source-layer) is collected for the 3D control');
  ctx.setNight(false); Object.assign(ctx.M, { water: '#CBDBE4' }); ctx.restyle();
  assert.equal(props['water.fill-color'], '#CBDBE4', 'Day water takes the Day palette');
  assert.equal(props['aeroway.fill-color'], '#e0e0e0', 'a layer only Night painted gets the style colour back');
  assert.equal(vis['texture.visibility'], 'visible', 'Day restores the texture');
  assert.deepEqual(layoutCalls.find(([id, property]) => id === 'poi_pharmacy' && property === 'icon-image'), ['poi_pharmacy', 'icon-image', null]);
  assert.equal(layoutCalls.some(([id, property]) => id === 'cars' && property === 'icon-image'), false, 'cars keep their icon image');
  assert.ok(layoutCalls.some(([id, property]) => id === 'poi_pharmacy' && property === 'text-field'), 'POI labels remain language fields');
}
{ // A tap on a mapped place names it as its label reads (the reader's language first, never a Hebrew-only name); roads and land are not places.
  const sent = [];
  const features = [{ properties: { name: 'صيدلية', 'name:ar': 'صيدلية الأمل', 'name:en': 'Al-Amal Pharmacy', class: 'pharmacy' }, geometry: { type: 'Point', coordinates: [35.21, 31.91] } }];
  let queried;
  const map = { getStyle: () => ({ layers: [{ id: 'road_minor', type: 'line' }, { id: 'poi_r1', type: 'symbol' }, { id: 'water', type: 'fill' }] }),
    queryRenderedFeatures: (box, options) => { queried = options.layers; return features; } };
  const ctx = { map, config: { language: 'ar' }, send: m => sent.push(m), validPoint: p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) };
  runInNewContext(`${segment('const HEBREW =', 'const followOffset =')} globalThis.tap = placeTap;`, ctx);
  ctx.tap({ point: { x: 10, y: 10 }, lngLat: { lat: 0, lng: 0 } });
  assert.deepEqual(plain(queried), ['poi_r1'], 'only place layers are queried');
  assert.deepEqual(plain(sent), [{ type: 'poi', name: 'صيدلية الأمل', latitude: 31.91, longitude: 35.21, class: 'pharmacy' }]);
  features[0] = { properties: { name: 'בית מרקחת' }, geometry: { type: 'Point', coordinates: [35.21, 31.91] } };
  ctx.tap({ point: { x: 10, y: 10 }, lngLat: { lat: 0, lng: 0 } });
  assert.equal(sent.length, 1, 'a Hebrew-only name is not offered');
  const tappedName = (language, properties) => {
    const out = [];
    const feature = { properties, geometry: { type: 'Point', coordinates: [35.21, 31.91] } };
    const tapMap = { getStyle: () => ({ layers: [{ id: 'poi_r1', type: 'symbol' }] }), queryRenderedFeatures: () => [feature] };
    const tapCtx = { map: tapMap, config: { language }, send: message => out.push(message), validPoint: p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) };
    runInNewContext(`${segment('const HEBREW =', 'const followOffset =')} globalThis.tap = placeTap;`, tapCtx);
    tapCtx.tap({ point: { x: 10, y: 10 }, lngLat: { lat: 0, lng: 0 } });
    return out[0]?.name;
  };
  assert.equal(tappedName('ar', { name: 'صيدلية', 'name:en': 'Pharmacy' }), 'صيدلية');
  assert.equal(tappedName('ar', { name: 'RESHIT' }), 'RESHIT');
  assert.equal(tappedName('ar', { name: 'בית', 'name:en': 'Beit' }), 'Beit');
  assert.equal(tappedName('en', { 'name:ar': 'حوارة', 'name:latin': 'Huwara' }), 'Huwara');
  const click = segment("  map.on('click', e => {", "  map.on('moveend',");
  assert.match(click, /if \(!pinning\(\)\) \{ if \(state\.mode === 'browse'\) placeTap\(e\); return; \}/, 'browse taps open a place and never move the map');
}
{ // Unchanged cars, user fixes and route opacity skip their GPU work.
  let sets = 0;
  const ctx = { map: { getSource: () => ({ setData() { sets++; } }) }, free: () => true, validPoint: p => !!p, state: { cars: [{ latitude: 1, longitude: 2 }] }, dressCars() {}, headingFrame: d => d / 10 };
  runInNewContext(`let drawnCars = ''; ${segment('function drawCars()', 'function drawUser()')} globalThis.draw = drawCars;`, ctx);
  ctx.draw(); ctx.draw();
  assert.equal(sets, 1, 'the same cars are not sent to the GPU again');
  ctx.state.cars = []; ctx.draw();
  assert.equal(sets, 2, 'an empty answer clears them');
  assert.match(segment('function updateJourney(', 'const framePoints ='), /if \(roadOpacity !== drawnRoadOpacity\)/);
  {
    const opacity = [];
    const ctx = {
      state: { driver: { latitude: 31.9, longitude: 35.2 }, stale: false, approach: null },
      validLine: line => Array.isArray(line) && line.length >= 2 ? line : null,
      mapEl: { classList: { toggle() {} } },
      map: { getStyle: () => ({ layers: [] }), getLayer: () => false, setPaintProperty: (id, prop, val) => { if (id === 'road' && prop === 'line-opacity') opacity.push(val); } },
    };
    runInNewContext(`let journeyFocus = false, drawnRoadOpacity = null; const hiddenPois = new Map(); ${segment('function updateJourney(', 'const framePoints =')} globalThis.update = updateJourney;`, ctx);
    ctx.update(false);
    assert.equal(opacity.at(-1), 1, 'a driver without a live approach line keeps the planned route at full contrast');
    ctx.state.approach = [[35.2, 31.9], [35.21, 31.91]];
    ctx.update(false);
    assert.equal(opacity.at(-1), 0.35, 'the planned route fades only when a fresh approach line is drawn');
    ctx.state.stale = true;
    ctx.update(false);
    assert.equal(opacity.at(-1), 1, 'a stale driver fix restores full route opacity');
    ctx.state.stale = false;
    ctx.update(true);
    assert.equal(opacity.at(-1), 0, 'journey focus hides the planned route');
  }
  assert.match(segment('function draw(paddingChanged', 'function frameChanged'), /updateJourney\(wantsJourney\(\)\)/);
  assert.match(segment('function drawUser()', 'function drawDriver()'), /if \(userKey === drawnUser\) return;/);
}
// 8. Wave 1B review fixes. Finding 1: a screen owns the shared page only while focused; anything pushed over it takes it away.
const tag = (type, props, key) => ({ type, key, props });
const jsx = { jsx: tag, jsxs: tag, Fragment: 'Fragment' };
const signals = await import('../src/api-signals.ts');
// The real recovery hook; the app's return is told by hand through h.app.
const recovery = h => load('map-recovery.ts', { react: h.react, './api-signals.ts': signals,
  'react-native': { AppState: { addEventListener: (_event, fn) => { h.app = fn; return { remove() { h.app = undefined; } }; } } } });
const sceneModules = (h, extra) => ({
  react: h.react, 'react/jsx-runtime': jsx,
  'react-native': { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: s => s, absoluteFill: { position: 'absolute' } } },
  './map-page': { MAP_GROUND: 'ground', MAP_GROUND_NIGHT: 'night', MapPage: 'MapPage' }, './motion': { useReducedMotion: () => false },
  './route-preview': { default: 'RoutePreview' }, './model': { aloud }, './map-recovery': recovery(h), ...themeModules('./'), ...extra,
});
const walk = (node, out = []) => { if (!node || typeof node !== 'object') return out; out.push(node); for (const child of [node.props?.children].flat(Infinity)) walk(child, out); return out; };
{
  const h = hooks(), claims = [], releases = [];
  let focused = true;
  const host = { claim: (id, props) => claims.push({ id, label: props.label }), release: id => releases.push(id) };
  const scene = load('scene-map.tsx', sceneModules(h, { 'expo-router': { useIsFocused: () => focused }, './map-host-state': { currentMapHost: () => host },
    './ui': { fill: t => t, maxScale: 2, useCopy: () => ({ c: {}, language: 'en' }) } }));
  const render = props => h.run(() => { const el = scene.SceneMap(props); return el.type(el.props); });
  const book = { mode: 'browse', fill: true, shared: true, label: 'Book' };
  render(book); render(book);
  assert.equal(claims.length, 2, 'a focused screen claims the page with every render');
  const id = claims[0].id;
  focused = false; render(book);
  assert.deepEqual(releases, [id], 'pushing Help, Roads or a place suggestion over Book releases the page at once');
  render(book);
  assert.equal(claims.length, 2, 'a covered screen never claims the page');
  assert.equal(releases.length, 1);
  focused = true; render({ ...book, label: 'Book again' });
  assert.deepEqual(plain(claims.at(-1)), { id, label: 'Book again' }, 'coming back to the screen claims it again');
  h.unmount();
  assert.deepEqual(releases, [id, id], 'leaving releases it');
}

// The host: what a screen sees is not what it may touch; released and inert screens hear nothing; failure never parks.
function hostHarness() {
  const h = hooks(), state = load('map-host-state.ts', {}), timers = [];
  const host = load('map-host.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: s => s, absoluteFill: { position: 'absolute' } }, View: 'View' },
    './map-host-state': state, './scene-map': { SceneMapView: 'SceneMapView' }, ...themeModules('./'),
  }, { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = () => {}; } });
  let tree;
  const out = { hub: null, timers, host,
    render() { tree = h.run(() => host.MapHostProvider({ children: 'screens', enabled: true })); return out; },
    layer: () => tree.props.children[0], map: () => tree.props.children[0]?.props.children, unmount: () => h.unmount() };
  out.render(); out.hub = state.currentMapHost();
  return out;
}
{
  const x = hostHarness(), heard = [];
  const screen = (inert, label) => ({ mode: 'browse', inert, label, onPoi: () => heard.push(`poi:${label}`), onCenter: () => heard.push(`center:${label}`),
    onGesture: () => heard.push(`gesture:${label}`), onReady: () => heard.push(`ready:${label}`) });
  x.hub.claim(1, screen(true, 'search')); x.render();
  assert.equal(x.layer().props.pointerEvents, 'none', 'Book search: the panel covers the map, and touches never reach the page under it');
  assert.equal(x.layer().props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(x.layer().props.accessibilityElementsHidden, true, 'nor does TalkBack');
  x.map().props.onPoi({ name: 'x' }); x.map().props.onGesture();
  assert.deepEqual(heard, [], 'an inert screen hears no taps on the page');
  x.hub.claim(1, screen(false, 'trip')); x.render();
  assert.equal(x.layer().props.pointerEvents, 'box-none'); assert.equal(x.layer().props.accessibilityElementsHidden, false);
  x.map().props.onPoi({ name: 'x' });
  assert.deepEqual(heard, ['poi:trip'], 'a live screen hears its taps');
  x.hub.release(1); x.render();
  assert.notDeepEqual(plain(x.layer().props.style.at(-1)), { opacity: 0 }, 'still drawn through the handover grace');
  assert.equal(x.layer().props.pointerEvents, 'none', 'but nobody owns it: no touch passes to it');
  assert.equal(x.layer().props.importantForAccessibility, 'no-hide-descendants');
  x.map().props.onPoi({ name: 'x' }); x.map().props.onCenter({ latitude: 1, longitude: 2 }); x.map().props.onReady();
  assert.deepEqual(heard, ['poi:trip'], 'a released screen never hears the page again');
  x.unmount();
}
{ // Finding 2: a failed page is freed at once, so the next screen boots a fresh one instead of waiting on a dead page.
  const x = hostHarness(), heard = [];
  x.hub.claim(1, { mode: 'route', label: 'Order', onFail: () => heard.push('fail:Order') }); x.render();
  x.map().props.onFail();
  assert.deepEqual(heard, ['fail:Order']);
  x.hub.release(1); x.render();
  assert.ok(!x.layer(), 'a failed page is never parked');
  x.hub.claim(2, { mode: 'browse', label: 'Home', onReady: () => heard.push('ready:Home'), onFail: () => heard.push('fail:Home') }); x.render();
  assert.equal(x.map().props.label, 'Home');
  assert.deepEqual(heard, ['fail:Order'], 'the next screen is told neither the old failure nor a ready it never had');
  x.map().props.onReady();
  assert.deepEqual(heard, ['fail:Order', 'ready:Home']);
  x.hub.release(2); x.render();
  x.map().props.onFail(); x.render();
  assert.ok(!x.layer(), 'a page that fails while parked is freed too');
  x.unmount();
}
{ // A Retry or a new language boots the page again: the host is loading until it says ready, and a new screen waits for that.
  const x = hostHarness(), heard = [];
  x.hub.claim(1, { mode: 'browse', label: 'Home', onLoading: () => heard.push('loading:Home') }); x.render();
  x.map().props.onReady(); x.map().props.onLoading();
  assert.deepEqual(heard, ['loading:Home']);
  x.hub.release(1); x.hub.claim(2, { mode: 'browse', label: 'Book', onReady: () => heard.push('ready:Book') }); x.render();
  assert.deepEqual(heard, ['loading:Home'], 'no stale ready before the rebooted page has drawn');
  x.map().props.onReady();
  assert.deepEqual(heard, ['loading:Home', 'ready:Book']);
  x.unmount();
}
{ // SceneMapView says a new page is loading for each run; a failure belongs to the run that failed.
  const h = hooks();
  let language = 'en', loads = 0;
  const scene = load('scene-map.tsx', sceneModules(h, { 'expo-router': { useIsFocused: () => true }, './map-host-state': { currentMapHost: () => null },
    './ui': { fill: t => t, maxScale: 2, useCopy: () => ({ c: { retry: 'Retry' }, language }) } }));
  const props = { mode: 'browse', fill: true, onLoading: () => loads++ };
  const render = () => h.run(() => scene.SceneMapView(props));
  let tree = render();
  assert.equal(loads, 1);
  walk(tree).find(n => n.type === 'MapPage').props.onFail(); tree = render();
  assert.ok(!walk(tree).some(n => n.type === 'MapPage') && walk(tree).some(n => n.type === 'Pressable'), 'a failed page shows Retry');
  language = 'ar'; tree = render();
  assert.equal(loads, 2, 'a language change boots a new page, which is loading');
  assert.equal(walk(tree).find(n => n.type === 'MapPage')?.key, 'ar:0', 'the new page is drawn, not the old failure');
  render();
  assert.equal(loads, 2, 'an ordinary render is not a new page');
  // MR-1: a failed page boots again by itself once the network or the person comes back, and only then.
  const page = () => walk(tree).find(n => n.type === 'MapPage');
  assert.equal(h.app, undefined, 'a page that works listens for nothing');
  for (const back of [() => { signals.noteUnreachable(); signals.noteReached(); }, () => h.app('active')]) {
    page().props.onFail(); render(); tree = render();
    assert.ok(!page(), 'a failure alone starts no loop');
    h.app('background'); tree = render(); assert.ok(!page());
    back(); tree = render(); assert.ok(page(), 'one more try without a tap');
  }
  h.unmount();
}

// Finding 3: a new scene starts clean, a screen without the 3D control is flat, and the pitch jump never cancels a refit.
{
  const ctx = { recenter: { style: { display: 'flex' } }, empty: { type: 'FeatureCollection', features: [] }, routeFramePoints: () => [], state: {},
    map: { getSource: () => ({ setData: data => { ctx.halo = data; } }) }, cancelAnimationFrame: id => { ctx.cancelled = id; } };
  runInNewContext(`let moved = true, frame = 7, at = 1, turned = 30, shown = { latitude: 1, longitude: 2 }, marker = { remove() { globalThis.removed = true; } };
    ${segment('let previousOverview = null;', 'function refit(')}
    previousOverview = {}; framed = 'x'; framedRef = [1]; drawnDriver = 'k';
    enterScene();
    globalThis.after = { moved, previousOverview, framed, framedRef, drawnDriver, shown, marker, at, turned };`, ctx);
  assert.deepEqual(plain(ctx.after), { moved: false, previousOverview: null, framed: '', framedRef: [], drawnDriver: '' },
    'nothing the last screen framed, panned or followed carries over');
  assert.equal(ctx.recenter.style.display, 'none', 'no Recenter left from the last screen');
  assert.ok(ctx.removed && ctx.cancelled === 7, 'the last car and its glide are gone');
  assert.deepEqual(plain(ctx.halo), plain(ctx.empty), 'and its accuracy halo');
  const wind = segment('window.wind = update => {', 'function centerPin(');
  assert.match(wind, /if \(newScene \|\| state.mode !== drawnMode\) closeCredits\(\)/, 'Home and pin credits never carry over');
  const events = [];
  const classes = new Set(['maplibregl-compact-show']);
  const credits = { open: true, classList: { contains: name => classes.has(name), remove: name => classes.delete(name) } };
  runInNewContext(segment('const reportCredits =', 'let creditsWired = false;') + 'closeCredits();', { credits, send: event => events.push(event.open) });
  assert.equal(credits.open, false, 'native details and the visual state collapse together');
  assert.deepEqual(events, [false]);
  assert.match(wind, /const newScene = update\.scene !== undefined && update\.scene !== drawnScene;/);
  assert.match(wind, /if \(newScene\) enterScene\(\);\n\s*if \('tilt' in update\) applyThreeD\(false\);[^\n]*\n\s*applyMode\(\);/, 'a new scene and a tilt change settle before any reframe');
}
{
  const layout = {};
  let pitch = 0;
  const map = { getLayer: () => true, setLayoutProperty: (id, k, v) => { layout[k] = v; }, setLayerZoomRange() {}, setPaintProperty() {}, getPitch: () => pitch,
    easeTo: o => { pitch = o.pitch; }, jumpTo: o => { pitch = o.pitch; } };
  const tilt = { style: {}, setAttribute() {} };
  const ctx = { map, state: { mode: 'route', tilt: true }, M: {}, buildingLayers: ['building-3d'], night: false, ready: true, webglLost: false, failed: false, announcedReady: true,
    config: {}, document: { getElementById: () => tilt }, still: () => false, pinning: () => false };
  runInNewContext(`${segment('let threeD = false;', 'tilt.onclick')} globalThis.on = v => { threeD = v; }; globalThis.apply = applyThreeD;`, ctx);
  ctx.on(true); ctx.apply(false);
  assert.equal(pitch, 40); assert.equal(layout.visibility, 'visible'); assert.equal(tilt.hidden, false);
  ctx.state.tiltHidden = true; ctx.apply(false);
  assert.equal(pitch, 40, 'hiding the 3D toggle behind an open sheet keeps active 3D pitch intact');
  assert.equal(layout.visibility, 'visible', 'and keeps 3D building extrusions enabled');
  assert.equal(tilt.hidden, true, 'while hiding the floating 3D/2D control so the sheet never slices it');
  ctx.state.tiltHidden = false; ctx.apply(false);
  assert.equal(tilt.hidden, false, 'closing the sheet restores the 3D/2D control');
  ctx.state.tilt = false; ctx.apply(false);
  assert.equal(pitch, 0, 'a screen without the 3D control (Book search) is flat at once, not stuck at 40°');
  assert.equal(layout.visibility, 'none'); assert.equal(tilt.hidden, true);
}
{
  const calls = [];
  const ctx = { state: { mode: 'route' }, map: { getMinZoom: () => 0, setMinZoom() {}, setPadding: () => calls.push('padding'), jumpTo: () => calls.push('jump') },
    minZoom: () => 0, drawPin() {}, pinEl: {}, pinBase: {}, canvasLabel() {}, free: () => false, pinning: () => false, still: () => false,
    mapEl: { classList: { toggle: (name, enabled) => calls.push([name, enabled]) } },
    applyThreeD: () => calls.push('threeD'), drawStops: () => calls.push('stops'), refit: () => calls.push('refit') };
  runInNewContext(`let drawnMode = 'pin', moved = true, pinDragged = true; ${segment('function applyMode()', "map.once('style.load'")} applyMode();`, ctx);
  assert.ok(calls.indexOf('threeD') >= 0 && calls.indexOf('threeD') < calls.indexOf('refit'), 'pin → route: the pitch settles first, so its jump cannot cancel the new fitBounds');
  assert.ok(calls.some(([name, enabled]) => name === 'placing-pin' && enabled === false), 'leaving pin mode returns credits to the lower corner');
}
{ // Live Day ↔ Night never repaints or records Wind's own layers as the basemap's.
  const touched = [];
  const layers = [{ id: 'water', type: 'fill' }, { id: 'road-casing', type: 'line' }, { id: 'road', type: 'line' }, { id: 'approach', type: 'line' }, { id: 'cars', type: 'symbol' }];
  const map = { getStyle: () => ({ layers }), getLayer: () => true, getPaintProperty: () => '#000', setPaintProperty: id => touched.push(id), getLayoutProperty: () => 'visible', setLayoutProperty() {} };
  const ctx = { map, config: { language: 'en' }, M: { water: '#0B1C24', casing: '#111' }, labelField: () => 'name' };
  runInNewContext(`let night = true; ${segment('const stylePaint = new Map()', '// Day ↔ Night on the running map')} globalThis.restyle = restyle;`, ctx);
  ctx.restyle(); ctx.restyle();
  assert.deepEqual([...new Set(touched)], ['water'], 'only basemap layers are themed');
}
{ // A Hebrew-only label in the same hit box never hides a named place beside it.
  const sent = [];
  const features = [{ properties: { name: 'בית מרקחת' }, geometry: { type: 'Point', coordinates: [35.2, 31.9] } },
    { properties: { name: 'Al-Amal', 'name:en': 'Al-Amal Pharmacy', class: 'pharmacy' }, geometry: { type: 'Point', coordinates: [35.21, 31.91] } }];
  const map = { getStyle: () => ({ layers: [{ id: 'poi_r1', type: 'symbol' }] }), queryRenderedFeatures: () => features };
  const ctx = { map, config: { language: 'en' }, send: m => sent.push(m), validPoint: p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) };
  runInNewContext(`${segment('const HEBREW =', 'const followOffset =')} globalThis.tap = placeTap;`, ctx);
  ctx.tap({ point: { x: 10, y: 10 }, lngLat: { lat: 0, lng: 0 } });
  assert.deepEqual(plain(sent), [{ type: 'poi', name: 'Al-Amal Pharmacy', latitude: 31.91, longitude: 35.21, class: 'pharmacy' }]);
}
{ // A reloaded page re-arms the centre guard: its old viewport is not reported over the centre the bridge sends it.
  const h = hooks();
  const bridge = load('map-bridge.ts', { react: h.react, './runtime-config': { mapReadyMs: () => 20_000 }, './client-diagnostics.ts': { clientDiagnostics: { record() {} } } });
  const centers = [], at = { latitude: 31.9, longitude: 35.2 };
  let api;
  const render = () => h.run(() => { api = bridge.useMapBridge({ mode: 'pin', center: at }, () => {}, { onFail() {}, onCenter: p => centers.push(plain(p)) }); });
  render(); api.receive(JSON.stringify({ type: 'drawing' })); render();
  api.receive(JSON.stringify({ type: 'gesture' })); // a finger took over: the guard is off
  api.receive(JSON.stringify({ type: 'drawing' })); render(); // the page reloaded and is sent its centre again
  api.receive(JSON.stringify({ type: 'center', latitude: 30, longitude: 34 }));
  assert.deepEqual(centers, [], 'the reloaded page’s stale viewport is ignored');
  api.receive(JSON.stringify({ type: 'center', ...at }));
  assert.deepEqual(centers, [at]);
  h.unmount();
}

// Finding 4: PinSheet keeps Confirm reachable at 200% text, clears the English attribution, and centres every renderer's pin.
{
  const math = load('map-math.ts', {});
  assert.deepEqual(plain(math.pinFrame({ top: 80, bottom: 240 })), { position: 'absolute', top: 0, bottom: 160, left: 0, right: 0 });
  assert.deepEqual(plain(math.pinFrame({ top: 60, bottom: 0, left: 340 })), { position: 'absolute', top: 60, bottom: 0, left: 340, right: 0 }, 'a side panel shifts it sideways');
  const sheet = read('../src/pin-sheet.tsx');
  assert.match(sheet, /<ScrollView style=\{\{ flexGrow: 0, flexShrink: 1, height: panel\.address \}\} keyboardShouldPersistTaps="handled">\n\s*<View accessible[\s\S]*?<\/ScrollView>[\s\S]*?<Button title=\{c\.confirmPin\}/,
    'the address scrolls in its fixed place while Confirm keeps its own');
  const { pinPanel } = await import('../src/pin-layout.ts');
  for (const scale of [1, 1.3, 1.6, 2]) for (const [width, height] of [[320, 568], [360, 640], [390, 844], [844, 390], [768, 1024]]) {
    const p = pinPanel({ scale, width, height, bottom: 24, labels: ['Confirm this place'] });
    assert.ok(p.confirm >= 52 && p.slot >= 48, 'Confirm and the postcode row keep a full 48dp touch height');
    assert.ok(p.height >= p.confirm + 24, `Confirm fits in the panel (${width}x${height} at ${scale})`);
    assert.ok(p.height <= height * 0.62, `the map keeps the rest (${width}x${height} at ${scale}: ${p.height})`);
  }
  assert.match(sheet, /style=\{\[styles\.controls, end, \{ bottom: pinFloat \+ space\[1\] \}, dragging && styles\.hidden\]\}/, 'the strip stands on the panel');
  assert.match(sheet, /<ScrollView style=\{\{ maxHeight: railRoom, flexGrow: 0 \}\}[^\n]*\n\s*<ControlStrip>/, 'the strip scrolls when text or the viewport leaves less room');
  assert.match(sheet, /\{zoomable && <IconButton icon="add"[\s\S]*\{zoomable && <IconButton icon="remove"/);
  assert.match(sheet, /\[title, label\?\.name, detail \|\| hint \|\| c\.pinSheetHint, spoken\]/, 'MAP.md §3: the pin’s title and coordinates are spoken');
  assert.match(read('../src/route-map.native.tsx'), /export const usePinZoom = \(\) => false;/, 'iOS (Apple or Google) has no zoom buttons');
  for (const file of ['route-map.tsx', 'route-map.android.tsx']) assert.match(read(`../src/${file}`), /usePinZoom = \(\) => useMapRenderer\('(web|android)'\) === 'maplibre'/);
  for (const file of ['route-map.native.tsx', 'google-map.native.tsx', 'google-map.web.tsx']) assert.match(read(`../src/${file}`), /<View style=\{pinFrame\(insets\)\}>/, `${file} centres its pin above the panel`);
}

// Finding 5: P-Place reads from the reading end, stays a peek (no empty 86% sheet), and a failed link is not an unhandled rejection.
{
  const place = read('../src/place-sheet.tsx');
  assert.match(place, /alignSelf: rtl \? 'flex-end' : 'flex-start'/);
  assert.match(place, /<MapSheet open=\{false\} onOpenChange=\{\(\) => undefined\} expandable=\{false\} scrollHeader/);
  assert.equal(place.match(/openLink\(/g)?.length, 2, 'both links go through openLink, which tells the person when one cannot open');
  assert.doesNotMatch(place, /Linking\.openURL/);
  const sheet = read('../src/map-sheet.tsx');
  const sheetGeometry = read('../src/map-sheet-geometry.ts');
  assert.match(sheet, /computeMapSheetLayout\(/, 'MapSheet delegates detent math to map-sheet-geometry');
  assert.match(sheetGeometry, /const expanded = !expandable\s*\?\s*peek\s*:/, 'a peek-only sheet never grows past its summary');
  assert.match(sheet, /\{expandable && <ScrollView ref=\{scrollRef\}/, 'and has no empty body to open into');
}

console.log('Map host, delta bridge, reverse cache, 3D buildings, live theme, place taps, GPU cars and Wave 1B review fixes passed');
