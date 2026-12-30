// DOT-N5 / Astra #11 behavioral regression for /profiles focus refresh:
// Returning to the same mounted /profiles screen with stale pending Captain/Shop state
// triggers a single guarded refresh and renders fresh server-authorized state, without polling,
// duplicate in-flight refreshes, out-of-order stale overwrites, sign-out cancellation,
// notice/deep-link reordering, or work-in-hand/permission regressions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import * as marketPack from '../src/market-pack.ts';
import * as paymentRails from '../src/payment-rails.ts';
import * as model from '../src/model.ts';

class FakeApiError extends Error {
  status;
  constructor(message, status) { super(message); this.status = status; }
}

const compile = rel => ts.transpileModule(readFileSync(new URL(rel, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function makeMe(profileOverrides = {}, userOverrides = {}) {
  return {
    user: { id: 42, name: 'ليلى حداد', role: 'customer', status: 'active', ...userOverrides },
    plan: null,
    subscription: null,
    settings: { currency: 'ILS' },
    capabilities: { enabledServices: ['ride', 'parcel', 'shop'], accountProfiles: true },
    accountProfile: {
      mode: 'personal',
      revision: 1,
      role: 'customer',
      captainOnline: false,
      workInHand: false,
      captain: { state: 'under_review', available: false },
      shop: { id: 9, name: 'QA Bakery', state: 'pending' },
      ...profileOverrides,
    },
  };
}

function harness({ initialMe = makeMe(), notice = undefined, apiHandler = async () => ({ mode: 'shop', path: null }), language = 'en', declined = false } = {}) {
  let states = [], cursor = 0, currentMe = initialMe, currentNotice = notice;
  let effects = [], focusCallbacks = [], focusCleanups = [];
  let refreshCalls = 0, fullRefreshCalls = 0, switchCalls = [], replaces = [], setParamCalls = [], timers = 0;
  let pendingRefresh = null;
  let serverMe = initialMe;

  const jsx = (type, props) => ({ type, props });
  const c = copy[language];

  const refreshAccount = () => {
    refreshCalls++;
    // Capture the server snapshot when the request starts (not when the delay resolves).
    const snapshot = serverMe;
    if (pendingRefresh) {
      const held = pendingRefresh;
      pendingRefresh = null;
      return held.promise.then(() => { currentMe = snapshot; });
    }
    currentMe = snapshot;
    return Promise.resolve();
  };
  const refresh = () => {
    fullRefreshCalls++;
    currentMe = serverMe;
    return Promise.resolve();
  };

  const modules = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(current) {
        const i = cursor++;
        return states[i] ??= { current };
      },
      useCallback(fn, deps) {
        const i = cursor++;
        const prev = states[i];
        if (!prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps[k]))) states[i] = { fn, deps };
        return states[i].fn;
      },
      useEffect(fn, deps) {
        const i = cursor++;
        const prev = states[i];
        if (!prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps?.[k]))) {
          effects.push(() => { prev?.cleanup?.(); states[i] = { deps, cleanup: fn() }; });
        }
      },
    },
    'expo-router': {
      Redirect: 'Redirect',
      router: {
        replace: arg => replaces.push(arg),
        push: arg => replaces.push({ push: arg }),
        setParams: arg => {
          setParamCalls.push(arg);
          if ('notice' in arg) currentNotice = arg.notice;
        },
      },
      useLocalSearchParams: () => ({ notice: currentNotice }),
      useFocusEffect(cb) {
        focusCallbacks.push(cb);
      },
    },
    'react-native': {
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Linking: { openURL: async () => {} },
      Platform: { OS: 'android' },
      View: 'View',
    },
    '../api': {
      api: (path, body) => apiHandler(path, body),
      useApi: path => ({ data: path === '/captain/application' ? { declined } : undefined }),
      ApiError: FakeApiError,
      SUPPORT_URL: '',
    },
    '../model': model,
    '../session': {
      useSession: () => ({
        me: currentMe,
        refresh,
        refreshAccount,
        switchMode: async mode => {
          switchCalls.push(mode);
          currentMe = { ...currentMe, accountProfile: { ...currentMe.accountProfile, mode, revision: currentMe.accountProfile.revision + 1 } };
        },
      }),
    },
    '../theme-context': { useTheme: () => ({ palette: { warn: '#8A5A00', card: '#FFFFFF' }, colors: {}, shadow: {} }) },
    '../profile-row': { ProfileRow: 'ProfileRow' }, '../theme': { radius: {}, sizes: {}, space: [] },
    '../ui': {
      Avatar: 'Avatar', BoundedFooter: 'BoundedFooter', Button: 'Button', Choices: 'Choices', ErrorText: 'ErrorText',
      Field: 'Field', fill: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])), Header: 'Header', IconButton: 'IconButton',
      ListGroup: 'ListGroup', ListRow: 'ListRow', Row: 'Row', Screen: 'Screen', Txt: 'Txt',
      useCopy: () => ({ c, err: e => e?.message ?? String(e) }),
    },
  };

  const loadModule = rel => {
    const mod = { exports: {} };
    const req = name => {
      if (name in modules) return modules[name];
      if (`../${name.replace(/^\.\//, '')}` in modules) return modules[`../${name.replace(/^\.\//, '')}`];
      assert.fail(`missing stub: ${name} from ${rel}`);
    };
    runInNewContext(compile(rel), {
      module: mod, exports: mod.exports, require: req,
      setInterval: () => { timers++; return 1; },
      setTimeout: () => { timers++; return 1; },
      clearInterval: () => {},
      clearTimeout: () => {},
      Promise,
    }, { filename: rel });
    return mod.exports;
  };

  modules['../profile-switch'] = loadModule('../src/profile-switch.tsx');
  const Profiles = loadModule('../src/app/profiles.tsx').default;

  let activeFocusFn = null;
  const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

  async function render({ triggerFocus = false } = {}) {
    cursor = 0;
    focusCallbacks = [];
    const tree = Profiles();
    for (const run of effects.splice(0)) run();
    const cb = focusCallbacks.at(-1);
    if (cb && (triggerFocus || cb !== activeFocusFn)) {
      for (const cleanup of focusCleanups.splice(0)) cleanup?.();
      activeFocusFn = cb;
      const cleanup = cb();
      if (typeof cleanup === 'function') focusCleanups.push(cleanup);
    }
    await flush();
    return tree;
  }

  function blur() {
    for (const cleanup of focusCleanups.splice(0)) cleanup?.();
    activeFocusFn = null;
  }

  function holdRefresh() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    pendingRefresh = { promise, resolve };
    return async () => {
      resolve();
      await flush();
    };
  }

  return {
    render,
    blur,
    holdRefresh,
    setNotice: next => { currentNotice = next; },
    setServerMe: next => { serverMe = next; },
    get currentMe() { return currentMe; },
    get refreshCalls() { return refreshCalls; },
    get fullRefreshCalls() { return fullRefreshCalls; },
    get switchCalls() { return switchCalls; },
    get replaces() { return replaces; },
    get setParamCalls() { return setParamCalls; },
    get timers() { return timers; },
  };
}

function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (!node?.props) return [];
  return [node, ...walk(node.props.footer), ...walk(node.props.children)];
}

function makeReactHarness(getContext) {
  const slots = [];
  let cursor = 0, effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  return {
    api: {
      createContext: () => ({ Provider: 'Provider' }),
      useContext: () => getContext(),
      useRef(value) { return slots[cursor++] ??= { current: value }; },
      useState(value) {
        const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
        return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
      },
      useCallback(fn, deps) {
        const i = cursor++;
        if (!same(slots[i]?.deps, deps)) slots[i] = { deps, fn };
        return slots[i].fn;
      },
      useMemo(fn, deps) {
        const i = cursor++;
        if (!same(slots[i]?.deps, deps)) slots[i] = { deps, value: fn() };
        return slots[i].value;
      },
      useEffect(fn, deps) {
        const i = cursor++, old = slots[i];
        if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
      },
    },
    begin() { cursor = 0; effects = []; },
    runEffects() { for (const run of effects.splice(0)) run(); },
  };
}

function createSessionHarness({
  qaProfile = null,
  initialToken = null,
  useRealApiClient = false,
  fetchImpl = null,
  apiImpl = null,
  stopPresenceImpl = null,
  onTokenSet = null,
  onConfigureApi = null,
} = {}) {
  const stored = new Map();
  if (initialToken) stored.set('token', initialToken);
  let lockTail = Promise.resolve();
  let tokenWrites = 0, configureApiCalls = 0;
  const storage = {
    exclusive(run) { const next = lockTail.then(run); lockTail = next.catch(() => {}); return next; },
    async get(key) { return stored.get(key) ?? null; },
    async set(key, value) {
      if (key === 'token') {
        tokenWrites++;
        if (onTokenSet) await onTokenSet(value);
      }
      if (value === null) stored.delete(key); else stored.set(key, value);
    },
  };

  let sessionValue = null;
  const sessionReact = makeReactHarness(() => sessionValue);
  const jsx = (type, props) => ({ type, props });
  const noop = async () => {};

  let apiClientMod;
  let sharedApi;
  if (useRealApiClient) {
    const apiClockMod = { noteResponseClock() {}, noteServerDate() {}, restoreServerOffset() {}, serverOffset: () => 0 };
    const apiClientSandbox = {
      module: { exports: {} }, exports: {},
      require: name => {
        if (name === './wire-contracts.ts') return { validateApiResponse() {} };
        if (name === './client-diagnostics.ts') return { clientDiagnostics: { record() {}, clear() {} } };
        if (name === './api-clock.ts') return apiClockMod;
        if (name === './api-signals.ts') return { noteReached() {}, noteUnreachable() {}, noteModeChanged() {} };
        assert.fail(`missing api-client stub: ${name}`);
      },
      fetch: (...args) => fetchImpl(...args),
      AbortController,
      Date,
      performance: { now: () => 0 },
      Promise,
      setTimeout: (fn, ms) => (ms >= 5_000 ? setTimeout(fn, ms) : setTimeout(fn, 0)),
      clearTimeout: id => clearTimeout(id),
    };
    apiClientSandbox.exports = apiClientSandbox.module.exports;
    runInNewContext(compile('../src/api-client.ts'), apiClientSandbox, { filename: 'src/api-client.ts' });
    apiClientMod = apiClientSandbox.module.exports;
    sharedApi = {
      useApi: () => ({ data: undefined }),
      API_URL: 'http://127.0.0.1:4191',
      ApiError: apiClientMod.ApiError,
      SUPPORT_URL: '',
      storage,
      errorCode: apiClientMod.errorCode,
      configureApi(next, onUnauthorized) {
        configureApiCalls++;
        apiClientMod.configureApi(next, onUnauthorized);
      },
      invalidateApiSessionActions: apiClientMod.invalidateApiSessionActions,
      api: (path, body, method, signal) => apiClientMod.request(`http://127.0.0.1:4191/api${path}`, body, method, signal),
    };
  } else {
    let credential = null, revision = 0, signingOutFlag = false, modeRevision, unauthorized = null;
    apiClientMod = {
      apiSessionCredential: () => credential,
      apiSessionRevision: () => revision,
      apiSessionSigningOut: () => signingOutFlag,
      setApiSessionSigningOut(next) { signingOutFlag = next; },
      configureApiModeRevision(next) { if (modeRevision !== next) revision++; modeRevision = next; },
      serverOffset: () => 0,
      triggerUnauthorized: () => unauthorized?.(),
    };
    sharedApi = {
      useApi: () => ({ data: undefined }),
      API_URL: 'http://127.0.0.1:4191',
      ApiError: FakeApiError,
      SUPPORT_URL: '',
      storage,
      errorCode: e => e instanceof FakeApiError ? e.message : 'server_error',
      configureApi(next, onUnauthorized) {
        configureApiCalls++;
        if (credential !== next || signingOutFlag) { modeRevision = undefined; signingOutFlag = false; revision++; }
        credential = next;
        unauthorized = onUnauthorized;
        onConfigureApi?.(next);
      },
      invalidateApiSessionActions() { revision++; },
      api: (path, body) => apiImpl(path, body, { credential, revision }),
    };
  }

  const appStateListeners = new Set();
  const sessionMods = {
    react: { ...sessionReact.api, __esModule: true, default: sessionReact.api },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      AppState: {
        currentState: 'active',
        addEventListener: (_event, listener) => {
          appStateListeners.add(listener);
          return { remove() { appStateListeners.delete(listener); } };
        },
      },
      Platform: { OS: 'android' },
    },
    'expo-localization': { getLocales: () => [{ languageCode: 'en' }] },
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: qaProfile ? { phoneTest: qaProfile } : {} } } },
    './api': sharedApi,
    './api-client': apiClientMod,
    './api-signals': { subscribeModeChanged: () => () => {} },
    './offline-recovery': { configureRecoveryActor() {}, savedOfflineSummary: async () => null },
    './recovery-storage': { recoveryStorage: { clear: noop }, pendingRecoveryWake: async () => null, acknowledgeRecoveryWake: noop },
    './chat-outbox': { outboxKey: id => `outbox.${id}`, clearAccountOutboxStore: noop, dropAccountOutboxStore: noop },
    './shop-cart': { clearShopCartForSignOut: noop, setShopCartUser: noop },
    './home-places-cache': { clearHomePlacesCache: noop },
    './personal-services': { clearHomeDestination() {} },
    './deadline-wake': { deadlineWake: { clear: noop, subscribe: () => ({ remove() {} }) } },
    './deadline-recovery': { createDeadlineReconciler: () => noop },
    './copy': { copy },
    './release-reload': { reloadForRelease: () => false },
    './phone/notice': { setAuthNotice() {}, takeAuthNotice: () => null },
    './map-failures': { retryMapProviders() {} },
    './runtime-config': { configureRuntime() {}, effectiveRuntime: () => ({ values: { offlineMaxAgeMs: 60_000 } }), resetRuntime() {} },
    './client-diagnostics': { clientDiagnostics: { record() {}, clear() {} } },
    './diagnostic-client': { startDiagnosticDelivery: () => () => {} },
    './phone-test': { phoneTestConfig: () => qaProfile },
    './push': { dropLocalPush: noop, refreshPush: noop },
    './native-push': { registerNativePush: noop, unregisterNativePush: noop },
    './background-location': { stopBackgroundLocation: noop },
    './driver-presence-runtime': { stopPresence: stopPresenceImpl ?? noop, suspendPresence() {}, validatePresenceContextOnLaunch: noop },
    './market-pack': marketPack,
    './payment-rails': paymentRails,
  };
  const sessionSandbox = {
    module: { exports: {} }, exports: {},
    require: name => { assert.ok(name in sessionMods, `missing session stub: ${name}`); return sessionMods[name]; },
    Date, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, Promise,
  };
  sessionSandbox.exports = sessionSandbox.module.exports;
  runInNewContext(compile('../src/session.tsx'), sessionSandbox, { filename: 'src/session.tsx' });
  const SessionProvider = sessionSandbox.module.exports.SessionProvider;

  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
  const renderSession = async () => {
    sessionReact.begin();
    const el = SessionProvider({ children: null });
    sessionValue = el.props.value;
    sessionReact.runEffects();
    await flush();
    sessionReact.begin();
    sessionValue = SessionProvider({ children: null }).props.value;
    return sessionValue;
  };

  return {
    renderSession,
    flush,
    sharedApi,
    apiClientMod,
    stored,
    triggerAppState: next => { for (const fn of [...appStateListeners]) fn(next); },
    get sessionValue() { return sessionValue; },
    get tokenWrites() { return tokenWrites; },
    get configureApiCalls() { return configureApiCalls; },
  };
}

test('a refused captain finds the answer beside Apply, not only in a push', async () => {
  for (const [language, declined] of [['en', true], ['ar', true], ['en', false]]) {
    const c = copy[language], tree = await harness({ language, declined, initialMe: makeMe({ captain: null }) }).render();
    assert.equal(walk(tree).find(n => n.type === 'ListRow' && n.props.label === c.profileApplyCaptain).props.value, declined ? c.profileState_rejected : undefined);
  }
  const apply = readFileSync(new URL('../src/app/captain-apply.tsx', import.meta.url), 'utf8');
  assert.match(apply, /step === 'car' && answer\.data\?\.declined && [\s\S]{0,120}<Banner [^>]*text=\{c\.profileState_rejected\} action=\{c\.support\} onAction=\{\(\) => router\.push\('\/support'\)\}/,
    'the form says so too, and leads to the reason');
});

test('returning to the same mounted /profiles screen refreshes stale pending Captain and Shop state once without polling', async () => {
  const h = harness();
  let tree = await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 1, 'initial focus performs one refresh');
  assert.equal(h.timers, 0, 'no polling timers are registered');
  const captainRowBefore = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label === copy.en.profileCaptain);
  const shopRowBefore = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label.includes('QA Bakery'));
  assert.equal(captainRowBefore.props.value, copy.en.profileState_under_review);
  assert.equal(captainRowBefore.props.expanded, false, 'pending Captain opens status disclosure instead of switching');
  assert.equal(shopRowBefore.props.value, copy.en.profileState_under_review);

  await h.render();
  assert.equal(h.refreshCalls, 1, 're-rendering while focused does not re-trigger focus refresh');

  h.blur();
  h.setServerMe(makeMe({
    revision: 2,
    captain: { state: 'approved', available: true },
    shop: { id: 9, name: 'QA Bakery', state: 'active' },
  }));
  await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 2, 'refocusing triggers a fresh server read');
  tree = await h.render();
  const captainRowAfter = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label === copy.en.profileCaptain);
  const shopRowAfter = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label.includes('QA Bakery'));
  assert.equal(captainRowAfter.props.value, undefined, 'approved Captain clears under-review label on refocus');
  assert.equal(shopRowAfter.props.value, undefined, 'active Shop clears under-review label on refocus');
  assert.equal(captainRowAfter.props.expanded, undefined, 'available Captain is now directly switchable');
  await captainRowAfter.props.onPress();
  assert.deepEqual(h.switchCalls, ['captain'], 'approved Captain can now be switched into');
  assert.equal(h.fullRefreshCalls, 0, 'ordinary refocus never calls full SessionProvider.refresh()');
  assert.equal(h.timers, 0, 'still zero polling timers');
});

test('intervening blur+approval+refocus during an in-flight read coalesces into one trailing refresh while focused and skips if blurred', async () => {
  const h = harness();
  const releaseFirst = h.holdRefresh();
  await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 1, 'initial focus starts first read capturing pre-approval snapshot');

  // Leave while first read is in flight, server approves Captain & Shop, then return TWICE before first read settles.
  h.blur();
  h.setServerMe(makeMe({
    revision: 2,
    captain: { state: 'approved', available: true },
    shop: { id: 9, name: 'QA Bakery', state: 'active' },
  }));
  await h.render({ triggerFocus: true });
  h.blur();
  await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 1, 'in-flight read is not duplicated concurrently');

  // First read settles with the pre-approval snapshot -> one trailing refresh fires automatically while focused.
  await releaseFirst();
  assert.equal(h.refreshCalls, 2, 'intervening focus events coalesce into exactly one trailing refresh');
  const tree = await h.render();
  const captainRow = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label === copy.en.profileCaptain);
  assert.equal(captainRow.props.value, undefined, 'trailing refresh updates screen to approved Captain without another blur/focus');

  // If the user leaves again before the in-flight read settles, no trailing refresh fires while unfocused.
  const releaseThird = h.holdRefresh();
  h.blur();
  await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 3);
  h.blur();
  await h.render({ triggerFocus: true });
  h.blur();
  await releaseThird();
  assert.equal(h.refreshCalls, 3, 'trailing refresh is suppressed when the screen is no longer focused');
});

test('notice deep-link keeps target.path ordering without competing focus refresh, and 404 refresh does not duplicate', async () => {
  const ref24 = 'AbCdEfGhIjKlMnOpQrStUvWx';
  const deep = harness({
    notice: ref24,
    apiHandler: async () => ({ mode: 'shop', path: '/merchant/order/77' }),
  });
  await deep.render({ triggerFocus: true });
  assert.equal(deep.refreshCalls, 0, 'deep-link notice does not fire a competing focus refresh');
  assert.deepEqual(deep.replaces, ['/merchant/order/77'], 'deep-link redirect executes cleanly');

  const missing = harness({
    notice: ref24,
    apiHandler: async () => { throw new FakeApiError('not_found', 404); },
  });
  const release404 = missing.holdRefresh();
  await missing.render({ triggerFocus: true });
  await missing.render();
  assert.equal(missing.refreshCalls, 1, 'clearing notice on 404 does not trigger a second concurrent refresh');
  assert.deepEqual(missing.setParamCalls.map(item => ({ ...item })), [{ notice: undefined }]);
  await release404();
  assert.equal(missing.refreshCalls, 1, 'settling 404 refresh does not enqueue a redundant trailing refresh');
});

test('work-in-hand permission and resume-work gate stay intact under focus refresh', async () => {
  const captainBusy = makeMe({
    mode: 'captain',
    role: 'driver',
    workInHand: true,
    captainOnline: true,
    captain: { state: 'approved', available: true },
  });
  const h = harness({ initialMe: captainBusy });
  h.setServerMe(captainBusy);
  const tree = await h.render({ triggerFocus: true });
  const personalRow = walk(tree).find(n => n.type === 'ProfileRow' && n.props.label === copy.en.profilePersonal);
  await personalRow.props.onPress();
  assert.deepEqual(h.switchCalls, [], 'work-in-hand still blocks switching out of Captain');
  assert.ok(walk(tree).some(n => n.type === 'Button' && n.props.title === copy.en.captainResumeWork), 'Resume work remains primary footer CTA');
});

test('DOT-N6: authenticated phoneTest QA SessionProvider performs zero /auth/login or token writes on /profiles refocus', async () => {
  const qaProfile = { role: 'customer', identifier: '0599000123', password: 'Synthetic-test-password-123456' };
  const initialAccount = makeMe();
  const approvedAccount = makeMe({
    revision: 2,
    captain: { state: 'approved', available: true },
    shop: { id: 9, name: 'QA Bakery', state: 'active' },
  });
  let serverAccount = initialAccount;
  let loginCalls = 0, meCalls = 0;
  let pauseMe = null;

  const s = createSessionHarness({
    qaProfile,
    async apiImpl(path) {
      if (path === '/auth/login') {
        loginCalls++;
        return { token: `qa-token-${loginCalls}`, ...serverAccount };
      }
      if (path === '/me' || path === '/me?launch=1') {
        meCalls++;
        // Capture snapshot when the request starts, not after the delay.
        const snapshot = serverAccount;
        if (pauseMe) { const p = pauseMe; pauseMe = null; await p.promise; }
        return snapshot;
      }
      if (path === '/runtime/configuration') return {};
      return {};
    },
  });

  await s.renderSession();
  const bootConfigureCalls = s.configureApiCalls;
  assert.equal(loginCalls, 1, 'cold-start phoneTest launch authenticates once');
  assert.ok(bootConfigureCalls >= 1, 'cold-start configures the QA credential');
  assert.equal(s.tokenWrites, 1);
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-1');

  const profileReact = makeReactHarness(() => s.sessionValue);
  const jsx = (type, props) => ({ type, props });
  const noop = async () => {};
  let focusCallbacks = [], focusCleanups = [], activeFocusFn = null;
  const profileMods = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: profileReact.api,
    'expo-router': {
      Redirect: 'Redirect',
      router: { replace() {}, push() {}, setParams() {} },
      useLocalSearchParams: () => ({}),
      useFocusEffect: cb => focusCallbacks.push(cb),
    },
    'react-native': { KeyboardAvoidingView: 'KeyboardAvoidingView', Linking: { openURL: noop }, Platform: { OS: 'android' }, View: 'View' },
    '../api': s.sharedApi,
    '../model': model,
    '../session': { useSession: () => s.sessionValue },
    '../theme-context': { useTheme: () => ({ palette: { warn: '#8A5A00', card: '#FFFFFF' }, colors: {}, shadow: {} }) },
    '../profile-row': { ProfileRow: 'ProfileRow' }, '../theme': { radius: {}, sizes: {}, space: [] },
    '../ui': {
      Avatar: 'Avatar', BoundedFooter: 'BoundedFooter', Button: 'Button', Choices: 'Choices', ErrorText: 'ErrorText',
      Field: 'Field', fill: (str, v) => str.replace(/\{(\w+)\}/g, (_, k) => String(v[k])), Header: 'Header', IconButton: 'IconButton',
      ListGroup: 'ListGroup', ListRow: 'ListRow', Row: 'Row', Screen: 'Screen', Txt: 'Txt',
      useCopy: () => ({ c: copy.en, err: e => e?.message ?? String(e) }),
    },
  };
  const loadProfileMod = rel => {
    const mod = { exports: {} };
    const req = name => {
      if (name in profileMods) return profileMods[name];
      if (`../${name.replace(/^\.\//, '')}` in profileMods) return profileMods[`../${name.replace(/^\.\//, '')}`];
      assert.fail(`missing profile stub: ${name}`);
    };
    runInNewContext(compile(rel), { module: mod, exports: mod.exports, require: req, Promise }, { filename: rel });
    return mod.exports;
  };
  profileMods['../profile-switch'] = loadProfileMod('../src/profile-switch.tsx');
  const Profiles = loadProfileMod('../src/app/profiles.tsx').default;

  const blurProfiles = () => { for (const clean of focusCleanups.splice(0)) clean?.(); activeFocusFn = null; };
  const renderProfiles = async (refocus = false) => {
    profileReact.begin();
    focusCallbacks = [];
    Profiles();
    profileReact.runEffects();
    const cb = focusCallbacks.at(-1);
    if (cb && (refocus || cb !== activeFocusFn)) {
      for (const clean of focusCleanups.splice(0)) clean?.();
      activeFocusFn = cb;
      const clean = cb();
      if (typeof clean === 'function') focusCleanups.push(clean);
    }
    await s.flush();
    await s.renderSession();
    profileReact.begin();
    return Profiles();
  };

  await renderProfiles(true);
  const meCallsBeforeRefocus = meCalls;
  blurProfiles();
  serverAccount = approvedAccount;
  const refreshedTree = await renderProfiles(true);

  assert.equal(loginCalls, 1, 'refocusing /profiles on authenticated phoneTest QA session must NOT POST /auth/login');
  assert.equal(s.configureApiCalls, bootConfigureCalls, 'refocusing /profiles must NOT reconfigure credentials');
  assert.equal(s.tokenWrites, 1, 'refocusing /profiles must NOT rewrite token storage');
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-1', 'existing QA credential stays intact');
  assert.ok(meCalls > meCallsBeforeRefocus, 'refocus reads GET /me on existing credential');
  const captainRow = walk(refreshedTree).find(n => n.type === 'ProfileRow' && n.props.label === copy.en.profileCaptain);
  const shopRow = walk(refreshedTree).find(n => n.type === 'ProfileRow' && n.props.label.includes('QA Bakery'));
  assert.equal(captainRow.props.value, undefined, 'approved Captain renders after refocus');
  assert.equal(shopRow.props.value, undefined, 'active Shop renders after refocus');
});

test('an older focus GET /me captured before Captain application cannot overwrite a newer post-submission refresh(true)', async () => {
  const beforeApply = makeMe({ revision: 1, captain: { state: 'none', available: false } });
  const afterApply = makeMe({ revision: 1, captain: { state: 'under_review', available: false } });
  let serverAccount = beforeApply;
  let holdNextMe = null;

  const s = createSessionHarness({
    initialToken: 'tok-apply',
    async apiImpl(path) {
      if (path === '/me' || path === '/me?launch=1') {
        const snapshot = serverAccount;
        if (holdNextMe) { const gate = holdNextMe; holdNextMe = null; await gate.promise; }
        return snapshot;
      }
      return {};
    },
  });

  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'none');

  // 1. Focus refreshAccount() starts BEFORE Captain application and captures pre-submission snapshot (revision 1).
  let releaseOldFocus;
  holdNextMe = { promise: new Promise(r => { releaseOldFocus = r; }) };
  const oldFocusRun = s.sessionValue.refreshAccount();
  await s.flush();

  // 2. Captain application succeeds (same mode revision 1) and post-submission refresh(true) resolves first.
  serverAccount = afterApply;
  await s.sessionValue.refresh(true);
  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'under_review', 'post-submission refresh shows pending application');

  // 3. The older pre-submission focus read arrives last -> must NOT overwrite the newer pending state.
  releaseOldFocus();
  await oldFocusRun;
  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'under_review', 'stale focus read cannot revert pending Captain application');
});

test('signOut() cannot be cancelled by a refreshAccount() arriving during cleanup with a newer profile revision', async () => {
  const initialAccount = makeMe({ revision: 1, captain: { state: 'under_review', available: false } });
  const newerAccount = makeMe({ revision: 2, captain: { state: 'approved', available: true } });
  let serverAccount = initialAccount;
  let releaseStopPresence;
  let holdPreSignOutMe = null;

  const s = createSessionHarness({
    initialToken: 'tok-signout',
    stopPresenceImpl: () => new Promise(r => { releaseStopPresence = () => r(true); }),
    async apiImpl(path) {
      if (path === '/me' || path === '/me?launch=1') {
        const snapshot = serverAccount;
        if (holdPreSignOutMe) { const gate = holdPreSignOutMe; holdPreSignOutMe = null; await gate.promise; }
        return snapshot;
      }
      return {};
    },
  });

  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-signout');

  // Start one /me before signOut (carrying newer revision 2) AND call refreshAccount() during signOut cleanup.
  serverAccount = newerAccount;
  let releasePreSignOut;
  holdPreSignOutMe = { promise: new Promise(r => { releasePreSignOut = r; }) };
  const preSignOutRead = s.sessionValue.refreshAccount();
  await s.flush();

  const signOutPromise = s.sessionValue.signOut();
  await s.flush();
  await s.renderSession();
  assert.ok(releaseStopPresence, 'signOut is awaiting stopPresence cleanup');
  assert.equal(s.sessionValue.signingOut, true, 'SessionProvider exposes signingOut=true during async sign-out cleanup');
  assert.equal(s.apiClientMod.apiSessionSigningOut(), true, 'apiSessionSigningOut() is synchronously true during async sign-out cleanup');

  // During the sign-out cleanup window: both a fresh refreshAccount() and the late pre-sign-out read land.
  const midSignOutRead = s.sessionValue.refreshAccount();
  releasePreSignOut();
  await Promise.all([preSignOutRead, midSignOutRead]);
  await s.flush();

  // Finish cleanup -> signOut must still proceed through forget(true) and clear credential + storage + me.
  releaseStopPresence();
  await signOutPromise;
  await s.renderSession();

  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'signOut clears the active API credential');
  assert.equal(s.stored.get('token') ?? null, null, 'signOut removes the stored token');
  assert.equal(s.sessionValue.me, null, 'signOut clears the account from SessionProvider');
  assert.equal(s.sessionValue.signingOut, false, 'signingOut returns to false after sign-out completes');
  assert.equal(s.apiClientMod.apiSessionSigningOut(), false, 'apiSessionSigningOut() returns to false after sign-out completes');
});

test('same-token concurrent signIn() cancels an in-flight signOut() and clears signing-out flags', async () => {
  const account = makeMe({ revision: 1, captain: { state: 'approved', available: true } });
  let releaseStopPresence;
  const s = createSessionHarness({
    initialToken: 'tok-same',
    stopPresenceImpl: () => new Promise(r => { releaseStopPresence = () => r(true); }),
    async apiImpl(path) {
      if (path === '/me' || path === '/me?launch=1') return account;
      return {};
    },
  });

  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-same');

  const signOutPromise = s.sessionValue.signOut();
  await s.flush();
  await s.renderSession();
  assert.ok(releaseStopPresence, 'signOut is awaiting stopPresence cleanup');
  assert.equal(s.sessionValue.signingOut, true);
  assert.equal(s.apiClientMod.apiSessionSigningOut(), true);

  // Concurrent signIn() with the exact same token must cancel the in-flight signOut() and clear sign-out flags.
  await s.sessionValue.signIn({ ...account, token: 'tok-same' });
  await s.renderSession();
  assert.equal(s.sessionValue.signingOut, false, 'same-token signIn clears signingOut');
  assert.equal(s.apiClientMod.apiSessionSigningOut(), false, 'same-token signIn clears apiSessionSigningOut()');

  releaseStopPresence();
  await signOutPromise;
  await s.renderSession();

  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-same', 'cancelled signOut keeps the active credential');
  assert.equal(s.stored.get('token'), 'tok-same', 'cancelled signOut keeps the stored token');
  assert.equal(s.sessionValue.me?.user.id, account.user.id, 'cancelled signOut keeps the signed-in account');
  assert.equal(s.sessionValue.signingOut, false);
  assert.equal(s.apiClientMod.apiSessionSigningOut(), false);
});

test('real api-client transport boundary: 5xx/network/403 preserve account, stale 401 ignores replacement session, current 401 expires session', async () => {
  const userA = makeMe({ revision: 1 }, { id: 101, name: 'User A' });
  const userB = makeMe({ revision: 1 }, { id: 202, name: 'User B' });
  const jsonResponse = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() { return body; },
  });

  let nextMeBehavior = async () => jsonResponse(200, userA);
  const s = createSessionHarness({
    initialToken: 'tok-A',
    useRealApiClient: true,
    async fetchImpl(url) {
      if (url.endsWith('/api/runtime/configuration')) return jsonResponse(200, {});
      if (url.includes('/api/me')) return nextMeBehavior();
      return jsonResponse(200, {});
    },
  });

  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-A');
  assert.equal(s.sessionValue.me.user.id, 101);

  // 1. Network error preserves current account and credential.
  nextMeBehavior = async () => { throw new TypeError('network down'); };
  await s.sessionValue.refreshAccount();
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-A', 'network failure preserves active credential');
  assert.equal(s.sessionValue.me.user.id, 101, 'network failure preserves displayed account');
  assert.equal(s.sessionValue.offline, false, 'focus refresh network error does not flip screen offline');

  // 2. HTTP 503 and 403 preserve current account and credential.
  for (const status of [503, 403]) {
    nextMeBehavior = async () => jsonResponse(status, { error: status === 403 ? 'forbidden' : 'server_error' });
    await s.sessionValue.refreshAccount();
    await s.renderSession();
    assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-A', `HTTP ${status} preserves active credential`);
    assert.equal(s.sessionValue.me.user.id, 101, `HTTP ${status} preserves displayed account`);
  }

  // 3. Stale 401 from tok-A arriving AFTER signIn installs tok-B leaves tok-B intact.
  // Every tok-A read that reaches the held stub is answered, not only the last: the sign-in effect's background quiet()
  // read from step 1 retries once after a timer, and that retry can land in this window. A single release slot would
  // drop the stale read's resolver and hang the file.
  const heldStale = [];
  const releaseStale401 = () => { for (const release of heldStale.splice(0)) release(); };
  nextMeBehavior = () => new Promise(r => { heldStale.push(() => r(jsonResponse(401, { error: 'unauthorized' }))); });
  const staleRead = s.sessionValue.refreshAccount();
  await s.flush();

  nextMeBehavior = async () => jsonResponse(200, userB);
  await s.sessionValue.signIn({ token: 'tok-B', ...userB });
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-B');
  assert.equal(s.sessionValue.me.user.id, 202);

  releaseStale401();
  await staleRead;
  await s.flush();
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'tok-B', 'stale 401 from old token must not clear replacement session');
  assert.equal(s.stored.get('token'), 'tok-B', 'stale 401 leaves replacement token stored');
  assert.equal(s.sessionValue.me.user.id, 202, 'stale 401 leaves replacement account intact');

  // 4. Current 401 unauthorized on tok-B triggers real api-client unauthorized() -> expires session and clears token.
  nextMeBehavior = async () => jsonResponse(401, { error: 'unauthorized' });
  await s.sessionValue.refreshAccount();
  await s.flush();
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'current 401 expires active credential through real api-client');
  assert.equal(s.stored.get('token') ?? null, null, 'current 401 clears stored token');
  assert.equal(s.sessionValue.me, null, 'current 401 clears account state');
});

test('phoneTest refresh() does not re-login or restore session while signOut() or ended() is in flight', async () => {
  const qaProfile = { role: 'customer', identifier: '0599000123', password: 'Synthetic-test-password-123456' };
  const account = makeMe();
  let loginCalls = 0;
  let holdLogin = null;
  let releaseStopPresence;

  const s = createSessionHarness({
    qaProfile,
    stopPresenceImpl: () => new Promise(r => { releaseStopPresence = () => r(true); }),
    async apiImpl(path) {
      if (path === '/auth/login') {
        loginCalls++;
        if (holdLogin) { const gate = holdLogin; holdLogin = null; await gate.promise; }
        return { token: `qa-token-${loginCalls}`, ...account };
      }
      if (path === '/me' || path === '/me?launch=1') return account;
      return {};
    },
  });

  await s.renderSession();
  assert.equal(loginCalls, 1);
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-1');

  // Case A: refresh() starts while signOut() is awaiting stopPresence -> must NOT POST /auth/login or clear endingCredential.
  const signOutPromise = s.sessionValue.signOut();
  await s.flush();
  assert.ok(releaseStopPresence, 'signOut is paused in stopPresence');

  await s.sessionValue.refresh();
  assert.equal(loginCalls, 1, 'phoneTest refresh() during active signOut() must not POST /auth/login');
  releaseStopPresence();
  await signOutPromise;
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'signOut() finishes clearing credential');
  assert.equal(s.stored.get('token') ?? null, null, 'signOut() finishes clearing token');
  assert.equal(s.sessionValue.me, null, 'signOut() finishes clearing account');

  // Case B: signOut() starts while phoneTest refresh()'s /auth/login is already in flight -> must NOT overwrite termination.
  await s.sessionValue.refresh();
  await s.renderSession();
  assert.equal(loginCalls, 2);
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-2');

  let releaseInFlightLogin;
  holdLogin = { promise: new Promise(r => { releaseInFlightLogin = r; }) };
  const inFlightRefresh = s.sessionValue.refresh();
  await s.flush();
  assert.equal(loginCalls, 3);

  releaseStopPresence = null;
  const signOutPromise2 = s.sessionValue.signOut();
  await s.flush();
  assert.ok(releaseStopPresence);

  releaseInFlightLogin();
  await inFlightRefresh;
  releaseStopPresence();
  await signOutPromise2;
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'in-flight phoneTest login cannot resurrect session after signOut()');
  assert.equal(s.stored.get('token') ?? null, null, 'in-flight phoneTest login cannot re-store token after signOut()');
  assert.equal(s.sessionValue.me, null, 'in-flight phoneTest login cannot restore account after signOut()');
});

test('blurring /profiles while a notice refresh is queued suppresses trailing unfocused refreshAccount() calls', async () => {
  const ref24 = 'AbCdEfGhIjKlMnOpQrStUvWx';
  let releaseNoticeApi;
  const h = harness({
    apiHandler: () => new Promise(r => { releaseNoticeApi = () => r({ mode: 'shop', path: null }); }),
  });

  // 1. Focus starts refresh #1 (held in flight).
  const releaseFirst = h.holdRefresh();
  await h.render({ triggerFocus: true });
  assert.equal(h.refreshCalls, 1);

  // 2. A notice resolves while refresh #1 is still in flight -> calls refreshOnce() which queues an 'always' trailing refresh.
  h.setNotice(ref24);
  await h.render();
  assert.ok(releaseNoticeApi, 'notice request started');
  releaseNoticeApi();
  await new Promise(r => setImmediate(r));
  assert.equal(h.refreshCalls, 1, 'notice refresh waits behind in-flight read');

  // 3. Blur BEFORE refresh #1 settles -> queued 'always' trailing refresh must NOT fire while unfocused.
  h.blur();
  await releaseFirst();
  assert.equal(h.refreshCalls, 1, 'blurring suppresses queued notice trailing refresh while unfocused');
});

test('quiet() foreground sync invalidates older in-flight refreshAccount() so subsequent calls do not coalesce onto superseded reads', async () => {
  const v1 = makeMe({ revision: 1, captain: { state: 'under_review', available: false } });
  const v2 = makeMe({ revision: 1, captain: { state: 'approved', available: true } });
  let serverAccount = v1;
  let meCalls = 0;
  let holdMe = false;
  const heldMe = [];

  const s = createSessionHarness({
    initialToken: 'tok-quiet',
    async apiImpl(path) {
      if (path === '/me' || path === '/me?launch=1') {
        meCalls++;
        const snapshot = serverAccount;
        if (holdMe) {
          return await new Promise(resolve => heldMe.push(() => resolve(snapshot)));
        }
        return snapshot;
      }
      return {};
    },
  });

  await s.renderSession();
  // Second render commits the signedIn=true effect that subscribes AppState -> quiet().
  await s.renderSession();
  const baseCalls = meCalls;
  holdMe = true;

  // 1. Start refreshAccount() #1 (held at v1).
  const firstRun = s.sessionValue.refreshAccount();
  await s.flush();
  assert.equal(meCalls, baseCalls + 1, 'first refreshAccount starts /me');

  // 2. App returns to foreground -> quiet() starts a newer sequenced /me read (held at v2).
  serverAccount = v2;
  s.triggerAppState('background');
  s.triggerAppState('active');
  await s.flush();
  assert.equal(meCalls, baseCalls + 2, 'quiet() starts a newer sequenced /me');

  // 3. Another refreshAccount() starts while #1 is still in flight -> must NOT coalesce onto superseded #1.
  const secondRun = s.sessionValue.refreshAccount();
  await s.flush();
  assert.equal(meCalls, baseCalls + 3, 'refreshAccount() starts fresh read instead of coalescing onto superseded promise');

  // Release all held reads (older #1 last) -> v2 wins cleanly.
  while (heldMe.length > 1) heldMe.pop()();
  await secondRun;
  heldMe.pop()?.();
  await firstRun;
  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'approved', 'newer read wins over superseded older focus read');
});

test('phoneTest refresh() token-write/configure boundary cannot leak token or apply stale data across signOut(), ended(), or same-credential revision bump', async () => {
  const qaProfile = { role: 'customer', identifier: '0599000123', password: 'Synthetic-test-password-123456' };
  const initialAccount = makeMe({ revision: 1, captain: { state: 'under_review', available: false } });
  const staleAccount = makeMe({ revision: 1, captain: { state: 'none', available: false } });
  let loginCalls = 0;
  let nextAccount = initialAccount;
  let holdTokenWrite = null;
  let bumpOnConfigure = false;

  const s = createSessionHarness({
    qaProfile,
    async onTokenSet(value) {
      if (value && holdTokenWrite) {
        const gate = holdTokenWrite;
        holdTokenWrite = null;
        await gate.promise;
      }
    },
    onConfigureApi(next) {
      if (next && bumpOnConfigure) {
        bumpOnConfigure = false;
        queueMicrotask(() => s.sharedApi.invalidateApiSessionActions());
      }
    },
    async apiImpl(path) {
      if (path === '/auth/login') {
        loginCalls++;
        return { token: `qa-token-${loginCalls}`, ...nextAccount };
      }
      if (path === '/me' || path === '/me?launch=1') return nextAccount;
      return {};
    },
  });

  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-1');
  assert.equal(s.stored.get('token'), 'qa-token-1');

  // 1. signOut() starts DURING phoneTest refresh()'s awaited storage.set('token', 'qa-token-2').
  //    The refresh must roll back the token without configuring qa-token-2, and signOut() must clear everything cleanly.
  let releaseWrite1;
  holdTokenWrite = { promise: new Promise(r => { releaseWrite1 = r; }) };
  const refreshDuringSignOut = s.sessionValue.refresh();
  await s.flush();

  const signOutPromise = s.sessionValue.signOut();
  await s.flush();

  releaseWrite1();
  await Promise.all([refreshDuringSignOut, signOutPromise]);
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'signOut() during token write clears active credential');
  assert.equal(s.stored.get('token') ?? null, null, 'signOut() during token write leaves no persisted token');
  assert.equal(s.sessionValue.me, null, 'signOut() during token write leaves no active account');

  // 2. ended() (401) starts DURING phoneTest refresh()'s awaited storage.set('token', 'qa-token-4').
  await s.sessionValue.refresh();
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), 'qa-token-3');

  let releaseWrite2;
  holdTokenWrite = { promise: new Promise(r => { releaseWrite2 = r; }) };
  const refreshDuringEnded = s.sessionValue.refresh();
  await s.flush();

  s.apiClientMod.triggerUnauthorized();
  await s.flush();

  releaseWrite2();
  await refreshDuringEnded;
  await s.flush();
  await s.renderSession();
  assert.equal(s.apiClientMod.apiSessionCredential(), null, 'ended() during token write clears active credential');
  assert.equal(s.stored.get('token') ?? null, null, 'ended() during token write leaves no persisted token');
  assert.equal(s.sessionValue.me, null, 'ended() during token write leaves no active account');

  // 3. Intervening same-credential revision bump right after configureApi() blocks stale phoneTest account from applying.
  nextAccount = initialAccount;
  await s.sessionValue.refresh();
  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'under_review');

  nextAccount = staleAccount;
  bumpOnConfigure = true;
  await s.sessionValue.refresh();
  await s.renderSession();
  assert.equal(s.sessionValue.me.accountProfile.captain.state, 'under_review',
    'same-credential revision bump after configureApi() blocks stale phoneTest account data');
});
