// Deterministic client regression fixture (NOT a passed device test):
// Verifies TripSearch late-response ordering and abort-failure resilience:
// query A delayed 800 ms, query B arrives first, user confirms query B's pin before A returns;
// confirmed pin coordinates/revision and camera stay unchanged, and dropdown stays closed even if abort() fails.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../src/model.ts';
import * as placeDetail from '../src/place-detail.ts';
import * as placeSearch from '../src/place-search.ts';
import * as sharedLocation from '../src/shared-location.ts';
import { copy } from '../src/copy.ts';

function compileModule(relPath, mocks, globals = {}) {
  const src = readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mod = { exports: {} };
  runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: id => {
      if (id in mocks) return mocks[id];
      throw new Error(`Unexpected require in TripSearch fixture: ${id}`);
    },
    console,
    setTimeout,
    clearTimeout,
    ...globals,
  });
  return mod.exports;
}

function collect(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const child of node) collect(child, out); return out; }
  out.push(node);
  if (node.props?.children) collect(node.props.children, out);
  return out;
}

function createTripSearchHarness({ apiImpl, AbortControllerCtor }) {
  const states = [];
  const refs = [];
  const effectDeps = [];
  const effectCleanups = [];
  let pendingEffects = [];
  let stateCursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  let mounted = true;
  let scheduledTimers = [];
  let nextTimerId = 1;

  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduledTimers.push({ id, fn, ms, cleared: false });
    return id;
  };
  const fakeClearTimeout = id => {
    for (const t of scheduledTimers) if (t.id === id) t.cleared = true;
  };
  const flushTimers = () => {
    const ready = scheduledTimers.splice(0);
    for (const t of ready) if (!t.cleared) t.fn();
  };

  const element = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: {
      useState(initial) {
        const idx = stateCursor++;
        if (!(idx in states)) states[idx] = typeof initial === 'function' ? initial() : initial;
        return [states[idx], next => { states[idx] = typeof next === 'function' ? next(states[idx]) : next; }];
      },
      useRef(initial) {
        const idx = refCursor++;
        if (!(idx in refs)) refs[idx] = { current: initial };
        return refs[idx];
      },
      useEffect(fn, deps) {
        const idx = effectCursor++;
        const prev = effectDeps[idx];
        if (!deps || !prev || deps.some((d, k) => !Object.is(d, prev[k]))) {
          pendingEffects.push({ idx, fn });
        }
        effectDeps[idx] = deps;
      },
    },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'web' },
      ScrollView: 'ScrollView',
      StyleSheet: { create: x => x },
      TextInput: 'TextInput',
      View: 'View',
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    './api': { api: apiImpl, errorCode: () => '' },
    './model': model,
    './parts': { ServiceIcon: 'ServiceIcon' },
    './place-search': placeSearch,
    './place-detail': placeDetail,
    './shared-location': sharedLocation,
    './ui': {
      Button: 'Button',
      ErrorText: 'ErrorText',
      haptic: { tap() {} },
      IconButton: 'IconButton',
      iconSize: { md: 20 },
      maxScale: 2,
      Press: 'Press',
      Txt: 'Txt',
      useCopy: () => ({ c: copy.en, language: 'en', row: 'row', rtl: false, align: 'left', openLink() {} }),
    },
    './theme-context': { useTheme: () => ({ palette: {} }), themedStyles: fn => () => fn({}) },
    './theme': { face: { medium: 'ReadexPro_500Medium' } },
  };

  const { TripSearch } = compileModule('src/trip-search.tsx', mocks, {
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    AbortController: AbortControllerCtor,
  });

  function render(props) {
    assert.ok(mounted, 'cannot render after unmount');
    stateCursor = 0;
    refCursor = 0;
    effectCursor = 0;
    pendingEffects = [];
    const tree = TripSearch(props);
    for (const { idx, fn } of pendingEffects) {
      if (typeof effectCleanups[idx] === 'function') effectCleanups[idx]();
      effectCleanups[idx] = fn();
    }
    return tree;
  }

  function unmount() {
    mounted = false;
    for (let i = 0; i < effectCleanups.length; i++) {
      if (typeof effectCleanups[i] === 'function') effectCleanups[i]();
      effectCleanups[i] = undefined;
    }
  }

  return { render, unmount, flushTimers };
}

// Failing AbortController: abort() throws and signal.aborted stays false, simulating a runtime where cancellation fails.
class FailingAbortController {
  constructor() {
    this.signal = { aborted: false };
    this.abortCalls = 0;
  }
  abort() {
    this.abortCalls++;
    throw new Error('abort_failed');
  }
}

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

// Scenario 1: Query A delayed 800 ms, Query B arrives first, confirm B's pin before A returns (with abort() failing).
{
  const requests = new Map();
  let abortAttempts = 0;
  class TrackedFailingAbortController extends FailingAbortController {
    abort() {
      abortAttempts++;
      super.abort();
    }
  }

  const harness = createTripSearchHarness({
    AbortControllerCtor: TrackedFailingAbortController,
    apiImpl: path => {
      const d = deferred();
      requests.set(path, d);
      return d.promise;
    },
  });

  let dropdownOpen = true;
  let confirmedPin = null;
  let camera = { latitude: 31.9038, longitude: 35.2034 };
  let pickCount = 0;

  const baseProps = {
    service: 'ride',
    field: 'dropoff',
    onField: () => {},
    pickupText: 'Ramallah',
    dropoffText: '',
    near: { latitude: 31.9038, longitude: 35.2034 },
    places: { saved: [], recent: [] },
    locating: false,
    onPick: (_field, place) => {
      pickCount++;
      confirmedPin = { latitude: place.point.latitude, longitude: place.point.longitude, revision: (confirmedPin?.revision ?? 0) + 1, note: place.note };
      camera = { latitude: place.point.latitude, longitude: place.point.longitude };
      dropdownOpen = false;
      harness.unmount();
    },
    onMap: () => {},
    onLocate: () => {},
    onClose: () => { dropdownOpen = false; },
    onForget: () => {},
  };

  // Mount and type Query A ('Marda') -> fire debounced request (delayed 800 ms).
  let tree = harness.render(baseProps);
  const dropoffInput = t => collect(t).filter(n => n.type === 'TextInput')[1];
  dropoffInput(tree).props.onChangeText('Marda');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyA = [...requests.keys()].find(k => k.includes('q=Marda'));
  assert.ok(keyA, 'Query A request was dispatched');

  // Before Query A returns (simulated 800 ms delay), type Query B ('Bidya').
  dropoffInput(tree).props.onChangeText('Bidya');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyB = [...requests.keys()].find(k => k.includes('q=Bidya'));
  assert.ok(keyB, 'Query B request was dispatched');
  assert.ok(abortAttempts >= 1, 'Query A cleanup attempted abort() (which threw)');

  // Query B arrives first.
  requests.get(keyB).resolve({
    hits: [{ name: 'Bidya', detail: 'Salfit', latitude: 32.11472, longitude: 35.07559, kind: 'town', placeKey: 'osm:n2269185342' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(baseProps);

  // Confirm Query B's pin before Query A returns.
  const bidyaRow = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Bidya');
  assert.ok(bidyaRow, 'Query B hit renders in TripSearch dropdown');
  bidyaRow.props.onPress();

  assert.equal(dropdownOpen, false, 'dropdown closed on pin confirmation');
  assert.deepEqual(confirmedPin, { latitude: 32.11472, longitude: 35.07559, revision: 1, note: 'Bidya' });
  assert.deepEqual(camera, { latitude: 32.11472, longitude: 35.07559 });

  // Simulate 800 ms elapsed: Query A finally resolves even though abort() failed.
  await new Promise(resolve => setTimeout(resolve, 20));
  requests.get(keyA).resolve({
    hits: [{ name: 'Marda', detail: 'Salfit', latitude: 32.11432, longitude: 35.19564, kind: 'town', placeKey: 'osm:n257449054' }],
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(pickCount, 1, 'late Query A never triggers another pick');
  assert.equal(dropdownOpen, false, 'dropdown stays closed after late Query A resolves');
  assert.deepEqual(confirmedPin, { latitude: 32.11472, longitude: 35.07559, revision: 1, note: 'Bidya' }, 'pin coordinates and revision remain unchanged');
  assert.deepEqual(camera, { latitude: 32.11472, longitude: 35.07559 }, 'camera stays unchanged');
}

// Scenario 2: Even while TripSearch stays mounted (e.g. user cleared/changed query), late Query A with failed abort() never overwrites Query B's rows.
{
  const requests = new Map();
  const harness = createTripSearchHarness({
    AbortControllerCtor: FailingAbortController,
    apiImpl: path => {
      const d = deferred();
      requests.set(path, d);
      return d.promise;
    },
  });
  const baseProps = {
    service: 'ride', field: 'dropoff', onField: () => {}, pickupText: 'Ramallah', dropoffText: '',
    near: { latitude: 31.9038, longitude: 35.2034 }, places: { saved: [], recent: [] }, locating: false,
    onPick: () => {}, onMap: () => {}, onLocate: () => {}, onClose: () => {}, onForget: () => {},
  };
  let tree = harness.render(baseProps);
  const dropoffInput = t => collect(t).filter(n => n.type === 'TextInput')[1];
  dropoffInput(tree).props.onChangeText('Marda');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyA = [...requests.keys()].find(k => k.includes('q=Marda'));

  dropoffInput(tree).props.onChangeText('Bidya');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyB = [...requests.keys()].find(k => k.includes('q=Bidya'));

  requests.get(keyB).resolve({
    hits: [{ name: 'Bidya', detail: 'Salfit', latitude: 32.11472, longitude: 35.07559, kind: 'town' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(baseProps);
  assert.ok(collect(tree).some(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Bidya'));

  // Late Query A resolves while still mounted on Query B (and abort() failed).
  requests.get(keyA).resolve({
    hits: [{ name: 'Marda', detail: 'Salfit', latitude: 32.11432, longitude: 35.19564, kind: 'town' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(baseProps);
  const rowTitles = collect(tree).filter(n => n.type === 'Row' || n.type?.name === 'Row').map(n => n.props?.title);
  assert.ok(rowTitles.includes('Bidya'), 'Query B result stays visible');
  assert.equal(rowTitles.includes('Marda'), false, 'late Query A never overwrites Query B results');

  // Late Query C rejection after user moves on to Query D (with abort() failing) never flashes offline error.
  dropoffInput(tree).props.onChangeText('Iskaka');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyC = [...requests.keys()].find(k => k.includes('q=Iskaka'));
  dropoffInput(tree).props.onChangeText('Bruqin');
  tree = harness.render(baseProps);
  harness.flushTimers();
  const keyD = [...requests.keys()].find(k => k.includes('q=Bruqin'));
  requests.get(keyD).resolve({
    hits: [{ name: 'Bruqin', detail: 'Salfit', latitude: 32.07196, longitude: 35.09878, kind: 'town' }],
  });
  requests.get(keyC).reject(new Error('late_network_failure'));
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(baseProps);
  const afterRejectTitles = collect(tree).filter(n => n.type === 'Row' || n.type?.name === 'Row').map(n => n.props?.title);
  assert.ok(afterRejectTitles.includes('Bruqin'), 'Query D result stays intact after late Query C rejection');
}

// Scenario 3: Pick while TripSearch stays mounted (e.g. selecting pickup switches field to dropoff in book.tsx).
// A late response for the picked field before effect cleanup must not restore answer, and returning to the same field+term starts fresh.
{
  const requests = new Map();
  const harness = createTripSearchHarness({
    AbortControllerCtor: FailingAbortController,
    apiImpl: path => {
      const d = deferred();
      requests.set(path, d);
      return d.promise;
    },
  });
  let activeField = 'pickup';
  const makeProps = () => ({
    service: 'ride', field: activeField, onField: f => { activeField = f; }, pickupText: '', dropoffText: '',
    near: { latitude: 31.9038, longitude: 35.2034 }, places: { saved: [], recent: [] }, locating: false,
    onPick: () => { activeField = 'dropoff'; }, // stays mounted, switches field like book.tsx
    onMap: () => {}, onLocate: () => {}, onClose: () => {}, onForget: () => {},
  });
  let tree = harness.render(makeProps());
  const pickupInput = t => collect(t).filter(n => n.type === 'TextInput')[0];
  pickupInput(tree).props.onChangeText('Bidya');
  tree = harness.render(makeProps());
  harness.flushTimers();
  const keyPick1 = [...requests.keys()].find(k => k.includes('q=Bidya'));
  requests.get(keyPick1).resolve({
    hits: [{ name: 'Bidya', detail: 'Salfit', latitude: 32.11472, longitude: 35.07559, kind: 'town' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(makeProps());

  // Start another pickup query (in-flight when user taps a saved/recent row or current hit before cleanup).
  const bidyaRow = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Bidya');
  assert.ok(bidyaRow);
  bidyaRow.props.onPress();
  // Re-render on dropoff (stays mounted), then return to pickup and type 'Bidya' again without resolving the new request yet.
  tree = harness.render(makeProps());
  activeField = 'pickup';
  tree = harness.render(makeProps());
  pickupInput(tree).props.onChangeText('Bidya');
  tree = harness.render(makeProps());
  const staleRows = collect(tree).filter(n => n.type === 'Row' || n.type?.name === 'Row').map(n => n.props?.title);
  assert.equal(staleRows.includes('Bidya'), false, 'cleared answer after pick does not flash stale hits before fresh request resolves');

  // Also verify an in-flight request that resolves after pick() BEFORE effect cleanup is dropped by suggestSeq.current++.
  const makeSavedProps = () => ({
    ...makeProps(),
    places: { saved: [{ id: 1, label: 'home', city: 'ramallah', point: { latitude: 31.9038, longitude: 35.2034 }, note: 'Home Base' }], recent: [] },
  });
  tree = harness.render(makeSavedProps());
  pickupInput(tree).props.onChangeText('Home');
  tree = harness.render(makeSavedProps());
  harness.flushTimers();
  const keyHome = [...requests.keys()].find(k => k.includes('q=Home'));
  assert.ok(keyHome, 'in-flight Home suggest request dispatched');
  const savedRow = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Home Base');
  assert.ok(savedRow);
  savedRow.props.onPress(); // calls pick() -> bumps suggestSeq BEFORE next render/cleanup
  requests.get(keyHome).resolve({ hits: [{ name: 'Home Stale Hit', detail: 'Ramallah', latitude: 31.9038, longitude: 35.2034, kind: 'poi' }] });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(makeSavedProps());
  activeField = 'pickup';
  tree = harness.render(makeSavedProps());
  pickupInput(tree).props.onChangeText('Home');
  tree = harness.render(makeSavedProps());
  const postPickRows = collect(tree).filter(n => n.type === 'Row' || n.type?.name === 'Row').map(n => n.props?.title);
  assert.equal(postPickRows.includes('Home Stale Hit'), false, 'late pre-cleanup resolution after pick() is dropped by suggestSeq');
}

console.log('trip-search-race: deterministic client regression fixture passed (not a device test)');
