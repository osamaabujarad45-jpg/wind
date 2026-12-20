// Explicit standalone gate: node tests/personal-orders-polish.check.mjs
// Runs actual Orders selection and action wiring with seeded rows; no app, network or platform focus behavior.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import * as model from '../src/model.ts';
import * as personal from '../src/personal-services.ts';

const source = readFileSync(new URL('../src/app/(customer)/orders.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
} });
const FlatList = ({ data, renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, refreshControl }) => {
  const part = value => typeof value === 'function' ? value() : value ?? null;
  const rows = data?.length ? data.map((item, index) => renderItem({ item, index })) : [part(ListEmptyComponent)];
  return { type: 'FlatList', props: { data, keyExtractor, refreshControl, children: [part(ListHeaderComponent), ...rows, part(ListFooterComponent)] } };
};
const element = (type, props) => type === FlatList ? FlatList(props) : ({ type, props });
function nodes(tree, type) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(item => nodes(item, type));
  return [...(tree.type === type ? [tree] : []), ...nodes(tree.props.children, type)];
}
const contains = (tree, type) => {
  if (!tree || typeof tree !== 'object') return false;
  if (Array.isArray(tree)) return tree.some(item => contains(item, type));
  return tree.type === type || contains(tree.props.children, type);
};
const liveRegions = view => nodes(view, 'View').filter(node =>
  node.props['aria-live'] === 'polite' && node.props.accessibilityLiveRegion === 'polite');
const row = (id, service, status) => ({ id, service, status, pickupCity: 'ramallah', dropoffCity: 'nablus' });
const fixture = [
  row(1, 'ride', 'searching'),
  row(2, 'shop', 'requested'), row(3, 'shop', 'requested'), row(4, 'shop', 'requested'),
  row(5, 'parcel', 'assigned'), row(6, 'parcel', 'in_transit'),
  row(7, 'parcel', 'returned'), row(8, 'ride', 'completed'),
];
function ordersScreen(lang) {
  const c = copy[lang], calls = [], more = { load() {}, busy: false };
  const saved = model.orderCode(1), context = { data: fixture, error: undefined, reload() {}, more };
  const bindings = new Map(), exported = {}, searchInput = { focus: () => calls.push('focus:search') };
  let slot = 0;
  const mock = {
    react: {
      useEffect() {},
      useMemo: fn => fn(),
      useRef: () => ({ current: searchInput }),
      useState(initial) {
        const key = slot++;
        if (!bindings.has(key)) {
          bindings.set(key, initial?.items ? { key: 'wind.orderPresets.1.v1', items: [saved] } : initial);
        }
        return [bindings.get(key), update => bindings.set(key, typeof update === 'function' ? update(bindings.get(key)) : update)];
      },
    },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': { FlatList, View: 'View', StyleSheet: { hairlineWidth: 1 } },
    'expo-router': { router: { navigate: path => calls.push(path) } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    '../../model': model,
    '../../personal-services': personal,
    '../../parts': { MoreOrders: 'MoreOrders', OrderRow: 'OrderRow', useOrders: () => context },
    '../../session': { useSession: () => ({ me: { user: { id: 1 }, capabilities: { enabledServices: ['ride', 'parcel', 'shop'] } } }) },
    '../../theme': { radius: {}, space: {} },
    '../../theme-context': { useTheme: () => ({ palette: {} }) },
    '../../storage': { storage: { set() { throw new Error('Changing a filter must not write saved searches'); } } },
    '../../ui': Object.fromEntries([
      ...['Button', 'Choices', 'ErrorText', 'Field', 'FilterChips', 'Header', 'Loading', 'Press', 'Row', 'Screen', 'Txt'].map(key => [key, key]),
      ['screenContentStyle', {}],
      ['screenScrollStyle', {}],
      ['usePullRefresh', onRefresh => ({ type: 'RefreshControl', props: { refreshing: false, onRefresh } })],
      ['useCopy', () => ({ c, rtl: lang === 'ar', err: String })],
    ]),
    '../../wind-kit': { SkeletonList: 'SkeletonList' },
  };
  function require(name) {
    if (!Object.hasOwn(mock, name)) throw new Error('Unexpected Orders module: ' + name);
    return mock[name];
  }
  runInNewContext(outputText, { require, exports: exported });
  const render = () => { slot = 0; return exported.default(); };
  return { c, calls, context, more, saved, searchInput, render };
}
const copyOf = (view, variant) => nodes(view, 'Txt').find(node => node.props.variant === variant)?.props.children;
const countsOf = view => copyOf(view, 'caption');
const rowsOf = view => nodes(view, 'OrderRow').map(node => node.props.order.id);
const field = view => nodes(view, 'Field')[0].props;
const tabs = view => nodes(view, 'Choices')[0].props;
const filters = view => nodes(view, 'FilterChips')[0].props;

for (const lang of ['en', 'ar']) {
  const { c, calls, context, more, saved, searchInput, render } = ordersScreen(lang);
  let view = render();
  assert.deepEqual(rowsOf(view), [1, 2, 3, 4, 5, 6], 'mixed Current still shows six orders');
  assert.equal(countsOf(view), [c.parcel, c.personalCurrent + ': 2', c.in_transit + ': 1'].join(' · '));
  assert.equal(view.props.footer, undefined);
  assert.equal(liveRegions(view).length, 1, 'the empty-state live region is already mounted before an empty result');
  filters(view).onChange('shop');
  view = render();
  assert.deepEqual(rowsOf(view), [2, 3, 4]);
  assert.equal(countsOf(view), undefined, 'Shop never gets parcel counts from another tab');
  filters(view).onChange('all');
  field(view).onChangeText(model.orderCode(6));
  view = render();
  assert.deepEqual(rowsOf(view), [6]);
  assert.equal(countsOf(view), [c.parcel, c.personalCurrent + ': 1', c.in_transit + ': 1'].join(' · '));

  field(view).onChangeText('xxxxx');
  view = render();
  assert.equal(copyOf(view, 'h2'), c.noOrdersFilter);
  const emptyLiveRegions = liveRegions(view);
  assert.equal(emptyLiveRegions.length, 1, 'the empty state has one always-mounted polite region');
  assert.equal(contains(emptyLiveRegions[0], 'Txt'), true, 'the empty-state message stays inside the polite region');
  assert.equal(contains(emptyLiveRegions[0], 'ErrorText'), false, 'the error alert is not nested in the empty-state live region');
  assert.equal(view.props.footer.props.title, c.seeAll, 'filtered empty offers a local reset rather than Home');
  assert.equal(field(view).inputRef.current, searchInput);
  view.props.footer.props.onPress();
  view = render();
  assert.deepEqual(calls, ['focus:search']);
  assert.equal(field(view).value, '');
  assert.equal(filters(view).value, 'all');
  assert.equal(nodes(view, 'Press').some(node => node.props.accessibilityLabel === saved), true, 'reset keeps saved searches');
  assert.deepEqual(rowsOf(view), [1, 2, 3, 4, 5, 6]);

  tabs(view).onChange('past');
  view = render();
  assert.deepEqual(rowsOf(view), [7, 8]);
  assert.equal(countsOf(view), undefined, 'partial Past never totals returned parcels from just the loaded pages');
  filters(view).onChange('shop');
  view = render();
  assert.equal(copyOf(view, 'h2'), undefined, 'no local matches are not a claim about older pages');
  assert.equal(nodes(view, 'MoreOrders')[0].props.more, more, 'Show older remains the next step');
  assert.equal(view.props.footer.props.title, c.seeAll, 'clear filters also stays available');
  assert.equal(view.props.footer.props.variant, 'ghost', 'clearing filters does not outrank Show older');

  context.more = null;
  view = render();
  assert.equal(copyOf(view, 'h2'), c.noOrdersFilter, 'exhausted filtered Past can say there are no matches');
  view.props.footer.props.onPress();
  view = render();
  assert.equal(tabs(view).value, 'past', 'reset keeps the selected period');
  assert.deepEqual(rowsOf(view), [7, 8]);
  assert.equal(countsOf(view), [c.parcel, c.returned + ': 1'].join(' · '));

  context.data = [];
  view = render();
  assert.equal(copyOf(view, 'h2'), c.personalNoPast, 'known unfiltered Past can say there are no past orders');
  assert.equal(view.props.footer, undefined);
  tabs(view).onChange('current');
  view = render();
  assert.equal(copyOf(view, 'h2'), c.personalNoCurrent);
  assert.equal(view.props.footer.props.title, c.home, 'known unfiltered current empty keeps Home');
  view.props.footer.props.onPress();
  assert.deepEqual(calls, ['focus:search', 'focus:search', '/']);
  context.error = new Error('offline');
  view = render();
  assert.equal(copyOf(view, 'h2'), undefined, 'failed refresh is not a confirmed empty list');
  assert.equal(view.props.footer, undefined);
  assert.equal(nodes(view, 'Loading')[0].props.onRetry, context.reload);
  const errorLiveRegions = liveRegions(view);
  assert.equal(nodes(view, 'ErrorText').length, 1, 'the error is still shown through ErrorText');
  assert.equal(errorLiveRegions.length, 1, 'the empty-state live region remains mounted during an error');
  assert.equal(contains(errorLiveRegions[0], 'ErrorText'), false, 'ErrorText announces once and stays outside the polite region');
  context.data = context.error = undefined;
  assert.equal(nodes(render(), 'SkeletonList').length, 1, 'initial loading is not an empty state');
}
console.log('Personal Orders: scoped counts, local reset/focus wiring, and known empty/loading states (EN/AR)');
