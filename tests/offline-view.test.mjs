import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';

const require = createRequire(import.meta.url), model = require('../src/model.ts'), copy = require('../src/copy.ts');
let language = 'en', mustUpdate = false, navigationReady, apiUrls = { SUPPORT_URL: null, UPDATE_URL: null, API_URL: 'https://test.invalid' };
let mockApi = async () => ({});
let session = { ready: true, offline: true, me: null, onboarded: true, refresh() {},
  offlineSummary: { actorId: 7, role: 'driver', savedAt: 1, orders: [{ id: 1, service: 'parcel', status: 'assigned', pickupCity: 'ramallah', dropoffCity: 'nablus' }] } };
const ui = { Button: 'Button', Card: 'Card', Empty: 'Empty', ErrorText: 'ErrorText', IconButton: 'IconButton', ListGroup: 'ListGroup', ListRow: 'ListRow', Loading: 'Loading', Row: 'Row', Txt: 'Txt', fill: copy.fill,
  useCopy: () => ({ c: copy.copy[language], err: String, language, rtl: language === 'ar', openLink() {} }) };
const modules = {
  react: { useState: initial => [initial, () => {}], useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(), useMemo: fn => fn(), useEffect: effect => effect() }, 'react/jsx-runtime': { Fragment: Symbol('fragment'), jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }) },
  'react-native': { View: 'View', ScrollView: 'ScrollView', Platform: { OS: 'android' }, StyleSheet: { create: x => x, absoluteFill: {} } },
  'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  'expo-router': { Stack: { Protected: 'Protected', Screen: 'Route' }, ThemeProvider: 'NavigationTheme', DefaultTheme: { colors: {} }, DarkTheme: { colors: {} }, useRootNavigationState: () => ({ key: 'test-root' }) },
  'expo-status-bar': {}, 'expo-splash-screen': { preventAutoHideAsync() {} }, 'expo-font': { loadAsync: async () => {} },
  '../motion': {}, '../intro': {}, '../announcements': { AnnouncementRegion: 'AnnouncementRegion' }, '../use-deferred-component': { useDeferredComponent: () => ({ Component: null, status: { failed: false, error: undefined, onRetry() {} } }) }, '../profile-dock': { ProfileDock: 'ProfileDock' }, '../crash-guard': { CrashGuard: 'CrashGuard' }, '../session': { useSession: () => session },
  '../api': { api: (...args) => mockApi(...args), get API_URL() { return apiUrls.API_URL; }, get SUPPORT_URL() { return apiUrls.SUPPORT_URL; }, get UPDATE_URL() { return apiUrls.UPDATE_URL; }, privacyUrl: lang => `https://test.invalid/privacy${lang === 'ar' ? '#ar' : ''}` },
  '../api-client': { apiSessionRevision: () => 1, clientUpdateRequired: () => mustUpdate, subscribeClientUpdate: () => () => {} },
  '../native-push': { syncNativePushNavigation: ready => { navigationReady = ready; } },
  '../release-reload': { watchForRelease: () => () => {} },
  '../map-host': { MapHostProvider: 'MapHostProvider', mapHostSupported: () => false, mapSceneStyle: { backgroundColor: 'transparent', pointerEvents: 'box-none' } },
  '../model': model, '../parts': { useFormat: () => ({ time: () => 'saved-time', stamp: () => 'saved-stamp' }) }, '../copy': copy, '../ui': ui, ...themeModules('../'),
};
const helpSource = ts.transpileModule(readFileSync(new URL('../src/update-help-panel.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const helpModules = {
  ...modules,
  './api': modules['../api'], './api-client': modules['../api-client'], './ui': modules['../ui'],
  './parts': modules['../parts'], './model': modules['../model'], ...themeModules('./'),
};
const helpContext = { exports: {}, require: name => { assert.ok(name in helpModules, name); return helpModules[name]; } };
runInNewContext(helpSource, helpContext);
modules['../update-help-panel'] = helpContext.exports;
const compile = file => ts.transpileModule(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const workspace = { exports: {}, require(name) {
  const key = name.replace(/^\.\//, '../');
  assert.ok(key in modules, name);
  return modules[key];
} };
runInNewContext(compile('session-workspace.tsx'), workspace);
modules['../session-workspace'] = workspace.exports;
const context = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
runInNewContext(compile('app/_layout.tsx') + '\nObject.assign(exports, { TestRoutes: Routes, TestOfflineOrders: OfflineOrders }); exports.TestUpdateHelpPanel = helpContext.exports.UpdateHelpPanel;', context);
function hasSummary(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === context.exports.TestOfflineOrders) return true;
  return [node.props?.children].flat(Infinity).some(hasSummary);
}
for (language of ['en', 'ar']) {
  session = { ...session, me: null };
  const offlinePage = context.exports.TestRoutes();
  assert.equal(offlinePage.type, 'ScrollView', 'a short or enlarged-text screen can scroll from Retry to the last saved order');
  assert.equal(offlinePage.props.contentContainerStyle.flexGrow, 1, 'short content can still fill the viewport without bounding long content');
  assert.equal(hasSummary(offlinePage), true, 'an offline launch may show its saved read-only context');
  assert.equal(navigationReady, false, 'offline views hold notification navigation');
  const text = JSON.stringify(context.exports.TestOfflineOrders({ summary: session.offlineSummary }));
  assert.ok(text.includes(copy.copy[language].offlineSavedWarning));
  session = { ...session, me: { user: { id: 7, role: 'driver', status: 'active' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), true, 'the same active actor and role keep valid cached orders');
  session = { ...session, me: { user: { id: 7, role: 'customer', status: 'active' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'a role change cannot expose the former role’s summary');
  session = { ...session, me: { user: { id: 8, role: 'driver', status: 'active' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'another actor cannot see a stale summary');
  session = { ...session, me: { user: { id: 7, role: 'driver', status: 'blocked' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'a blocked actor cannot see a stale summary');
  session = { ...session, me: { user: { id: 7, role: 'customer', status: 'active' }, accountProfile: { mode: 'shop' } }, offlineSummary: { ...session.offlineSummary, role: 'customer' } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'shop mode cannot expose a personal offline summary');
  session = { ...session, offlineSummary: { actorId: 7, role: 'driver', savedAt: 1, orders: [{ id: 1, service: 'parcel', status: 'assigned', pickupCity: 'ramallah', dropoffCity: 'nablus' }] } };
}
const { offlineSummary } = require('../src/offline-summary.ts');
const customer = { id: 7, role: 'customer', status: 'active' };
const acknowledged = { id: 34, customerId: 7, service: 'shop', status: 'requested', pickupCity: 'tulkarm', dropoffCity: 'tulkarm' };
for (language of ['en', 'ar']) {
  const c = copy.copy[language];
  for (const state of ['pending', 'preparing']) {
    session = { ...session, me: null, offlineSummary: offlineSummary(customer.id, customer.role, [{ ...acknowledged, shop: { state } }], 10) };
    assert.equal(hasSummary(context.exports.TestRoutes()), true, 'acknowledged Shop stays visible on offline launch');
    assert.equal(navigationReady, false, 'offline context cannot resume a network journey');
    const text = JSON.stringify(context.exports.TestOfflineOrders({ summary: session.offlineSummary }));
    assert.ok(text.includes(model.orderCode(acknowledged.id)));
    assert.ok(text.includes(c.offlineShopOrder) && text.includes(c.offlineSavedWarning), 'neutral last-known Shop label in both languages');
    for (const live of [c.shop_requested, c.shop_accepted, c.shop_preparing]) assert.ok(!text.includes(live), 'no merchant-stage claim');
    session = { ...session, me: { user: { ...customer, id: 8 } } };
    assert.equal(hasSummary(context.exports.TestRoutes()), false, 'the same cached Shop row is hidden for another account');
  }
  session = { ...session, me: null, offlineSummary: offlineSummary(customer.id, customer.role, [{ ...acknowledged, status: 'cancelled' }], 20) };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'no terminal Shop order in offline view');
}

mustUpdate = true;
assert.equal(hasSummary(context.exports.TestRoutes()), false, 'a required upgrade takes precedence over offline data');
session = { ...session, offline: false };
const updateButtons = node => {
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return updateButtons(node.type(node.props));
  const mine = node.type === 'Button' ? [node.props?.title] : [];
  return [...mine, ...updateButtons(node.props?.action), ...[node.props?.children].flat(Infinity).flatMap(updateButtons)];
};
for (const urls of [{ SUPPORT_URL: null, UPDATE_URL: null }, { SUPPORT_URL: 'https://wa.me/970599000000', UPDATE_URL: 'https://wind.invalid/app.apk' }]) {
  apiUrls = { ...apiUrls, ...urls };
  const labels = updateButtons(context.exports.TestRoutes());
  assert.ok(labels.includes(copy.copy[language].help), 'in-app help stays reachable during forced upgrade');
  assert.ok(labels.includes(copy.copy[language].retry), 'read-only floor recheck stays reachable during forced upgrade');
}
apiUrls = { ...apiUrls, SUPPORT_URL: null, UPDATE_URL: null };
{
  const seenApi = [];
  mockApi = async path => { seenApi.push(path); return {}; };
  const expand = node => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function' && node.type !== context.exports.TestOfflineOrders) return expand(node.type(node.props));
    return { ...node, props: node.props ? { ...node.props, children: expand(node.props.children) } : node.props };
  };
  const helpNode = expand(context.exports.TestUpdateHelpPanel({ activeOrderId: session.offlineSummary.orders[0]?.id, orders: { type: context.exports.TestOfflineOrders, props: { summary: session.offlineSummary } }, canReadThread: true, onBack() {} }));
  assert.equal(hasSummary(helpNode), true, 'active-custody summary is visible inside forced-upgrade help');
  assert.deepEqual(seenApi, ['/auth/options', '/support/thread'], 'forced-upgrade help only calls exempt read-only endpoints');
  const helpText = JSON.stringify(helpNode);
  assert.ok(helpText.includes(copy.copy[language].activeOrder) && helpText.includes(copy.copy[language].privacy));
}
context.exports.TestRoutes();
assert.equal(navigationReady, false, 'an upgrade blocks notification navigation even while online');
console.log('Offline view warns about staleness and preserves actor and forced-update boundaries');

// The profile dock is a modal above the screen, so testing Routes alone is not sufficient.
// The modal must stay outside the branch replaced on a captain role change.
function rootDocks(node) {
  if (!node || typeof node !== 'object') return [];
  if (node.type === workspace.exports.DriverWorkProvider) {
    assert.deepEqual(rootDocks(node.props.children), [], 'the captain runtime cannot remount the dock');
    return [];
  }
  if (node.type === workspace.exports.SessionDock) return rootDocks(workspace.exports.SessionDock());
  if (node.type === context.exports.TestRoutes) return rootDocks(context.exports.TestRoutes());
  if (node.type === 'ProfileDock') return [node];
  return [node.props?.children].flat(Infinity).flatMap(child => rootDocks(child));
}
const me = { user: { id: 7, name: 'QA profile', role: 'customer', status: 'active' }, accountProfile: { mode: 'personal' } };
for (language of ['en', 'ar']) {
  mustUpdate = false;
  session = { ...session, ready: true, offline: false, locationCleanupRequired: false, signingOut: false, me };
  const live = rootDocks(context.exports.default());
  assert.equal(live.length, 1, 'normal signed-in navigation keeps the profile dock');
  mustUpdate = true;
  assert.equal(rootDocks(context.exports.default()).length, 0, 'the root modal cannot cover the required-update screen or expose its actions');
  mustUpdate = false;
  for (const blocked of [{ ready: false }, { offline: true }, { locationCleanupRequired: true }, { recoveryGate: 'checking' }, { recoveryGate: 'blocked' }, { signingOut: true }, { me: null },
    { me: { ...me, user: { ...me.user, status: 'blocked' } } }]) {
    const previous = session;
    session = { ...session, ...blocked };
    assert.equal(rootDocks(context.exports.default()).length, 0, 'the modal is absent across the gated transition');
    session = previous;
  }
  const c = copy.copy[language];
  for (const gate of ['checking', 'blocked']) {
    const previous = session;
    session = { ...session, recoveryGate: gate };
    const screen = context.exports.TestRoutes();
    assert.equal(navigationReady, false, `recoveryGate=${gate} holds notification navigation`);
    const region = screen.props.children;
    assert.equal(region.props.accessibilityLiveRegion, 'polite', `recoveryGate=${gate} announces status politely`);
    const empty = region.props.children;
    assert.equal(empty.props.title, gate === 'blocked' ? c.err_offline_scope_not_saved : c.loadingState);
    assert.equal(Boolean(empty.props.action), gate === 'blocked', `recoveryGate=${gate} only exposes Retry when blocked`);
    session = previous;
  }
  const initialKey = rootDocks(context.exports.default())[0].key;
  session = { ...session, me: { ...me, user: { ...me.user, role: 'driver' }, accountProfile: { mode: 'captain' } } };
  assert.equal(rootDocks(context.exports.default())[0].key, initialKey, 'same person switching roles keeps their mode-switch animation');
  session = { ...session, me: { ...me, user: { ...me.user, id: 8 } } };
  assert.notEqual(rootDocks(context.exports.default())[0].key, initialKey, 'a different actor cannot inherit the earlier modal state or pending transition');
}
console.log('Root profile dock follows update, offline, cleanup, sign-out and account boundaries');

// Run the actual modal with the actual singleton gesture, and simulate unmount.
// The mocked timer/route boundary makes it observable whether an old turn could navigate later.
{
  const realDock = require('../src/profile-dock-state.ts');
  const cleanups = [], pendingTimers = new Map(), routes = [];
  const profile = { mode: 'personal' };
  let revision = 10, done = 'captain';
  session = { ...session, me: { ...me, accountProfile: profile } };
  const dockModules = {
    react: {
      useSyncExternalStore: (_subscribe, get) => get(), useCallback: fn => fn, useMemo: fn => fn(),
      useState: initial => [initial, () => {}], useRef: current => ({ current }),
      useEffect: effect => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); },
    },
    'react/jsx-runtime': modules['react/jsx-runtime'],
    'react-native': { ...modules['react-native'], useWindowDimensions: () => ({ height: 700 }),
      BackHandler: { addEventListener: () => ({ remove() {} }) } },
    'expo-router': { router: { replace: path => routes.push(path), push: path => routes.push(path) } },
    '@expo/vector-icons/Ionicons': 'Icon', './art': {}, './art-scene': {}, './model': model,
    './motion': { cubicBezier: () => '', useReducedMotion: () => false, default: { View: 'MovingView' } },
    './profile-dock-state': realDock, './session': modules['../session'],
    './profile-switch': { captainStateLabel() {}, shopStateLabel() {},
      useProfileSwitch: () => ({ select() {}, confirm: null, setConfirm() {}, error: '', clearError() {},
        pending: null, done, setDone() {}, profile }) },
    './ui': { ...ui, haptic: { tap() {}, success() {} } }, './api': { apiSessionRevision: () => revision }, ...themeModules('./'),
  };
  const dockSource = ts.transpileModule(readFileSync(new URL('../src/profile-dock.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dockContext = { exports: {}, require: name => { assert.ok(name in dockModules, name); return dockModules[name]; },
    setTimeout(fn) { const key = {}; pendingTimers.set(key, fn); return key; }, clearTimeout: key => pendingTimers.delete(key) };
  runInNewContext(dockSource, dockContext);
  realDock.profileDock.hold(700, 725);
  assert.ok(dockContext.exports.ProfileDock(), 'the active turning modal really renders');
  assert.equal(typeof realDock.dockRelease.current, 'function');
  assert.equal(pendingTimers.size, 1, 'an acknowledged mode switch would route when its animation finishes');
  cleanups.reverse().forEach(fn => fn());
  assert.equal(realDock.profileDock.get().phase, 'closed', 'unmounted modal closes the old shared hold');
  assert.equal(realDock.dockRelease.current, null, 'no late gesture can select the old profile');
  assert.equal(pendingTimers.size, 0, 'a gated/changed session cannot finish the old navigation timer');
  assert.deepEqual(routes, []);

  // A native layout measurement can arrive after this modal was removed, and even after a
  // replacement hold opened. Its old row geometry must not be installed into the new gesture.
  done = null;
  cleanups.length = 0;
  realDock.profileDock.hold(700, 725);
  const rows = dockContext.exports.ProfileDock();
  const find = (node, pred) => {
    if (!node || typeof node !== 'object') return [];
    return [...(pred(node) ? [node] : []), ...[node.props?.children].flat(Infinity).flatMap(child => find(child, pred))];
  };
  const stack = find(rows, node => node.props?.accessibilityRole === 'radiogroup')[0];
  const deferred = [];
  stack.props.ref.current = { measureInWindow: fn => deferred.push(fn) };
  const firstRow = find(stack, node => typeof node.props?.onLayout === 'function' && node.key != null)[0];
  assert.ok(firstRow, 'the real dock renders a row that supplies its geometry');
  firstRow.props.onLayout({ nativeEvent: { layout: { y: 0, height: 80 } } });
  firstRow.props.onLayout({ nativeEvent: { layout: { y: 0, height: 80 } } });
  assert.equal(deferred.length, 2);
  const olderLayout = deferred.shift(), newerLayout = deferred.shift();
  newerLayout(0, 600);
  olderLayout(0, 480);
  realDock.profileDock.move(640);
  assert.equal(realDock.profileDock.get().over, firstRow.key, 'older layout cannot replace the current geometry on the same mounted stack');
  firstRow.props.onLayout({ nativeEvent: { layout: { y: 0, height: 80 } } });
  cleanups.reverse().forEach(fn => fn());
  stack.props.ref.current = null; // native ref detached on removal
  revision++;
  realDock.profileDock.hold(780, 805);
  realDock.profileDock.place([{ key: 'replacement', top: 680, bottom: 760 }]);
  deferred[0](0, 480);
  realDock.profileDock.move(720);
  assert.equal(realDock.profileDock.get().over, 'replacement', 'late old row measurement must not replace new geometry');
  assert.equal(realDock.profileDock.release(), 'replacement');
  realDock.profileDock.close();
}


// Exercise the actual TabBar callback wiring: no old native measurement may open the
// singleton or overwrite a newer press, even with the same native ref on account replacement.
{
  const realDock = require('../src/profile-dock-state.ts');
  const uiFile = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
  const uiAst = ts.createSourceFile('ui.tsx', uiFile, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const tabDecl = uiAst.statements.find(n => ts.isFunctionDeclaration(n) && n.name.text === 'TabBar');
  const tabCode = ts.transpileModule(tabDecl.getText(uiAst), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  let revision = 20;
  const haptic = { success() {}, tap() {} };
  const tabContext = { exports: {}, require: name => { assert.equal(name, 'react/jsx-runtime'); return modules[name]; },
    ...themeModules('./')['./theme-context'], useStyles: () => ({}), useCopy: () => ({ c: copy.copy.en, row: 'row', language: 'en', rtl: false }),
    useState: initial => [initial, () => {}], useSession: () => ({ me }),
    useRef: current => ({ current }), apiSessionRevision: () => revision,
    profileDock: realDock.profileDock, dockRelease: realDock.dockRelease, releaseDock: realDock.releaseDock, haptic,
    SafeAreaView: 'SafeAreaView', View: 'View', Pressable: 'Pressable', Text: 'Text', ProfileMark: 'ProfileMark', StyleSheet: { flatten: x => x },
    webNoOutline: {}, webHold: {}, aloud: x => x, tailRoom: x => x, inkFit: false, maxScale: 2, face: {}, isKeyboardFocus: () => false, router: {} };
  runInNewContext(tabCode, tabContext);
  const bar = tabContext.exports.TabBar({ state: { index: 0, routes: [{ key: 'account', name: 'account' }] },
    descriptors: { account: { options: { title: 'Account' } } }, navigation: {} });
  const findTab = node => {
    if (!node || typeof node !== 'object') return undefined;
    if (node.type === 'Pressable') return node;
    return [node.props?.children].flat(Infinity).map(findTab).find(Boolean);
  };
  const tab = findTab(bar).props, waits = [];
  const view = { measureInWindow: fn => waits.push(fn) };
  const press = () => { tab.onPressIn(); tab.onLongPress({ nativeEvent: { pageY: 725 } }); };
  tab.ref.current = view;
  realDock.dockRelease.current = () => {};
  realDock.profileDock.close();

  press(); const stale = waits.shift();
  tab.ref.current = null; realDock.dockRelease.current = null;
  stale(0, 700);
  assert.equal(realDock.profileDock.get().phase, 'closed', 'detached native tab cannot reopen the dock');

  tab.ref.current = view; realDock.dockRelease.current = () => {};
  press(); const oldActor = waits.shift();
  revision++;
  oldActor(0, 700);
  assert.equal(realDock.profileDock.get().phase, 'closed', 'replaced identity cannot open a stale measured tab even if native ref is reused');

  press(); const oldPress = waits.shift();
  press(); const newPress = waits.shift();
  newPress(0, 790);
  assert.equal(realDock.profileDock.get().phase, 'held');
  assert.equal(realDock.profileDock.get().anchor, 790);
  oldPress(0, 700);
  assert.equal(realDock.profileDock.get().anchor, 790, 'a newer valid gesture must never be replaced or globally cleared');

  realDock.profileDock.close();
  press(); const released = waits.shift();
  tab.onPressOut(); released(0, 700);
  assert.equal(realDock.profileDock.get().phase, 'open', 'a legitimate long hold released before native measurement still opens its buttons');
  realDock.profileDock.close();
  const findSlide = node => {
    if (!node || typeof node !== 'object') return undefined;
    if (node.props?.onResponderTerminate) return node.props;
    return [node.props?.children].flat(Infinity).map(findSlide).find(Boolean);
  };
  const slide = findSlide(bar);
  for (const cancel of [() => slide.onResponderTerminate(), () => slide.onResponderMove({ nativeEvent: { touches: [{}, {}] } })]) {
    press(); const cancelled = waits.shift();
    cancel(); cancelled(0, 700);
    assert.equal(realDock.profileDock.get().phase, 'closed', 'cancelled native hold cannot be completed by late measurement');
  }
  // Sign-out may fail without changing the current native tab. A hold initiated while
  // its modal gate was closed must not gain authority when that same gate reopens.
  realDock.dockRelease.current = null;
  press();
  assert.equal(waits.length, 0, 'a closed dock gate at dispatch must not even queue a native measurement');
  realDock.dockRelease.current = () => {};
  assert.equal(realDock.profileDock.get().phase, 'closed');
  realDock.dockRelease.current = null;
}
