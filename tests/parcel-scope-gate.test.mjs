import { saveAdminSettings } from './support/admin-settings.mjs';
// P0 A (E01 / ONE-13): zero excluded-service leaks across pre-login Welcome, Tour, Shop route guards,
// Admin Settings, API refusals, SMS brand string, and guardCashCap orderId forwarding.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import { defaultSettings, parseEnabledServices, settingVisible } from '../src/model.ts';
import { isExplanation } from '../scripts/design-check.mjs';
import { colors, radius } from '../src/theme.ts';
import { themeContextMock } from './theme-mock.mjs';
import { apiCaller } from './support/api.mjs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const transpile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// 1. Copy strings stay short, unpunctuated, and outside the explanation budget.
for (const key of ['welcomeBodyParcel', 'welcomeBodyNeutral']) {
  for (const lang of ['ar', 'en']) {
    const text = copy[lang][key];
    assert.ok(text?.trim(), `${lang}.${key}`);
    assert.doesNotMatch(text, /[.,،…]/, `${lang}.${key} must stay unpunctuated`);
    assert.equal(isExplanation(text), false, `${lang}.${key} must not count as an explanation`);
  }
}

// 2. Shared settingVisible + parseEnabledServices contracts.
assert.deepEqual(parseEnabledServices(['parcel', 'invalid', 'parcel']), ['parcel']);
assert.equal(parseEnabledServices([]), null);
assert.equal(parseEnabledServices(null), null);
for (const shown of ['parcelPrice', 'parcelLarge', 'pickupPayPerKm', 'commission', 'driverCashCap', 'orderCashCeiling']) {
  assert.equal(settingVisible(shown, ['parcel'], { payrollAvailable: true, pooling: false, subscriptions: false }), true, `parcel shows ${shown}`);
}
for (const hidden of ['rideBase', 'ridePerKm', 'sharedDiscount', 'freightBase', 'freightPerKm', 'freightLarge', 'loadingHelp', 'perMinute', 'nightExtra',
  'shopAgreeLimit', 'shopAcceptMinutes', 'shopConsentMinutes', 'shopNoCaptainMinutes', 'shopDispatchLeadMinutes', 'shopHandoverMinutes',
  'plusDiscount', 'proCommission', 'plusPrice', 'proPrice']) {
  assert.equal(settingVisible(hidden, ['parcel'], { payrollAvailable: true, pooling: false, subscriptions: false }), false, `parcel hides ${hidden}`);
}
assert.equal(settingVisible('rideBase', ['parcel', 'ride']), true);
assert.equal(settingVisible('shopAcceptMinutes', ['parcel', 'shop']), true);
assert.equal(settingVisible('plusPrice', ['parcel'], { subscriptions: true }), true);

// 3. Welcome screen renders strictly capability-filtered copy and chips (ar + en).
function renderWelcome({ language = 'en', me = null, publicEnabledServices = null } = {}) {
  const element = (type, props) => ({ type, props });
  const ui = Object.fromEntries(['Button', 'Logo', 'Press', 'Row', 'Txt'].map(name => [name, name]));
  const mod = { exports: {} };
  runInNewContext(transpile(read('../src/app/welcome.tsx')), {
    module: mod, exports: mod.exports,
    require: name => {
      const modules = {
        'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
        'react-native': { Image: 'Image', ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: x => x }, useWindowDimensions: () => ({ width: 390, height: 844 }) },
        'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
        'expo-status-bar': { StatusBar: 'StatusBar' },
        '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
        '../../assets/welcome-hills.jpg': 1,
        '../session': { useSession: () => ({ finishOnboarding: () => {}, language, setLanguage: () => {}, me, publicEnabledServices }) },
        '../install-link': { InstallLink: 'InstallLink' },
        '../art': { Art: 'Art' }, '../wind-kit': { lineArt: { ride: 'car', send: 'parcel', shop: 'bag' } },
        '../motion': { __esModule: true, default: { View: 'View' }, FadeInDown: {}, useReducedMotion: () => true },
        '../ui': { ...ui, iconSize: { md: 18 }, useCopy: () => ({ c: copy[language] }) },
        '../theme-context': themeContextMock('day'),
        '../theme': { colors, radius },
      };
      assert.ok(name in modules, `welcome.tsx missing stub ${name}`);
      return modules[name];
    },
  });
  return mod.exports.default();
}
const allTexts = tree => !tree ? [] : Array.isArray(tree) ? tree.flatMap(allTexts)
  : typeof tree === 'string' ? [tree] : tree.props ? allTexts(tree.props.children) : [];

for (const language of ['ar', 'en']) {
  const c = copy[language];
  const unknown = allTexts(renderWelcome({ language, publicEnabledServices: null }));
  assert.ok(unknown.includes(c.welcomeBodyNeutral), `${language}: unknown capabilities use neutral body`);
  assert.ok(!unknown.includes(c.personalRide) && !unknown.includes(c.personalSend) && !unknown.includes(c.personalShop), `${language}: unknown hides unconfirmed chips`);

  const empty = allTexts(renderWelcome({ language, me: { capabilities: { enabledServices: [] } }, publicEnabledServices: ['parcel'] }));
  assert.ok(empty.includes(c.welcomeBodyNeutral), `${language}: empty enabledServices fails closed to neutral body`);
  assert.ok(!empty.includes(c.welcomeBodyParcel) && !empty.includes(c.personalSend), `${language}: empty enabledServices shows zero chips`);

  const parcel = allTexts(renderWelcome({ language, publicEnabledServices: ['parcel'] }));
  assert.ok(parcel.includes(c.welcomeBodyParcel), `${language}: parcel-only uses parcel body`);
  assert.ok(parcel.includes(c.personalSend), `${language}: parcel-only shows Send chip`);
  assert.ok(!parcel.includes(c.personalRide) && !parcel.includes(c.personalShop), `${language}: parcel-only hides Ride and Shop chips`);

  const twoLines = allTexts(renderWelcome({ language, publicEnabledServices: ['ride', 'parcel'] }));
  assert.ok(twoLines.includes(c.welcomeBodyNeutral), `${language}: two-line subset avoids promising shops in body`);
  assert.ok(twoLines.includes(c.personalRide) && twoLines.includes(c.personalSend) && !twoLines.includes(c.personalShop));

  const multi = allTexts(renderWelcome({ language, publicEnabledServices: ['ride', 'parcel', 'shop'] }));
  assert.ok(multi.includes(c.welcomeBody), `${language}: multi-line uses full body`);
  assert.ok(multi.includes(c.personalRide) && multi.includes(c.personalSend) && multi.includes(c.personalShop));
}

// 4. Route guard + SMS brand + guardCashCap orderId static invariants.
const layout = read('../src/app/_layout.tsx');
assert.match(layout, /<Stack\.Protected guard=\{role === 'customer' && profile\?\.mode !== 'shop' && !!me\?\.capabilities\?\.enabledServices\?\.includes\('shop'\)\}>[\s\S]*?<Stack\.Screen name="shop\/index" \/>[\s\S]*?<Stack\.Screen name="shop\/\[id\]" \/>[\s\S]*?<Stack\.Screen name="shop\/cart" \/>[\s\S]*?<\/Stack\.Protected>/);
const phoneProvider = read('../server/domain/phone-provider.ts');
assert.doesNotMatch(phoneProvider, /Fastship code:/, 'legacy brand removed from SMS OTP bodies');
assert.equal((phoneProvider.match(/Wind code: \$\{code\}/g) ?? []).length, 2, 'both SMS providers use Wind code:');
const serverMain = read('../server/main.ts');
const guardCalls = [...serverMain.matchAll(/await guardCashCap\(([^\n]+)\);/g)].map(m => m[1]);
assert.ok(guardCalls.length >= 5, 'expected guardCashCap call sites in server/main.ts');
for (const args of guardCalls) {
  assert.ok(args.split(',').length >= 5, `guardCashCap call must pass orderId as 5th arg: ${args}`);
  assert.doesNotMatch(args, /cash_cap_reached/, `guardCashCap must use default cash_cap_exceeded or offer_expired: ${args}`);
}

// 5. Live server: GET /api/markets advertises enabledServices; POST /api/admin/settings refuses excluded edits while preserving vc77 unchanged legacy saves; WIND_SUBSCRIPTIONS_ENABLED=0 gates /api/subscriptions.
const dir = mkdtempSync(join(tmpdir(), 'wind-p0a-scope-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_SUBSCRIPTIONS_ENABLED = '0';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-p0a-suite@example.invalid';
const { shutdown, server, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

try {
  const markets = await call('/markets');
  assert.deepEqual(markets.enabledServices, ['parcel'], 'GET /api/markets publishes public enabledServices allowlist');

  const adminReg = await call('/auth/register', { body: { phone: '0599580001', name: 'Admin', password: 'secret1' } });
  await promote('0599580001');
  const admin = await call('/auth/login', { body: { phone: '0599580001', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599580002', name: 'Lina', password: 'secret1' } });

  // Subscriptions gated when WIND_SUBSCRIPTIONS_ENABLED=0 and advertised consistently in /me.
  assert.equal((await call('/me', { token: admin.token })).capabilities.subscriptions, false);
  assert.equal((await call('/subscriptions', { token: customer.token, body: {}, expect: 409 })).error, 'service_unavailable');

  // Unchanged excluded keys in legacy payload stay 200 OK (vc77 compatibility).
  await saveAdminSettings(call, admin.token, { parcelPrice: 22, rideBase: defaultSettings.rideBase, freightBase: defaultSettings.freightBase, shopAcceptMinutes: defaultSettings.shopAcceptMinutes });

  // Changing any excluded-service tariff is refused 409 service_unavailable.
  for (const patch of [{ rideBase: 12 }, { freightBase: 90 }, { shopAcceptMinutes: 8 }, { plusPrice: 35 }]) {
    assert.equal((await call('/admin/settings', { token: admin.token, body: patch, expect: 409 })).error, 'service_unavailable', JSON.stringify(patch));
  }
  // Ride and freight bookings remain refused 409 service_unavailable.
  for (const service of ['ride', 'freight']) {
    assert.equal((await call('/orders', {
      token: customer.token,
      body: { service, pickupCity: 'ramallah', dropoffCity: 'nablus', option: service === 'ride' ? '1' : 'small', pickupNote: 'A', dropoffNote: 'B', contact: '0599580002', detail: 'X' },
      expect: 409,
    })).error, 'service_unavailable', service);
  }
  console.log('parcel-scope-gate: ok (pre-login fail-closed, shop guard, admin tariff filter/refusal, SMS brand, guardCashCap orderId)');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
