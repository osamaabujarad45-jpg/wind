// Horizon 2 — Pillar 3: the read-only customer wallet screen and the Account wallet row.
// Covers loading, failure/retry, empty and mixed credits in Arabic and English, a 3-decimal JOD payload,
// spoken-label hygiene (no bidi marks), and the customer-personal-only Account row.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import { formatMoney } from '../src/format-money.ts';
import { marketById } from '../src/market-pack.ts';
import { aloud, ltr } from '../src/model.ts';
import { buildCustomerWalletSummary } from '../src/wallet-contract.ts';
import { themeModules } from './theme-mock.mjs';

const require = createRequire(import.meta.url);
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const jsx = (type, props) => ({ type, props });
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const ofType = (tree, type) => nodes(tree).filter(node => node.type === type);
const first = (tree, type, predicate = () => true) => nodes(tree).find(node => node.type === type && predicate(node.props));
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const now = 1_800_000_000_000;
const jo = marketById('jo');
assert.ok(jo, 'the Jordan market pack exists');
const jodWallet = buildCustomerWalletSummary(jo, [
  { code: 'R-JO1', amount: 2.5, expiresAt: now + 1_000 },
  { code: 'C-JO2', amount: 1.25, expiresAt: now + 2_000 },
  { code: 'P-JO3', amount: 0.75, expiresAt: now + 3_000 },
], now);
const emptyWallet = buildCustomerWalletSummary(jo, [], now);
assert.equal(jodWallet.currency.exponent, 3, 'the fixture carries a 3-decimal currency');
assert.equal(jodWallet.creditCount, 3, 'the fixture carries three credits');
assert.equal(jodWallet.credits.length, 3, 'the fixture carries all three credit kinds');
assert.equal(emptyWallet.creditCount, 0, 'the empty fixture has no credits');

function walletScreen(language = 'en') {
  let reloads = 0;
  const reload = async () => { reloads += 1; };
  let state = { data: undefined, error: undefined, reload };
  const modules = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    '../api': { useApi: path => { assert.equal(path, '/me/wallet'); return state; } },
    '../format-money': { formatMoney },
    '../model': { aloud, ltr },
    '../parts': { useFormat: () => ({ date: ms => `DATE(${ms})` }) },
    '../theme': { space: [0, 4, 8, 12, 16, 20, 24, 32, 48], radius: {} }, '../theme-context': { useTheme: () => ({ colors: {}, palette: {}, shadow: {} }) },
    '../ui': {
      Card: 'Card', Empty: 'Empty', Header: 'Header', Loading: 'Loading', Screen: 'Screen', Section: 'Section', Txt: 'Txt',
      useCopy: () => ({
        c: copy[language], language, rtl: language === 'ar',
        row: language === 'ar' ? 'row-reverse' : 'row', align: language === 'ar' ? 'right' : 'left',
      }),
    },
    '../wind-kit': { MoneyLine: 'MoneyLine', SignPanel: 'SignPanel', SkeletonList: 'SkeletonList' },
  };
  const sandbox = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
  runInNewContext(ts.transpileModule(read('src/app/wallet.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  return {
    get reloads() { return reloads; },
    set(next) { state = { ...state, ...next }; },
    render: () => sandbox.exports.default(),
  };
}

function account({ role = 'customer', mode = 'personal', language = 'en', wallet = { data: undefined } } = {}) {
  const pushes = [];
  let walletApi = { data: undefined, error: undefined, reload: async () => {} };
  if (wallet.data !== undefined) walletApi = { data: wallet.data, error: undefined, reload: async () => {} };
  if (wallet.error !== undefined) walletApi = { data: undefined, error: wallet.error, reload: async () => {} };
  const me = {
    user: { id: 1, role, name: 'Laila', phone: '0599000000' },
    ...(mode === undefined ? {} : { accountProfile: { mode } }),
  };
  let cursor = 0;
  const slots = [];
  const effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const react = {
    memo(value) { return value; },
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useState(value) {
      const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const old = slots[index];
      if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[index] = { deps, cleanup: fn() }; });
    },
    useMemo(fn) { return fn(); },
  };
  const ui = Object.fromEntries(['Appear', 'Avatar', 'Badge', 'Button', 'Card', 'Choices', 'ErrorText', 'Field',
    'FilterChips', 'Header', 'ListGroup', 'ListRow', 'Press', 'Row', 'Screen', 'Txt'].map(name => [name, name]));
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      AccessibilityInfo: { announceForAccessibility() {} }, Linking: { openURL: async () => {} },
      Platform: { OS: 'web' }, Share: { share: async () => ({}) }, StyleSheet: { create: value => value, hairlineWidth: 1 }, View: 'View',
    },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'expo-router': { router: { push: path => pushes.push(path), replace() {}, canGoBack: () => true, back() {} } },
    './api': {
      api: async () => ({}), apiSessionRevision: () => 1, errorCode: error => String(error), privacyUrl: () => 'https://wind.test/privacy',
      SUPPORT_URL: undefined, useApi: path => path === '/me/wallet' ? walletApi : { data: undefined },
    },
    './push': { disablePush: async () => {}, enablePush: async () => {}, pushState: async () => 'off', pushSupported: () => false },
    './native-push-row': { NativePushRow: 'NativePushRow' },
    './model': require('../src/model.ts'),
    './booking': { dayKey: () => '2026-12-15', HEBRON: 'Asia/Hebron' },
    './map-math': {},
    './copy': { copy: { ar: { language: 'English' }, en: { language: 'العربية' } }, statusText: () => '' },
    './profile-switch': { openProfiles() {}, ProfileDot: 'ProfileDot', profilesLabel: () => '' },
    './session': { useSession: () => ({ me, signOut: async () => {}, forget: async () => {}, language, setLanguage() {} }) },
    './use-once': { useOnce: () => work => work() },
    './entra-auth': { entraConfigured: false, prepareEntraRequest: async () => null, signInWithEntra: async () => null },
    './format-money': { formatMoney },
    ...themeModules('./'), './wind-kit': { SignPanel: 'SignPanel', StopMark: 'StopMark' },
    './ui': {
      ...ui, iconSize: { xs: 14, sm: 16, md: 18, lg: 20, xl: 22 }, fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? '')),
      confirm: (_text, yes) => yes(), haptic: { error() {}, success() {} },
      useCopy: () => ({
        c: copy[language], err: error => String(error), language, rtl: language === 'ar',
        row: language === 'ar' ? 'row-reverse' : 'row', align: language === 'ar' ? 'right' : 'left',
      }),
    },
  };
  const sandbox = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
  runInNewContext(ts.transpileModule(read('src/parts.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  return {
    pushes,
    render() {
      cursor = 0; effects.length = 0;
      const tree = sandbox.exports.AccountScreen();
      effects.forEach(effect => effect());
      return tree;
    },
    walletRow(tree) {
      const node = nodes(tree).find(entry => typeof entry.type === 'function' && entry.type.name === 'WalletRow');
      const row = node?.type();
      return row && typeof row.type === 'function' ? { type: row.type.name, props: row.props } : row;
    },
  };
}

// Loading and failure states.
{
  const screen = walletScreen('en');
  const loading = screen.render();
  assert.equal(first(loading, 'SkeletonList')?.props.rows, 3, 'the first load uses three skeleton rows');
  assert.equal(first(loading, 'Loading'), undefined, 'no spinner while the skeleton is shown');

  screen.set({ error: 'offline' });
  const failed = screen.render();
  const retry = first(failed, 'Loading');
  assert.equal(retry?.props.failed, true);
  assert.equal(retry?.props.error, 'offline');
  retry.props.onRetry();
  assert.equal(screen.reloads, 1, 'Retry calls the hook reload');
}

for (const language of ['ar', 'en']) {
  const c = copy[language];

  // Empty ledger: no credits, no primary action, no explanatory body.
  {
    const screen = walletScreen(language);
    screen.set({ data: emptyWallet });
    const tree = screen.render();
    assert.equal(first(tree, 'Header')?.props.title, c.wallet);
    assert.equal(first(tree, 'Header')?.props.back, true);
    assert.equal(first(tree, 'Section')?.props.title, c.walletCredits);
    const empty = first(tree, 'Empty');
    assert.equal(empty?.props.title, c.walletNoCredits);
    assert.equal(empty?.props.body, undefined, 'the empty state has no explanatory body');
    assert.equal(empty?.props.action, undefined, 'the empty state has no primary action');
    assert.equal(ofType(tree, 'MoneyLine').length, 0);
    assert.equal(ofType(tree, 'Button').length, 0, 'the wallet is read-only');
  }

  // Mixed credits in a 3-decimal JOD wallet, in the payload's own currency.
  {
    const screen = walletScreen(language);
    screen.set({ data: jodWallet });
    const tree = screen.render();
    const format = amount => formatMoney(amount, language, jodWallet.currency.symbol[language], { exponent: jodWallet.currency.exponent });
    const hero = first(tree, 'Txt', props => typeof props.accessibilityLabel === 'string' && props.accessibilityLabel.includes(c.walletAvailable));
    assert.ok(hero, 'the hero carries the available balance');
    assert.equal(hero.props.variant, 'display');
    assert.equal(hero.props.children, format(jodWallet.availableMajor));
    assert.equal(BIDI.test(hero.props.accessibilityLabel), false, `${language}: the spoken hero label has no bidi marks`);
    assert.equal(BIDI.test(aloud(hero.props.accessibilityLabel)), false);
    assert.match(hero.props.children, language === 'ar' ? /^\u2066.*\u2069$/ : /^JOD\u00a0/);
    assert.ok(hero.props.children.includes(language === 'ar' ? jodWallet.currency.symbol.ar : jodWallet.currency.symbol.en));
    assert.ok(hero.props.children.includes('4.500'), 'JOD keeps three decimals');

    const expiry = first(tree, 'Txt', props => props.children === `${c.walletExpires} DATE(${jodWallet.nextExpiryAt})`);
    assert.ok(expiry, 'the hero shows the next expiry when one exists');
    assert.deepEqual(Array.from(expiry.props.style?.fontVariant ?? []), ['tabular-nums'], `${language}: hero expiry uses tabular figures`);

    const lines = ofType(tree, 'MoneyLine');
    assert.deepEqual(lines.map(line => line.props.label), [c.walletReferral, c.walletGoodwill, c.walletPromo]);
    assert.deepEqual(lines.map(line => line.props.value), jodWallet.credits.map(credit => format(credit.amountMajor)));
    assert.deepEqual(lines.map(line => line.props.divider), [false, true, true]);
    for (const line of lines) {
      assert.equal(BIDI.test(aloud(`${line.props.label}: ${line.props.value}`)), false, `${language}: a MoneyLine spoken label is clean`);
    }
    assert.equal(ofType(tree, 'Button').length, 0, 'no top-up or upsell controls');

    for (const credit of jodWallet.credits) {
      const caption = `${ltr(credit.code)} · ${c.walletExpires} DATE(${credit.expiresAt})`;
      const shown = first(tree, 'Txt', props => props.children === caption);
      assert.ok(shown, `${language}: ${credit.code} has one caption line`);
      assert.deepEqual(Array.from(shown.props.style?.fontVariant ?? []), ['tabular-nums'], `${language}: ${credit.code} caption uses tabular figures`);
      assert.match(shown.props.children, /\u2066|\u2069/, 'the visible code is isolated LTR');
      assert.equal(BIDI.test(aloud(shown.props.children)), false, `${language}: the spoken caption has no bidi marks`);
    }
  }
}

assert.match(read('src/ui.tsx'), /listValue:[^\n]*fontVariant:\s*\['tabular-nums'\]/, 'Account ListRow values use tabular figures for balances');

// Account: the row exists only for customer personal mode; the balance appears only with credits.
for (const language of ['ar', 'en']) {
  const c = copy[language];
  const format = amount => formatMoney(amount, language, jodWallet.currency.symbol[language], { exponent: jodWallet.currency.exponent });

  {
    const screen = account({ language, wallet: { data: jodWallet } });
    const tree = screen.render();
    const row = screen.walletRow(tree);
    const listRow = first(row, 'FactRow');
    assert.equal(listRow?.props.icon, 'wallet-outline');
    assert.equal(listRow?.props.label, c.wallet);
    assert.equal(listRow?.props.value, format(jodWallet.availableMajor));
    listRow.props.onPress();
    assert.deepEqual(screen.pushes, ['/wallet']);
  }

  {
    const screen = account({ language, wallet: { data: emptyWallet } });
    const row = screen.walletRow(screen.render());
    assert.equal(first(row, 'FactRow')?.props.value, undefined, 'no balance when there are no credits');
  }
}
{
  const shop = account({ mode: 'shop', wallet: { data: jodWallet } });
  assert.equal(shop.walletRow(shop.render()), undefined, 'shop mode hides the customer wallet row');
  const driver = account({ role: 'driver', wallet: { data: jodWallet } });
  assert.equal(driver.walletRow(driver.render()), undefined, 'a driver account has no customer wallet row');
}

// A failed or offline wallet load stays quiet: the row still renders without a value or error banner.
{
  const c = copy.en;
  const screen = account({ wallet: { error: 'offline' } });
  const tree = screen.render();
  assert.equal(first(tree, 'Header')?.props.title, c.account, 'Account still renders');
  const row = screen.walletRow(tree);
  assert.equal(first(row, 'FactRow')?.props.value, undefined);
  assert.equal(ofType(row, 'Loading').length + ofType(row, 'ErrorText').length, 0, 'the wallet row adds no error UI');
  assert.equal(nodes(tree).some(node => node.type === 'ErrorText' && String(node.props.children).includes('offline')), false,
    'Account shows no wallet error banner');
}

console.log('Wallet screen covers loading, retry, empty and mixed JOD credits in Arabic and English; spoken labels are clean; Account gates the row to customer personal mode');
