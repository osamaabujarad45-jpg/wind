// Execute the real TSX entry points using the same deterministic transpile/JSX host style
// as receipt-actions.test.mjs. The Share, browser, React and API boundaries are fictional.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../src/model.ts';
import { copy, fill } from '../src/copy.ts';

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
    '../../api': { apiSessionRevision: () => 1, useApi: () => ({ data: order, reload() {} }), api() { assert.fail('receipt sharing must not make an API call'); } },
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

function renderReceiptRatings(language, order, { loseFirstReply = false } = {}) {
  const c = copy[language], apiCalls = [], reloaded = [];
  const slots = [];
  let cursor = 0, revision = 1;
  const react = {
    useState(initial) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = initial;
      return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value; }];
    },
    useRef: initial => slots[cursor++] ??= { current: initial },
    useEffect() {},
  };
  const once = renderModule('../src/use-once.ts', { react });
  const { default: Screen } = renderModule('../src/app/receipt/[id].tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react,
    'react-native': { View: 'View', Platform: { OS: 'web' }, StyleSheet: { create: x => x }, AccessibilityInfo: { announceForAccessibility() {} }, Share: { share: async () => ({}) } },
    'expo-router': { Redirect: 'Redirect', router: {}, useLocalSearchParams: () => ({ id: String(order.id) }) },
    '../../api': {
      apiSessionRevision: () => revision,
      useApi: () => ({ data: order, reload: async () => { reloaded.push(order.id); } }),
      async api(path, body) {
        apiCalls.push([path, body]);
        if (loseFirstReply && apiCalls.length === 1) throw new Error('lost reply');
      },
    },
    '../../model': model, '../../parts': { statusText: () => 'complete', useFormat: () => ({ time: v => String(v) }) },
    '../../receipt-payment': { fareLines: () => [['fare', '21']], receiptPaymentSummary: () => ({ line: 'cash', subtitle: 'cash', totalLabel: 'total' }), receiptTotal: o => o.price },
    '../../receipt-actions': { receiptActions: () => ({ again: null }) },
    '../../ride-pricing-views': controls('ReceiptCashHeader ReceiptRatingCard ReceiptTipNote'),
    '../../shop-ui': { qtyLabel: String, reorderShop() {} },
    '../../session': { useSession: () => ({ me: { user: { id: 1, role: 'customer' }, settings: { commission: 0 } } }) },
    '../../use-once': once, '../../use-text-scale': { useTextScale: () => 1 },
    '../../theme': theme, '../../theme-context': themeContext, '../../wind-kit': controls('SkeletonCard SkeletonList'),
    '../../ui': { ...controls('Appear Badge Button ErrorText Header Loading Logo Row Screen Txt'), fill, haptic: { success() {}, error() {} }, useCopy: () => ({ c, language, money: n => `₪${n}`, err: String, rtl: language === 'ar' }) },
  });
  const render = () => { cursor = 0; return all(Screen(), 'ReceiptRatingCard'); };
  return { cards: render(), render, apiCalls, reloaded, changeSession: () => { revision++; } };
}

function renderRatingCard(language, props) {
  const c = copy[language];
  const { ReceiptRatingCard } = renderModule('../src/ride-pricing-views.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx }, react: { useState: v => [v, () => {}] },
    'react-native': { View: 'View', StyleSheet: { create: x => x, hairlineWidth: 1 } },
    './model': model, './theme': theme, './theme-context': themeContext,
    './parts': { StarText: 'StarText' }, './wind-kit': controls('OptionRow SafetyRow'),
    './ui': { ...controls('Badge Button Card ErrorText Press Row Stepper Txt'), fill, useCopy: () => ({ c, language, money: n => `₪${n}`, rtl: language === 'ar' }) },
  });
  return ReceiptRatingCard(props);
}

const shopReceiptOrder = (extra = {}) => ({
  id: 19, customerId: 1, driverId: 2, status: 'completed', service: 'shop', option: 'shop',
  pickupCity: 'tulkarm', dropoffCity: 'tulkarm', price: 15, discount: 0, completedAt: 10, updatedAt: 11,
  driverName: 'Sami', rating: null,
  shop: { merchantName: 'Fresh Bakery', merchantRating: null, lines: [], goodsAgorot: 500, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, role: 'customer' },
  ...extra,
});

for (const language of ['en', 'ar']) {
  test(`${language}: ReceiptRatingCard uses delivery wording for parcel/shop and explicit /5 denominator`, () => {
    const rideCard = renderRatingCard(language, { driverName: 'Sami', service: 'ride', rating: null, busy: false, error: '', onSubmit() {} });
    const ridePrompt = all(rideCard, 'Txt')[0].children;
    assert.equal(ridePrompt, fill(copy[language].receiptRatePrompt, { name: model.isolate('Sami') }));

    for (const service of ['parcel', 'shop']) {
      const deliveryCard = renderRatingCard(language, { driverName: 'Sami', service, rating: null, busy: false, error: '', onSubmit() {} });
      const deliveryPrompt = all(deliveryCard, 'Txt')[0].children;
      assert.equal(deliveryPrompt, fill(copy[language].receiptRateDelivery, { name: model.isolate('Sami') }));
      assert.doesNotMatch(model.aloud(deliveryPrompt), /ride|المشوار/i, `${service} receipt must not call a delivery a ride`);
      const radios = all(deliveryCard, 'Press').filter(p => p.accessibilityRole === 'radio');
      assert.equal(radios.length, 5);
      assert.match(radios[4].accessibilityLabel, /5 \/ 5$/);
    }

    const savedShop = renderRatingCard(language, { thanksLabel: `${copy[language].thanks} · Fresh Bakery`, rating: 4, busy: false, error: '', onSubmit() {} });
    assert.equal(all(savedShop, 'StarText')[0].children, '★ 4 / 5');
  });

  test(`${language}: shop receipt separates captain and shop ratings and hides both from the merchant`, async () => {
    const open = renderReceiptRatings(language, shopReceiptOrder());
    assert.equal(open.cards.length, 2, 'shop receipt exposes both captain and shop rating cards');
    assert.equal(open.cards[0].service, 'shop');
    assert.equal(open.cards[1].prompt, fill(copy[language].shopRateMerchant, { shop: model.isolate('Fresh Bakery') }));
    assert.equal(open.cards[1].buttonVariant, 'outline', 'only one primary CTA while captain rating is open');
    open.cards[0].onSubmit(5);
    open.cards[1].onSubmit(4);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(open.apiCalls, [['/orders/19/rate', { rating: 5 }], ['/orders/19/shop/rate', { rating: 4 }]]);
    assert.deepEqual(open.reloaded, [19, 19]);

    const parcel = renderReceiptRatings(language, { ...shopReceiptOrder({ id: 18, service: 'parcel', option: 'small' }), shop: undefined });
    assert.equal(parcel.cards.length, 1, 'parcel receipt shows only the captain rating card');
    assert.equal(parcel.cards[0].service, 'parcel');
    parcel.cards[0].onSubmit(4);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(parcel.apiCalls, [['/orders/18/rate', { rating: 4 }]]);

    const afterCaptain = renderReceiptRatings(language, shopReceiptOrder({ rating: 5 }));
    assert.equal(afterCaptain.cards[1].buttonVariant, 'primary', 'shop rating promotes to primary once captain is rated');

    const merchantView = renderReceiptRatings(language, shopReceiptOrder({ customerId: null, shop: { ...shopReceiptOrder().shop, role: 'merchant' } }));
    assert.equal(merchantView.cards.length, 0, 'merchant never receives shopper rating controls on the receipt');
    const otherCustomer = renderReceiptRatings(language, shopReceiptOrder({ customerId: 9 }));
    assert.equal(otherCustomer.cards.length, 0);

    const noCaptain = renderReceiptRatings(language, shopReceiptOrder({ driverId: null }));
    assert.equal(noCaptain.cards.length, 1);
    assert.equal(noCaptain.cards[0].buttonVariant, 'primary');
    noCaptain.cards[0].onSubmit(3);
    assert.deepEqual(noCaptain.apiCalls, [['/orders/19/shop/rate', { rating: 3 }]]);
  });

  test(`${language}: a lost receipt reply can be retried and each acknowledgement stays with its target and session`, async () => {
    const receipt = renderReceiptRatings(language, shopReceiptOrder(), { loseFirstReply: true });
    receipt.cards[0].onSubmit(5);
    receipt.cards[0].onSubmit(1);
    await new Promise(resolve => setImmediate(resolve));
    const [captain, shop] = receipt.render();
    assert.match(captain.error, /lost reply/);
    assert.equal(shop.error, '');
    captain.onSubmit(5);
    await new Promise(resolve => setImmediate(resolve));
    const [savedCaptain, pendingShop] = receipt.render();
    assert.deepEqual(receipt.apiCalls, [['/orders/19/rate', { rating: 5 }], ['/orders/19/rate', { rating: 5 }]]);
    assert.equal(savedCaptain.rating, 5, 'acknowledgement survives a reload that still returns the previous order');
    assert.equal(pendingShop.rating, null);
    assert.equal(pendingShop.buttonVariant, 'primary');
    receipt.changeSession();
    assert.equal(receipt.render()[0].rating, null);
  });
}
