import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { themeModules } from './theme-mock.mjs';
import { aloud } from '../src/model.ts';
import * as mapSheetGeometry from '../src/map-sheet-geometry.ts';

const GRIP = 48; // what the grip takes of the layout (src/theme.ts sheet.grip.area)
const require = createRequire(import.meta.url);
const ts = require('typescript');

// Shallow-render the real TSX with the platform primitives replaced by inspectable elements.
function renderer(file, rtl = false, dims = { width: 800, height: 360 }, options = {}) {
  const hooks = [];
  const frames = new Map();
  let nextFrame = 0;
  function requestFrame(callback) {
    frames.set(++nextFrame, callback);
    return nextFrame;
  }
  let cursor = 0;
  const layoutEffects = [], passiveEffects = [];
  function schedule(queue, fn, deps) {
    const slot = cursor++;
    const previous = hooks[slot];
    if (!previous || !deps || !previous.deps || deps.length !== previous.deps.length ||
        deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
      queue.push(() => { previous?.cleanup?.(); hooks[slot] = { deps, cleanup: fn() }; });
    }
  }
  const flush = queue => { while (queue.length) queue.shift()(); };
  const state = { rtl, language: rtl ? 'ar' : 'en', focused: options.focused ?? true };
  const backListeners = new Set();
  const copy = { retry: 'Retry', mapLoadFailed: 'Map could not load', sheetCollapse: 'Collapse', sheetExpand: 'Expand', recenter: 'Recenter', routeOnMap: 'Route' };
  const element = (type, props, key) => ({ type, key, props: { ...props, children: props?.children } });
  const jsxRuntime = { jsx: element, jsxs: element, Fragment: 'Fragment' };
  const native = {
    ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Pressable: 'Pressable',
    RefreshControl: 'RefreshControl', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    BackHandler: { addEventListener: (_event, fn) => { backListeners.add(fn); return { remove: () => backListeners.delete(fn) }; } },
    Platform: { OS: options.os ?? 'web' },
    StyleSheet: { create: styles => styles, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, flatten },
    Animated: {
      Value: class { constructor(value) { this.value = value; } setValue(value) { this.value = value; } },
      View: 'Animated.View', spring: (value, options) => ({ start: () => value.setValue(options.toValue) }),
    },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => dims,
  };
  const react = {
    useState(initial) {
      const slot = cursor++;
      if (!hooks[slot]) hooks[slot] = { value: typeof initial === 'function' ? initial() : initial };
      return [hooks[slot].value, next => { hooks[slot].value = typeof next === 'function' ? next(hooks[slot].value) : next; }];
    },
    useRef(initial) {
      const slot = cursor++;
      if (!hooks[slot]) hooks[slot] = { current: initial };
      return hooks[slot];
    },
    useEffect(fn, deps) { schedule(passiveEffects, fn, deps); },
    useLayoutEffect(fn, deps) { schedule(layoutEffects, fn, deps); },
    useSyncExternalStore(subscribe, getSnapshot) {
      schedule(layoutEffects, () => subscribe(() => {}), [subscribe]);
      return getSnapshot();
    },
  };
  const mocks = {
    react,
    'react/jsx-runtime': jsxRuntime,
    'react-native': native,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    './motion': { useReducedMotion: () => true },
    ...themeModules('./'),
    './map-sheet-geometry': mapSheetGeometry,
    './ui': { maxScale: 2, useCopy: () => ({ c: copy, rtl: state.rtl, language: state.language }), useViewportHeight: () => options.viewportHeight ?? dims.height },
    './map-page': { MAP_GROUND: 'ground', MapPage: 'MapPage' },
    './map-recovery': { useMapRecovery() {} }, // its own rule is proven in map-host-3d
    './map-host-state': { currentMapHost: () => null }, // no persistent host: the screen boots its own page
    'expo-router': { useIsFocused: () => state.focused },
    './route-preview': { default: 'RoutePreview' },
    './model': { aloud },
  };
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame', compiled)(id => {
    if (id in mocks) return mocks[id];
    if (id.endsWith('.js') || id.endsWith('.ts') || id.endsWith('.tsx')) return {};
    throw new Error(`Unexpected import ${id} in ${file}`);
  }, module, module.exports, options.browser?.window, options.browser?.document, requestFrame, id => frames.delete(id));
  return {
    exports: module.exports,
    state,
    pressBack: () => [...backListeners].reverse().some(fn => fn()),
    backCount: () => backListeners.size,
    pendingFrames: () => frames.size,
    frame() {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    },
    unmount() { for (const hook of hooks) hook.cleanup?.(); },
    render(component, props, layoutOnly = false) { cursor = 0; const tree = component(props); flush(layoutEffects); if (!layoutOnly) flush(passiveEffects); return tree; },
  };
}

function flatten(style) {
  if (!Array.isArray(style)) return style ?? {};
  return Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flatten));
}

function children(node) {
  if (!node || typeof node !== 'object') return [];
  const value = node.props?.children;
  return (Array.isArray(value) ? value : [value]).flat(Infinity).filter(child => child && typeof child === 'object');
}

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
}

function layout(node, height) {
  node.props.onLayout({ nativeEvent: { layout: { height } } });
}

const failures = [];
function check(name, test) {
  try { test(); console.log(`PASS ${name}`); }
  catch (error) { failures.push(name); console.error(`FAIL ${name}\n${error.stack}`); }
}

check('48dp grip is layout space, not hitSlop over service headers', () => {
  const view = renderer('map-sheet.tsx');
  const peeks = [];
  let opened = false;
  const props = { header: 'services', footer: 'request', children: 'form', open: false, onOpenChange: value => { opened = value; }, onPeek: value => peeks.push(value) };
  let tree = view.render(view.exports.MapSheet, props);
  const room = find(tree, node => node.type === 'View' && flatten(node.props.style).justifyContent === 'flex-end');
  const sheet = find(tree, node => node.type === 'Animated.View');
  const handle = children(sheet)[0];
  const header = children(handle)[1];
  const footer = children(room)[1];
  layout(room, 360); layout(header, 58); layout(footer, 70);
  tree = view.render(view.exports.MapSheet, props);
  const grip = find(tree, node => node.type === 'Pressable' && node.props.accessibilityLabel === 'Expand');
  assert.equal(flatten(grip.props.style).height, 48, 'the Pressable itself must be 48dp tall');
  assert.equal(grip.props.hitSlop, undefined, 'no invisible target may extend into the service header');
  assert.equal(peeks.at(-1), 0, 'a landscape sheet reserves horizontal, not bottom, map space');
  grip.props.onPress();
  assert.equal(opened, true, 'the real target still expands the sheet');
  assert.ok((flatten(grip.props.style).marginBottom ?? 0) >= 0, 'the grip must not overlap the header');
  opened = false;
  const summary = children(children(find(tree, node => node.type === 'Animated.View'))[0])[1];
  assert.equal(summary.props.onStartShouldSetResponder(), true, 'the closed summary answers a tap');
  summary.props.onResponderRelease();
  assert.equal(opened, true, 'and opens the sheet');
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  assert.equal(children(children(find(tree, node => node.type === 'Animated.View'))[0])[1].props.onStartShouldSetResponder(), false, 'an open sheet leaves its header alone');
});

check('Arabic landscape sheet is on the reading end and expanded body remains usable', () => {
  const view = renderer('map-sheet.tsx', true);
  const props = { header: 'services', footer: 'request', children: 'form', open: true, onOpenChange() {}, onPeek() {} };
  let tree = view.render(view.exports.MapSheet, props);
  const room = find(tree, node => node.type === 'View' && flatten(node.props.style).justifyContent === 'flex-end');
  const sheet = find(tree, node => node.type === 'Animated.View');
  const handle = children(sheet)[0];
  layout(room, 360); layout(children(handle)[1], 58); layout(children(room)[1], 70);
  tree = view.render(view.exports.MapSheet, props);
  const expandedSheet = find(tree, node => node.type === 'Animated.View');
  const expandedFooter = children(find(tree, node => node.type === 'View' && flatten(node.props.style).justifyContent === 'flex-end'))[1];
  for (const [name, node] of [['sheet', expandedSheet], ['footer', expandedFooter]]) {
    const style = flatten(node.props.style);
    assert.equal(style.left, 0, `${name} belongs at inline-end (left) in Arabic`);
    assert.equal(style.right, 'auto', `${name} must clear the LTR right constraint`);
    assert.equal(style.width, 340);
  }
  assert.equal(flatten(expandedSheet.props.style).height, 360, 'landscape expansion uses the available height');
  const scroll = find(expandedSheet, node => node.type === 'ScrollView');
  const scrollStyle = flatten(scroll.props.style);
  assert.equal(scrollStyle.flex, 1);
  assert.equal(scrollStyle.marginBottom, undefined, 'the web refresh wrapper must not inherit the footer reserve');
  const footerSpacer = children(expandedSheet).at(-1);
  assert.deepEqual(flatten(footerSpacer.props.style), { height: 70, flexShrink: 0 });
  assert.equal(scroll.props.accessibilityElementsHidden, false);
  assert.equal(scroll.props.importantForAccessibility, 'auto');
  assert.ok(360 - 48 - 58 - 70 > 0, 'the expanded form has a positive scroll viewport');
});

check('web defers MapPage until its frame and cancels a pending mount, Android mounts immediately', () => {
  const props = { mode: 'route', fill: true };
  const page = view => find(view.render(view.exports.SceneMapView, props), node => node.type === 'MapPage');
  const web = renderer('scene-map.tsx');
  assert.equal(page(web), null);
  assert.equal(web.pendingFrames(), 1);
  web.unmount();
  assert.equal(web.pendingFrames(), 0);
  const android = renderer('scene-map.tsx', false, undefined, { os: 'android' });
  assert.ok(page(android));
  assert.equal(android.pendingFrames(), 0);
  android.unmount();
});

check('booking Retry scrolls within the uncovered map at 200% and only the pin panel announces pin failure', () => {
  const view = renderer('scene-map.tsx');
  const props = { mode: 'route', fill: true, insets: { top: 80, bottom: 220, right: 340 } };
  let tree = view.render(view.exports.SceneMapView, props);
  assert.equal(find(tree, node => node.type === 'MapPage'), null);
  view.frame();
  tree = view.render(view.exports.SceneMapView, props);
  find(tree, node => node.type === 'MapPage').props.onFail();
  tree = view.render(view.exports.SceneMapView, props);
  const retry = find(tree, node => node.type === 'Pressable');
  const style = flatten(retry.props.style);
  assert.equal(style.minHeight, 48);
  assert.equal(style.minWidth, 48);
  const slot = find(tree, node => node.type === 'ScrollView');
  assert.deepEqual(flatten(slot.props.style), { position: 'absolute', left: 0, ...props.insets });
  assert.equal(find(slot, node => node.type === 'Pressable'), retry);
  assert.equal(retry.props.accessibilityLabel, 'Map could not load — Retry');
  assert.equal(retry.props.accessibilityLiveRegion, 'polite');
  assert.equal(style.flexShrink, 0);
  const label = find(retry, node => node.type === 'Text');
  assert.equal(label.props.maxFontSizeMultiplier, 2);
  assert.ok(flatten(label.props.style).lineHeight * 2 + style.minHeight > 360 - props.insets.top - props.insets.bottom);
  retry.props.onPress();
  tree = view.render(view.exports.SceneMapView, props);
  assert.equal(find(tree, node => node.type === 'MapPage').key, 'en:1', 'Retry advances only the map attempt generation');

  view.state.rtl = true; view.state.language = 'ar';
  const arabic = { ...props, insets: { top: 80, bottom: 0, left: 340 } };
  tree = view.render(view.exports.SceneMapView, arabic);
  assert.equal(find(tree, node => node.type === 'MapPage').key, 'ar:1', 'language remains part of the map generation');
  find(tree, node => node.type === 'MapPage').props.onFail();
  tree = view.render(view.exports.SceneMapView, arabic);
  assert.deepEqual(flatten(find(tree, node => node.type === 'ScrollView').props.style), { position: 'absolute', right: 0, ...arabic.insets });
  tree = view.render(view.exports.SceneMapView, { ...arabic, mode: 'pin', onFail() {} });
  const pinRetry = find(tree, node => node.type === 'Pressable');
  assert.equal(pinRetry.props.accessibilityLabel, 'Retry');
  assert.equal(pinRetry.props.accessibilityLiveRegion, 'none');
});

check('DOT-R5: portrait scrollHeader sheet holds collapsed peek when snapped open and restores on collapse', () => {
  const view = renderer('map-sheet.tsx', false, { width: 390, height: 580 });
  const peeks = [];
  const baseProps = { header: 'summary', children: 'body', scrollHeader: true, onOpenChange() {}, onPeek: value => peeks.push(value) };
  // Closed mount at portrait 390x580 with a header just inside the 45% peek budget.
  let tree = view.render(view.exports.MapSheet, { ...baseProps, open: false });
  let room = find(tree, node => node.type === 'View' && flatten(node.props.style).justifyContent === 'flex-end');
  let sheet = find(tree, node => node.type === 'Animated.View');
  layout(room, 580); layout(children(children(sheet)[0])[1], 210);
  tree = view.render(view.exports.MapSheet, { ...baseProps, open: false });
  assert.equal(peeks.at(-1), GRIP + 210, 'collapsed portrait sheet reports its true peek');

  // Snapped open: scrollHeader shrinks headerLimit (0.65 -> 0.36) so header re-measures smaller (160px).
  // MapSheet must hold the collapsed 262px peek while open instead of emitting a bogus 188px inset.
  const countBeforeOpen = peeks.length;
  tree = view.render(view.exports.MapSheet, { ...baseProps, open: true });
  sheet = find(tree, node => node.type === 'Animated.View');
  layout(children(children(sheet)[0])[1], 160);
  tree = view.render(view.exports.MapSheet, { ...baseProps, open: true });
  assert.equal(peeks.length, countBeforeOpen, 'expanding a portrait sheet must not emit a bogus smaller peek inset');
  assert.equal(peeks.at(-1), GRIP + 210);

  // Snapped closed, the header returns to its original height.
  tree = view.render(view.exports.MapSheet, { ...baseProps, open: false });
  sheet = find(tree, node => node.type === 'Animated.View');
  layout(children(children(sheet)[0])[1], 210);
  view.render(view.exports.MapSheet, { ...baseProps, open: false });
  assert.equal(peeks.at(-1), GRIP + 210, 'collapsing restores the collapsed peek inset');
});

const sheetParts = {
  header: tree => children(children(find(tree, node => node.type === 'Animated.View'))[0])[1],
  footer: tree => find(tree, node => node.type === 'View' && node.props.children === 'actions' && node.props.onLayout),
  room: tree => find(tree, node => node.type === 'View' && flatten(node.props.style).justifyContent === 'flex-end'),
};

check('DOT-R5: rotating an open side sheet to portrait reports portrait sizes as they arrive, then holds', () => {
  const { header, footer, room } = sheetParts;
  const dims = { width: 800, height: 340 }; // landscape phone: a 340-wide side sheet
  const view = renderer('map-sheet.tsx', false, dims);
  const peeks = [];
  const props = { header: 'summary', footer: 'actions', children: 'body', scrollHeader: true, open: true, onOpenChange() {}, onPeek: value => peeks.push(value) };
  let tree = view.render(view.exports.MapSheet, props);
  layout(room(tree), 340); layout(header(tree), 80); layout(footer(tree), 70);
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), 0, 'an open side sheet leaves the map unframed at the bottom');

  Object.assign(dims, { width: 340, height: 640 }); // portrait as wide as the side sheet: the footer keeps its size and fires no onLayout
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), Math.floor(340 * 0.45), 'the rotation reports at once instead of keeping the side sheet 0, as the resting peek for the room known so far');
  layout(header(tree), 120); // the header remeasures under the portrait width while room is still the landscape 340
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), Math.floor(340 * 0.45), 'a taller open header does not raise the resting peek');
  layout(room(tree), 640); // the parent's portrait room arrives late; the scrollHeader limit grows and so does the header
  tree = view.render(view.exports.MapSheet, props);
  layout(header(tree), 160);
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 160 + 70, 'a portrait size that grows after the rotation still reaches the map');

  const count = peeks.length;
  layout(header(tree), 100); // an ordinary open-sheet remeasure smaller
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.length, count, 'a smaller open footprint is held (no bogus smaller inset)');
  tree = view.render(view.exports.MapSheet, { ...props, open: false });
  assert.equal(peeks.at(-1), GRIP + 100 + 70, 'collapsing reports again at once');
  layout(header(tree), 150); // the closed header then lays out under its larger limit
  view.render(view.exports.MapSheet, { ...props, open: false });
  assert.equal(peeks.at(-1), GRIP + 150 + 70, 'and the closed layout corrects it to the exact collapsed footprint');
});

check('DOT-R5: keyboard and footer changes while open are held, and collapse reports the exact footprint', () => {
  const { header, footer, room } = sheetParts;
  const view = renderer('map-sheet.tsx', false, { width: 390, height: 640 });
  const peeks = [];
  const props = { header: 'summary', footer: 'actions', children: 'body', scrollHeader: true, open: false, onOpenChange() {}, onPeek: value => peeks.push(value) };
  let tree = view.render(view.exports.MapSheet, props);
  layout(room(tree), 640); layout(header(tree), 165); layout(footer(tree), 70);
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 165 + 70);
  const count = peeks.length;
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  layout(header(tree), 140); // opened: the scrollHeader limit shrinks
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  layout(room(tree), 300); // the keyboard takes the bottom of the screen
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  layout(header(tree), 90);
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  tree = view.render(view.exports.MapSheet, { ...props, open: true, footer: undefined }); // the action goes away
  tree = view.render(view.exports.MapSheet, { ...props, open: true }); // and comes back
  assert.equal(peeks.length, count, 'every smaller open footprint is held');
  layout(room(tree), 640); // keyboard closed
  tree = view.render(view.exports.MapSheet, { ...props, open: false });
  layout(header(tree), 165);
  view.render(view.exports.MapSheet, { ...props, open: false });
  assert.equal(peeks.at(-1), GRIP + 165 + 70, 'collapse reports the exact collapsed footprint');
});

check('DOT-R5: a portrait size smaller than the stale landscape one keeps the larger inset until collapse', () => {
  const { header, footer } = sheetParts;
  const dims = { width: 800, height: 360 };
  const view = renderer('map-sheet.tsx', false, dims);
  const peeks = [];
  const props = { header: 'summary', footer: 'actions', children: 'body', open: true, onOpenChange() {}, onPeek: value => peeks.push(value) };
  let tree = view.render(view.exports.MapSheet, props);
  layout(header(tree), 150); layout(footer(tree), 70); // the narrow side sheet wraps its summary onto more lines
  tree = view.render(view.exports.MapSheet, props);
  Object.assign(dims, { width: 390, height: 580 });
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 150 + 70);
  layout(header(tree), 110); // wider in portrait, so shorter
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 150 + 70, 'held: a larger inset frames the map higher but never hides it behind the sheet');
  view.render(view.exports.MapSheet, { ...props, open: false });
  assert.equal(peeks.at(-1), GRIP + 110 + 70, 'collapsing reports the exact portrait footprint');
});

check('DOT-R5: a sheet that mounts open still reports a footer measured after its header', () => {
  const { header, footer } = sheetParts;
  const view = renderer('map-sheet.tsx', false, { width: 390, height: 580 });
  const peeks = [];
  const props = { header: 'summary', footer: 'actions', children: 'body', open: true, onOpenChange() {}, onPeek: value => peeks.push(value) };
  let tree = view.render(view.exports.MapSheet, props);
  layout(header(tree), 120);
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 120, 'the header alone reports first');
  layout(footer(tree), 80);
  view.render(view.exports.MapSheet, props);
  assert.equal(peeks.at(-1), GRIP + 120 + 80, 'the footer measured later still reaches the map');
});

check('an open portrait sheet dims the map behind it, a tap there collapses it, and the sheet has a 1px rim', () => {
  const view = renderer('map-sheet.tsx', false, { width: 390, height: 640 });
  const changes = [];
  const props = { header: 'summary', footer: 'action', children: 'form', open: false, onOpenChange: value => changes.push(value), onPeek() {} };
  const dim = tree => find(tree, node => node.props?.testID === 'map-sheet-dim');
  let tree = view.render(view.exports.MapSheet, props);
  assert.equal(dim(tree), null, 'a closed sheet leaves the map undimmed');
  const sheet = flatten(find(tree, node => node.type === 'Animated.View').props.style);
  assert.equal(sheet.borderTopWidth, 1);
  assert.equal(sheet.borderTopColor, 'rgba(255,255,255,0.9)', 'the Day rim is a translucent highlight');
  tree = view.render(view.exports.MapSheet, { ...props, open: true });
  const scrim = dim(tree);
  assert.equal(flatten(scrim.props.style).backgroundColor, 'rgba(17,19,24,0.24)');
  assert.equal(scrim.props.accessible, false, 'the grip names the collapse; the dim stays out of the accessibility tree');
  assert.equal(scrim.props.importantForAccessibility, 'no-hide-descendants');
  scrim.props.onPress();
  assert.deepEqual(changes, [false]);
  const side = renderer('map-sheet.tsx', false, { width: 800, height: 360 });
  assert.equal(dim(side.render(side.exports.MapSheet, { ...props, open: true })), null, 'a side sheet leaves the map beside it undimmed');
});

check('Android hardware Back collapses an open MapSheet only while its route is focused', () => {
  const view = renderer('map-sheet.tsx', false, { width: 390, height: 640 }, { os: 'android', focused: true });
  const changes = [];
  const props = { header: 'summary', footer: 'action', children: 'form', open: true, onOpenChange: value => changes.push(value), onPeek() {} };
  view.render(view.exports.MapSheet, props);
  assert.equal(view.backCount(), 1, 'focused open sheet registers Android Back handler');
  assert.equal(view.pressBack(), true, 'focused open sheet consumes Back');
  assert.deepEqual(changes, [false], 'Back collapses the open sheet');
  view.state.focused = false;
  view.render(view.exports.MapSheet, props);
  assert.equal(view.backCount(), 0, 'unfocused route releases Back handler so pushed routes pop normally');
  assert.equal(view.pressBack(), false, 'background sheet never steals Back from foreground routes');
});

check('web visual-viewport shrink keeps window-dimension bottom-sheet classification in sync with detents', () => {
  // 800x600 window is NOT side-sheet (height >= 520), even when the visual viewport shrinks to 500 under a keyboard.
  const peeks = [];
  const view = renderer('map-sheet.tsx', false, { width: 800, height: 600 }, { os: 'web', viewportHeight: 500 });
  const props = { header: 'summary', footer: 'action', children: 'form', open: true, onOpenChange() {}, onPeek: p => peeks.push(p) };
  let tree = view.render(view.exports.MapSheet, props);
  const sheet = flatten(find(tree, node => node.type === 'Animated.View').props.style);
  assert.equal(sheet.height, Math.round(500 * 0.92), 'uses bottom-sheet expanded ratio (0.92) instead of side-sheet full height');
  assert.ok(find(tree, node => node.props?.testID === 'map-sheet-dim'), 'keeps bottom-sheet dim scrim when window is not side-sheet');

  // Closed layout updates under the same shrunk viewport snap y to bottom-sheet travel (not 0) and report non-zero peek.
  const closedView = renderer('map-sheet.tsx', false, { width: 800, height: 600 }, { os: 'web', viewportHeight: 500 });
  const closedPeeks = [];
  const closedProps = { header: 'summary', footer: 'action', children: 'form', open: false, onOpenChange() {}, onPeek: p => closedPeeks.push(p) };
  tree = closedView.render(closedView.exports.MapSheet, closedProps);
  const room = find(tree, node => node.type === 'View' && flatten(node.props?.style).justifyContent === 'flex-end');
  const anim = find(tree, node => node.type === 'Animated.View');
  const headerWrap = children(children(anim)[0])[1];
  const footerWrap = children(room)[1];
  room.props.onLayout({ nativeEvent: { layout: { height: 500 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 100 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 80 } } });
  tree = closedView.render(closedView.exports.MapSheet, closedProps);
  const expectedPeek = GRIP + 100 + 80;
  const closedAnim = find(tree, node => node.type === 'Animated.View');
  const translateY = flatten(closedAnim.props.style).transform[0].translateY.value;
  assert.equal(translateY, Math.round(500 * 0.92) - expectedPeek, 'closed snap uses bottom-sheet travel, not side-sheet 0');
  assert.equal(closedPeeks.at(-1), expectedPeek, 'closed peek reports bottom-sheet footprint, not side-sheet 0');
});

check('opt-in closed web sheet clamps stale dimensions before passive effects', () => {
  const dims = { width: 711, height: 1138 };
  const doc = { documentElement: { clientWidth: 711, clientHeight: 1138 } };
  const win = { visualViewport: { height: 1138, addEventListener() {}, removeEventListener() {} },
    addEventListener() {}, removeEventListener() {} };
  const view = renderer('map-sheet.tsx', false, dims, { browser: { document: doc, window: win } });
  const props = { header: 'summary', footer: 'actions', children: 'body', scrollHeader: true,
    synchronousClosedWeb: true, open: false, topClearance: 165, onOpenChange() {} };
  let tree = view.render(view.exports.MapSheet, props);
  layout(sheetParts.room(tree), 1138);
  layout(sheetParts.header(tree), 391);
  layout(sheetParts.footer(tree), 73);
  const footprint = tree => {
    const style = flatten(find(tree, node => node.type === 'Animated.View').props.style);
    return style.height - style.transform[0].translateY.value;
  };
  tree = view.render(view.exports.MapSheet, props);
  assert.equal(footprint(tree), 512);
  Object.assign(doc.documentElement, { clientWidth: 375, clientHeight: 669 });
  win.visualViewport.height = 669;
  tree = view.render(view.exports.MapSheet, props, true);
  assert.equal(footprint(tree), 301, 'the newly painted height and animated travel agree before passive effects');
});

check('Home never cuts the live order at any peek height or text size', () => {
  const { liveStripForm } = mapSheetGeometry;
  assert.equal(liveStripForm(null, 1, 12), 'card');
  assert.equal(liveStripForm(62, 1, 4), 'line', 'the 360x620 phone keeps its order');
  assert.equal(liveStripForm(66, 2, 4), 'line', '200% text on a row as tall as a card');
  for (const scale of [1, 1.3, 1.5, 2]) for (const pad of [4, 12]) for (let room = 0; room <= 260; room++) {
    const form = liveStripForm(room, scale, pad);
    // Real heights from the strip's styles: title 29, caption 24, 1 px border on both sides.
    const drawn = { card: Math.max(64, 82 * scale + 2 * pad + 2), short: Math.max(64, 53 * scale + 10), line: Math.max(48, 29 * scale + 2), none: 0 }[form];
    assert.ok(drawn <= room, `${form} at ${scale}x needs ${drawn} of ${room}`);
    if (room >= 64) assert.notEqual(form, 'none', `an order that fitted a 64 px row stays at ${scale}x`);
  }
});

if (failures.length) throw new Error(`${failures.length} booking map-sheet regression(s): ${failures.join(', ')}`);
console.log('Booking map-sheet regressions passed');
