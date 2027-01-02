import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';
import * as model from '../src/model.ts';
import { copy, fill } from '../src/copy.ts';
const { aloud } = model;
const require = createRequire(import.meta.url);
const signals = require('../src/api-signals.ts'), appListeners = new Set();
const math = require('../src/map-math.ts');
const storage = require('../src/web-storage.ts');
const flush = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));

// Execute the real TSX with controllable hooks, SDK loading, DOM and clock.
// This checks lifecycle behavior, not browser rendering or real Google tiles.
function harness(file = 'google-map.web.tsx', deniedStorage = false, preferences = {}) {
  const slots = [], pending = [], timers = new Map(), frames = new Map(), maps = [], lines = [], overlays = [], hostRefs = new Set();
  let cursor = 0, serial = 0, now = 0, component, props, tree, loadResolve;
  const loading = new Promise(resolve => { loadResolve = resolve; });
  const element = () => ({ style: {}, children: [], events: new Map(),
    addEventListener(name, fn) { this.events.set(name, fn); }, removeEventListener(name) { this.events.delete(name); }, appendChild(child) { child.parent = this; this.children.push(child); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); } });
  const host = element();
  host.injected = []; host.injectJavaScript = value => host.injected.push(value);
  host.regions = []; host.animateToRegion = value => host.regions.push(value);
  host.fits = []; host.fitToCoordinates = (points, options) => host.fits.push({ points, options });
  const react = {
    useMemo: fn => fn(),
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }]; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index])))
        pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  class MapStub {
    constructor(el, options) { this.el = el; this.options = options; this.center = options.center; this.listeners = []; maps.push(this); }
    addListener(name, fn) { const listener = { name, fn, removed: false, remove() { this.removed = true; } }; this.listeners.push(listener); return listener; }
    emit(name) { for (const listener of this.listeners) if (!listener.removed && listener.name === name) listener.fn(); }
    getCenter() { return { lat: () => this.center.lat, lng: () => this.center.lng }; }
    setCenter(center) { this.center = center; }
    fitBounds(bounds) { this.bounds = bounds; }
    getDiv() { return this.el; }
    setZoom() {}
    panTo(center) { this.center = center; }
  }
  class Overlay {
    constructor(options) { this.options = options; this.map = options.map; this.path = options.path; overlays.push(this); if ('path' in options) lines.push(this); }
    setMap(map) { this.map = map; }
    setPath(path) { this.path = path; }
    setVisible() {}
    setOpacity() {}
    setCenter() {}
    setRadius() {}
    setPosition() {}
    setIcon(value) { this.icon = value; }
    set() {}
  }
  const sdk = { Map: MapStub, Polyline: Overlay, Circle: Overlay, Marker: Overlay,
    LatLng: class { constructor(lat, lng) { this.lat = lat; this.lng = lng; } },
    LatLngBounds: class { constructor() { this.points = []; } extend(point) { this.points.push(point); } },
    event: { clearInstanceListeners(map) { map.cleared = true; map.listeners.forEach(listener => listener.remove()); } },
  };
  const modules = { react, 'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', Modal: 'Modal', ScrollView: 'ScrollView', useWindowDimensions: () => preferences.window ?? { height: 844 },
    AppState: { addEventListener: () => ({ remove() {} }) },
    Platform: { OS: preferences.platform ?? 'web' }, StyleSheet: { create: value => value, absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 } } },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' }, './map-math': math, './route-preview': { __esModule: true, default: 'RoutePreview' },
    ...themeModules('./'),
    './ui': { Button: 'Button', IconButton: 'IconButton', Txt: 'Txt', focusRing: () => ({}), isKeyboardFocus: () => false, webNoOutline: {}, fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key])), useCopy: () => ({ rtl: !!preferences.rtl, c: { retry: 'Retry', routeOnMap: 'Route map', routeFromTo: '{from} to {to}', pinHint: 'Move the map to select the pin', pinPositionFailed: 'Positioning failed', confirmPin: 'Confirm pin', useLocation: 'Use location', locating: 'Locating', locationManual: 'Choose manually', locationPermissionBlocked: 'Location blocked', presence_open_settings: 'Open settings', locationInaccurate: 'Inaccurate', pinOutsideArea: 'Outside', pinCoordinatesSpoken: 'Pin at {lat}, {lng}' } }) },
    './route-map': { PinMap: 'PinMap', usePinZoom: () => preferences.zoom !== false }, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    // The full-screen pin names what is under it; the request is a boundary here (src/reverse-place.ts has its own test).
    './reverse-place': { reversePlace: () => new Promise(() => {}), reverseKey: (point, language) => `${point.latitude},${point.longitude},${language}` }, './map-aerial': { useAerialMode: () => ({ aerial: false, toggle() {}, fallback() {} }) }, './postcode-line': { PostcodeLine: 'PostcodeLine' }, './place-detail': { placeDetail: () => '' }, './model': { isolate: text => text, aloud },
    './pin-layout': require('../src/pin-layout.ts'), './wind-kit': { ControlStrip: 'ControlStrip', Skeleton: 'Skeleton' },
    './customer-location': require('../src/customer-location.ts'),
    'react-native-webview': { WebView: 'WebView' }, './api': { API_URL: 'https://api.example.test' },
    './google-map.native': { __esModule: true, default: 'GoogleRouteMap', PinMap: 'GooglePinMap' },
    './map-provider-boundary': { MapProviderBoundary: 'MapProviderBoundary' },
    'react-native-maps': { __esModule: true, default: 'MapView', Marker: 'Marker', Circle: 'Circle' }, './motion': { useReducedMotion: () => !!preferences.still },
    './route-map.native': { Car: 'Car' },
    './google-maps-loader': { loadGoogleMaps: () => loading }, './web-storage': storage,
    'expo-secure-store': {},
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: { googleMaps: { web: true } } } } },
    './map-mode': { useMapMode: () => ['google', () => {}], currentMapMode: () => 'google' },
    './map-provider': require('../src/map-provider.ts'),
    './runtime-config': { mapReadyMs: () => 20_000, effectiveRuntime: () => ({ values: { mapReadyTimeoutMs: 20_000 }, mapProviders: { initialMapProvider: 'baseline' } }), subscribeRuntime: () => () => {} },
    './client-diagnostics.ts': { clientDiagnostics: { record() {}, clear() {} } },
    './map-failures': require('../src/map-failures.ts'), './use-text-scale': { useTextScale: () => 1 },
    './use-modal-a11y': { useModalA11y: () => {} },
  };
  Object.assign(modules, preferences.modules);
  const context = { exports: {}, require: name => modules[name] ?? require(name), process: { env: {} }, AbortController, Error,
    document: { createElement: element, documentElement: preferences.viewport }, setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, delay }); return id; },
    clearTimeout: id => timers.delete(id), requestAnimationFrame: fn => { const id = ++serial; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id), performance: { now: () => now } };
  if (deniedStorage) Object.defineProperty(context, 'localStorage', { get() { throw new Error('Storage denied'); } });
  const compile = name => ts.transpileModule(readFileSync(new URL('../src/' + name, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  // The WebView page runs on the real bridge, with this harness's hooks and clock.
  const bridge = { exports: {} };
  runInNewContext(compile('map-bridge.ts'), { ...context, exports: bridge.exports }, { filename: 'map-bridge.ts' });
  modules['./map-bridge'] = bridge.exports;
  // The real recovery hook, on this harness's hooks and an app whose return is told by hand.
  const recovery = { exports: {} };
  runInNewContext(compile('map-recovery.ts'), { exports: recovery.exports, require: name => name === './api-signals.ts' ? signals : name === 'react-native'
    ? { AppState: { addEventListener: (_event, fn) => { appListeners.add(fn); return { remove: () => appListeners.delete(fn) }; } } } : modules[name] }, { filename: 'map-recovery.ts' });
  modules['./map-recovery'] = recovery.exports;
  const source = compile(file);
  const internal = file === 'route-map.native.tsx' ? '\nexports.TestPin = ApplePin; exports.TestRoute = AppleRouteMap;' : '';
  runInNewContext(source + internal, context, { filename: file });
  function attach(node) { if (!node || typeof node !== 'object') return;
    if (node.props?.ref) { node.props.ref.current = host; hostRefs.add(node.props.ref); }
    const children = node.props?.children; for (const child of Array.isArray(children) ? children : [children]) attach(child); }
  const render = (nextComponent = component, nextProps = props) => {
    component = nextComponent; props = nextProps; cursor = 0; tree = component(props); attach(tree);
    while (pending.length) pending.shift()();
    // A device lays the pin sheet out after its first frame, and the map mounts at the measured height: send that event once.
    const box = file === 'pin-sheet.tsx' && !measured ? laidOut(tree) : undefined;
    if (box) { measured = true; box({ nativeEvent: { layout: { height: 400 } } }); return render(); }
    return tree;
  };
  let measured = false;
  function laidOut(node) {
    if (!node || typeof node !== 'object') return;
    if (node.props?.onLayout) return node.props.onLayout;
    for (const child of [node.props?.children].flat()) { const found = laidOut(child); if (found) return found; }
  }
  return { exports: context.exports, host, maps, lines, overlays, sdk, render,
    frame(time) { now = time; const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn(time)); },
    resolveSdk: () => loadResolve(sdk),
    deadline(delay = 25_000) { for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.fn(); } },
    get tree() { return tree; },
    unmount() { for (const ref of hostRefs) ref.current = null;
      for (const slot of slots) slot?.cleanup?.(); },
  };
}
const first = { latitude: 31.9, longitude: 35.2 }, latest = { latitude: 32.2, longitude: 35.3 };
function find(node, type, title) {
  if (!node || typeof node !== 'object') return;
  if (node.type === type && (!title || node.props.title === title || node.props.label === title)) return node.props;
  for (const child of [node.props?.children].flat()) { const found = find(child, type, title); if (found) return found; }
}
{
  const h = harness(); let failed = 0;
  h.render(h.exports.PinMap, { center: first, onChange() {}, onFail: () => failed++ });
  h.deadline(); h.render(); h.resolveSdk(); await flush();
  assert.equal(failed, 1);
  assert.equal(h.maps.length, 0, 'a late Google SDK must not construct a map after the deadline');
  h.unmount();
}
for (const file of ['google-map.native.tsx', 'route-map.native.tsx']) {
  const h = harness(file), seen = [];
  const props = { center: first, onChange: point => seen.push(point) };
  h.render(file === 'google-map.native.tsx' ? h.exports.PinMap : h.exports.TestPin, props);
  h.render(undefined, { ...props, center: latest });
  find(h.tree, 'MapView').onRegionChangeComplete(first);
  assert.equal(seen.length, 0, file + ': an old native center cannot replace a target received before readiness');
  const map = find(h.tree, 'MapView'); (map.onMapLoaded ?? map.onMapReady)(); h.render();
  assert.deepEqual(plain(h.host.regions.at(-1)), { ...latest, latitudeDelta: 0.01, longitudeDelta: 0.01 });
  h.unmount();
}
for (const file of ['google-map.native.tsx', 'route-map.native.tsx']) for (const completion of ['missing', 'completed', 'gesture']) {
  const h = harness(file); let failures = 0;
  const props = { center: first, onChange() {}, onFail: () => failures++ };
  h.render(file === 'google-map.native.tsx' ? h.exports.PinMap : h.exports.TestPin, props);
  const map = find(h.tree, 'MapView'); (map.onMapLoaded ?? map.onMapReady)(); h.render();
  assert.equal(map.accessibilityLabel, 'Move the map to select the pin');
  h.render(undefined, { ...props, center: latest });
  if (completion === 'completed') find(h.tree, 'MapView').onRegionChangeComplete(latest);
  if (completion === 'gesture') find(h.tree, 'MapView').onPanDrag();
  h.deadline(20_000);
  assert.equal(failures, completion === 'missing' ? 1 : 0, file + ': positioning deadline respects completion and gestures');
  h.unmount();
}
for (const rtl of [false, true]) for (const file of ['google-map.native.tsx', 'route-map.native.tsx']) {
  const h = harness(file, false, { rtl });
  h.render(file === 'google-map.native.tsx' ? h.exports.default : h.exports.TestRoute, { pickup: first, dropoff: latest, pickupTitle: 'A', dropoffTitle: 'B' });
  const map = find(h.tree, 'MapView');
  const label = map.accessibilityLabel;
  assert.ok(label?.startsWith('Route map: A to B') && !/[←→]/.test(label), file + ': native route is described in words, never a spoken arrow');
  if (file === 'google-map.native.tsx') assert.equal(map.onTouchStart, undefined, 'Google Recenter waits for a camera gesture, not a no-op touch');
  h.unmount();
}

// Pickup sheets must acquire a real fix, then wait for the visible camera to agree before confirming.
{
  const h = harness('pin-sheet.tsx'); let resolveFix, signal, confirmed;
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: next => { signal = next; return new Promise(resolve => { resolveFix = resolve; }); }, onConfirm: point => { confirmed = point; } });
  find(h.tree, 'PinMap').onReady(); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true);
  resolveFix(latest); await flush(); h.render();
  assert.deepEqual(plain(find(h.tree, 'PinMap').center), latest);
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true, 'GPS completion alone is not camera completion');
  find(h.tree, 'PinMap').onChange(first); h.render();
  assert.deepEqual(plain(find(h.tree, 'PinMap').center), latest, 'old initial camera event cannot overwrite GPS');
  find(h.tree, 'PinMap').onChange(latest); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false);
  find(h.tree, 'Button', 'Confirm pin').onPress();
  assert.deepEqual(plain(confirmed), latest);
  h.unmount(); assert.equal(signal.aborted, true);
}
{
  const h = harness('pin-sheet.tsx'); let resolveFix, signal;
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: next => { signal = next; return new Promise(resolve => { resolveFix = resolve; }); }, onConfirm() {} });
  const pin = find(h.tree, 'PinMap'); pin.onReady(); pin.onGesture(); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true, 'a gesture cannot confirm the previous pin before its camera settles');
  assert.ok(JSON.stringify(h.tree).includes('"pointerEvents":"none"') && JSON.stringify(h.tree).includes('"opacity":0'), 'floating map controls and Confirm recede while dragging');
  h.deadline(20_000); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true, 'a continuing drag is never confirmable');
  assert.ok(!JSON.stringify(h.tree).includes('Positioning failed'), 'the GPS timeout does not apply to a continuing drag');
  find(h.tree, 'PinMap').onChange({ latitude: 31.91, longitude: 35.21 }); h.render();
  assert.equal(signal.aborted, true, 'a user gesture cancels collection immediately');
  resolveFix(latest); await flush(); h.render();
  assert.deepEqual(plain(find(h.tree, 'PinMap').center), { latitude: 31.91, longitude: 35.21 }, 'late GPS cannot overwrite the manual pin');
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false);
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx'); let starts = 0;
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: async () => { if (++starts === 1) throw new Error('unavailable'); return latest; }, onConfirm() {} });
  find(h.tree, 'PinMap').onReady(); await flush(); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true, 'a failed fix never silently confirms the fallback city');
  assert.ok(JSON.stringify(h.tree).includes('Choose manually'));
  find(h.tree, 'IconButton', 'Use location').onPress(); await flush(); h.render();
  find(h.tree, 'PinMap').onChange(latest); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false, 'retry recovers');
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx'); let starts = 0;
  h.render(h.exports.default, { start: latest, onLocate: async () => { starts++; return first; }, onConfirm() {} });
  find(h.tree, 'PinMap').onReady(); h.render();
  assert.equal(starts, 0, 'an existing manual or saved pin does not start GPS');
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false);
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx'); let resolveFix, signal;
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: next => { signal = next; return new Promise(resolve => { resolveFix = resolve; }); }, onConfirm() {} });
  h.unmount(); resolveFix(latest); await flush();
  assert.equal(signal.aborted, true, 'closing cancels a pending native/browser fix');
}
{
  const h = harness('pin-sheet.tsx');
  h.render(h.exports.default, { start: latest, onLocate: async () => { throw new Error('unavailable'); }, onConfirm() {} });
  find(h.tree, 'PinMap').onReady(); h.render();
  find(h.tree, 'IconButton', 'Use location').onPress(); await flush(); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false, 'a failed retry keeps the visible saved or manual pin confirmable');
  h.unmount();
}
// The baseline provider's keyboard movement sends onMoving even when no gesture follows.
for (const rtl of [false, true]) for (const scale of [1, 2]) {
  const dimensions = { width: 320, height: 568 }, viewport = { clientWidth: 320, clientHeight: 568 };
  const language = rtl ? 'ar' : 'en', c = copy[language];
  const preferences = { rtl, window: dimensions, viewport, modules: { './use-text-scale': { useTextScale: () => scale },
    './ui': { Button: 'Button', IconButton: 'IconButton', Txt: 'Txt', fill,
      useCopy: () => ({ c, language, rtl, row: rtl ? 'row-reverse' : 'row' }) } } };
  const h = harness('pin-sheet.tsx', false, preferences);
  let resolveFix, signal, confirmed;
  const manual = { latitude: 31.91, longitude: 35.21 };
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: s => { signal = s; return new Promise(r => { resolveFix = r; }); }, onConfirm: point => { confirmed = point; } });
  find(h.tree, 'PinMap').onReady(); h.render();
  find(h.tree, 'PinMap').onMoving?.(); h.render();
  assert.equal(signal.aborted, true, 'keyboard movement without dragstart cancels GPS');
  assert.equal(find(h.tree, 'Button', c.confirmPin).disabled, true, 'moving pin cannot confirm before settle');
  viewport.clientWidth = 568; viewport.clientHeight = 320; h.render();
  assert.equal(find(h.tree, 'PinMap').height, 320, 'map follows the actual rotated viewport despite a stale RN window');
  find(h.tree, 'PinMap').onChange(manual); h.render();
  resolveFix(latest); await flush(); h.render();
  assert.deepEqual(plain(find(h.tree, 'PinMap').center), manual);
  find(h.tree, 'PinMap').onFail(); h.render();
  assert.equal(find(h.tree, 'Button', c.confirmPin), undefined, 'failed map cannot confirm the manual point');
  find(h.tree, 'PinMap').onLoading(); h.render();
  assert.equal(find(h.tree, 'Button', c.confirmPin).disabled, true, 'Retry remains unready until the replacement is shown');
  find(h.tree, 'PinMap').onReady(); h.render();
  // Mid-drag map reload or failure must restore controls (not leave dragging=true / pointerEvents="none") and clear open credits.
  find(h.tree, 'PinMap').onCredits(true); h.render();
  find(h.tree, 'PinMap').onGesture(); h.render();
  find(h.tree, 'PinMap').onLoading(); h.render();
  assert.equal(find(h.tree, 'IconButton', c.useLocation)?.disabled, false, 'onLoading mid-drag clears dragging so controls stay reachable');
  assert.equal(JSON.stringify(h.tree).includes('"pointerEvents":"none"'), false, 'onLoading mid-drag does not leave control rail inert');
  find(h.tree, 'PinMap').onReady(); h.render();
  find(h.tree, 'PinMap').onChange(manual); h.render();
  find(h.tree, 'Button', c.confirmPin).onPress();
  assert.deepEqual(plain(confirmed), manual, 'the new ready map confirms only the retained manual point');
  h.unmount();
  // A denied auto-fix never selects the fallback. Closing a pending retry aborts that request;
  // a newly opened saved pin is a distinct instance, unaffected when the previous promise resolves.
  const denied = harness('pin-sheet.tsx', false, preferences);
  let attempts = 0, late, closingSignal;
  denied.render(denied.exports.default, { start: first, autoLocate: true, onLocate: next => {
    if (++attempts === 1) return Promise.reject(new Error('blocked'));
    closingSignal = next; return new Promise(resolve => { late = resolve; });
  }, onConfirm() { assert.fail('an unselected fallback must not confirm'); } });
  find(denied.tree, 'PinMap').onReady(); await flush(); denied.render();
  assert.equal(find(denied.tree, 'Button', c.confirmPin).disabled, true);
  assert.ok(JSON.stringify(denied.tree).includes(c.locationPermissionBlocked), 'permission denial names the reason');
  find(denied.tree, 'IconButton', c.useLocation).onPress(); denied.render();
  denied.unmount(); assert.equal(closingSignal.aborted, true);
  const reopened = harness('pin-sheet.tsx', false, preferences);
  let reopenedPoint;
  reopened.render(reopened.exports.default, { start: manual, onConfirm: point => { reopenedPoint = point; } });
  late(latest); await flush(); find(reopened.tree, 'PinMap').onReady(); reopened.render();
  find(reopened.tree, 'Button', c.confirmPin).onPress();
  assert.deepEqual(plain(reopenedPoint), manual, 'reopened pin is not changed by the closed picker');
  reopened.unmount();
}
console.log('Pickup sheet: fresh fix, visible camera agreement, gesture/close cancellation, failure/retry and saved-pin preservation passed');
{
  const h = harness('pin-sheet.tsx'); let rejectOld, resolveNew, starts = 0;
  h.render(h.exports.default, { start: first, autoLocate: true, onConfirm() {}, onLocate: () => ++starts === 1
    ? new Promise((_resolve, reject) => { rejectOld = reject; }) : new Promise(resolve => { resolveNew = resolve; }) });
  find(h.tree, 'PinMap').onGesture(); h.render();
  find(h.tree, 'IconButton', 'Use location').onPress(); h.render();
  rejectOld(new Error('unavailable')); await flush(); h.render();
  assert.equal(find(h.tree, 'IconButton', 'Locating')?.disabled, true, 'an aborted request cannot clear a newer location attempt');
  assert.equal(find(h.tree, 'IconButton', 'Locating')?.icon, 'hourglass-outline', 'an aborted request keeps the locating indicator');
  resolveNew(latest); await flush(); h.render();
  find(h.tree, 'PinMap').onReady(); find(h.tree, 'PinMap').onChange(latest); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false);
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx');
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: async () => latest, onConfirm() {} });
  find(h.tree, 'PinMap').onReady(); await flush(); h.render();
  h.deadline(20_000); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, true, 'a camera timeout cannot confirm an unseen GPS target');
  assert.ok(JSON.stringify(h.tree).includes('Positioning failed'));
  find(h.tree, 'PinMap').onGesture(); find(h.tree, 'PinMap').onChange(first); h.render();
  assert.equal(find(h.tree, 'Button', 'Confirm pin').disabled, false, 'manual selection recovers after timeout');
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx', false, { still: true });
  h.render(h.exports.default, { start: first, onConfirm() {} });
  assert.equal(h.tree.props.animationType, 'none', 'reduced motion disables the picker slide');
  h.unmount();
}
{ // Wave 1B review, finding 4: +/- only where the renderer takes a zoom; the address scrolls above Confirm; the pin's spot is spoken.
  const all = (node, type, out = []) => { if (!node || typeof node !== 'object') return out; if (node.type === type) out.push(node.props);
    for (const child of [node.props?.children].flat()) all(child, type, out); return out; };
  for (const rtl of [false, true]) for (const [width, height, stale] of [[320, 480], [568, 320], [568, 320, true], [320, 480, true]]) {
    const h = harness('pin-sheet.tsx', false, { rtl, window: stale ? { width: height, height: width } : { width, height },
      viewport: stale ? { clientWidth: width, clientHeight: height } : undefined, modules: { './use-text-scale': { useTextScale: () => 2 } } });
    h.render(h.exports.default, { start: first, onConfirm() {} });
    assert.equal(find(h.tree, 'PinMap').height, height);
    const strips = all(h.tree, 'View').map(v => Object.assign({}, ...[v.style].flat()))
      .filter(s => s.position === 'absolute' && s.bottom > 0 && (s.left > 0 || s.right > 0));
    assert.equal(strips.length, 1);
    assert.ok(strips[0][rtl || width > height ? 'left' : 'right'] > 0, 'keep the tools opposite map credits');
    h.unmount();
  }
  for (const zoom of [true, false]) {
    const h = harness('pin-sheet.tsx', false, { zoom });
    h.render(h.exports.default, { start: first, onConfirm() {} });
    assert.equal(all(h.tree, 'IconButton').filter(b => b.icon === 'add' || b.icon === 'remove').length, zoom ? 2 : 0,
      zoom ? 'the baseline page has working zoom buttons' : 'Apple and Google pins show no zoom buttons that would do nothing');
    assert.ok(all(h.tree, 'ScrollView').some(scroll => find({ props: scroll }, 'View')?.accessible), 'the address sits in a scroll view at large text');
    h.unmount();
  }
  const h = harness('pin-sheet.tsx');
  h.render(h.exports.default, { start: first, onConfirm() {} });
  find(h.tree, 'PinMap').onReady(); h.render();
  const address = all(h.tree, 'View').find(v => v.accessible);
  assert.match(address.accessibilityLabel, /Pin at 31\.90000, 35\.20000$/, 'TalkBack hears where the pin is');
  h.unmount();
}
function savedPlacesScreen(language, data, calls, confirm = () => { throw new Error('unexpected confirmation'); }) {
  const ui = Object.fromEntries('Button Choices Empty ErrorText Field Header ListGroup ListRow Loading Screen Txt'.split(' ').map(name => [name, name]));
  return harness('app/places.tsx', false, { modules: {
    'react-native': { BackHandler: { addEventListener: () => ({ remove() {} }) }, View: 'View', AccessibilityInfo: { announceForAccessibility() {} } },
    'expo-router': { Redirect: 'Redirect', router: { setParams() {}, canGoBack: () => false, back() {}, replace() {} }, useLocalSearchParams: () => ({}) },
    '../model': model, '../pin-sheet': { __esModule: true, default: 'PinSheet' },
    '../api': { api: async (...args) => { calls.push(args); return data; }, useApi: () => ({ data, setData() {}, reload() {} }) },
    '../pickup-location': { pickupLocation: async () => ({ ok: false }), rememberedHere: () => null },
    '../ui': { ...ui, useCopy: () => ({ c: copy[language], language }), haptic: { success() {} }, fill, confirm },
    '../session': { useSession: () => ({ me: { user: { role: 'customer' } } }) },
    '../wind-kit': { SkeletonList: 'SkeletonList' }, '../theme': { space: {} },
  } });
}

for (const language of ['en', 'ar']) for (const label of ['home', 'work']) for (const scenario of ['occupied', 'vacant', 'same row']) {
  const c = copy[language], calls = [], dialogs = [];
  const draft = { id: 1, label: scenario === 'same row' ? label : 'other', city: 'ramallah', note: 'First' };
  const prior = { id: 2, label, city: 'ramallah', note: 'Previous' };
  const screen = savedPlacesScreen(language, { saved: scenario === 'occupied' ? [draft, prior] : [draft], recent: [] },
    calls, (message, replace, yes, no) => dialogs.push({ message, replace, yes, no }));
  screen.render(screen.exports.default, {});
  find(screen.tree, 'ListRow').onPress(); screen.render();
  find(screen.tree, 'Choices').onChange(label);
  find(screen.tree, 'Field').onChangeText('  Revised landmark  ');
  screen.render(); find(screen.tree, 'Button', c.save).onPress();
  if (scenario === 'occupied') {
    assert.equal(dialogs[0].message, fill(c.savedPlaceReplaceConfirm, { label: c[`place_${label}`] }));
    assert.equal(dialogs[0].yes, c.savedPlaceReplace);
    assert.equal(dialogs[0].no, c.cancel);
    assert.equal(calls.length, 0, 'no PATCH before explicit Replace');
    dialogs.shift(); // Cancel just dismisses the native Alert; only Replace has an action.
    await flush(); screen.render();
    assert.equal(calls.length, 0);
    assert.equal(find(screen.tree, 'Choices').value, label, 'Cancel preserves the pending draft label');
    assert.equal(find(screen.tree, 'Field').value, '  Revised landmark  ', 'Cancel preserves the pending note');
    find(screen.tree, 'Button', c.save).onPress();
    dialogs.shift().replace();
  } else assert.equal(dialogs.length, 0, 'vacant label or same row saves without a prompt');
  await flush();
  assert.deepEqual(plain(calls), [['/me/places/1', { label, note: 'Revised landmark' }, 'PATCH']]);
  screen.unmount();
}

{ // Saved-place PATCH cannot change city. Use the actual screen callback on the actual pin modal.
  for (const language of ['en', 'ar']) {
    const calls = [], c = copy[language];
    const { latitude, longitude } = model.city('ramallah');
    const original = { latitude, longitude };
    const otherCity = model.city('hebron');
    const { latitude: overlapLat, longitude: overlapLng } = model.city('bireh');
    const overlap = { latitude: overlapLat, longitude: overlapLng };
    const justInside = { latitude: latitude + 0.1797, longitude };
    const justOutside = { latitude: latitude + 0.1800, longitude };
    assert.ok(model.withinCityRange('ramallah', justInside), 'fixture just inside normal bound');
    assert.ok(!model.withinCityRange('ramallah', justOutside), 'fixture just outside normal bound');
    assert.equal(model.nearestCity(overlap), 'bireh');
    assert.ok(model.withinCityRange('ramallah', overlap), 'Al-Bireh also satisfies the server bound for Ramallah');
    const data = { saved: [{ id: 1, label: 'other', city: 'ramallah', note: 'Landmark', point: original, pinSaved: true }], recent: [] };
    const screen = savedPlacesScreen(language, data, calls);
    screen.render(screen.exports.default, {});
    find(screen.tree, 'ListRow').onPress();
    screen.render(); find(screen.tree, 'Button', c.setOnMap).onPress(); screen.render();
    let props = find(screen.tree, 'PinSheet');
    assert.deepEqual(plain(props.start), original);
    const msg = fill(c.savedPlacePinInsideCity, { city: model.city('ramallah')[language] });
    assert.ok(msg.includes(model.city('ramallah')[language]));
    const pin = harness('pin-sheet.tsx');
    pin.render(pin.exports.default, props);
    find(pin.tree, 'PinMap').onReady(); pin.render();
    const move = point => { const map = find(pin.tree, 'PinMap'); map.onGesture(); map.onChange(point); pin.render(); };
    for (const invalid of [otherCity, justOutside]) {
      move(invalid);
      const confirm = find(pin.tree, 'Button', 'Confirm pin');
      assert.equal(confirm.disabled, true);
      assert.equal(confirm.hint, msg);
      confirm.onPress();
      screen.render();
      assert.ok(find(screen.tree, 'PinSheet'), 'invalid pin cannot close the map or modify a saved place');
      assert.equal(calls.length, 0);
    }
    props.onClose(); pin.unmount(); screen.render();
    assert.equal(find(screen.tree, 'PinSheet'), undefined);
    find(screen.tree, 'Button', c.setOnMap).onPress(); screen.render();
    props = find(screen.tree, 'PinSheet');
    assert.deepEqual(plain(props.start), original, 'cancel keeps the previous draft pin');
    const refreshed = harness('pin-sheet.tsx');
    refreshed.render(refreshed.exports.default, props);
    find(refreshed.tree, 'PinMap').onReady(); refreshed.render();
    for (const valid of [justInside, overlap]) {
      const map = find(refreshed.tree, 'PinMap'); map.onGesture(); map.onChange(valid); refreshed.render();
      assert.equal(find(refreshed.tree, 'Button', 'Confirm pin').disabled, false);
    }
    find(refreshed.tree, 'Button', 'Confirm pin').onPress(); screen.render();
    assert.equal(find(screen.tree, 'PinSheet'), undefined); assert.equal(calls.length, 0, 'confirm changes only the draft');
    find(screen.tree, 'Button', c.save).onPress(); await flush();
    assert.deepEqual(plain(calls), [['/me/places/1', { label: 'other', note: 'Landmark', point: { latitude: overlap.latitude, longitude: overlap.longitude } }, 'PATCH']]);
    screen.unmount(); refreshed.unmount();
  }
}
{ // Apple and Google pins (no camera padding) centre their own frame on the free area, so the drawn pin is the reported centre.
  for (const [file, name] of [['route-map.native.tsx', 'TestPin'], ['google-map.native.tsx', 'PinMap'], ['google-map.web.tsx', 'PinMap']]) {
    const h = harness(file);
    h.render(h.exports[name], { center: first, onChange() {}, height: 800, insets: { top: 80, bottom: 240 } });
    const frame = [h.tree.props.children].flat()[0];
    assert.deepEqual(plain(frame.props.style), { position: 'absolute', top: 0, bottom: 160, left: 0, right: 0 },
      `${file}: the map's frame is centred between the top bar and the panel`);
    h.unmount();
  }
}
{
  const h = harness('pin-sheet.tsx', false, { platform: 'android', window: { width: 320, height: 568, fontScale: 2 } });
  const notice = h.render(h.exports.PinLocationNotice, { message: 'Location blocked', top: 128, bottom: 94, onError() {} });
  const scroll = notice.props.children;
  assert.equal(scroll.type, 'ScrollView');
  assert.equal(scroll.props.contentContainerStyle.flexDirection ?? 'column', 'column', 'Settings has its own row');
  assert.equal(scroll.props.children[1].props.title, 'Open settings');
  assert.equal(scroll.props.children[0].props.children.props.children, 'Location blocked');
  assert.ok(scroll.props.style.maxHeight >= 48 && 128 + 4 + scroll.props.style.maxHeight < (568 + 128 - 94) / 2 - 40, 'notice clears the raised pin');
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx', false, { platform: 'android', window: { width: 568, height: 320, fontScale: 2 } });
  const notice = h.render(h.exports.PinLocationNotice, { message: 'Location blocked', top: 126, bottom: 94, onError() {} });
  assert.ok(notice.props.style.at(-1).left >= 568 / 2 + 24, 'landscape notice stays beside the pin');
  assert.ok(notice.props.children.props.style.maxHeight >= 48);
  h.unmount();
}
// RN Web may still report the previous orientation when the DOM and map already rotated.
// The location-denied notice must use the same viewport as the pin panel, in either direction.
for (const language of ['en', 'ar']) for (const fontScale of [1, 2]) for (const [width, height, previousWidth, previousHeight] of [
  [568, 320, 320, 568], [320, 568, 568, 320], [390, 844, 844, 390], [844, 390, 390, 844],
]) {
  const landscape = width > height;
  const top = 82, bottom = landscape ? height - top - 50 : 188;
  const h = harness('pin-sheet.tsx', false, {
    platform: 'web', rtl: language === 'ar', window: { width: previousWidth, height: previousHeight, fontScale },
    viewport: { clientWidth: width, clientHeight: height },
  });
  const message = copy[language].locationPermissionDenied;
  const notice = h.render(h.exports.PinLocationNotice, { message, top, bottom, onError() {} });
  const box = Object.assign({}, ...[notice.props.style].flat());
  const scroll = notice.props.children;
  if (landscape) assert.ok(box.left >= width / 2 + 24, 'denied-location notice clears the pin in the newly rotated landscape');
  else assert.ok(box.left < width / 2 && top + 4 + scroll.props.style.maxHeight < (height + top - bottom) / 2,
    'portrait notice returns above the pin instead of staying off-screen');
  assert.equal(scroll.props.children[0].props.children.props.children, message, 'retain the actual localized recovery instruction');
  h.unmount();
}
{
  const h = harness('pin-sheet.tsx'); const requests = [];
  h.render(h.exports.default, { start: first, autoLocate: true, onLocate: async (_signal, canRequest) => {
    requests.push(canRequest); throw new Error('prompt');
  }, onConfirm() {} });
  await flush(); h.render();
  assert.deepEqual(requests, [false], 'automatic opening only checks existing permission');
  find(h.tree, 'IconButton', 'Use location').onPress(); await flush(); h.render();
  assert.deepEqual(requests, [false, true], 'system permission is requested only by the location button');
  h.unmount();
}
{
  const h = harness('map-page.native.tsx'); const changed = [];
  const props = { config: { mode: 'pin', center: first }, height: 320, update: { center: first }, onFail() {}, onCenter: point => changed.push(point) };
  h.render(h.exports.MapPage, props);
  assert.equal(find(h.tree, 'WebView').source.uri.split('#')[0], 'https://api.example.test/map/v1/map.html');
  h.render(undefined, { ...props, update: { center: latest } });
  const message = value => find(h.tree, 'WebView').onMessage({ nativeEvent: { data: JSON.stringify(value) } });
  message({ type: 'drawing' });
  message({ type: 'center', ...first });
  assert.equal(changed.length, 0, 'initial city camera cannot overwrite GPS arriving before style load');
  h.render();
  assert.ok(h.host.injected.at(-1).includes(JSON.stringify(latest)));
  message({ type: 'center', ...latest });
  assert.deepEqual(plain(changed), [latest]);
  h.unmount();
}
{
  const h = harness('map-page.native.tsx'); let gestures = 0;
  const props = { config: { mode: 'pin', center: first }, height: 320, update: { center: first }, onFail() {}, onGesture() { gestures++; } };
  h.render(h.exports.MapPage, props);
  const message = value => find(h.tree, 'WebView').onMessage({ nativeEvent: { data: JSON.stringify(value) } });
  message({ type: 'drawing' }); h.render();
  h.render(undefined, { ...props, update: { center: latest } });
  assert.ok(h.host.injected.at(-1).includes(JSON.stringify(latest)), 'a late GPS fix crosses the Android bridge');
  const count = h.host.injected.length;
  message({ type: 'gesture' }); assert.equal(gestures, 1);
  message({ type: 'center', ...first });
  h.render(undefined, { ...props, update: { center: first } });
  assert.equal(h.host.injected.length, count, 'a reported gesture center is never echoed as a camera command');
  h.unmount();
}
{
  const h = harness('map-page.native.tsx');
  const center = { latitude: 31.9, longitude: 35.2 };
  const props = { config: { mode: 'pin', center }, height: 320, update: { mode: 'pin', center, zoom: 15 }, onFail() {} };
  h.render(h.exports.MapPage, props);
  const message = value => find(h.tree, 'WebView').onMessage({ nativeEvent: { data: JSON.stringify(value) } });
  message({ type: 'drawing' }); h.render();
  h.render(undefined, { ...props, update: { mode: 'pin', center, zoom: 16 } });
  assert.match(h.host.injected.at(-1), /"center"/, 'a zoom-only pin update keeps the camera centre in the bridge message');
  assert.match(h.host.injected.at(-1), /"zoom":16/, 'a zoom-only pin update reaches the map page');
  h.unmount();
}
{
  const h = harness('map-page.native.tsx'); const changed = [];
  const props = { config: { mode: 'pin', center: first }, height: 320, update: { center: first }, onFail() {}, onGesture() {}, onCenter: point => changed.push(point) };
  h.render(h.exports.MapPage, props);
  const message = value => find(h.tree, 'WebView').onMessage({ nativeEvent: { data: JSON.stringify(value) } });
  message({ type: 'drawing' }); h.render();
  const count = h.host.injected.length;
  message({ type: 'gesture' });
  message({ type: 'ready' }); h.render();
  assert.equal(h.host.injected.length, count, 'readiness alone never re-sends the old camera over a drag');
  const dragged = { latitude: 31.91, longitude: 35.21 };
  message({ type: 'center', ...dragged });
  assert.deepEqual(plain(changed), [dragged], 'a drag that outlives tile loading still reports its centre');
  // The sheet growing or a new GPS dot changes the update, not the camera: the centre already sent must not pull the map back.
  const sent = h.host.injected.length;
  h.render(undefined, { ...props, update: { center: first, insets: { bottom: 120 } } });
  assert.equal(h.host.injected.length, sent + 1, 'the other fields still cross');
  assert.ok(!h.host.injected.at(-1).includes('"center"') && h.host.injected.at(-1).includes('"insets"'), 'a centre already sent is not a camera command');
  message({ type: 'gesture' });
  const moved = { latitude: 31.92, longitude: 35.22 };
  h.render(undefined, { ...props, update: { center: first, insets: { bottom: 130 } } });
  message({ type: 'center', ...moved });
  assert.deepEqual(plain(changed.at(-1)), moved, 'another field changing never re-arms the guard over a gesture');
  // Back to the trip and into the pin again at the spot just reported: the page must still be told, or it returns to an older
  // centre, the guard refuses what it then reports, and Confirm waits forever.
  h.render(undefined, { ...props, update: { mode: 'route', center: moved } });
  h.render(undefined, { ...props, update: { mode: 'pin', center: moved } });
  assert.ok(h.host.injected.at(-1).includes(JSON.stringify(moved)), 'entering a mode carries the centre even when it matches the last report');
  h.unmount();
}
for (const file of ['google-map.native.tsx', 'route-map.native.tsx']) {
  const h = harness(file); const changed = [];
  const props = { center: first, onChange: point => changed.push(point) };
  h.render(file === 'google-map.native.tsx' ? h.exports.PinMap : h.exports.TestPin, props);
  const initial = find(h.tree, 'MapView'); (initial.onMapLoaded ?? initial.onMapReady)(); h.render();
  h.render(undefined, { ...props, center: latest });
  assert.deepEqual(plain(h.host.regions.at(-1)), { ...latest, latitudeDelta: 0.01, longitudeDelta: 0.01 }, file + ' camera follows a changed center');
  find(h.tree, 'MapView').onRegionChangeComplete(first);
  assert.equal(changed.length, 0, 'old native region completion cannot replace the target');
  find(h.tree, 'MapView').onRegionChangeComplete(latest);
  assert.deepEqual(plain(changed.at(-1)), latest);
  const count = h.host.regions.length;
  h.render(undefined, { ...props, center: latest });
  assert.equal(h.host.regions.length, count, 'native camera completion does not cause feedback');
  const manual = { latitude: 31.95, longitude: 35.25 };
  h.render(undefined, { ...props, center: first });
  find(h.tree, 'MapView').onPanDrag();
  find(h.tree, 'MapView').onRegionChangeComplete(manual);
  assert.deepEqual(plain(changed.at(-1)), manual, file + ' drag during a pending camera move reports the dragged centre');
  if (file === 'google-map.native.tsx') { // Google: a pinch reaches React only as a gesture-driven camera start
    let gestures = 0; const pinched = { latitude: 31.97, longitude: 35.27 };
    h.render(undefined, { ...props, center: latest, onGesture: () => gestures++ });
    find(h.tree, 'MapView').onRegionChangeStart(pinched, { isGesture: false });
    assert.equal(gestures, 0, 'a programmatic camera start is not a gesture');
    find(h.tree, 'MapView').onRegionChangeStart(pinched, { isGesture: true });
    find(h.tree, 'MapView').onRegionChangeComplete(pinched);
    assert.equal(gestures, 1, 'a Google pinch counts as a gesture');
    assert.deepEqual(plain(changed.at(-1)), pinched, 'a Google pinch during a pending GPS camera reports the pinched centre');
  }
  if (file === 'route-map.native.tsx') { // Apple: a pinch reaches React as a camera change during a touch
    let gestures = 0; const pinched = { latitude: 31.97, longitude: 35.27 };
    h.render(undefined, { ...props, center: latest, onGesture: () => gestures++ });
    find(h.tree, 'MapView').onTouchStart();
    find(h.tree, 'MapView').onTouchEnd();
    assert.equal(gestures, 0, 'a touch without a camera move does not lock an existing pin');
    find(h.tree, 'MapView').onTouchStart();
    find(h.tree, 'MapView').onRegionChange(pinched);
    find(h.tree, 'MapView').onRegionChangeComplete(pinched);
    assert.equal(gestures, 1, 'an Apple pinch counts as a gesture');
    assert.deepEqual(plain(changed.at(-1)), pinched, 'an Apple pinch during a pending GPS camera reports the pinched centre');
  }
  h.unmount();
}
{
  const page = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  const source = page.slice(page.indexOf('function centerPin('), page.indexOf('// Faded while the fix is old'));
  let current = { lat: first.latitude, lng: first.longitude }, jumps = 0;
  const context = { announcedReady: false, still: () => false, validPoint: p => !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180,
    map: { getCenter: () => current, jumpTo({ center }) { jumps++; current = { lng: center[0], lat: center[1] }; } } };
  runInNewContext(source + ';globalThis.centerPin = centerPin;', context);
  context.centerPin(latest); context.centerPin(latest);
  assert.equal(jumps, 1, 'Android pin page applies a new center exactly once');
  context.centerPin({ latitude: NaN, longitude: 200 }); assert.equal(jumps, 1, 'invalid bridge center cannot move the map');
}
console.log('Native pin cameras: Android bridge updates without echo, Apple/Google late centers and old-event guards passed');
function retry(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Pressable') return node.props.onPress;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) { const found = retry(child); if (found) return found; }
}

{
  const h = harness();
  h.render(h.exports.PinMap, { center: first, onChange() {} });
  h.unmount(); h.resolveSdk(); await flush();
  assert.equal(h.maps.length, 0, 'SDK resolution after unmount cannot attach a new map');
  assert.equal(h.host.children.length, 0);
}
{
  const h = harness(); let failed = 0, ready = 0, changed = 0;
  const props = { center: first, onFail: () => failed++, onReady: () => ready++, onChange: () => changed++ };
  h.render(h.exports.PinMap, props);
  h.render(undefined, { ...props, center: latest }); // GPS changes while the SDK is still loading.
  h.resolveSdk(); await flush();
  assert.deepEqual(plain(h.maps[0].options.center), { lat: latest.latitude, lng: latest.longitude });
  assert.equal(h.host.children.length, 1);
  h.deadline(); h.render();
  assert.equal(failed, 1, 'constructed map without tiles must fail after the deadline');
  h.maps[0].emit('tilesloaded'); h.maps[0].emit('idle'); h.render();
  assert.equal(ready, 0, 'late tiles cannot revive a failed attempt');
  assert.equal(changed, 0, 'a failed attempt cannot keep reporting map centers');
  const press = retry(h.tree); assert.equal(typeof press, 'function'); press(); h.render(); await flush();
  assert.equal(h.maps.length, 2);
  assert.ok(h.maps[0].cleared, 'retry removes old SDK listeners');
  assert.equal(h.host.children.length, 1, 'retry removes the old map DOM instead of stacking maps');
  h.maps[1].emit('tilesloaded'); h.render();
  assert.equal(ready, 1, 'new tiles restore readiness');
  h.deadline(); h.render(); assert.equal(failed, 1, 'ready maps cancel the tile deadline');
  h.unmount(); assert.equal(h.host.children.length, 0, 'cleanup works even after the host ref is detached');
}
{
  const h = harness();
  const initial = { pickup: first, dropoff: latest, pickupTitle: 'A', dropoffTitle: 'B', road: [] };
  h.render(h.exports.default, initial);
  const road = [[35.2, 31.9], [35.25, 32.0], [35.3, 32.2]];
  h.render(undefined, { ...initial, road }); // Geometry arrives before the delayed SDK resolves.
  h.resolveSdk(); await flush();
  assert.deepEqual(plain(h.lines[0].path), road.map(([lng, lat]) => ({ lat, lng })),
    'the initialized route uses geometry received during SDK loading');
  h.unmount(); assert.equal(h.host.children.length, 0);
  assert.equal(h.lines[0].map, null, 'route overlays are detached on unmount');
  assert.ok(h.overlays.every(o => o.map === null), 'driver, halo and both stop markers are also detached');
  assert.ok(h.maps[0].cleared && !h.maps[0].el.events.size, 'SDK and DOM listeners released');
}
{
  // A route map that never draws tiles reports one terminal failure to its provider boundary, through the latest callback.
  const h = harness(); let reported = 0;
  const route = { pickup: first, dropoff: latest, pickupTitle: 'A', dropoffTitle: 'B', road: [], onFail: () => reported++ };
  h.render(h.exports.default, route);
  h.resolveSdk(); await flush();
  h.deadline(); h.render(); h.render(undefined, { ...route });
  assert.equal(reported, 1, 'the route map reports its tile deadline to the boundary exactly once');
  h.unmount();
}
{
  const h = harness('map-mode.ts', true);
  let choice = h.render(h.exports.useMapMode); await flush(); choice = h.render();
  assert.equal(choice[0], 'baseline', 'blocked storage keeps the safe default');
  await choice[1]('google'); choice = h.render();
  assert.equal(choice[0], 'google', 'a denied storage write still preserves the session choice');
  h.unmount();
}
console.log('Google web lifecycle: tile deadline/retry, detached DOM cleanup, latest center/geometry and denied map-mode storage passed');
// MP-04, MP-07, MP-08. Both native providers share camera geometry and the car marker.
for (const file of ['route-map.native.tsx', 'google-map.native.tsx']) {
  const h = harness(file, false, { still: true });
  const props = { pickup: first, dropoff: latest, insets: { top: 40, bottom: 200, left: 120 }, padding: 24 };
  h.render(h.exports.TestRoute ?? h.exports.default, props);
  const map = find(h.tree, 'MapView');
  map.onLayout({ nativeEvent: { layout: { width: 480, height: 640 } } }); h.render();
  assert.equal(h.host.fits.length + h.host.regions.length, 0, 'layout alone cannot frame a route');
  (map.onMapReady ?? map.onMapLoaded)(); h.render();
  assert.deepEqual(plain(h.host.fits[0]), { points: [first, latest],
    options: { animated: false, edgePadding: { top: 64, bottom: 224, left: 144, right: 24 } } });
  h.render(undefined, { ...props, driver: first, follow: true });
  const region = h.host.regions.at(-1);
  // The square 0.012 degree region is drawn taller on a portrait phone, so the shift uses the visible latitude span.
  const visible = 0.012 * 640 * Math.cos(first.latitude * Math.PI / 180) / 480;
  assert.ok(visible > 0.012);
  assert.ok(Math.abs(region.latitude - (first.latitude - visible * 160 / 1280)) < 1e-9, 'the car sits in the middle of the clear height');
  assert.ok(Math.abs(region.longitude - (first.longitude - 0.0015)) < 1e-9);
  map.onPanDrag(); h.render();
  const button = Object.assign({}, ...find(h.tree, 'Pressable').style.flat().filter(Boolean));
  assert.deepEqual([button.width, button.height, button.borderRadius], [48, 48, 24]);
  h.unmount();

  const pin = harness(file), changed = [];
  let moving = 0, loading = 0;
  const input = { fill: true, center: first, user: { ...first, accuracy: 12 }, onChange: p => changed.push(p),
    onMoving: () => moving++, onLoading: () => loading++ };
  pin.render(pin.exports.TestPin ?? pin.exports.PinMap, input);
  assert.equal(pin.tree.props.style.position, 'absolute');
  assert.equal(find(pin.tree, 'Circle').radius, 12);
  assert.deepEqual(find(pin.tree, 'Marker').coordinate, input.user);
  const native = find(pin.tree, 'MapView');
  (native.onMapReady ?? native.onMapLoaded)(); pin.render();
  pin.render(undefined, { ...input, center: latest });
  const finish = find(pin.tree, 'MapView').onRegionChangeComplete;
  finish({ ...latest, latitude: latest.latitude + 0.00006 });
  assert.equal(changed.length, 0);
  finish({ ...latest, latitude: latest.latitude + 0.00004 });
  assert.equal(changed.length, 1, 'a rounded camera completion is accepted within five metres');
  native.onPanDrag(); assert.equal(moving, 1);
  pin.render(undefined, input); pin.deadline(20_000); pin.render();
  const buttonPin = find(pin.tree, 'Pressable');
  assert.equal(buttonPin.style.minHeight, 48); assert.equal(buttonPin.style.minWidth, 48);
  buttonPin.onPress(); pin.render(); assert.equal(loading, 1);
  find(pin.tree, 'MapView').onRegionChangeComplete(latest);
  assert.equal(changed.length, 2, 'retry has no outstanding target');
  pin.unmount();
}
for (const [heading, rotation] of [[0, 315], [45, 0], [90, 45], [null, 0]]) {
  const h = harness('route-map.native.tsx');
  h.render(h.exports.Car, { driver: { ...first, heading }, still: true, stale: false });
  assert.equal(find(h.tree, 'Marker').rotation, rotation);
  assert.equal(find(h.tree, 'Ionicons').color, '#FFC72C');
  h.unmount();
}
{
  const h = harness(); let gestures = 0, moves = 0, loading = 0;
  const input = { fill: true, center: first, user: { ...first, accuracy: 12 }, onChange() {},
    onGesture: () => gestures++, onMoving: () => moves++, onLoading: () => loading++ };
  h.render(h.exports.PinMap, input); h.resolveSdk(); await flush();
  const map = h.maps[0];
  assert.equal(h.tree.props.style.position, 'absolute');
  map.el.events.get('pointerdown')?.();
  assert.deepEqual([gestures, moves], [0, 0], 'tapping cannot strand the pin in the moving state');
  for (const event of ['dragstart', 'zoom_changed']) { map.emit(event); map.emit('idle'); }
  assert.deepEqual([gestures, moves], [2, 2]);
  h.deadline(); h.render();
  const button = find(h.tree, 'Pressable');
  assert.equal(button.style.minWidth, 48); assert.equal(button.style.minHeight, 48);
  button.onPress(); h.render(); await flush(); assert.equal(loading, 1);
  h.maps[1].emit('tilesloaded'); h.render();
  assert.ok(h.overlays.some(o => o.options.radius === 12));
  assert.ok(h.overlays.some(o => o.options.icon?.fillColor === '#0A84E0'));
  h.unmount(); assert.ok(h.overlays.every(o => o.map === null));
}
{
  const h = harness();
  const props = { pickup: first, dropoff: latest, driver: { ...first, heading: 359.9, accuracy: 12 } };
  h.render(h.exports.default, props); h.resolveSdk(); await flush(); h.frame(0);
  const marker = h.overlays.find(o => o.options.icon?.path.includes('M 0 -12'));
  const halo = h.overlays.find(o => o.options.radius === 0);
  let icons = 0, centers = 0, constants = 0;
  marker.setIcon = () => icons++; halo.setCenter = () => centers++;
  marker.setVisible = marker.setOpacity = halo.setRadius = halo.set = () => constants++;
  h.render(undefined, { ...props, driver: { ...props.driver, heading: 0.1 } });
  assert.equal(constants, 4);
  for (const t of [10, 50, 99, 100, 150, 200, 1200]) h.frame(t);
  assert.equal(constants, 4, 'no invariant assignments in the animation loop');
  assert.equal(icons, 0, 'a 0.2 degree turn through north keeps the old icon');
  assert.equal(centers, 3, '100 ms halo cadence plus the exact last frame');
  h.unmount();
}
for (const times of [[10, 100, 600], [400, 600]]) {
  const h = harness();
  const props = { pickup: first, dropoff: latest, driver: { ...first, heading: 350 } };
  h.render(h.exports.default, props); h.resolveSdk(); await flush(); h.frame(0);
  const driver = h.overlays.find(overlay => overlay.options.icon?.path.includes('M 0 -12'));
  h.render(undefined, { ...props, driver: { ...first, heading: 10 } });
  for (const time of times) h.frame(time);
  assert.equal(driver.icon.rotation, 10, 'heading reaches its target regardless of frame count');
  h.unmount();
}

{
  const failures = require('../src/map-failures.ts');
  failures.retryMapProviders();
  const h = harness('map-provider-boundary.tsx'); let ready = 0, pinFailed = 0;
  let moved = 0;
  h.render(h.exports.MapProviderBoundary, { platform:'web', pin:{center:first,onChange(){moved++;},onReady(){ready++;},onFail(){pinFailed++;}}, google:'Google', baseline:'Baseline' });
  const primary=h.tree.props; assert.equal(h.tree.type,'Google');
  primary.onFail(); h.render();
  const fallback=h.tree.props; assert.equal(h.tree.type,'Baseline');
  primary.onChange(first); assert.equal(moved,0,'a retired attempt cannot move the pin');
  fallback.onChange(first); assert.equal(moved,1);
  assert.equal(pinFailed,0,'a failure with a fallback left does not flash the pin as unavailable');
  primary.onReady(); assert.equal(ready,0,'failed provider cannot enable a fallback pin');
  fallback.onReady(); assert.equal(ready,1);
  fallback.onFail(); h.render();
  assert.equal(pinFailed,1,'only the exhausted policy fails the pin');
  const press=retry(h.tree); assert.equal(typeof press,'function','exhaustion shows explicit Retry');
  press(); h.render();
  assert.equal(h.tree.type,'Google');
  primary.onFail(); h.render();
  assert.equal(h.tree.type,'Google','old attempt cannot poison the retry');
  // MR-1: with every attempt spent, the network or the app coming back tries once more without a tap; nothing else does.
  const spend=()=>{while(typeof retry(h.tree)!=='function'){h.tree.props.onFail();h.render();}};
  signals.noteUnreachable();signals.noteReached();h.render();
  assert.equal(appListeners.size,0,'a map that works listens for nothing');
  spend();h.render();assert.equal(typeof retry(h.tree),'function','a failure alone starts no loop');
  signals.noteReached();h.render();assert.equal(typeof retry(h.tree),'function','an answer without a loss before it is no news');
  signals.noteUnreachable();signals.noteReached();h.render();assert.equal(h.tree.type,'Google','the network came back');
  spend();for(const tell of [...appListeners])tell('background');h.render();assert.equal(typeof retry(h.tree),'function');
  for(const tell of [...appListeners])tell('active');h.render();assert.equal(h.tree.type,'Google','the person came back');
  const latest=h.tree.props; h.unmount(); latest.onFail();
  assert.equal(appListeners.size,0,'a closed map leaves no listener');
  failures.retryMapProviders();
}

for (const file of ['route-map.native.tsx', 'google-map.native.tsx']) {
  const h = harness(file, false, { still: true });
  const props = { pickup: first, dropoff: latest, driver: first, focus: 'dropoff', insets: { top: 80, bottom: 220, right: 340 } };
  h.render(file === 'google-map.native.tsx' ? h.exports.default : h.exports.TestRoute, props);
  assert.equal(h.host.fits.length, 0, 'no fit before native layout and readiness');
  const nativeMap = find(h.tree, 'MapView');
  (nativeMap.onMapReady ?? nativeMap.onMapLoaded)(); h.render();
  assert.equal(h.host.fits.length, 0, 'a ready but unsized view cannot fit coordinates');
  nativeMap.onLayout({ nativeEvent: { layout: { width: 760, height: 500 } } }); h.render();
  assert.deepEqual(plain(h.host.fits.at(-1)), { points: [first, latest], options: {
    animated: false, edgePadding: { top: 152, bottom: 292, right: 412, left: 72 },
  } });
  for (let i = 1; i <= 10; i++) {
    h.render(undefined, { ...props, driver: { latitude: first.latitude + i * 0.001, longitude: first.longitude + i * 0.001 } });
  }
  assert.equal(h.host.fits.length, 1, 'ten fixes inside the visible approach keep the passenger overview steady');
  assert.equal(h.host.regions.length, 0, 'the passenger camera never switches to captain follow between fixes');
  h.render(undefined, { ...props, driver: { latitude: first.latitude - 0.02, longitude: first.longitude } });
  assert.equal(h.host.fits.length, 2, 'a detour outside the original frame brings the driver and stop back into view');
  h.render(undefined, { ...props, insets: { top: 80, bottom: 0, left: 340 } });
  assert.deepEqual(plain(h.host.fits.at(-1).options.edgePadding), { top: 152, bottom: 72, right: 72, left: 412 },
    'Apple route framing must reapply a left sheet inset without waiting for a new driver fix');
  let current = { ...props, insets: { top: 80, bottom: 0, left: 340 } };
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const count = h.host.fits.length;
    current = { ...current, insets: { ...current.insets, [side]: (current.insets[side] ?? 0) + 10 } };
    h.render(undefined, current);
    assert.equal(h.host.fits.length, count + 1, `Apple framing responds to ${side} inset alone`);
    assert.equal(h.host.fits.at(-1).options.edgePadding[side], 72 + current.insets[side]);
  }
  find(h.tree, 'MapView').onPanDrag(); h.render();
  const count = h.host.fits.length;
  h.render(undefined, { ...current, insets: {} });
  assert.equal(h.host.fits.length, count, 'inset changes cannot undo the user camera gesture');
  h.unmount();
}

{
  const all = (node, out = []) => { if (Array.isArray(node)) node.forEach(child => all(child, out)); else if (node && typeof node === 'object') { out.push(node); all(node.props?.children, out); } return out; };
  let retried = 0;
  const h = harness('route-preview.tsx');
  const route = { pickup: first, dropoff: latest, pickupTitle: 'Pickup name', dropoffTitle: 'Dropoff name' };
  h.render(h.exports.default, { ...route, fill: true, insets: { top: 90, bottom: 420 }, onRetry: () => { retried++; } });
  const column = all(h.tree).find(node => node.type === 'ScrollView');
  assert.deepEqual(plain(Object.assign({}, ...[column.props.style].flat())), { position: 'absolute', top: 90, bottom: 420, left: 0, right: 0 },
    'words and Retry stay between the top bar and the sheet, and scroll if that is too small');
  const inside = all(column);
  assert.deepEqual(inside.filter(node => node.type === 'Text').map(node => node.props.children).filter(text => text === 'Pickup name' || text === 'Dropoff name'), ['Pickup name', 'Dropoff name']);
  const retry = inside.find(node => node.type === 'Pressable');
  const look = Object.assign({}, ...[retry.props.style].flat(Infinity).filter(Boolean));
  assert.ok(look.minHeight >= 48 && look.minWidth >= 48, 'the full-screen Retry must carry a 48dp box');
  assert.notEqual(column.props.scrollEnabled, false, 'a short screen reaches Retry by scrolling the column');
  retry.props.onPress(); assert.equal(retried, 1);
  const spoken = () => all(h.tree).filter(node => String(node.props?.accessibilityLabel).includes('Pickup name')).length;
  assert.equal(spoken(), 0, 'the full screen reads the stops from the words alone');
  h.render(h.exports.default, route); assert.equal(spoken(), 1, 'a card is read from its drawing');
  for (const props of [{ ...route }, { ...route, fill: true, plain: true }]) {
    h.render(h.exports.default, props);
    assert.equal(all(h.tree).some(node => node.type === 'Text' || node.type === 'Pressable'), false, 'cards and the loading placeholder draw shapes only');
  }
  h.unmount();
}

const landscape = { top: 82, bottom: 188, left: 12, right: 24 };
for (const kind of ['route', 'pin']) for (const insets of [landscape, { top: 80, bottom: 120 }, { top: 80, left: 340 }, { top: 80, right: 340 }, {}]) for (const fill of [false, true]) {
  const failures = require('../src/map-failures.ts');
  failures.retryMapProviders();
  const h = harness('map-provider-boundary.tsx', false, { modules: {
    './ui': { maxScale: 2, useCopy: () => ({ c: { mapLoadFailed: 'Map could not load', retry: 'Retry' } }) },
  } });
  const map = kind === 'route' ? { pickup: first, dropoff: latest, pickupTitle: 'A', dropoffTitle: 'B' }
    : { center: first, onChange() {}, ...(fill && insets !== landscape && { onFail() {} }) };
  h.render(h.exports.MapProviderBoundary, { platform: 'web', [kind]: { ...map, height: 280, fill, insets }, google: 'Google', baseline: 'Baseline' });
  h.tree.props.onFail(); h.render(); h.tree.props.onFail(); h.render();
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const frame = flatten(h.tree.props.style);
  if (fill) assert.deepEqual(plain(frame), { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#E9EAED' }, 'exhausted maps must still fill the screen');
  else { assert.equal(frame.height, 280); assert.equal(frame.width, '100%'); }
  if (kind === 'route' && fill) {
    assert.equal(find(h.tree, 'Pressable'), undefined, 'the full-screen route fallback keeps Retry in the preview column');
    const preview = find(h.tree, 'RoutePreview');
    assert.deepEqual(plain(preview.insets), insets);
    preview.onRetry(); h.render(); assert.equal(h.tree.type, 'Google');
    h.unmount(); failures.retryMapProviders(); continue;
  }
  if (kind === 'route') assert.equal(find(h.tree, 'RoutePreview').onRetry, undefined);
  const overlay = h.tree.props.children.at(-1);
  const group = overlay.props.children;
  const [alert, button] = group.props.children;
  if (map.onFail) assert.equal(alert, false, 'PinSheet owns the announcement and recovery guidance');
  else assert.equal(alert.props.accessibilityRole, 'alert');
  assert.equal(button.type, 'Pressable');
  const panel = flatten(group.props.style);
  assert.ok(panel.gap >= 8 && panel.backgroundColor, 'map failure and Retry share a spaced, opaque surface');
  const retry = button.props;
  const look = flatten(retry.style);
  assert.ok(look.minHeight >= 48 && look.minWidth >= 48, 'provider Retry must carry a 48dp box');
  assert.equal(look.transform, undefined, 'the button must not move over the alert');
  assert.equal(overlay.type, 'ScrollView', 'the alert and Retry scroll together when the free space is short');
  const slot = flatten(overlay.props.style);
  assert.deepEqual(plain(slot), { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, ...insets });
  assert.equal(panel.transform, undefined);
  assert.equal(panel.maxWidth, '100%');
  assert.equal(panel.flexShrink, 0, 'larger words must grow the scroll extent');
  if (fill && insets === landscape) {
    const height = 320 - slot.top - slot.bottom;
    assert.equal(height, 50);
    assert.equal(568 - slot.left - slot.right, 532);
    assert.equal(alert.props.maxFontSizeMultiplier, 2);
    assert.ok(flatten(alert.props.style).lineHeight * 2 + panel.gap + look.minHeight > height);
    assert.equal(flatten(overlay.props.contentContainerStyle).flexGrow, 1);
  }
  retry.onPress(); h.render(); assert.equal(h.tree.type, 'Google');
  h.unmount(); failures.retryMapProviders();
}
