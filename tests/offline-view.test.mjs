import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';

const require = createRequire(import.meta.url), model = require('../src/model.ts'), copy = require('../src/copy.ts');
let language = 'en', mustUpdate = false, navigationReady;
let session = { ready: true, offline: true, me: null, onboarded: true, refresh() {},
  offlineSummary: { actorId: 7, role: 'driver', savedAt: 1, orders: [{ id: 1, service: 'parcel', status: 'assigned', pickupCity: 'ramallah', dropoffCity: 'nablus' }] } };
const ui = { Button: 'Button', Card: 'Card', Empty: 'Empty', Txt: 'Txt', fill: copy.fill,
  useCopy: () => ({ c: copy.copy[language], language, rtl: language === 'ar' }) };
const modules = {
  react: { useSyncExternalStore: () => mustUpdate, useMemo: fn => fn(), useEffect: effect => effect() }, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  'react-native': { View: 'View', Platform: { OS: 'android' }, StyleSheet: { create: x => x, absoluteFill: {} } },
  'expo-router': { Stack: { Protected: 'Protected', Screen: 'Route' }, ThemeProvider: 'NavigationTheme', DefaultTheme: { colors: {} }, DarkTheme: { colors: {} }, useRootNavigationState: () => ({ key: 'test-root' }) },
  'expo-status-bar': {}, 'expo-splash-screen': { preventAutoHideAsync() {} }, 'expo-font': { loadAsync: async () => {} },
  '../motion': {}, '../intro': {}, '../announcements': { AnnouncementRegion: 'AnnouncementRegion' }, '../driver-work': {}, '../profile-dock': { ProfileDock: 'ProfileDock' }, '../crash-guard': { CrashGuard: 'CrashGuard' }, '../session': { useSession: () => session }, '../api': {}, '../api-client': {},
  '../native-push': { syncNativePushNavigation: ready => { navigationReady = ready; } },
  '../map-host': { MapHostProvider: 'MapHostProvider', mapHostSupported: () => false },
  '../model': model, '../parts': { useFormat: () => ({ time: () => 'saved-time' }) }, '../copy': copy, '../ui': ui, ...themeModules('../'),
};
const source = ts.transpileModule(readFileSync(new URL('../src/app/_layout.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const context = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
runInNewContext(source + '\nexports.TestRoutes = Routes; exports.TestOfflineOrders = OfflineOrders;', context);
function hasSummary(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === context.exports.TestOfflineOrders) return true;
  return [node.props?.children].flat(Infinity).some(hasSummary);
}
for (language of ['en', 'ar']) {
  session = { ...session, me: null };
  assert.equal(hasSummary(context.exports.TestRoutes()), true, 'an offline launch may show its saved read-only context');
  assert.equal(navigationReady, false, 'offline views hold notification navigation');
  const text = JSON.stringify(context.exports.TestOfflineOrders({ summary: session.offlineSummary }));
  assert.ok(text.includes(copy.copy[language].offlineSavedWarning));
  session = { ...session, me: { user: { id: 8, role: 'driver', status: 'active' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'another actor cannot see a stale summary');
  session = { ...session, me: { user: { id: 7, role: 'driver', status: 'blocked' } } };
  assert.equal(hasSummary(context.exports.TestRoutes()), false, 'a blocked actor cannot see a stale summary');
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
context.exports.TestRoutes();
assert.equal(navigationReady, false, 'an upgrade blocks notification navigation even while online');
console.log('Offline view warns about staleness and preserves actor and forced-update boundaries');
