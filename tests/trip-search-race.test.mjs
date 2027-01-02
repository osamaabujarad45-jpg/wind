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
import * as postcode from '../src/postcode.ts';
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

function createTripSearchHarness({ apiImpl, AbortControllerCtor, language = 'en', openLink = () => {}, onInputFocus, resolveLocalityImpl }) {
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
      useMemo(fn, deps) {
        const idx = stateCursor++;
        if (!states[idx] || deps.some((d, k) => !Object.is(d, states[idx].deps[k]))) states[idx] = { deps, value: fn() };
        return states[idx].value;
      },
      useCallback(fn, deps) {
        return mocks.react.useMemo(() => fn, deps);
      },
      useLayoutEffect(fn, deps) { mocks.react.useEffect(fn, deps); },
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
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './api': { api: apiImpl, errorCode: () => '' },
    './model': model,
    './parts': { ServiceIcon: 'ServiceIcon' },
    './place-search': placeSearch,
    './place-detail': placeDetail,
    './postcode': postcode,
    './shared-location': resolveLocalityImpl ? { ...sharedLocation, resolveLocalitySearch: resolveLocalityImpl } : sharedLocation,
    './ui': {
      Button: 'Button',
      ErrorText: 'ErrorText',
      haptic: { tap() {} },
      IconButton: 'IconButton',
      iconSize: { md: 20 },
      maxScale: 2,
      Press: 'Press', RailContext: { Provider: 'RailProvider' },
      Section: 'Section',
      Txt: 'Txt',
      useCopy: () => ({ c: copy[language], language, row: language === 'ar' ? 'row-reverse' : 'row', rtl: language === 'ar', align: language === 'ar' ? 'right' : 'left', openLink }),
    },
    './art': { Art: 'Art' }, './booking-views': { Road: 'Road' }, './wind-kit': { lineArt: {} },
    './theme-context': { useTheme: () => ({ palette: {}, colors: {}, shadow: {} }), themedStyles: fn => () => fn({}, { colors: {}, shadow: {}, floatShadow: {} }) },
    './theme': { face: { medium: 'ReadexPro_500Medium' }, layers: { modal: 7 }, lineOf: {}, radius: {}, sizes: {}, space: [] },
  };

  const { TripSearch, formatSearchDistance } = compileModule('src/trip-search.tsx', mocks, {
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    AbortController: AbortControllerCtor,
  });

  function render(props, nextLanguage = language) {
    language = nextLanguage;
    assert.ok(mounted, 'cannot render after unmount');
    stateCursor = 0;
    refCursor = 0;
    effectCursor = 0;
    pendingEffects = [];
    const tree = TripSearch(props);
    if (onInputFocus) collect(tree).filter(n => n.type === 'TextInput').forEach((n, i) => n.props.ref({ focus: () => onInputFocus(i) }));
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

  return { render, unmount, flushTimers, formatSearchDistance };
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

{
  const entrance = { name: 'East Gate', detail: 'Tulkarm', latitude: 32.31462, longitude: 35.03005 };
  const requests = [];
  const h = createTripSearchHarness({ AbortControllerCtor: AbortController, apiImpl: async path => {
    requests.push(path);
    if (requests.length === 1) throw new Error('offline');
    return { hits: [entrance] };
  } });
  const props = { field: 'dropoff', onField() {}, pickupText: '', dropoffText: '', near: null,
    places: { saved: [{ id: 1, city: 'tulkarm', label: 'other', note: 'East Gate at home' }], recent: [] },
    locating: false, onPick() {}, onMap() {}, onLocate() {}, onClose() {}, onForget() {} };
  collect(h.render(props)).filter(node => node.type === 'TextInput')[1].props.onChangeText(entrance.name);
  h.render(props); h.flushTimers();
  await Promise.resolve(); await Promise.resolve();
  const offline = collect(h.render(props));
  assert.ok(offline.some(node => node.props?.title === 'East Gate at home'));
  offline.find(node => node.type === 'Button' && node.props.title === copy.en.retry).props.onPress();
  h.render(props); h.flushTimers();
  await Promise.resolve(); await Promise.resolve();
  const recovered = collect(h.render(props));
  assert.deepEqual(requests, [requests[0], requests[0]], 'retry preserves the query without adding a GPS anchor');
  assert.ok(!requests[0].includes('&near='));
  assert.ok(recovered.some(node => node.props?.title === entrance.name));
  assert.ok(!recovered.some(node => node.props?.children === copy.en.searchOffline));
  h.unmount();
}

// A map-only result is a positive answer. Do not show an empty-state instruction alongside it.
for (const language of ['en', 'ar']) {
  const query = language === 'en' ? 'Library' : 'المكتبة';
  const pending = deferred();
  const h = createTripSearchHarness({ language, AbortControllerCtor: FailingAbortController,
    apiImpl: path => path.startsWith('/places/search?') ? pending.promise : Promise.resolve({ hits: [] }) });
  const props = { service: 'ride', field: 'dropoff', onField() {}, pickupText: '', dropoffText: '', near: null,
    places: { saved: [], recent: [] }, locating: false, onPick() {}, onMap() {}, onLocate() {}, onClose() {}, onForget() {} };
  collect(h.render(props)).filter(n => n.type === 'TextInput')[1].props.onChangeText(query);
  h.render(props); h.flushTimers(); await Promise.resolve();
  const before = collect(h.render(props));
  assert.ok(before.some(n => n.props?.children === copy[language].searchMapNone));
  before.find(n => n.type === 'Button' && n.props.icon === 'map-outline').props.onPress();
  const loading = collect(h.render(props));
  assert.ok(loading.some(n => n.type === 'ActivityIndicator'));
  pending.resolve({ hits: [{ name: query, detail: 'Ramallah', latitude: 31.9038, longitude: 35.2034 }] });
  await Promise.resolve(); await Promise.resolve();
  const result = collect(h.render(props));
  const found = result.some(n => n.props?.title === query);
  const noMatch = result.some(n => n.props?.children === copy[language].searchMapNone);
  const credited = result.some(n => n.props?.children === copy[language].mapCredit);
  assert.ok(found && !noMatch && credited, 'a map-only hit must replace the no-results warning and show map attribution');
  h.unmount();
}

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
  let previewCamera = null;
  let camera = { latitude: 31.9038, longitude: 35.2034 };
  let pickCount = 0;
  let mapCount = 0;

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
    onMap: (_field, at, locality) => {
      mapCount++;
      previewCamera = at ? { latitude: at.latitude, longitude: at.longitude, note: locality?.name ?? '' } : null;
      if (at) camera = { latitude: at.latitude, longitude: at.longitude };
      dropdownOpen = false;
      harness.unmount();
    },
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

  // Confirm Query B's town hit opens pin preview (onMap, not direct onPick) before Query A returns.
  const bidyaRow = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Bidya');
  assert.ok(bidyaRow, 'Query B hit renders in TripSearch dropdown');
  bidyaRow.props.onPress();

  assert.equal(dropdownOpen, false, 'dropdown closed when opening town pin preview');
  assert.equal(pickCount, 0, 'town hit does not directly confirm a stop before pin preview');
  assert.equal(confirmedPin, null, 'town hit leaves confirmedPin unset until pin confirmation');
  assert.equal(mapCount, 1, 'town hit opens map pin preview once');
  assert.deepEqual(previewCamera, { latitude: 32.11472, longitude: 35.07559, note: 'Bidya' });
  assert.deepEqual(camera, { latitude: 32.11472, longitude: 35.07559 });

  // Simulate 800 ms elapsed: Query A finally resolves even though abort() failed.
  await new Promise(resolve => setTimeout(resolve, 20));
  requests.get(keyA).resolve({
    hits: [{ name: 'Marda', detail: 'Salfit', latitude: 32.11432, longitude: 35.19564, kind: 'town', placeKey: 'osm:n257449054' }],
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(pickCount, 0, 'late Query A never triggers a direct pick');
  assert.equal(mapCount, 1, 'late Query A never triggers another preview');
  assert.equal(dropdownOpen, false, 'dropdown stays closed after late Query A resolves');
  assert.deepEqual(previewCamera, { latitude: 32.11472, longitude: 35.07559, note: 'Bidya' }, 'preview target stays unchanged');
  assert.deepEqual(camera, { latitude: 32.11472, longitude: 35.07559 }, 'camera stays unchanged');
}

// Scenario 1b: Direct POI pick closes dropdown via onPick and late Query A never overrides confirmed pin.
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
  let dropdownOpen = true;
  let confirmedPin = null;
  let pickCount = 0;
  const props = {
    service: 'ride', field: 'dropoff', onField: () => {}, pickupText: 'Ramallah', dropoffText: '',
    near: { latitude: 31.9038, longitude: 35.2034 }, places: { saved: [], recent: [] }, locating: false,
    onPick: (_field, place) => {
      pickCount++;
      confirmedPin = { latitude: place.point.latitude, longitude: place.point.longitude, revision: (confirmedPin?.revision ?? 0) + 1, note: place.note };
      dropdownOpen = false;
      harness.unmount();
    },
    onMap: () => { throw new Error('POI hit must pick directly, not open locality preview'); },
    onLocate: () => {}, onClose: () => { dropdownOpen = false; }, onForget: () => {},
  };
  let tree = harness.render(props);
  const dropoffInput = t => collect(t).filter(n => n.type === 'TextInput')[1];
  dropoffInput(tree).props.onChangeText('Hospital');
  tree = harness.render(props);
  harness.flushTimers();
  const keyA = [...requests.keys()].find(k => k.includes('q=Hospital'));
  dropoffInput(tree).props.onChangeText('Al-Noor');
  tree = harness.render(props);
  harness.flushTimers();
  const keyB = [...requests.keys()].find(k => k.includes('q=Al-Noor'));
  requests.get(keyB).resolve({
    hits: [{ name: 'Al-Noor Pharmacy', detail: 'Ramallah', latitude: 31.90311, longitude: 35.20311, kind: 'health', placeKey: 'osm:n10' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(props);
  const row = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Al-Noor Pharmacy');
  assert.ok(row);
  row.props.onPress();
  assert.equal(dropdownOpen, false, 'POI pick closes dropdown');
  assert.deepEqual(confirmedPin, { latitude: 31.90311, longitude: 35.20311, revision: 1, note: 'Al-Noor Pharmacy' });
  requests.get(keyA).resolve({ hits: [{ name: 'Old Hospital', detail: 'Ramallah', latitude: 31.91, longitude: 35.21, kind: 'health' }] });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pickCount, 1, 'late Query A never triggers another POI pick');
  assert.deepEqual(confirmedPin, { latitude: 31.90311, longitude: 35.20311, revision: 1, note: 'Al-Noor Pharmacy' });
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
    hits: [{ name: 'Bidya Clinic', detail: 'Salfit', latitude: 32.11472, longitude: 35.07559, kind: 'health' }],
  });
  await Promise.resolve();
  await Promise.resolve();
  tree = harness.render(makeProps());

  // Start another pickup query (in-flight when user taps a saved/recent row or current hit before cleanup).
  const bidyaRow = collect(tree).find(n => (n.type === 'Row' || n.type?.name === 'Row') && n.props?.title === 'Bidya Clinic');
  assert.ok(bidyaRow);
  bidyaRow.props.onPress();
  // Re-render on dropoff (stays mounted), then return to pickup and type 'Bidya' again without resolving the new request yet.
  tree = harness.render(makeProps());
  activeField = 'pickup';
  tree = harness.render(makeProps());
  pickupInput(tree).props.onChangeText('Bidya');
  tree = harness.render(makeProps());
  const staleRows = collect(tree).filter(n => n.type === 'Row' || n.type?.name === 'Row').map(n => n.props?.title);
  assert.equal(staleRows.includes('Bidya Clinic'), false, 'cleared answer after pick does not flash stale hits before fresh request resolves');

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

// GEO-03: a pasted point is private input to a map preview, not text for remote autocomplete or public suggestions.
// A short link uses only the resolver. If cancellation fails and A -> B -> A, a stale A must not select the pin.
for (const language of ['ar', 'en']) {
  const requests = [], previews = [];
  const harness = createTripSearchHarness({
    language,
    AbortControllerCtor: FailingAbortController,
    apiImpl: path => {
      const d = deferred();
      requests.push({ path, ...d });
      return d.promise;
    },
  });
  const props = {
    service: 'parcel', field: 'pickup', pickupText: '', dropoffText: '',
    places: { saved: [], recent: [] }, near: { latitude: 31.9038, longitude: 35.2034 },
    onMap: (field, point) => previews.push([field, point.latitude, point.longitude]),
    onPick: () => assert.fail('a pasted location must not skip map confirmation'),
    onSuggest: () => assert.fail('no public place proposal for a private point'),
  };
  const c = copy[language];
  const target = '32.3116,35.0279';
  const drop = '31.9038,35.2034';
  const rows = tree => collect(tree).filter(n => n.type?.name === 'Row');
  const enter = text => {
    const current = harness.render(props);
    const fields = collect(current).filter(n => n.type === 'TextInput');
    assert.equal(fields.length, 2);
    for (const field of fields) {
      const style = Object.assign({}, ...field.props.style);
      assert.equal(style.minWidth, 0, 'a long paste must stay within the route field on narrow screens');
      assert.equal(style.flex, 1);
    }
    const [input] = fields;
    assert.ok(input.props.maxLength >= text.length, 'input must not clip a pasted location');
    input.props.onChangeText(text);
    // React restarts a render with a new lookup key before committing effects. This
    // simple hook fixture renders it explicitly; never tap an uncommitted lookup.
    harness.render(props);
    const tree = harness.render(props);
    harness.flushTimers();
    return tree;
  };
  for (const text of ['٣٢٫٣١١٦، ٣٥٫٠٢٧٩', sharedLocation.encodePlusCode({ latitude: 32.3116, longitude: 35.0279 }),
    'https://www.google.com/maps/dir/?api=1&origin=' + drop + '&travelmode=driving&destination=' + target,
    '\u2067https://maps.apple.com/place?coordinate=' + target + '\u2069',
    'https://www.openstreetmap.org/?mlat=32.3116&mlon=35.0279',
  ]) {
    const tree = enter(text);
    assert.equal(requests.length, 0, 'a direct point never reaches an API');
    assert.equal(collect(tree).some(n => n.type === 'ActivityIndicator'), false, 'no stale search spinner');
    const list = rows(tree);
    assert.equal(list.length, 1, 'one explicit preview; no public suggestion or search result');
    assert.equal(list[0].props.title, c.sharedLocationUse);
    list[0].props.onPress();
    const p = sharedLocation.parseSharedLocation(text).point;
    assert.deepEqual(previews.at(-1), ['pickup', p.latitude, p.longitude]);
  }
  for (const text of ['32.3116,3', 'https://www.openstreetmap.org/?mlat=32.3116', 'https://maps.app.goo.gl/A',
    'https://maps.apple.com/place?coordinate=32.7940,34.9896', 'https://example.org/private?pin=' + target,
    'My location: https://maps.apple.com/place?coordinate=' + target, '31.90, 35.20 (Home)', 'geo:31.90,35.20',
    'موقعي: ٣١٫٩٠، ٣٥٫٢٠ (البيت)', 'موقعي: maps.app.goo.gl/TestAA', 'موقعي: ' + sharedLocation.encodePlusCode({ latitude: 32.3116, longitude: 35.0279 }),
    'My pin: Q8+7F Hebron', 'موقعي: Q8+7F الخليل', 'Place: 7FG49Q00+',
    'T'.repeat(98) + ' https://maps.apple.com/place?coordinate=' + target,
    'https://maps.app.goo.gl/' + 'A'.repeat(301), ('https://maps.apple.com/place?coordinate=' + target + '&name=').padEnd(2049, 'a')]) {
    const tree = enter(text);
    assert.equal(rows(tree).length, 0, 'incomplete and invalid input cannot preview or suggest a pin');
    assert.equal(collect(tree).some(n => n.props?.onPress?.name === 'searchWider'), false);
    assert.equal(requests.length, 0, 'incomplete or rejected locations do not fall through to search');
  }
  const a = 'https://maps.app.goo.gl/TestAA';
  enter(a);
  enter('https://maps.app.goo.gl/TestBB');
  enter(a);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(r => r.path.startsWith('/places/resolve-link?url=') && !r.path.includes('near=')));
  requests[2].resolve({ latitude: 32.3116, longitude: 35.0279 });
  await Promise.resolve();
  requests[0].resolve({ latitude: 31.9038, longitude: 35.2034 });
  await Promise.resolve();
  rows(harness.render(props))[0].props.onPress();
  assert.deepEqual(previews.at(-1), ['pickup', 32.3116, 35.0279], 'late first result cannot replace the new preview');
  assert.equal(sharedLocation.placeInputValue('a'.repeat(150)).length, 100);
  assert.equal(sharedLocation.sharedSearchInput('Dr.Ahmed/clinic'), null, 'ordinary place punctuation is searchable');
  enter('Bidya');
  assert.equal(requests.length, 4);
  assert.match(requests[3].path, /^\/places\/suggest\?q=Bidya&/);
  harness.unmount();
}

// The same field and text can describe a different request. Keep identical A URLs as separate
// promises: a URL-keyed Map would silently replace the first A in this A -> B -> A regression.
for (const change of ['language', 'near']) for (const first of ['hit', 'offline', 'pending']) {
  const requests = [], focused = [], links = [], stalePresses = [], picks = [];
  const h = createTripSearchHarness({
    AbortControllerCtor: FailingAbortController,
    apiImpl: path => {
      const request = { path, ...deferred() };
      requests.push(request);
      return request.promise;
    },
    openLink: url => links.push(url), onInputFocus: i => focused.push(i),
  });
  const near = { latitude: 31.9038, longitude: 35.2034 };
  const props = { service: 'ride', field: 'dropoff', onField() {}, pickupText: '', dropoffText: '', near,
    places: { saved: [], recent: [] }, locating: false, onLocate() {}, onClose() {}, onForget() {},
    onMap() { assert.fail('stale locality opened a map'); }, onSuggest() { assert.fail('stale public suggestion'); },
    onPick: (field, place) => picks.push([field, place.note]) };
  const render = (changed = false) => collect(h.render(changed && change === 'near' ? { ...props, near: null } : props,
    changed && change === 'language' ? 'ar' : 'en'));
  const input = nodes => nodes.filter(n => n.type === 'TextInput')[1].props;
  const row = (nodes, title) => nodes.find(n => n.type?.name === 'Row' && n.props.title === title);
  const wider = nodes => nodes.find(n => n.type === 'Button' && n.props.icon === 'map-outline');
  const assertWaiting = nodes => {
    assert.equal(input(nodes).value, 'Ramallah');
    assert.equal(input(nodes).autoFocus, true);
    assert.ok(nodes.some(n => n.type === 'ActivityIndicator'));
    assert.ok(!nodes.some(n => n.type?.name === 'Row') && !wider(nodes), 'no old result, recovery or suggestion while waiting');
    for (const c of [copy.en, copy.ar])
      assert.ok(!nodes.some(n => [c.searchOffline, c.searchMapNone, c.mapCredit].includes(n.props.children)));
  };

  input(render()).onChangeText('Ramallah');
  assertWaiting(render());
  h.flushTimers();
  const a = requests[0];
  assert.equal(a.path, '/places/suggest?q=Ramallah&lang=en&near=31.9038,35.2034&localityPreview=1');
  if (first === 'hit') {
    a.resolve({ hits: [{ ...near, name: 'Old clinic', kind: 'health', phone: '+970 9 267 1234', website: 'https://example.org' }] });
    await Promise.resolve();
    const ready = render(), hit = row(ready, 'Old clinic');
    const contacts = collect(hit.type(hit.props)).filter(n => n.type === 'IconButton').map(n => n.props.onPress);
    for (const tap of contacts) tap();
    assert.deepEqual(links.splice(0), ['tel:+97092671234', 'https://example.org']);
    stalePresses.push(...contacts, wider(ready).props.onPress, row(ready, copy.en.placeSuggest).props.onPress, hit.props.onPress);
    wider(ready).props.onPress();
    assert.match(requests[1].path, /^\/places\/search\?/);
    requests[1].resolve({ hits: [{ ...near, name: 'Old town', kind: 'town' }] });
    await Promise.resolve();
    stalePresses.push(row(render(), 'Old town').props.onPress);
  } else if (first === 'offline') {
    a.reject(new Error('offline'));
    await Promise.resolve(); await Promise.resolve();
    const offline = render();
    assert.ok(offline.some(n => n.props.children === copy.en.searchOffline));
    stalePresses.push(row(offline, 'Ramallah').props.onPress);
  }

  const before = requests.length;
  assertWaiting(render(true));
  for (const press of stalePresses) press();
  assert.equal(requests.length, before, 'queued wider search cannot run in a new context');
  h.flushTimers();
  const b = requests[before];
  assert.equal(b.path, change === 'language' ? '/places/suggest?q=Ramallah&lang=ar&near=31.9038,35.2034&localityPreview=1' : '/places/suggest?q=Ramallah&lang=en&localityPreview=1');
  assertWaiting(render());
  h.flushTimers();
  const fresh = requests[before + 1];
  assert.equal(fresh.path, a.path);
  assert.notEqual(fresh.promise, a.promise);
  assert.ok(requests.filter(r => r.path.startsWith('/places/suggest?')).every(r => r.path.includes('localityPreview=1')),
    'every suggest request opts into the reviewed locality preview');
  fresh.resolve({ hits: [{ ...near, name: 'Current clinic', kind: 'health' }] });
  await Promise.resolve();
  if (first === 'pending') a.resolve({ hits: [{ ...near, name: 'Late clinic', kind: 'health' }] });
  b.reject(new Error('late failure'));
  await Promise.resolve(); await Promise.resolve();
  for (const press of stalePresses) press();
  const current = collect(h.render({ ...props, near: { ...near, latitude: 31.903801 }, distanceFrom: null }));
  h.flushTimers();
  assert.equal(requests.length, before + 2, 'no stale searches or refetch for local distance / unchanged rounded near');
  assert.ok(wider(current) && !row(current, 'Old town') && !row(current, 'Late clinic'));
  assert.ok(!current.some(n => n.props.children === copy.en.searchOffline));
  assert.deepEqual(focused, [1], 'changing request context does not refocus a field');
  assert.deepEqual(links, []);
  assert.deepEqual(picks, []);
  row(current, 'Current clinic').props.onPress();
  assert.deepEqual(picks, [['dropoff', 'Current clinic']]);
  h.unmount();
}

// A wider result belongs to the exact search intent, not to any future field with the same text.
for (const language of ['en', 'ar']) for (const transition of ['same-text-other-field', 'near-changed', 'edit-away-and-back']) {
  const pending = deferred();
  const h = createTripSearchHarness({
    language, AbortControllerCtor: FailingAbortController,
    apiImpl: path => path.startsWith('/places/search?') ? pending.promise : Promise.resolve({ hits: [] }),
  });
  const props = { service: 'ride', field: 'dropoff', onField() {}, pickupText: '', dropoffText: '',
    near: { latitude: 31.9038, longitude: 35.2034 }, places: { saved: [], recent: [] }, locating: false,
    onPick() {}, onMap() {}, onLocate() {}, onClose() {}, onForget() {} };
  const query = language === 'en' ? 'Library' : 'المكتبة';
  const fieldInput = (tree, i) => collect(tree).filter(n => n.type === 'TextInput')[i];
  fieldInput(h.render(props), 1).props.onChangeText(query);
  h.render(props); h.flushTimers(); await Promise.resolve();
  let tree = h.render(props);
  const widerButton = t => collect(t).find(n => n.type === 'Button' && n.props.icon === 'map-outline');
  assert.ok(widerButton(tree));
  widerButton(tree).props.onPress();
  h.render(props);
  const pickup = transition === 'same-text-other-field' ? { ...props, field: 'pickup' }
    : transition === 'near-changed' ? { ...props, near: null } : props;
  if (transition === 'same-text-other-field') fieldInput(h.render(pickup), 0).props.onChangeText(query);
  if (transition === 'edit-away-and-back') {
    fieldInput(h.render(props), 1).props.onChangeText('Cafe');
    fieldInput(h.render(props), 1).props.onChangeText(query);
  }
  h.render(pickup); h.flushTimers(); await Promise.resolve();
  pending.resolve({ hits: [{ name: 'Old dropoff', detail: 'Ramallah', latitude: 31.9038, longitude: 35.2034 }] });
  await Promise.resolve(); await Promise.resolve();
  tree = h.render(pickup);
  const stale = collect(tree).some(n => n.props?.title === 'Old dropoff');
  assert.ok(!stale && widerButton(tree), 'a delayed reply cannot replace a new search or hide the wider-search action');
  h.unmount();
}

// P-Search (SCREENS.md:24): trailing row distance from `near` and 1-tap field Clear button with stale-reply protection.
for (const language of ['en', 'ar']) {
  const pendingSuggest = deferred();
  const h = createTripSearchHarness({
    language,
    AbortControllerCtor: FailingAbortController,
    apiImpl: () => pendingSuggest.promise,
  });
  const near = { latitude: 31.9038, longitude: 35.2034 }; // Ramallah center
  const nablus = { latitude: 32.2211, longitude: 35.2544 }; // ~35 km north
  const nearby = { latitude: 31.9165, longitude: 35.2034 }; // ~1.4 km north
  const unit = copy[language].km;
  assert.equal(h.formatSearchDistance(near, near, unit), '', 'the town at the anchor has no zero-distance label');
  assert.equal(h.formatSearchDistance(near, { ...near, latitude: near.latitude + 0.0004 }, unit), '', '44 m rounds to zero');
  assert.equal(h.formatSearchDistance(near, { ...near, latitude: near.latitude + 0.0005 }, unit), `0.1\u00a0${unit}`, '56 m is visible');
  assert.equal(h.formatSearchDistance(near, nearby, unit), `1.4\u00a0${unit}`);
  assert.equal(h.formatSearchDistance(near, nablus, unit), `36\u00a0${unit}`);
  assert.equal(h.formatSearchDistance(null, nearby, unit), '');
  assert.equal(h.formatSearchDistance(near, null, unit), '');
  assert.equal(h.formatSearchDistance({ latitude: Number.NaN, longitude: 35.2 }, nearby, unit), '');

  const focused = [];
  const props = {
    service: 'parcel',
    field: 'dropoff',
    onField: which => focused.push(which),
    pickupText: '',
    dropoffText: '',
    near,
    places: { saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'Al-Manara', point: nearby }], recent: [] },
    locating: false,
    onPick() {},
    onMap() {},
    onLocate() {},
    onClose() {},
    onForget() {},
  };

  let tree = h.render(props);
  // Empty field hides the clear button; saved stop with pin renders distance.
  const closeIcons = t => collect(t).filter(n => n.type === 'IconButton' && n.props?.icon === 'close');
  assert.equal(closeIcons(tree).length, 0, 'empty route fields hide the clear button');
  const savedRow = collect(tree).find(n => typeof n.type === 'function' && n.props?.title === copy[language].place_home);
  assert.equal(savedRow?.props?.distance, `1.4\u00a0${unit}`, 'saved place row includes formatted distance when near is known');

  // Typing shows the clear button and starts a suggest request.
  const dropoff = t => collect(t).filter(n => n.type === 'TextInput')[1];
  dropoff(tree).props.onChangeText('Nablus');
  tree = h.render(props);
  assert.equal(closeIcons(tree).length, 1, 'non-empty dropoff field displays its clear button');
  h.flushTimers();

  // Tapping Clear empties the field, refocuses it, and drops the late suggest response even when abort() throws.
  closeIcons(tree)[0].props.onPress();
  tree = h.render(props);
  assert.equal(dropoff(tree).props.value, '', 'clear button empties the typed query');
  assert.equal(closeIcons(tree).length, 0, 'clear button hides again once emptied');
  assert.equal(focused.at(-1), 'dropoff', 'clear button keeps focus on the cleared field');
  pendingSuggest.resolve({ hits: [{ name: 'Late Nablus', detail: 'Nablus', ...nablus }] });
  await Promise.resolve(); await Promise.resolve();
  tree = h.render(props);
  assert.equal(collect(tree).some(n => n.props?.title === 'Late Nablus'), false, 'late suggest reply after clear is ignored');
  h.unmount();
}

// Privacy boundary: local-only `distanceFrom` renders row distances without leaking GPS `near=` in /places/suggest or /places/search URLs.
{
  const paths = [];
  const nearGps = { latitude: 31.9038, longitude: 35.2034 };
  const target = { latitude: 31.9165, longitude: 35.2034 }; // ~1.4 km north
  const h = createTripSearchHarness({
    language: 'ar',
    AbortControllerCtor: FailingAbortController,
    apiImpl: path => {
      paths.push(path);
      return Promise.resolve({ hits: path.startsWith('/places/suggest?') ? [] : [{ name: 'نقطة قريبة', detail: 'رام الله', ...target }] });
    },
  });
  const props = {
    service: 'parcel', field: 'dropoff', onField() {}, pickupText: 'موقعك الحالي', dropoffText: '',
    near: null, distanceFrom: nearGps,
    places: { saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'المنارة', point: target }], recent: [] },
    locating: false, onPick() {}, onMap() {}, onLocate() {}, onClose() {}, onForget() {},
  };
  let tree = h.render(props);
  const homeRow = collect(tree).find(n => typeof n.type === 'function' && n.props?.title === copy.ar.place_home);
  assert.equal(homeRow?.props?.distance, `1.4\u00a0${copy.ar.km}`, 'distanceFrom displays local distance when near is null');
  collect(tree).filter(n => n.type === 'TextInput')[1].props.onChangeText('نقطة');
  h.render(props); h.flushTimers(); await Promise.resolve(); await Promise.resolve();
  tree = h.render(props);
  const widerBtn = collect(tree).find(n => n.type === 'Button' && n.props?.icon === 'map-outline');
  assert.ok(widerBtn);
  widerBtn.props.onPress();
  await Promise.resolve(); await Promise.resolve();
  tree = h.render(props);
  const wideRow = collect(tree).find(n => typeof n.type === 'function' && n.props?.title === 'نقطة قريبة');
  assert.equal(wideRow?.props?.distance, `1.4\u00a0${copy.ar.km}`, 'wider map hit shows local distanceFrom distance');
  assert.equal(paths.length, 2);
  assert.ok(paths.every(p => !p.includes('near=')), `GPS distanceFrom must never leak into API URLs: ${JSON.stringify(paths)}`);
  assert.ok(paths.filter(p => p.startsWith('/places/suggest?')).every(p => p.includes('localityPreview=1')), 'the suggest request opts into the preview while near stays absent');
  h.unmount();
}

console.log('trip-search-race: deterministic client regression fixture passed (not a device test)');

// Unknown private input cannot become typeahead; lazy local reference results belong to one input/field visit.
for (const language of ['en','ar']) {
  const pending=[],apiRequests=[],previews=[];
  const h=createTripSearchHarness({language,AbortControllerCtor:FailingAbortController,apiImpl:path=>{apiRequests.push(path);return Promise.resolve({hits:[]})},
    resolveLocalityImpl:input=>{const d=deferred();pending.push({input,...d});return d.promise}});
  const props={service:'ride',field:'dropoff',onField(){},pickupText:'',dropoffText:'',near:null,places:{saved:[],recent:[]},locating:false,
    onPick(){throw Error('A private locality must remain a pin preview')},onMap:(field,p)=>previews.push([field,p]),onLocate(){},onClose(){},onForget(){}};
  const a=language==='en'?'RP+W7 Beita, Nablus':'RP+W7 بيتا، نابلس',b=language==='en'?'WR+42 Yatta, Hebron':'WR+42 يطا، الخليل';
  const enter=input=>{collect(h.render(props)).filter(n=>n.type==='TextInput')[1].props.onChangeText(input);h.render(props);h.render(props);h.flushTimers()};
  const row=()=>collect(h.render(props)).find(n=>n.props?.title===copy[language].sharedLocationUse);
  enter(a);assert.equal(row(),undefined);enter(b);assert.equal(row(),undefined);enter(a);assert.equal(row(),undefined);
  assert.deepEqual(pending.map(d=>d.input),[a,b,a]);assert.equal(apiRequests.length,0);
  pending[2].resolve(await sharedLocation.resolveLocalitySearch(a));await Promise.resolve();await Promise.resolve();
  const latest=row();assert.ok(latest);latest.props.onPress();const expected=(await sharedLocation.resolveLocalitySearch(a)).point;
  assert.deepEqual(previews.at(-1),['dropoff',expected]);
  pending[1].resolve(await sharedLocation.resolveLocalitySearch(b));pending[0].resolve(await sharedLocation.resolveLocalitySearch(a));
  await Promise.resolve();await Promise.resolve();row().props.onPress();assert.deepEqual(previews.at(-1),['dropoff',expected]);
  enter(b);latest.props.onPress();assert.equal(previews.length,2,'old rendered private pin cannot be tapped after replacing input');
  pending[3].resolve({error:'short_plus_code'});await Promise.resolve();await Promise.resolve();assert.equal(row(),undefined);assert.equal(apiRequests.length,0);
  h.unmount();
}

{
 const requests=[];const h=createTripSearchHarness({AbortControllerCtor:FailingAbortController,apiImpl:path=>{requests.push(path);return Promise.resolve({hits:[]})}});
 const props={service:'ride',field:'dropoff',onField(){},pickupText:'',dropoffText:'',near:null,places:{saved:[],recent:[]},locating:false,onPick(){},onMap(){},onLocate(){},onClose(){},onForget(){}};
 for(const text of ['+W7 Beita','RP+W Beita','CWC8+WA Beita','RP+WC7Beita','+R9 Nablus','RP+W بيتا']){
  collect(h.render(props)).filter(n=>n.type==='TextInput')[1].props.onChangeText(text);h.render(props);h.flushTimers();await Promise.resolve();await Promise.resolve();
  assert.equal(requests.length,0,'private code shape cannot be sent to ordinary typeahead');
  assert.ok(!collect(h.render(props)).some(n=>n.props?.title===copy.en.sharedLocationUse));
 }
 collect(h.render(props)).filter(n=>n.type==='TextInput')[1].props.onChangeText('A+ School');h.render(props);h.flushTimers();await Promise.resolve();
 assert.equal(requests.length,1);assert.ok(requests[0].includes('q=A%2B%20School'));h.unmount();
}
