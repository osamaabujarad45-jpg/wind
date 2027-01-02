import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as phrases from '../src/copy.ts';
import * as model from '../src/model.ts';
import { space } from '../src/theme.ts';

const { copy } = phrases, c = copy.en;
const request = (id, acceptDeadline) => ({ id, status: 'requested', shop: { state: null, acceptDeadline, lines: [] } });

function harness(feed, order = feed[0], send = async () => { throw new Error('Request failed'); }, { merchant, items } = {}) {
  let now = 1000, cursor = 0, reads = 0;
  const asked = [];
  const slots = [], effects = [];
  const notices = [], routes = [], timers = new Map(), modules = new Map();
  let id = 0;
  function useEffect(run, deps) {
    const index = cursor++, previous = slots[index];
    if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) {
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { deps, cleanup: run() };
      });
    }
  }
  const jsx = (type, props) => ({ type, props });
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const stubs = {
    react: {
      useEffect, useLayoutEffect: useEffect, useSyncExternalStore: (_, read) => read(),
      useRef(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': { View: 'View', Platform: { OS: 'web' } },
    'expo-router': { router: { push: path => routes.push(path) }, useLocalSearchParams: () => ({ id: order.id }) },
    'api-clock': { serverNow: () => now },
    copy: phrases, model, theme: { space }, 'wind-kit': { MoneyLine: 'MoneyLine', SignPanel: 'SignPanel', SkeletonCard: 'SkeletonCard', SkeletonList: 'SkeletonList' }, ui: { fill, confirm: (text, submit) => { asked.push(text); return submit(); }, haptic: { success() {} }, ErrorText: 'ErrorText', useCopy: () => ({ c, language: 'en', money: String, err: e => e.message }) }, 'theme-context': { useTheme: () => ({ colors: {}, palette: {} }) },
    'light-filter': { LightFilter: 'LightFilter' }, 'order-plates': { Plate: 'Plate', PlateRow: 'PlateRow' },
    session: { useSession: () => ({ me: { accountProfile: { mode: 'shop' } } }) },
    announcements: { announce: text => notices.push(text) },
    'native-push': { registerNativePush() {} },
    'local-alert': { useNewIds() {}, localAlert() {} },
    'merchant-settings': { useMerchantStatement: () => ({}), merchantStatus: () => '' },
    'merchant-offline': { cacheMerchantOrders: async () => {}, savedMerchantOrders: async () => null },
    'api-client': { apiSessionRevision: () => 1, apiSessionSigningOut: () => false, subscribeApiSessionRevision: () => () => {} },
    parts: { useFormat: () => ({}) },
    api: { api: send, apiSessionRevision: () => 1, useApi: path => ({ reload: async () => { reads++; }, setData() {}, data: path === '/merchant' ? { merchant: { name: 'Shop', status: 'active', ...merchant } }
      : path === '/merchant/catalogue' ? { items: items ?? [] }
      : path === '/merchant/orders' ? { orders: feed } : path.startsWith('/orders/') ? order : undefined }) },
  };
  const files = { 'merchant-input': 'src/merchant-input.ts', 'shop-variants': 'src/shop-variants.ts', 'shop-edit': 'src/shop-edit.ts', 'shop-ui': 'src/shop-ui.tsx', 'use-once': 'src/use-once.ts', 'merchant-orders': 'src/merchant-orders.ts', 'merchant-order-state': 'src/merchant-order-state.ts', 'merchant-prep-status': 'src/merchant-prep-status.tsx', 'merchant-schedule': 'src/merchant-schedule.ts' };
  const add = (run, delay, repeat) => { timers.set(++id, { run, at: now + delay, repeat }); return id; };
  function load(path) {
    if (modules.has(path)) return modules.get(path);
    const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
    const exports = {};
    runInNewContext(outputText, {
      exports, require: name => {
        const local = name.split('/').at(-1).replace(/\.ts$/, '');
        return files[local] ? load(files[local]) : stubs[name] ?? stubs[local] ?? {};
      },
      Date: { now: () => now },
      setInterval: (run, delay) => add(run, delay, delay), clearInterval: key => timers.delete(key),
      setTimeout: (run, delay) => add(run, delay), clearTimeout: key => timers.delete(key),
    }, { filename: path });
    modules.set(path, exports);
    return exports;
  }
  return {
    notices, routes, asked, reads: () => reads,
    panel: () => {
      cursor = 0;
      const { ShopCustomerPanel } = load('src/shop-ui.tsx');
      const node = ShopCustomerPanel({ order, onReload: async () => { reads++; } });
      for (const effect of effects.splice(0)) effect();
      return node;
    },
    qtyLabel: (...args) => load('src/shop-ui.tsx').qtyLabel(...args),
    render(route = 'index') {
      const component = load(`src/app/merchant/${route}.tsx`).default;
      const expand = node => !node || typeof node !== 'object' ? node
        : Array.isArray(node) ? node.map(expand)
        : typeof node.type === 'function' ? expand(node.type(node.props ?? {}))
        : node;
      cursor = 0;
      expand(component());
      for (const effect of effects.splice(0)) effect();
      cursor = 0;
      return expand(component());
    },
    advance(to) {
      for (;;) {
        const next = [...timers].sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next || next[1].at > to) break;
        const [key, timer] = next;
        now = timer.at;
        if (timer.repeat) timer.at += timer.repeat;
        else timers.delete(key);
        timer.run();
      }
      now = to;
    },
  };
}

// The same label goes on merchant lines, the customer's receipt and the shared receipt.
test('weighed shop quantities show every billed gram in both languages', () => {
  const { qtyLabel } = harness([]);
  for (const words of [copy.en, copy.ar]) {
    for (const [grams, kg] of [[1, '0.001'], [250, '0.25'], [1500, '1.5'], [1504, '1.504'], [1625, '1.625'], [50000, '50']]) {
      assert.equal(qtyLabel(grams, true, words), words.shopKg.replace('{n}', kg));
    }
    assert.equal(qtyLabel(2000, false, words), words.shopTimes.replace('{n}', '2'));
  }
});

/** Accept sits after what it confirms (the basket and preparation time), so it is looked for anywhere on the screen. */
function accept(node) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) return node.map(accept).find(Boolean);
  if (node.props?.title === c.merchantAccept && node.props.onPress) return node.props;
  return accept(node.props?.children) ?? accept(node.props?.footer);
}

test('the Shop inbox skips expired requests and switches to the next one without a poll', () => {
  const h = harness([request(1, 999), request(2, 2500), request(3, 4100)]);
  let footer = h.render().props.footer;
  assert.ok(footer.props.title.includes('2'), 'only the two still-acceptable orders count');
  footer.props.onPress();
  h.advance(2500);
  footer = h.render().props.footer;
  assert.equal(footer.props.title, c.merchantNewOrder);
  footer.props.onPress();
  assert.deepEqual(h.routes, ['/merchant/order/2', '/merchant/order/3']);
  h.advance(4100);
  assert.equal(h.render().props.footer, undefined, 'there is no action once the final request expires');
});

test('a restricted request stays in the inbox without an Accept action', () => {
  const blocked = request(1, 3000);
  blocked.shop.shopAcceptUntil = 1100;
  const h = harness([blocked]);
  assert.ok(h.render().props.footer);
  h.advance(1100);
  assert.equal(h.render().props.footer, undefined);
  const detail = harness([blocked]);
  assert.ok(accept(detail.render('order/[id]')));
  detail.advance(1100);
  assert.equal(accept(detail.render('order/[id]')), undefined);
});

test('Shop detail accepts up to the deadline and removes the action at the deadline', () => {
  const h = harness([request(1, 1200)]);
  assert.ok(accept(h.render('order/[id]')), 'a request with less than half a second left is still acceptable');
  assert.ok(h.render('order/[id]').props.footer, 'Accept stays pinned in BoundedFooter (B-SYS-3)');
  h.advance(1200);
  assert.equal(accept(h.render('order/[id]')), undefined, 'the action is gone at the deadline');
  assert.equal(h.render('order/[id]').props.footer, undefined, 'footer clears at the deadline');
  assert.deepEqual(h.notices, [c.shopAcceptExpired], 'expiry reaches the web live region once');
});

const OPAQUE_COMPONENTS = new Set(['CancelRequest', 'RateCustomer', 'ShopLines']);

function expandNode(node) {
  if (typeof node.type !== 'function' || OPAQUE_COMPONENTS.has(node.type.name)) return [];
  return elements(node.type(node.props ?? {}));
}

function elements(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return Array.from(node).flatMap(elements);
  return [node, ...expandNode(node), ...elements(node.props?.children), ...elements(node.props?.footer)];
}

for (const late of [true, false]) {
  test(`Accept error stays after the basket when the response arrives ${late ? 'after' : 'before'} expiry`, async () => {
    let fail;
    const order = request(1, 3000);
    order.shop.shopAcceptUntil = 1100;
    const h = harness([order], order, () => new Promise((_, reject) => { fail = reject; }));
    const render = () => h.render('order/[id]');
    const pending = accept(render()).onPress();
    if (late) h.advance(1100);
    fail(new Error('Request failed'));
    await pending;
    function check() {
      const nodes = elements(render());
      const basket = nodes.findIndex(n => n.props?.totalsOnly || n.props?.label === c.shopGoods);
      const alerts = nodes.filter(n => n.type === 'ErrorText' && n.props.children === 'Request failed');
      assert.equal(alerts.length, 1);
      assert.ok(basket >= 0 && nodes.indexOf(alerts[0]) > basket);
    }
    check();
    if (!late) h.advance(1100);
    assert.equal(accept(render()), undefined);
    check();
  });
}

test('extension and decline failures each surface once in their own action group', async () => {
  const h = harness([request(1, 3000)]);
  const nodes = () => elements(h.render('order/[id]'));
  const find = predicate => nodes().find(n => predicate(n.props))?.props;
  const message = 'Request failed';
  const alerts = () => nodes().filter(n => n.type === 'ErrorText' && n.props.children === message);
  await find(p => p.title === c.shopAddTime).onPress();
  assert.equal(alerts().length, 1);
  assert.ok(nodes().findIndex(n => n.props.children === message) < nodes().findIndex(n => n.props.children === c.merchantPrepMinutes));
  find(p => p.label === c.merchantReject && p.onPress).onPress();
  find(p => p.label === c.merchantRejectWhy && p.onChange).onChange(model.merchantRejects[0]);
  await find(p => p.title === c.merchantReject && p.onPress).onPress();
  assert.equal(alerts().length, 1);
  assert.ok(nodes().findIndex(n => n.props.children === message) > nodes().findIndex(n => n.props.title === c.merchantReject));
});

const line = (id, estimateAgorot, extra = {}) => ({ id, itemId: id, nameAr: 'صنف', nameEn: 'Item ' + id, policy: 'similar', byWeight: false, qtyMilli: 1000,
  unitAgorot: estimateAgorot, estimateAgorot, finalAgorot: null, removed: false, substituteFor: null, ...extra });
const preparing = lines => ({ id: 1, status: 'requested', shop: { state: 'preparing', lines, goodsAgorot: lines.reduce((sum, l) => sum + (l.finalAgorot ?? l.estimateAgorot), 0) } });

test('the shop is told before a weight, a swap or a removal takes the order below its minimum', async () => {
  const sent = [], order = preparing([line(1, 2000, { byWeight: true }), line(2, 1500)]);
  const items = [{ id: 9, nameAr: 'بديل', nameEn: 'Cheap', priceAgorot: 100, byWeight: false, available: true }];
  const h = harness([order], order, async (path, body) => { sent.push(body); throw new Error('Request failed'); }, { merchant: { minOrderAgorot: 3400 }, items });
  const find = predicate => elements(h.render('order/[id]')).find(n => n.props && predicate(n.props))?.props;
  const edit = id => { find(p => p.title === c.cancel)?.onPress(); find(p => p.label === phrases.fill(id === 1 ? c.merchantEditLineOf : c.merchantLineMissingOf, { item: 'Item ' + id })).onPress(); };
  const weigh = async grams => { edit(1); find(p => p.keyboardType === 'number-pad').onChangeText(grams); await find(p => p.title === c.merchantSaveWeight).onPress(); };
  await weigh('980');
  assert.deepEqual([h.asked.length, sent.at(-1).weightGrams], [0, 980], 'a little under, still above the minimum: saved without a question');
  await weigh('940');
  assert.match(h.asked.at(-1), new RegExp(c.shopConsentCancels), 'the same tap that would end the order says so first');
  edit(2);
  find(p => p.value === '' && p.items?.[0]?.key === '9').onChange('9');
  await find(p => p.title === c.merchantSubstituteSave).onPress();
  assert.deepEqual([h.asked.length, h.asked.at(-1)], [2, c.shopConsentCancels]);
  await find(p => p.title === c.merchantRemoveLine).onPress();
  assert.match(h.asked.at(-1), new RegExp('Item 2.*\\n' + c.shopConsentCancels));
});

test('merchant totals hide the agreed goods limit unless a weighed line is present', () => {
  const limitPrefix = c.shopAgreedLimit.split('{r}')[0];
  const hasLimit = props => elements(props.type(props.props)).some(n => typeof n.props?.children === 'string' && n.props.children.startsWith(limitPrefix));
  const renderShopLines = (order, totalsOnly) => {
    const h = harness([order], order);
    const shopLines = elements(h.render('order/[id]')).find(n => typeof n.type === 'function' && n.props?.totalsOnly === totalsOnly);
    assert.ok(shopLines);
    return shopLines;
  };
  const plainOrder = preparing([line(1, 2000), line(2, 1500)]);
  plainOrder.shop.goodsCapAgorot = 4000;
  assert.equal(hasLimit(renderShopLines(plainOrder, true)), false);
  const weighedOrder = preparing([line(1, 2000, { byWeight: true }), line(2, 1500)]);
  weighedOrder.shop.goodsCapAgorot = 4000;
  assert.equal(hasLimit(renderShopLines(weighedOrder, true)), true);
  weighedOrder.shop.lines[0].removed = true;
  assert.equal(hasLimit(renderShopLines(weighedOrder, true)), false);
  const merchantShopLines = renderShopLines(plainOrder, true);
  assert.equal(elements(merchantShopLines.type({ order: plainOrder, totalsOnly: false })).some(n => typeof n.props?.children === 'string' && n.props.children.startsWith(limitPrefix)), true);
});

test('after a failed step the shop reads the order again, and an order that has moved on drops the old error', async () => {
  const order = preparing([line(1, 2000)]), h = harness([order], order);
  const errors = () => elements(h.render('order/[id]')).filter(n => n.type === 'ErrorText' && n.props.children === 'Request failed').length;
  await elements(h.render('order/[id]')).find(n => n.props?.title === c.merchantReady).props.onPress();
  assert.deepEqual([h.reads(), errors()], [1, 1]);
  order.shop.state = 'ready'; // the reply was lost, not the request
  assert.equal(errors(), 0);
});

test('the customer hears that declining ends the order before doing it, also when only one item is in question', () => {
  const ask = (goodsAfterAgorot, fromAgorot) => ({ id: 1, status: 'requested', shop: { state: 'awaiting_approval', role: 'customer', merchantName: 'Shop', lines: [line(1, 2500), line(2, 1000)], goodsAgorot: 3500,
    deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, goodsCapAgorot: 4000, change: { id: 5, lineId: 1, kind: 'substitution', nameAr: 'ب', nameEn: 'B', fromNameAr: 'أ', fromNameEn: 'A', fromAgorot, toAgorot: 500, goodsAfterAgorot, minimumAgorot: 3000, expiresAt: 100_000, extended: true } } });
  const warned = h => elements(h.panel()).some(n => n.props?.children === c.shopConsentCancels);
  const decline = h => elements(h.panel()).find(n => n.props?.title === c.shopDecline).props.onPress();
  const cheap = harness([], ask(1500, 2500));
  assert.equal(warned(cheap), false, 'approving it keeps the order (DLV-06)');
  decline(cheap);
  assert.deepEqual(cheap.asked, [c.shopConsentCancels], 'declining it ends the order, and that is asked once more');
  const fine = harness([], ask(3200, 300));
  assert.equal(warned(fine), false);
  decline(fine);
  assert.deepEqual(fine.asked, []);
});
