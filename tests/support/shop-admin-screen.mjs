import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { copy, fill } from '../../src/copy.ts';
import * as model from '../../src/model.ts';
import * as payoutRules from '../../src/merchant-payout-rules.ts';
import * as merchantInput from '../../src/merchant-input.ts';
import * as schedule from '../../src/merchant-hours-draft.ts';
import * as kinds from '../../src/shop-kinds.ts';
import * as commands from '../../src/shop-money-command.ts';
import * as moneyRules from '../../src/shop-money-rules.ts';
import { deviceStore } from './shop-money.mjs';

// Mount the screen functions and their actual nested forms, hooks and recovery
// actions. Only native primitives, navigation, session, storage and HTTP are fakes.
export function declarations(file, names) {
  const source = readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const functions = ast.statements.filter(ts.isFunctionDeclaration);
  const selected = names ? names.map(name => functions.find(node => node.name?.text === name)) : functions;
  assert.ok(selected.every(Boolean), `mounted declarations in ${file}`);
  return selected.map(node => node.getText(ast).replace(/^export (default )?/, '')).join('\n');
}

const source = [
  declarations('use-once.ts'),
  declarations('merchant-payout-fields.tsx'),
  declarations('merchant-application.tsx'),
  declarations('use-shop-money.ts'),
  declarations('shop-money-recovery.tsx'),
  declarations('shop-ui.tsx', ['ShopAdminPanel', 'ShopFaultFields', 'shopCancelChoices', 'selectedShopCancel', 'ShopCancellationRequest', 'ShopRefundForm', 'useRefundFields', 'useRefundTotal']),
  declarations('app/admin/merchants.tsx', ['AdminMerchants', 'shopWarnings', 'legacyShopWarning', 'shopTermsAction', 'approvalTerms', 'MerchantRow', 'PayoutVerification', 'useStatementRefresh', 'payoutRecorded', 'usePayoutDraft', 'PayoutForm', 'payoutRequirement']),
  declarations('app/admin/orders.tsx', ['AdminOrders']),
  'module.exports = { ShopAdminPanel, AdminMerchants, AdminOrders };',
].join('\n');
const script = new vm.Script(ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
}).outputText);
const primitives = ['Button', 'Field', 'Choices', 'Card', 'Txt', 'Section', 'ErrorText', 'View', 'Row', 'Press',
  'Header', 'Screen', 'Empty', 'AdminActions', 'AdminLine', 'AdminDisclosure', 'AdminFields', 'AdminStatus', 'AdminTabs'];
export const turn = () => new Promise(resolve => setImmediate(resolve));

export function hooks(redraw) {
  const slots = [];
  let cursor = 0;
  const subscriptions = new Map();
  return {
    reset() { cursor = 0; },
    // The nested form is the last child. Its local state ends when the row collapses.
    finish() { slots.length = cursor; },
    close() { for (const unsubscribe of subscriptions.values()) unsubscribe(); },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => slots[cursor++] ??= { current: initial },
    useEffect: run => run(),
    useLayoutEffect: run => run(),
    useCallback: fn => fn,
    useSyncExternalStore(subscribe, snapshot) {
      const index = cursor++;
      if (!subscriptions.has(index)) subscriptions.set(index, subscribe(redraw));
      return snapshot();
    },
  };
}

function merchantApi(empty, attention, overrides) {
  const merchant = { id: 24, status: 'active', name: 'Bakery', kind: 'bakery', city: 'ramallah',
    point: { latitude: 31.9038, longitude: 35.2034 }, phone: '0599800007', updatedAt: 23, balanceAgorot: 3000, payableAgorot: 3000, minOrderAgorot: 100,
    payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, payoutTermsVerifiedAt: 22, payoutTermsVersion: 1,
    deliveryFeeAgorot: 200, serviceFeeAgorot: 100, commissionBps: 1000, ...overrides };
  return path => ({
    data: path === '/admin/merchants' ? { merchants: empty ? [] : [merchant] }
      : path === '/admin/shop/attention' ? { orders: attention } : undefined,
    reload() {},
  });
}

export function collect(element, values) {
  if (Array.isArray(element)) return element.forEach(item => collect(item, values));
  if (!element || typeof element !== 'object') return;
  if (typeof element.type === 'function') return collect(element.type(element.props), values);
  values.push(element);
  collect(element.children, values);
}

export async function fixture(language, status, fault, { bytes, actor = 7, screen = 'ShopAdminPanel', empty, refunded = 0, platform = 'android', webLocks = true, sharedStore, shop = {}, merchant, attention = [] } = {}) {
  const c = copy[language], requests = [], values = [], asked = [], state = hooks(render);
  const listeners = new Set();
  const storage = sharedStore ?? deviceStore(bytes);
  let complete, reject, changed = 0, revision = 1, signingOut = false, focusCleanup;
  let order = { id: 45, status, shop: { state: 'ready', handoverOverdue: true, fault, refundAgorot: refunded,
    lines: [{ id: 4, nameAr: 'خبز', nameEn: 'Bread' }], ...shop } };
  const mod = { exports: {} };
  const notify = () => { for (const fn of listeners) fn(); };
  let focused = true;
  script.runInNewContext({
    module: mod, ...payoutRules, serverNow: Date.now, ...model, ...commands, ...moneyRules, ...state, ...merchantInput, ...schedule, WeekFields: 'WeekFields', CaptainDisclosure: 'CaptainDisclosure', ...kinds, fill, space: {}, PinSheet: 'PinSheet',
    navigator: webLocks ? { locks: { request: (_key, run) => run() } } : {},
    ...Object.fromEntries(primitives.map(k => [k, k])),
    React: { Fragment: 'Fragment', createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) },
    Platform: { OS: platform }, storage, useSession: () => ({ me: { user: { id: actor } } }),
    apiSessionRevision: () => revision, apiSessionSigningOut: () => signingOut,
    subscribeApiSessionRevision: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    useFocusEffect(run) { if (focused && !focusCleanup) focusCleanup = run(); },
    useCopy: () => ({ c, language, rtl: language === 'ar', money: n => `₪${n}`, err: e => e?.message ?? e }),
    useTheme: () => ({ palette: {} }), useAdminColumns: () => false, useFormat: () => ({}), useApi: merchantApi(empty, attention, merchant),
    filters: ['searching'], useLocalSearchParams: () => ({ filter: 'searching' }), useOrders: () => ({ data: [] }),
    usePullRefresh() {}, screenContentStyle: {}, screenScrollStyle: {}, FlatList: props => props.ListHeaderComponent,
    kindOf: m => kinds.shopKindByKey(m.kind) ?? kinds.shopKindForCategory(m.category), errorCode: e => e?.message,
    confirm: (message, yes, label, no) => { asked.push({ message, label, no }); return yes(); },
    lineName: (line, lang) => lang === 'ar' ? line.nameAr : line.nameEn,
    api: (url, body) => { requests.push({ url, body }); return new Promise((a, b) => { complete = a; reject = b; }); },
  });
  function render() {
    state.reset();
    values.length = 0;
    collect(mod.exports[screen]({ order, onChange(next) { order = next; changed++; } }), values);
    state.finish();
  }
  function find(type, key) {
    const prop = type === 'Button' ? 'title' : 'label';
    const el = values.find(e => e.type === type && e.props[prop] === c[key]);
    assert.ok(el, key);
    return el.props;
  }
  render();
  await turn();
  render();
  return {
    render, find, requests, values, asked, storage, changed: () => changed,
    close() { focusCleanup?.(); focusCleanup = undefined; state.close(); },
    blur() { focused = false; focusCleanup?.(); focusCleanup = undefined; },
    focus() { focused = true; render(); },
    setRevision(next) { revision = next; focusCleanup?.(); focusCleanup = undefined; notify(); },
    setSigningOut(next) { signingOut = next; focusCleanup?.(); focusCleanup = undefined; notify(); },
    fail: (message, status) => reject(Object.assign(new Error(message), { status })),
    succeed(payload) {
      if (payload !== undefined) complete(payload);
      else if (requests.at(-1).body?.moneyRequestId || requests.at(-1).body?.refundRequestId) complete(successReceipt(requests.at(-1).body, actor));
      else complete(order);
    },
  };
}

function successReceipt(body, actorId) {
  const isRefund = !body.reference;
  const targetId = isRefund ? 45 : 24;
  return {
    kind: isRefund ? 'refund' : 'payout', targetId, requestId: body.refundRequestId ?? body.moneyRequestId, checkedAt: Date.now(),
    refundAgorot: isRefund ? body.expectedRefundAgorot + body.amountAgorot : undefined,
    entry: {
      targetId, actorId, detail: body.reference ?? body.reason, amountAgorot: body.amountAgorot,
      ...(isRefund ? { settlementMethod: body.settlementMethod } : { payoutChannel: 'office_cash', reference: body.reference }),
    },
  };
}
