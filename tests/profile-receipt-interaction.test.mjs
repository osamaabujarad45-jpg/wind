// Execute the real TSX entry points using the same deterministic transpile/JSX host style
// as receipt-actions.test.mjs. The Share, browser, React and API boundaries are fictional.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../src/model.ts';

const jsx = (type, props) => ({ type, props });
function renderModule(path, modules, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(compiled, { exports, require(name) { assert.ok(Object.hasOwn(modules, name), `unmocked import ${name}`); return modules[name]; }, ...globals }, { filename: path });
  return exports;
}
const theme = { radius: { md: 12, xl: 20 }, sizes: { control: 48 }, space: [0, 4, 8, 12, 16, 20] };
const palette = { ink: '#000', secondary: '#111', muted: '#aaa', card: '#fff', line: '#ccc', olive: '#222' };
const colors = { onSign: '#fff', onSignSoft: '#eee', sign: '#030', signDeep: '#010' };
const themeContext = { useTheme: () => ({ palette, colors, name: 'day', shadow: {} }), themedStyles: make => () => make(palette) };
const controls = names => Object.fromEntries(names.split(' ').map(name => [name, name]));
const all = (tree, type) => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(child => all(child, type)) : [...(tree.type === type ? [tree.props] : []), ...all(tree.props?.children, type)];

for (const [language, label, name, value] of [
  ['en', 'Customer', '\u2067نور / Noor\u2069', 'Active'],
  ['ar', 'حساب السائق', '\u2066Demo / سائق\u2069', 'متاح'],
]) {
  test(`${language}: visible account name and role/value are spoken, without direction marks`, () => {
    const { ProfileRow } = renderModule('../src/profile-row.tsx', {
      'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'View' }, '@expo/vector-icons/Ionicons': { default: 'Icon' },
      './model': model, './theme': theme, './theme-context': themeContext,
      './ui': { ...controls('Press Row Txt'), iconSize: { md: 20 }, useCopy: () => ({ language, rtl: language === 'ar' }) },
    });
    const onPress = () => {};
    for (const current of [true, false]) {
      const row = ProfileRow({ icon: 'person', label, name, value, current, expanded: current, disabled: !current, onPress });
      const visible = all(row, 'Txt').map(p => model.aloud(p.children));
      assert.deepEqual(visible, [model.aloud(label), model.aloud(name), model.aloud(value)]);
      assert.equal(row.props.accessibilityLabel, model.aloud(`${label}: ${name}${language === 'ar' ? '، ' : ', '}${value}`));
      assert.equal(row.props.accessibilityState.expanded, current);
      assert.equal(row.props.disabled, !current); assert.equal(row.props.onPress, onPress);
    }
    const withoutName = ProfileRow({ icon: 'person', label, value, current: false, onPress });
    assert.equal(withoutName.props.accessibilityLabel, model.aloud(`${label}: ${value}`));
    const namedOnly = ProfileRow({ icon: 'person', label, name, current: true, onPress });
    assert.equal(namedOnly.props.accessibilityLabel, model.aloud(`${label}: ${name}`));
    assert.equal(ProfileRow({ icon: 'person', label, current: false, onPress }).props.accessibilityLabel, model.aloud(label));
  });
}

function receipt(language, platform, { share, clipboard, print = true, native = 'resolved', noNavigator = false } = {}) {
  const calls = [], shown = [], spoken = [], timers = [], c = new Proxy({ brand: 'Wind', receipt: language === 'ar' ? 'إيصال' : 'Receipt', shareReceipt: 'share receipt', total: 'total', routeFromTo: '{from} → {to}' }, { get: (o, k) => o[k] ?? String(k) });
  const order = { id: 17, status: 'completed', service: 'ride', option: '1', pickupCity: 'ramallah', dropoffCity: 'bireh', price: 21, discount: 0, completedAt: 10, updatedAt: 11, driverName: 'Fiction \u2067نور\u2069' };
  const nav = {};
  if (share !== undefined) nav.share = async d => { calls.push(['share', d.title, d.text]); if (share !== 'resolved') throw Object.assign(new Error('fictional cancellation'), { name: share }); };
  if (clipboard !== undefined) nav.clipboard = { writeText: async text => { calls.push(['clipboard', text]); if (clipboard === 'rejected') throw new Error('fictional copy unavailable'); } };
  const win = print ? { print: () => calls.push(['print']) } : {};
  const { default: Screen } = renderModule('../src/app/receipt/[id].tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' }, react: { useState: v => [v, next => { shown.push(next); }], useRef: current => ({ current }), useEffect() {} },
    'react-native': { View: 'View', Platform: { OS: platform }, StyleSheet: { create: x => x }, AccessibilityInfo: { announceForAccessibility: text => { spoken.push(text); } }, Share: { async share(d) { calls.push(['native', d.message]); if (native === 'rejected') throw new Error('fictional dismissal'); return { action: native }; } } },
    'expo-router': { Redirect: 'Redirect', router: {}, useLocalSearchParams: () => ({ id: '17' }) },
    '../../api': { useApi: () => ({ data: order, reload() {} }), api() { assert.fail('receipt sharing must not make an API call'); } },
    '../../model': model, '../../parts': { statusText: () => 'complete', useFormat: () => ({ time: v => String(v) }) },
    '../../receipt-payment': { fareLines: () => [['fare', '21']], receiptPaymentSummary: () => ({ line: 'cash', subtitle: 'cash', totalLabel: 'total' }), receiptTotal: o => o.price },
    '../../receipt-actions': { receiptActions: () => ({ again: null }) }, '../../ride-pricing-views': controls('ReceiptCashHeader ReceiptRatingCard ReceiptTipNote'),
    '../../shop-ui': { qtyLabel: String, reorderShop() { assert.fail('must not reorder'); } }, '../../session': { useSession: () => ({ me: { user: { id: 1, role: 'customer' }, settings: { commission: 0 } } }) },
    '../../use-once': { useOnce: () => fn => fn() }, '../../use-text-scale': { useTextScale: () => 1 }, '../../theme': theme, '../../theme-context': themeContext, '../../wind-kit': controls('SkeletonCard SkeletonList'),
    '../../ui': { ...controls('Appear Badge Button ErrorText Header Loading Logo Row Screen Txt'), fill: (text, vars) => text.replace('{from}', vars.from).replace('{to}', vars.to), haptic: { success() { calls.push(['haptic']); } }, useCopy: () => ({ c, language, money: n => `₪${n}`, err: String, rtl: language === 'ar' }) },
  }, { ...(noNavigator ? {} : { navigator: nav }), window: win, setTimeout: (run, ms) => { timers.push(ms); run(); return 1; }, clearTimeout() {} });
  const button = all(Screen(), 'Button').find(p => p.title === c.shareReceipt);
  assert.ok(button, 'the real receipt exposes its Share button');return { calls, shown, spoken, timers, press: button.onPress };
}
for (const language of ['en', 'ar']) {
  test(`${language}: dismissing web Share gives no other output; a failed share still copies or prints`, async () => {
    const dismissed = receipt(language, 'web', { share: 'AbortError', clipboard: 'resolved' });
    await dismissed.press(); assert.deepEqual(dismissed.calls.map(c => c[0]), ['share']);
    assert.doesNotMatch(dismissed.calls[0][2], /[\u200e\u200f\u2066-\u2069]/);
    const copied = receipt(language, 'web', { share: 'NotAllowedError', clipboard: 'resolved' });
    await copied.press(); assert.deepEqual(copied.calls.map(c => c[0]), ['share', 'clipboard', 'haptic']);
    assert.deepEqual([copied.shown, copied.timers, copied.spoken], [[true, false], [2000], ['postcodeCopied']], 'the button says it copied for two seconds, and says it aloud once');
    assert.deepEqual([dismissed.shown, dismissed.spoken], [[], []], 'nothing copied, nothing claimed');
    const printed = receipt(language, 'web', { share: 'NotAllowedError' });
    await printed.press(); assert.deepEqual(printed.calls.map(c => c[0]), ['share', 'print']);
  });
  test(`${language}: successful web Share retains its payload and does not copy or print`, async () => {
    const m = receipt(language, 'web', { share: 'resolved', clipboard: 'resolved' });
    await m.press(); assert.deepEqual(m.calls.map(c => c[0]), ['share']);
    assert.match(m.calls[0][2], /W-00017/); assert.match(m.calls[0][2], /₪21/);
    assert.doesNotMatch(m.calls[0][2], /[\u200e\u200f\u2066-\u2069]/);
  });
  test(`${language}: unavailable web sharing feature uses the existing copy or print fallback`, async () => {
    const direct = receipt(language, 'web', { share: 'resolved' }); await direct.press();
    const copy = receipt(language, 'web', { clipboard: 'resolved' }); await copy.press();
    assert.deepEqual(copy.calls.map(c => c[0]), ['clipboard', 'haptic']); assert.equal(copy.calls[0][1], direct.calls[0][2]);
    const print = receipt(language, 'web', {}); await print.press(); assert.deepEqual(print.calls, [['print']]);
    const failedCopy = receipt(language, 'web', { clipboard: 'rejected' }); await failedCopy.press(); assert.deepEqual(failedCopy.calls.map(c => c[0]), ['clipboard','print']);
    const noFeature = receipt(language, 'web', { noNavigator: true, print: false }); await noFeature.press(); assert.deepEqual(noFeature.calls, []);
  });
  test(`${language}: native dismissal, completion and rejected share never invoke web fallback`, async () => {
    for (const native of ['dismissedAction', 'sharedAction', 'rejected']) {
      const m = receipt(language, 'ios', { native, share: 'resolved', clipboard: 'resolved' });
      await m.press(); assert.deepEqual(m.calls.map(c => c[0]), ['native']);
    }
  });
}
