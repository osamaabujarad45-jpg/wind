import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';
import { aloud } from '../src/model.ts';

const require = createRequire(import.meta.url);
const math = require('../src/map-math.ts');
const flush = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));

const expectedBounds = points => {
  const [[w, s], [e, n]] = math.fitBounds(points);
  return [{ lat: s, lng: w }, { lat: n, lng: e }];
};

function findPressable(node, label) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Pressable' && node.props?.accessibilityLabel === label) return node.props;
  for (const child of [node.props?.children].flat()) {
    const found = findPressable(child, label);
    if (found) return found;
  }
}

// Executes real src/google-map.web.tsx against a controllable Google Maps JS provider stub (no API key, no network).
function harness(preferences = {}) {
  const slots = [], pending = [], timers = new Map(), frames = new Map(), maps = [], hostRefs = new Set(), elements = [], observers = [];
  let cursor = 0, serial = 0, now = 0, component, props, tree, loadResolve;
  let viewportWidth = preferences.width ?? 0;
  let viewportHeight = preferences.height ?? 0;
  const loading = new Promise(resolve => { loadResolve = resolve; });

  const element = () => {
    const domListeners = new Map();
    const el = {
      style: {},
      children: [],
      clientWidth: viewportWidth,
      clientHeight: viewportHeight,
      addEventListener(name, fn) {
        const list = domListeners.get(name) ?? [];
        list.push(fn);
        domListeners.set(name, list);
      },
      removeEventListener(name, fn) {
        const list = domListeners.get(name);
        if (list) domListeners.set(name, list.filter(item => item !== fn));
      },
      dispatch(name, event) {
        for (const fn of [...(domListeners.get(name) ?? [])]) fn(event);
      },
      appendChild(child) { child.parent = this; this.children.push(child); },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); },
    };
    elements.push(el);
    return el;
  };
  const host = element();

  class ResizeObserverStub {
    constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
  }

  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useEffect(fn, deps) {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index])))
        pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    },
  };

  class MapStub {
    constructor(el, options) {
      this.el = el;
      this.options = options;
      this.center = options.center;
      this.zoom = options.zoom;
      this.listeners = [];
      this.fits = [];
      this.zooms = [];
      this.pans = [];
      this.centers = [];
      maps.push(this);
    }
    addListener(name, fn) {
      const listener = { name, fn, removed: false, remove() { this.removed = true; } };
      this.listeners.push(listener);
      return listener;
    }
    emit(name) { for (const listener of [...this.listeners]) if (!listener.removed && listener.name === name) listener.fn(); }
    getCenter() { return { lat: () => this.center.lat, lng: () => this.center.lng }; }
    getZoom() { return this.zoom; }
    setZoom(zoom) { this.zoom = zoom; this.zooms.push(zoom); }
    setCenter(center) { this.center = center; this.centers.push(center); }
    panTo(center) { this.center = center; this.pans.push(center); }
    fitBounds(bounds, padding) {
      assert.ok(this.el.clientWidth > 0 && this.el.clientHeight > 0, 'fitBounds must never be called on a 0x0 host');
      this.bounds = bounds;
      this.fits.push({ bounds: plain(bounds.points), padding: padding === undefined ? undefined : plain(padding) });
    }
    getDiv() { return this.el; }
  }

  class Overlay {
    constructor(options) { this.options = options; this.map = options.map; this.path = options.path; }
    setMap(map) { this.map = map; }
    setPath(path) { this.path = path; }
    setVisible() {}
    setOpacity() {}
    setCenter() {}
    setRadius() {}
    setPosition() {}
    setIcon() {}
    set() {}
  }

  const sdk = {
    Map: MapStub,
    Polyline: Overlay,
    Circle: Overlay,
    Marker: Overlay,
    LatLng: class { constructor(lat, lng) { this.lat = lat; this.lng = lng; } },
    LatLngBounds: class { constructor() { this.points = []; } extend(point) { this.points.push(point); } },
    event: { clearInstanceListeners(map) { map.cleared = true; map.listeners.forEach(listener => listener.remove()); } },
  };

  const modules = {
    react,
    'react-native': {
      View: 'View', Text: 'Text', Pressable: 'Pressable', Platform: { OS: 'web' },
      StyleSheet: { create: value => value, absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 } },
    },
    'react/jsx-runtime': { jsx: (type, p) => ({ type, props: p }), jsxs: (type, p) => ({ type, props: p }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './map-math': math,
    './route-preview': { __esModule: true, default: 'RoutePreview' },
    './model': { aloud },
    './runtime-config': { mapReadyMs: () => 20_000 },
    './google-maps-loader': { loadGoogleMaps: () => loading },
    './ui': {
      maxScale: 1.35,
      fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key])),
      useCopy: () => ({ rtl: !!preferences.rtl, c: { retry: 'Retry', recenter: 'Recenter', routeOnMap: 'Route map', routeFromTo: '{from} to {to}' } }),
    },
    ...themeModules('./'),
  };

  const context = {
    exports: {},
    require: name => modules[name] ?? require(name),
    process: { env: {} },
    Error,
    document: { createElement: element },
    ResizeObserver: ResizeObserverStub,
    matchMedia: query => ({ matches: !!preferences.still && query.includes('reduce') }),
    setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, delay }); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => { const id = ++serial; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    performance: { now: () => now },
  };

  const source = ts.transpileModule(readFileSync(new URL('../src/google-map.web.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, context, { filename: 'google-map.web.tsx' });

  function attach(node) {
    if (!node || typeof node !== 'object') return;
    if (node.props?.ref) { node.props.ref.current = host; hostRefs.add(node.props.ref); }
    const children = node.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) attach(child);
  }

  const render = (nextComponent = component, nextProps = props) => {
    component = nextComponent; props = nextProps; cursor = 0; tree = component(props); attach(tree);
    while (pending.length) pending.shift()();
    return tree;
  };

  const resize = (width, height, commit = true) => {
    viewportWidth = width;
    viewportHeight = height;
    for (const el of elements) { el.clientWidth = width; el.clientHeight = height; }
    for (const observer of observers) {
      if (observer.targets.size) observer.callback([{ contentRect: { width, height } }]);
    }
    if (commit) return render();
  };

  return {
    RouteMap: context.exports.default,
    maps,
    render,
    resize,
    resolveSdk: () => loadResolve(sdk),
    get tree() { return tree; },
    unmount() {
      for (const ref of hostRefs) ref.current = null;
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

const pickup = { latitude: 31.9, longitude: 35.2 };
const dropoff = { latitude: 32.2, longitude: 35.3 };

// 1. Staged layout check: deferred 0x0 -> compact AR landscape -> portrait with measured sheet ->
// resize with unchanged GPS -> in-frame stability & out-of-frame refit -> manual pan across resize until Recenter.
{
  const h = harness({ rtl: true, width: 0, height: 0 });
  const arLandscapeProps = {
    pickup, dropoff, pickupTitle: 'نقطة الانطلاق', dropoffTitle: 'الوجهة',
    driver: { ...pickup, heading: 15, accuracy: 8 },
    focus: 'dropoff', follow: false,
    padding: 44,
    insets: { top: 76, bottom: 120, left: 300 },
  };
  h.render(h.RouteMap, arLandscapeProps);
  h.resolveSdk(); await flush();
  const map = h.maps[0];
  map.emit('tilesloaded'); h.render();
  h.render(undefined, { ...arLandscapeProps, driver: { latitude: 31.901, longitude: 35.201, heading: 18, accuracy: 8 } });
  assert.equal(map.fits.length, 0, 'deferred 0x0 host never invokes or caches a no-op fitBounds');
  assert.equal(map.zooms.length, 0);
  assert.equal(map.pans.length, 0);

  const driverAtFirstLayout = { latitude: 31.901, longitude: 35.201, heading: 18, accuracy: 8 };
  // Compact AR landscape (640x320, left side sheet 300, top 76, bottom 120, caller padding 44):
  // clearHeight = 124 -> discretionary vertical margin shrinks 44 -> 22 while preserving measured insets.
  h.resize(640, 320);
  assert.equal(map.fits.length, 1, 'first nonzero layout applies deferred overview fit once');
  assert.deepEqual(map.fits[0], {
    bounds: expectedBounds([driverAtFirstLayout, dropoff]),
    padding: { top: 98, right: 44, bottom: 142, left: 344 },
  });

  // Portrait with measured sheet (390x844, top 96, bottom 420, caller padding 44), unchanged GPS:
  const portraitProps = {
    ...arLandscapeProps,
    driver: driverAtFirstLayout,
    insets: { top: 96, bottom: 420 },
  };
  h.resize(390, 844, false);
  h.render(undefined, portraitProps);
  assert.equal(map.fits.length, 2, 'portrait transition with measured sheet re-fits with caller padding 44');
  assert.deepEqual(map.fits[1], {
    bounds: expectedBounds([driverAtFirstLayout, dropoff]),
    padding: { top: 140, right: 44, bottom: 464, left: 44 },
  });

  // Shorter portrait resize (360x640) with unchanged GPS and unchanged measured sheet (top 96, bottom 420):
  // clearHeight = 124 -> vertical margin shrinks 44 -> 22; measured insets stay intact.
  h.resize(360, 640);
  assert.equal(map.fits.length, 3, 'resize with unchanged GPS re-fits and reduces discretionary margin on short surface');
  assert.deepEqual(map.fits[2], {
    bounds: expectedBounds([driverAtFirstLayout, dropoff]),
    padding: { top: 118, right: 44, bottom: 442, left: 44 },
  });

  // Pure container resize back to taller portrait (412x760) with unchanged GPS and unchanged insets:
  h.resize(412, 760);
  assert.equal(map.fits.length, 4, 'taller resize with unchanged GPS re-fits and restores full caller margin');
  assert.deepEqual(map.fits[3], {
    bounds: expectedBounds([driverAtFirstLayout, dropoff]),
    padding: { top: 140, right: 44, bottom: 464, left: 44 },
  });

  // In-frame GPS updates stay steady (no zoom flapping); detour and focus switch re-fit cleanly.
  for (let i = 1; i <= 10; i++) {
    h.render(undefined, {
      ...portraitProps,
      driver: { latitude: driverAtFirstLayout.latitude + i * 0.001, longitude: driverAtFirstLayout.longitude + i * 0.001, heading: 20 + i, accuracy: 8 },
    });
  }
  assert.equal(map.fits.length, 4, 'ten in-frame GPS fixes keep the overview steady with no zoom flapping');
  assert.equal(map.zooms.length, 0);

  const detour = { latitude: pickup.latitude - 0.02, longitude: pickup.longitude };
  h.render(undefined, { ...portraitProps, driver: detour });
  assert.equal(map.fits.length, 5, 'an out-of-frame GPS detour re-fits driver and active stop');
  assert.deepEqual(map.fits[4].bounds, expectedBounds([detour, dropoff]));

  h.render(undefined, { ...portraitProps, driver: detour, focus: 'pickup' });
  assert.equal(map.fits.length, 6, 'switching active focus re-frames against pickup');
  assert.deepEqual(map.fits[5].bounds, expectedBounds([detour, pickup]));

  // Manual pan suspends auto-fit across viewport resize, inset changes, and out-of-frame GPS until Recenter.
  map.emit('dragstart'); h.render();
  assert.ok(findPressable(h.tree, 'Recenter'), 'manual pan exposes Recenter');
  const farAway = { latitude: 31.7, longitude: 35.0 };
  h.resize(640, 320, false);
  h.render(undefined, { ...arLandscapeProps, driver: farAway, focus: 'pickup' });
  assert.equal(map.fits.length, 6, 'manual pan prevents auto-fit across resize, inset change, and GPS updates');

  findPressable(h.tree, 'Recenter').onPress(); h.render();
  assert.equal(findPressable(h.tree, 'Recenter'), undefined, 'Recenter clears moved state');
  assert.equal(map.fits.length, 7, 'Recenter restores overview framing using latest viewport size and insets');
  assert.deepEqual(map.fits[6], {
    bounds: expectedBounds([farAway, pickup]),
    padding: { top: 98, right: 44, bottom: 142, left: 344 },
  });
  h.unmount();
}

{
  const h = harness({ width: 390, height: 844 });
  h.render(h.RouteMap, { pickup, dropoff, driver: pickup, follow: true });
  h.resolveSdk(); await flush();
  const map = h.maps[0];
  map.emit('tilesloaded'); h.render();
  const tap = timeStamp => { map.el.dispatch('touchstart', { touches: [{}], timeStamp }); h.render(); };
  tap(1_000); tap(1_300);
  assert.equal(findPressable(h.tree, 'Recenter'), undefined, 'separate taps leave follow enabled');
  tap(1_500);
  assert.ok(findPressable(h.tree, 'Recenter'), 'a double tap zooms, so it stops follow');
  findPressable(h.tree, 'Recenter').onPress(); h.render();
  map.el.dispatch('dblclick', {}); h.render();
  assert.ok(findPressable(h.tree, 'Recenter'), 'a double click stops follow');
  findPressable(h.tree, 'Recenter').onPress(); h.render();
  map.el.dispatch('touchstart', { touches: [{}, {}] }); h.render();
  assert.ok(findPressable(h.tree, 'Recenter'), 'a pinch stops follow');
  const button = Object.assign({}, ...findPressable(h.tree, 'Recenter').style.flat().filter(Boolean));
  assert.deepEqual([button.width, button.height, button.borderRadius], [48, 48, 24]);
  h.unmount();
}

// 2. Nonzero host whose padded region is collapsed (< 40px clear span) does not invoke or cache a no-op fit.
{
  const h = harness({ width: 390, height: 300 });
  const collapsedProps = {
    pickup, dropoff, pickupTitle: 'Pickup', dropoffTitle: 'Dropoff',
    driver: pickup, focus: 'dropoff', follow: false, padding: 44,
    insets: { top: 96, bottom: 180 }, // clearHeight = 24 (< 40)
  };
  h.render(h.RouteMap, collapsedProps);
  h.resolveSdk(); await flush();
  const map = h.maps[0];
  map.emit('tilesloaded'); h.render();
  assert.equal(map.fits.length, 0, 'collapsed padded region does not invoke or cache fitBounds');

  // Once the sheet lowers to bottom 120 (clearHeight = 84), discretionary vertical margin shrinks to 2px while measured insets stay 96/120.
  h.render(undefined, { ...collapsedProps, insets: { top: 96, bottom: 120 } });
  assert.equal(map.fits.length, 1, 'opening clear vertical span applies the deferred overview fit once');
  assert.deepEqual(map.fits[0], {
    bounds: expectedBounds([pickup, dropoff]),
    padding: { top: 98, right: 44, bottom: 122, left: 44 },
  });
  h.unmount();
}

// 3. Captain follow mode retains zoom-16 tracking, avoids redundant setZoom flapping,
// and suspends on manual pan (including across resize) until Recenter.
{
  const h = harness({ width: 390, height: 844 });
  const baseProps = {
    pickup, dropoff, pickupTitle: 'Pickup', dropoffTitle: 'Dropoff',
    driver: { ...pickup, heading: 90, accuracy: 5 },
    focus: 'dropoff', follow: true, padding: 44,
  };
  h.render(h.RouteMap, baseProps);
  h.resolveSdk(); await flush();
  const map = h.maps[0];
  map.emit('tilesloaded'); h.render();
  assert.equal(map.fits.length, 0, 'captain follow does not fit overview bounds');
  assert.deepEqual(map.zooms, [16], 'captain follow sets street zoom once without duplicating on tilesloaded');
  assert.deepEqual(plain(map.pans), [{ lat: pickup.latitude, lng: pickup.longitude }]);
  assert.equal(map.centers.length, 0);

  const step1 = { latitude: 31.92, longitude: 35.21 };
  h.render(undefined, { ...baseProps, driver: { ...step1, heading: 95, accuracy: 5 } });
  assert.deepEqual(map.zooms, [16], 'steady captain follow does not flap setZoom on every fix');
  assert.deepEqual(plain(map.pans.at(-1)), { lat: step1.latitude, lng: step1.longitude });

  h.render(undefined, { ...baseProps, driver: { ...step1, heading: 140, accuracy: 12 } });
  assert.equal(map.pans.length, 2, 'heading/accuracy-only updates do not re-pan the camera');

  map.emit('dragstart'); h.render();
  const step2 = { latitude: 31.96, longitude: 35.25 };
  h.resize(640, 320, false);
  h.render(undefined, { ...baseProps, driver: step2 });
  assert.equal(map.pans.length, 2, 'manual pan suspends captain follow even across resize');
  assert.equal(map.zooms.length, 1);

  findPressable(h.tree, 'Recenter').onPress(); h.render();
  assert.deepEqual(map.zooms, [16, 16], 'Recenter restores captain follow zoom');
  assert.deepEqual(plain(map.pans.at(-1)), { lat: step2.latitude, lng: step2.longitude });

  // Mode toggle: follow -> overview -> follow stays coherent without stale camera state.
  h.render(undefined, { ...baseProps, driver: step2, follow: false });
  assert.equal(map.fits.length, 1, 'switching from captain follow to customer mode fits driver and stop');
  assert.deepEqual(map.fits[0].bounds, expectedBounds([step2, dropoff]));

  h.render(undefined, { ...baseProps, driver: step2, follow: true });
  assert.equal(map.zooms.length, 3, 'switching back to captain follow re-enters zoom-16 tracking');
  assert.deepEqual(plain(map.pans.at(-1)), { lat: step2.latitude, lng: step2.longitude });
  h.unmount();
}

// 4. Reduced motion in captain follow uses setCenter instead of panTo; no-driver mode defers while 0x0 and fits once laid out.
{
  const h = harness({ still: true, width: 0, height: 0 });
  const baseProps = {
    pickup, dropoff, pickupTitle: 'Pickup', dropoffTitle: 'Dropoff',
    padding: 44,
    road: [[pickup.longitude, pickup.latitude], [dropoff.longitude, dropoff.latitude]],
  };
  h.render(h.RouteMap, baseProps);
  h.resolveSdk(); await flush();
  const map = h.maps[0];
  map.emit('tilesloaded'); h.render();
  assert.equal(map.fits.length, 0, 'no-driver route defers fitBounds while 0x0');

  h.resize(390, 844);
  assert.equal(map.fits.length, 1, 'no-driver route fits once when host becomes nonzero');

  h.render(undefined, { ...baseProps, driver: pickup, follow: true });
  assert.deepEqual(map.zooms, [16]);
  assert.deepEqual(plain(map.centers), [{ lat: pickup.latitude, lng: pickup.longitude }]);
  assert.equal(map.pans.length, 0, 'reduced motion centers immediately instead of panning');
  h.unmount();
}

console.log('Google web route framing: deferred 0x0, compact AR landscape/portrait, resize, anti-flapping, captain follow and Recenter passed');
