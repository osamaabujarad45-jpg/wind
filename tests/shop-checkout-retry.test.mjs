import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as booking from '../src/booking.ts';
import { copy, fill } from '../src/copy.ts';
import * as model from '../src/model.ts';
import * as personal from '../src/personal-services.ts';
import * as checkout from '../src/shop-checkout.ts';
import * as shopProtocol from '../src/shop-order-contract.ts';
import { activeMarket } from '../src/market-pack.ts';
import * as rails from '../src/payment-rails.ts';
import { themeModules } from './theme-mock.mjs';

const c = copy.en;
const seededCart = { merchantId: 1, merchantName: 'Market', city: 'ramallah', minOrderAgorot: 0,
  deliveryFeeAgorot: 800, serviceFeeAgorot: 0,
  lines: [{ itemId: 10, qtyMilli: 1000, policy: 'remove', unitAgorot: 2000, byWeight: false, nameEn: 'Bread' }] };
let cart = seededCart, latestMerchant, quoteRefusal;
const shopSelection = { id: 23, customerId: 17, service: 'shop', status: 'completed',
  dropoffCity: 'ramallah', dropoffPoint: { latitude: 31.904, longitude: 35.204 }, dropoffNote: 'Saved directions' };
const state = [], references = [], posts = [], navigation = [], traffic = [];
const supported = { ok: true, protocol: { shopBasketTerms: shopProtocol.SHOP_BASKET_TERMS_VERSION } };
let health = supported, afterHealth;
const store = new Map();
const protectedStore = new Map();
let cursor, refCursor, focus, failFirst, firstStatus, rejectRetry, cartCleared, receiptNow, receiptOrderId, protectedWriteFails, protectedReadFails, cartReadFails;
let destinationOrder, selectedOrder, selectedError;
const selectionReloads = [];
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
const exports = {};
const ui = new Proxy({ useCopy: () => ({ c, err: code => c[`err_${code}`], language: 'en', money: String }), fill, palette: {} },
  { get: (target, name) => target[name] ?? name });
const modules = {
  react: {
    useCallback: action => action,
    useRef: value => references[refCursor++] ??= { current: value },
    useEffect() {}, // a form draft exists only in browsers
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
  },
  'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  'react-native': { View: 'View' },
  'expo-router': { router: { replace: path => navigation.push(path) }, useLocalSearchParams: () => ({ destinationOrder }), useFocusEffect: run => { focus = run; } },
  '../../api': {
    ApiError,
    errorCode: error => error.message,
    useApi: path => {
      if (path?.startsWith('/me/places?shopDelivery=1')) return {};
      assert.equal(path, destinationOrder ? `/orders/${destinationOrder}` : null);
      return { data: selectedOrder, error: selectedError, reload: () => { selectionReloads.push(path); } };
    },
    api: async (path, body) => {
      traffic.push(path);
      if (path === shopProtocol.shopBasketTermsPath) { afterHealth?.(); return health; }
      if (path.startsWith('/orders/commands/')) return { orderId: receiptOrderId ?? null };
      if (path === '/shop/merchants/1') return { merchant: latestMerchant, items: [] };
      assert.equal(path, '/orders');
      posts.push(JSON.parse(JSON.stringify(body)));
      if (quoteRefusal) { quoteRefusal = false; throw new ApiError('price_changed', 409); }
      if (failFirst) { failFirst = false; throw new ApiError(firstStatus ? 'blocked' : 'network', firstStatus); }
      if (rejectRetry) throw new ApiError('price_changed', 409);
      return { id: 12 };
    },
    storage: { exclusive: run => run(), get: async key => store.get(key) ?? null,
      set: async (key, value) => { if (value === null) store.delete(key); else store.set(key, value); } },
  },
  '../../api-client': { apiSessionRevision: () => 1, serverOffset: () => receiptNow === undefined ? 0 : receiptNow - Date.now() },
  '../../booking': { ...booking, pendingOutcome: (receipt, command) => booking.pendingOutcome(receipt, command, receiptNow) },
  '../../shop-checkout': checkout,
  '../../shop-order-contract': shopProtocol,
  '../../form-draft': { takeFormDraft: async () => null, useFormDraft() {} }, '../../form-draft-state': { readDeliveryDraft: () => null },
  '../../recovery-storage': { recoveryStorage: { read: async key => {
    if (protectedReadFails) throw new Error('temporary storage failure');
    return protectedStore.get(key) ?? null;
  },
    write: async (key, value) => {
      if (protectedWriteFails) throw new Error('unavailable');
      if (value === null) protectedStore.delete(key); else protectedStore.set(key, value);
    } } },
  '../../model': model,
  '../../personal-services': personal,
  '../../pin-sheet': { __esModule: true, default: 'PinSheet' },
  // Palestine: cash is the only active rail, so the checkout keeps its cash-only terms and the selector renders nothing.
  '../../session': { useSession: () => ({ me: { user: { id: 17, role: 'customer', phone: '0599100017' } }, paymentMethods: rails.resolveMarketPaymentRails(activeMarket('ps')) }) },
  '../../payment-rails': rails,
  '../../payment-method-selector': { PaymentMethodSelector: 'PaymentMethodSelector' },
  '../../shop-cart': { useCart: () => cart, storedCart: async required => { if (cartReadFails && required) throw new Error('basket unavailable'); return cart; }, clearCart: async () => { cartCleared = true; },
    refreshCart: async merchant => { cart = { ...cart, deliveryFeeAgorot: merchant.deliveryFeeAgorot, open: merchant.open }; return { changed: true, dropped: [], repriced: [], feesChanged: false }; },
    cartGoods: () => 2000, cartLineKey: (itemId, selectionKey = '') => `${itemId}::${selectionKey}`, setPolicy() {}, setQuantity() {}, setLineQuantity() {} },
  '../../captain-disclosure': { CaptainDisclosure: 'CaptainDisclosure' },
  '../../wind-kit': { Banner: 'Banner', Note: 'Note' },
  '../../shop-pictures': { MediaPhoto: 'MediaPhoto' },
  '../../shop-eta': { shopEta: () => ({ low: 20, high: 30 }) },
  '@expo/vector-icons/Ionicons': 'Ionicons',
  '../../shop-ui': { QtyControl: 'QtyControl' },
  '../../ui': ui,
  ...themeModules('../../'),
};
const source = readFileSync(new URL('../src/app/shop/cart.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
runInNewContext(compiled.outputText, { exports, require: module => modules[module], setInterval, clearInterval });
const render = () => { cursor = 0; refCursor = 0; return exports.default(); };
function find(node, type, predicate = () => true) {
  if (!node || typeof node !== 'object') return undefined;
  if (node.type === type && predicate(node.props)) return node.props;
  for (const child of [node.props?.children, node.props?.footer].flat(Infinity)) {
    const result = find(child, type, predicate);
    if (result) return result;
  }
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const openDeliveryPicker = () => {
  const screen = render();
  const button = find(screen.props.footer, 'Button', props => props.title === c.shopPinSet);
  assert.ok(button && !button.disabled, 'the enabled checkout footer sets the missing delivery pin');
  assert.equal(find({ props: { children: screen.props.children } }, 'Button', props => props.title === c.shopPinSet), undefined, 'there is only one pin action');
  button.onPress();
};
const enterDelivery = () => {
  openDeliveryPicker();
  find(render(), 'PinSheet').onConfirm({ latitude: 31.9, longitude: 35.2 });
  find(render(), 'Field', props => props.label === c.shopLandmark).onChangeText('Blue door');
};
const landmarkValue = (expected = 'Blue door') => {
  const field = find(render(), 'Field', props => props.label === c.shopLandmark);
  if (field) return field.value;
  return String(find(render(), 'Txt', props => String(props.children).includes(expected))?.children ?? '').replace(/[\u2066-\u2069]/g, '');
};
for (rejectRetry of [false, true]) {
  state.length = references.length = posts.length = navigation.length = 0;
  failFirst = true;
  cartCleared = false;
  receiptNow = undefined;
  render();
  const unfocus = focus();
  try {
    await flush();
    enterDelivery();
    await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
    assert.equal(posts.length, 1);
    assert.ok(![...store.values()][0].includes('Blue door'), 'recovery storage holds no address');
    assert.ok(![...store.values()][0].includes('0599100017'), 'recovery storage holds no contact number');
    find(render(), 'Button', props => props.title === c.retry).onPress();
    await flush();
    assert.deepEqual(posts, [posts[0], posts[0]], 'Retry resends the same command and the same checkout details');
    assert.deepEqual(navigation, rejectRetry ? [] : ['/order/12']);
    assert.equal(cartCleared, !rejectRetry);
    if (rejectRetry) {
      assert.equal(store.size, 1, 'a retry refusal cannot rule out a late first commit');
      receiptNow = JSON.parse([...store.values()][0]).commandExpiresAt + 60_000;
      find(render(), 'Button', props => props.title === c.retry).onPress();
      await flush();
      assert.equal(find(render(), 'Field', props => props.label === c.shopLandmark).value, 'Blue door',
        'a confirmed absence restores the editable checkout with the original input');
      assert.equal(posts.length, 2, 'an expired command is never replayed');
    }
    assert.equal(store.size, 0);
  } finally { unfocus(); }
}

for (const receiptState of ['unknown', 'absent', 'present', 'present-new-price', 'present-new-unit', 'present-legacy', 'present-corrupt']) {
  state.length = references.length = posts.length = navigation.length = 0;
  rejectRetry = false;
  failFirst = true;
  receiptNow = undefined;
  receiptOrderId = undefined;
  render();
  const close = focus();
  await flush();
  enterDelivery();
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  assert.equal(posts.length, 1);
  close();
  state.length = references.length = 0; // the app was restarted, only storage survives
  destinationOrder = '23';
  selectedOrder = shopSelection;
  if (receiptState === 'absent') receiptNow = posts[0].commandExpiresAt + 60_000;
  if (receiptState.startsWith('present')) receiptOrderId = 13;
  cartCleared = false;
  if (receiptState === 'present-new-price' || receiptState === 'present-new-unit')
    cart = { ...seededCart, lines: seededCart.lines.map(l => receiptState === 'present-new-price' ? { ...l, unitAgorot: 2200 } : { ...l, byWeight: true }) };
  if (receiptState === 'present-legacy' || receiptState === 'present-corrupt') {
    const [key, saved] = [...store][0];
    store.set(key, JSON.stringify({ ...JSON.parse(saved), basket: receiptState === 'present-legacy' ? checkout.basketIdentity(seededCart) : 'damaged' }));
  }
  cartReadFails = receiptState === 'absent';
  render();
  const dismiss = focus();
  try {
    await flush();
    if (receiptState === 'absent') {
      assert.equal(find(render(), 'ErrorText').children, c.bookingStorageError);
      assert.equal(store.size, 1, 'basket read failure keeps pending checkout');
      assert.equal(protectedStore.size, 1, 'basket read failure keeps encrypted details');
      cartReadFails = false;
      find(render(), 'Button', props => props.title === c.retry).onPress();
      await flush();
      const collapsed = find(render(), 'Txt', props => String(props.children).includes('Blue door'));
      assert.ok(collapsed, 'the selected Deliver to card displays the saved landmark');
      find(render(), 'Press', props => props.accessibilityRole === 'link' && props.children?.some?.(child => String(child?.props?.children ?? '').includes(c.edit))).onPress();
      assert.equal(find(render(), 'Field', props => props.label === c.shopLandmark).value, 'Blue door', 'Edit opens the saved landmark in the field');
      assert.equal(posts.length, 1);
    } else if (receiptState.startsWith('present')) {
      assert.deepEqual(navigation, ['/order/13'], 'the receipt takes precedence over the draft');
      assert.equal(posts.length, 1, 'a committed command is not sent again');
      assert.equal(cartCleared, (receiptState === 'present' || receiptState === 'present-legacy'), 'a committed old receipt must not clear a newly priced or re-unitized basket');
    } else {
      find(render(), 'Button', props => props.title === c.retry).onPress();
      await flush();
      assert.deepEqual(posts, [posts[0], posts[0]], 'restart retries the same POST');
    }
    assert.equal(store.size, 0);
    assert.equal(protectedStore.size, 0);
  } finally {
    dismiss(); cart = seededCart;
    destinationOrder = selectedOrder = undefined;
  }
}

for (const outcome of ['restored', 'restored-on-reentry', 'reenter', 'expired', 'committed']) {
  state.length = references.length = posts.length = navigation.length = 0;
  failFirst = true;
  receiptNow = undefined;
  receiptOrderId = undefined;
  render();
  const closeBeforeRead = focus();
  await flush();
  enterDelivery();
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  closeBeforeRead();
  state.length = references.length = 0;
  protectedReadFails = true;
  render();
  const closeAfterRead = focus();
  try {
    await flush();
    assert.equal(find(render(), 'Button', props => props.title === c.shopReenterDelivery), undefined,
      'a missing receipt before the deadline cannot authorize starting over');
    receiptNow = posts[0].commandExpiresAt + 60_000;
    find(render(), 'Button', props => props.title === c.retry).onPress();
    await flush();
    assert.equal(store.size, 1, 'a transient read failure preserves the command');
    assert.equal(protectedStore.size, 1, 'a transient read failure preserves the encrypted draft');
    assert.equal(find(render(), 'ErrorText').children, c.bookingStorageError);
    protectedReadFails = outcome !== 'restored' && outcome !== 'restored-on-reentry';
    if (outcome === 'expired') receiptNow += 60 * 60_000;
    if (outcome === 'committed') receiptOrderId = 14;
    const action = ['restored-on-reentry', 'reenter', 'committed'].includes(outcome) ? c.shopReenterDelivery : c.retry;
    find(render(), 'Button', props => props.title === action).onPress();
    await flush();
    if (outcome === 'committed') assert.deepEqual(navigation, ['/order/14'], 're-entry still honors a committed receipt');
    else assert.equal(landmarkValue(), outcome.startsWith('restored') ? 'Blue door' : '');
    assert.equal(posts.length, 1, 'retry after a storage failure cannot resend an expired POST');
    assert.equal(store.size, 0);
    assert.equal(protectedStore.size, outcome === 'reenter' ? 1 : 0, 're-entry leaves a temporarily unreadable draft until expiry');
    protectedStore.clear();
  } finally {
    protectedReadFails = false;
    closeAfterRead();
  }
}

state.length = references.length = posts.length = navigation.length = 0;
failFirst = true;
firstStatus = 403;
receiptNow = undefined;
receiptOrderId = undefined;
render();
const dismiss = focus();
try {
  await flush();
  enterDelivery();
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  assert.equal(posts.length, 1);
  assert.equal(store.size, 0, 'a first-send 403 releases the cart');
  assert.equal(protectedStore.size, 0);
  assert.equal(landmarkValue(), 'Blue door');
} finally { dismiss(); }

state.length = references.length = posts.length = 0;
protectedWriteFails = true;
render();
const close = focus();
try {
  await flush();
  enterDelivery();
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  assert.equal(posts.length, 0, 'no order is sent when its encrypted draft cannot be saved');
  assert.equal(store.size, 0, 'no pending marker is created for an unsent order');
  assert.equal(landmarkValue(), 'Blue door');
} finally { close(); }

state.length = references.length = 0;
destinationOrder = '23';
const addressField = () => find(render(), 'Field', props => props.label === c.shopLandmark);
render();
const closeWhileLoading = focus();
try {
  await flush();
  assert.equal(addressField().value, '', 'checkout can render while the selected order is loading');
  addressField().onChangeText('My new directions');
  selectedOrder = shopSelection;
  assert.equal(addressField().value, 'My new directions', 'a late order lookup preserves the customer’s edit');
} finally { closeWhileLoading(); }
state.length = references.length = 0;
render();
const closeFreshCheckout = focus();
try {
  await flush();
  assert.equal(landmarkValue('Saved directions'), 'Saved directions', 'the exact selection works on a fresh checkout');
  selectedOrder = { ...shopSelection, dropoffPoint: { latitude: 31.91, longitude: 35.21 } };
  assert.equal(addressField().value, '', 'an old address outside the shop town must be pinned again');
  selectedOrder = { ...shopSelection, customerId: 19 };
  assert.equal(addressField().value, '', 'checkout never displays a different customer’s address');
} finally { closeFreshCheckout(); }

state.length = references.length = 0;
selectedOrder = undefined;
selectedError = 'network';
render();
const closeAfterLookupFailure = focus();
try {
  await flush();
  find(render(), 'Button', props => props.title === c.retry).onPress();
  assert.deepEqual(selectionReloads, ['/orders/23'], 'retry requests the same selected order');
  selectedError = undefined;
  openDeliveryPicker();
  const initialPin = find(render(), 'PinSheet').start;
  selectedOrder = shopSelection;
  const picker = find(render(), 'PinSheet');
  assert.deepEqual(picker.start, initialPin, 'the open picker retains its starting location');
  picker.onConfirm({ latitude: 31.904, longitude: 35.204 });
  assert.equal(addressField().value, '', 'a late response cannot pair its saved landmark with the manual pin');
  assert.ok(find(render(), 'Button', props => props.title === c.shopPinChange), 'the manual pin remains selected');
} finally { closeAfterLookupFailure(); }

state.length = references.length = posts.length = navigation.length = 0;
destinationOrder = undefined;
selectedOrder = undefined;
selectedError = undefined;
protectedWriteFails = false;
failFirst = false;
quoteRefusal = true;
latestMerchant = { deliveryFeeAgorot: 950 };
store.clear();
protectedStore.clear();
render();
const closeAfterChangedQuote = focus();
try {
  await flush();
  enterDelivery();
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  assert.equal(posts[0].expectedDeliveryFeeAgorot, 800);
  const review = render().props.footer.props;
  assert.equal(review.title, c.shopCartReview);
  await review.onPress();
  assert.equal(posts.length, 1, 'refreshing the cart does not place an order');
  assert.equal(landmarkValue(), 'Blue door');
  await find(render(), 'Button', props => props.title === c.shopPlace).onPress();
  assert.equal(posts[1].expectedDeliveryFeeAgorot, 950);
  assert.equal(posts[1].expectedServiceFeeAgorot, 0);
  assert.notEqual(posts[0].requestId, posts[1].requestId);
  assert.deepEqual(navigation, ['/order/12']);
} finally { closeAfterChangedQuote(); cart = seededCart; }

// A persisted closed merchant cannot accept an order or tell the customer to increase disabled quantities.
for (const minOrderAgorot of [0, 3000]) {
  state.length = references.length = posts.length = navigation.length = 0;
  store.clear();
  protectedStore.clear();
  cart = { ...seededCart, minOrderAgorot };
  latestMerchant = { deliveryFeeAgorot: 800, open: false };
  render();
  const close = focus();
  try {
    await flush();
    enterDelivery();
    cart = { ...cart, open: false };
    const review = render();
    assert.equal(find(review, 'Button', p => p.title === c.shopPlace), undefined, 'never offer Place for a closed merchant');
    assert.equal(find(review, 'QtyControl').canIncrease, false);
    assert.equal(review.props.footer.props.title, c.shopCartReview);
    await review.props.footer.props.onPress();
    assert.equal(render().props.footer.props.title, c.shopCartReview, 'still closed after refresh: stay on Review');
    latestMerchant.open = true;
    await render().props.footer.props.onPress();
    assert.equal(posts.length, 0, 'neither refresh resubmits the order');
    assert.equal(find(render(), 'QtyControl').canIncrease, true);
    assert.ok(find(render(), 'Button', p => p.title === (minOrderAgorot ? c.shopAdjustQuantities : c.shopPlace)));
  } finally { close(); cart = seededCart; }
}

console.log('Shop checkout keeps the exact command across restart, restores the draft on absence, and releases a first-send refusal');

for (const capability of [{ ok: true }, { ok: true, protocol: { shopBasketTerms: '1' } }, { ok: true, protocol: { shopBasketTerms: 2 } }]) {
  state.length = references.length = posts.length = navigation.length = traffic.length = 0;
  receiptNow = receiptOrderId = undefined;
  health = capability;
  render();
  const unfocus = focus();
  try {
    await flush(); enterDelivery();
    await find(render(), 'Button', p => p.title === c.shopPlace).onPress();
    assert.deepEqual(traffic, ['/health?protocol=1'], 'no booking POST to an unconfirmed version');
    assert.deepEqual([posts.length, store.size, protectedStore.size], [0, 0, 0]);
    assert.equal(find(render(), 'ErrorText').children, c.err_service_unavailable);
  assert.equal(landmarkValue(), 'Blue door');
    health = supported;
    await find(render(), 'Button', p => p.title === c.shopPlace).onPress();
    assert.deepEqual(traffic, ['/health?protocol=1', '/health?protocol=1', '/orders'], 'a new confirmation must probe again');
    assert.deepEqual(posts[0].expectedGoodsAgorot, { schemaVersion: 1, totalAgorot: 2000 });
  } finally { health = supported; unfocus(); }
}

for (const scenario of ['missing-capability', 'deadline-crossed-during-probe', 'legacy', 'committed-after-rollback']) {
  state.length = references.length = posts.length = navigation.length = traffic.length = 0;
  receiptNow = receiptOrderId = firstStatus = undefined; failFirst = true; rejectRetry = false;
  render();
  const oldFocus = focus();
  await flush(); enterDelivery();
  await find(render(), 'Button', p => p.title === c.shopPlace).onPress();
  oldFocus();
  const [[key, saved]] = [...store], request = JSON.parse(saved);
  const marker = '/orders/commands/' + request.requestId;
  const first = posts[0];
  let exactLegacy;
  if (scenario === 'legacy') {
    // A genuine installed-client three-field basket is resumed exactly as submitted.
    const legacy = { ...request, basket: checkout.basketIdentity(seededCart) };
    store.set(key, JSON.stringify(legacy));
    const [[protectedKey, draft]] = [...protectedStore];
    const legacyDelivery = { ...draft, expectedGoodsAgorot: draft.expectedGoodsAgorot.totalAgorot };
    protectedStore.set(protectedKey, legacyDelivery);
    exactLegacy = checkout.shopCheckoutBody(legacy, legacyDelivery);
  }
  if (scenario === 'committed-after-rollback') receiptOrderId = 31;
  if (scenario === 'deadline-crossed-during-probe') afterHealth = () => { receiptNow = request.commandExpiresAt + 1; };
  health = scenario === 'deadline-crossed-during-probe' ? supported : { ok: true };
  state.length = references.length = traffic.length = 0;
  render();
  const newFocus = focus();
  try {
    await flush();
    assert.deepEqual(traffic, [marker], 'auto recovery is receipt-only, before any capability negotiation');
    if (scenario === 'committed-after-rollback') {
      assert.deepEqual(navigation, ['/order/31']); assert.equal(posts.length, 1); assert.equal(store.size, 0);
      continue;
    }
    find(render(), 'Button', p => p.title === c.retry).onPress();
    await flush();
    if (scenario === 'legacy') {
      assert.deepEqual(traffic, [marker, marker, '/orders']);
      assert.deepEqual(posts, [first, exactLegacy]);
      assert.equal(typeof posts[1].expectedGoodsAgorot, 'number');
      assert.equal(store.size, 0);
    } else {
      assert.deepEqual(traffic, [marker, marker, '/health?protocol=1']);
      assert.deepEqual(posts, [first], 'no downgrade or send during an unsupported or expired retry');
      assert.equal(store.get(key), saved); assert.equal(protectedStore.size, 1);
      if (scenario === 'missing-capability') {
        assert.equal(find(render(), 'ErrorText').children, c.err_service_unavailable);
        health = supported; traffic.length = 0;
        find(render(), 'Button', p => p.title === c.retry).onPress();
        await flush();
        assert.deepEqual(traffic, [marker, '/health?protocol=1', '/orders']);
        assert.deepEqual(posts, [first, first], 'after service recovers, replay the exact original structured quote');
        assert.equal(store.size, 0);
      }
    }
  } finally {
    newFocus(); health = supported; afterHealth = undefined; store.clear(); protectedStore.clear();
  }
}
console.log('Fresh guards, exact legacy/restarted retries and receipt-first recovery passed across capability loss and rollout');
