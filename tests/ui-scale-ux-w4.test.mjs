// Regression checks for W4-T2: FlatList virtualization on unbounded list screens,
// Screen scroll={false} + V1 web overflow contract, useSecondTick consolidation,
// and Wind 4 token/200%-text polish.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// 1. Screen contract in src/ui.tsx: optional scroll (default true), V1 web overflow, shared list helpers.
{
  const ui = read('src/ui.tsx');
  assert.match(ui, /export const screenContentStyle:\s*ViewStyle\s*=/, 'ui.tsx exports screenContentStyle');
  assert.match(
    ui,
    /export const screenScrollStyle:\s*ViewStyle\s*=\s*\{\s*flex:\s*1,\s*overflow:\s*Platform\.OS === 'web' \? 'scroll' : 'hidden'\s*\}/,
    'ui.tsx preserves V1 web scroll overflow in shared screenScrollStyle',
  );
  assert.match(ui, /export function usePullRefresh\(/, 'ui.tsx exports usePullRefresh helper');
  assert.match(ui, /export function Screen\(\{[^}]*scroll = true/, 'Screen defaults scroll to true');
  assert.match(
    ui,
    /<KeyboardAvoidingView style=\{\{ flex: 1, overflow: Platform\.OS === 'web' \? 'visible' : 'hidden' \}\}/,
    'Screen keeps V1 web visible overflow on KeyboardAvoidingView',
  );
  assert.match(
    ui,
    /\{scroll\s*\?\s*<ScrollView ref=\{scrollRef\} style=\{screenScrollStyle\}[\s\S]*?:\s*<View style=\{\{ flex: 1 \}\}>\{children\}<\/View>\}/,
    'Screen renders a plain flex View instead of ScrollView when scroll={false}',
  );
}

// 2. All 6 unbounded list screens use Screen scroll={false} + FlatList with required tuning & keys.
const migrated = [
  ['src/app/(customer)/orders.tsx', 1],
  ['src/app/shop/index.tsx', 1, 5, 6], // tall cards with a picture: five fill a phone, and twelve would load seven unseen covers
  ['src/app/roads.tsx', 1],
  ['src/app/admin/users.tsx', 1],
  ['src/app/admin/orders.tsx', 3], // orders, Incidents, Disputes
  ['src/app/admin/cash.tsx', 1],
];

for (const [file, minLists, first = 12, batch = 10] of migrated) {
  const src = read(file);
  assert.match(src, /<Screen scroll=\{false\}/, `${file} disables outer ScrollView`);
  assert.doesNotMatch(src, /<Screen\s+onRefresh=/, `${file} delegates pull-to-refresh to FlatList`);
  assert.match(src, /import \{[^}]*\bFlatList\b[^}]*\} from 'react-native';/, `${file} imports FlatList`);
  const listCount = src.match(/<FlatList(?=\s)/g)?.length ?? 0;
  assert.equal(listCount, minLists, `${file} renders ${minLists} FlatList(s), found ${listCount}`);
  assert.equal(src.match(/\bkeyExtractor=/g)?.length ?? 0, listCount, `${file} sets keyExtractor on every FlatList`);
  assert.equal(src.match(/\bListHeaderComponent=/g)?.length ?? 0, listCount, `${file} sets ListHeaderComponent on every FlatList`);
  assert.equal(src.match(/\bListEmptyComponent=/g)?.length ?? 0, listCount, `${file} sets ListEmptyComponent on every FlatList`);
  assert.equal(src.match(/\brefreshControl=\{refreshControl\}/g)?.length ?? 0, listCount, `${file} wires RefreshControl on every FlatList`);
  assert.equal(src.match(/\bstyle=\{screenScrollStyle\}/g)?.length ?? 0, listCount, `${file} uses shared V1 screenScrollStyle on every FlatList`);
  assert.equal(src.match(/\bcontentContainerStyle=\{screenContentStyle\}/g)?.length ?? 0, listCount, `${file} uses shared screenContentStyle on every FlatList`);
  assert.equal(src.split(`initialNumToRender={${first}}`).length - 1, listCount, `${file} sets initialNumToRender={${first}}`);
  assert.equal(src.split(`maxToRenderPerBatch={${batch}}`).length - 1, listCount, `${file} sets maxToRenderPerBatch={${batch}}`);
  assert.equal(src.match(/\bwindowSize=\{7\}/g)?.length ?? 0, listCount, `${file} sets windowSize={7}`);
  assert.equal(src.match(/\bkeyboardShouldPersistTaps="handled"/g)?.length ?? 0, listCount, `${file} keeps keyboardShouldPersistTaps="handled"`);
  assert.equal(src.match(/\bshowsVerticalScrollIndicator=\{false\}/g)?.length ?? 0, listCount, `${file} hides vertical scrollbar`);
  assert.doesNotMatch(src, /List(?:Header|Empty|Footer)Component=\{\s*\(\)\s*=>/, `${file} passes elements instead of inline arrow components to FlatList slots`);
  assert.doesNotMatch(src, /\.scrollTo\(\{\s*y:\s*0\s*\}\)/, `${file} uses scrollToOffset instead of ScrollView.scrollTo`);
  const expectedScrollJumps = file === 'src/app/admin/orders.tsx' ? 2
    : ['src/app/roads.tsx', 'src/app/admin/users.tsx', 'src/app/admin/cash.tsx'].includes(file) ? 1 : 0;
  assert.equal(
    src.match(/scrollToOffset\(\{\s*offset:\s*0,\s*animated:\s*false\s*\}\)/g)?.length ?? 0,
    expectedScrollJumps,
    `${file} explicitly uses animated: false on all ${expectedScrollJumps} error scrollToOffset call(s)`,
  );
  assert.equal(
    src.match(/scrollToOffset\(/g)?.length ?? 0,
    expectedScrollJumps,
    `${file} has no unguarded scrollToOffset calls`,
  );
}

// Orders screen keeps its always-mounted polite empty-state region and MoreOrders footer.
{
  const orders = read('src/app/(customer)/orders.tsx');
  assert.match(orders, /ListFooterComponent=\{visible && period === 'past' \? <MoreOrders more=\{more\} \/> : null\}/);
  assert.match(orders, /<View accessibilityLiveRegion="polite" aria-live="polite">/);
}

// Admin orders keeps MoreOrders in ListFooterComponent on the orders tab.
{
  const adminOrders = read('src/app/admin/orders.tsx');
  assert.match(adminOrders, /ListFooterComponent=\{data\?\.length \? <MoreOrders more=\{more\} \/> : null\}/);
}

// Roads keeps admin add-road form in ListFooterComponent and PinSheet outside FlatList.
{
  const roads = read('src/app/roads.tsx');
  assert.match(roads, /ListFooterComponent=\{adminFooter\}/);
  assert.ok(roads.indexOf('<PinSheet') > roads.indexOf('ListFooterComponent={adminFooter}'), 'PinSheet stays outside FlatList');
}

// 3. Consolidated 1-second timers use src/use-second-tick.ts.
for (const file of [
  'src/app/auth.tsx',
  'src/phone-card.tsx',
  'src/phone-recovery.tsx',
  'src/app/order/[id].tsx',
]) {
  const src = read(file);
  assert.match(src, /import \{ useSecondTick \} from '[^']*use-second-tick';/, `${file} imports useSecondTick`);
  assert.match(src, /\buseSecondTick\(/, `${file} calls useSecondTick`);
  assert.doesNotMatch(src, /setInterval\([^\n]*\b1_?000\b/, `${file} does not hand-roll a 1s setInterval`);
}

// book.tsx has only 15s and 60s timers (no 1s polling interval).
assert.doesNotMatch(read('src/app/book.tsx'), /setInterval\([^\n]*\b1_?000\b/, 'book.tsx has no 1s setInterval');

// Behavioral check: useSecondTick aligns immediately on activation, ticks while active, and tears down cleanly.
{
  const source = ts.transpileModule(read('src/use-second-tick.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const slots = [];
  const intervals = new Map();
  let cursor = 0, now = 5_000, nextId = 1, cleanup = null, pending = null;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useLayoutEffect(fn, deps) {
      const i = cursor++, prev = slots[i];
      if (!prev || deps.some((dep, idx) => !Object.is(dep, prev[idx]))) { slots[i] = deps; pending = fn; }
    },
  };
  const sandbox = {
    module: { exports: {} },
    require: name => { assert.equal(name, 'react'); return react; },
    Date: { now: () => now },
    setInterval: (fn, ms) => { assert.equal(ms, 1000); const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval: id => intervals.delete(id),
  };
  sandbox.exports = sandbox.module.exports;
  runInNewContext(source, sandbox);
  const { useSecondTick } = sandbox.module.exports;
  const render = (active, until) => {
    cursor = 0;
    const result = useSecondTick(active, until);
    if (pending) { cleanup?.(); cleanup = pending() ?? null; pending = null; }
    return result;
  };
  assert.deepEqual({ ...render(false) }, { now: 5_000, current: false });
  assert.equal(intervals.size, 0, 'inactive hook creates no interval');
  now = 12_000;
  assert.equal(render(true).current, false, 'pre-layout-effect render marks stale clock non-current');
  assert.equal(intervals.size, 1, 'active hook registers one 1s interval');
  assert.deepEqual({ ...render(true) }, { now: 12_000, current: true }, 'layout effect aligns wall-clock time before paint');
  now = 13_000;
  for (const fn of [...intervals.values()]) fn();
  assert.deepEqual({ ...render(true) }, { now: 13_000, current: true }, 'interval tick advances now');
  assert.equal(render(false).current, false, 'deactivating marks clock non-current');
  assert.equal(intervals.size, 0, 'deactivating clears interval');
  // Deadline-aware stopping: creates no interval if already expired, and clears its interval once until is reached.
  now = 20_000;
  render(true, 19_000);
  assert.equal(intervals.size, 0, 'already-expired deadline creates no interval');
  assert.deepEqual({ ...render(true, 19_000) }, { now: 20_000, current: true }, 'already-expired deadline still aligns current clock');
  render(true, 22_000);
  assert.equal(intervals.size, 1, 'future deadline registers one 1s interval');
  now = 21_000;
  for (const fn of [...intervals.values()]) fn();
  assert.equal(intervals.size, 1, 'interval keeps ticking before deadline');
  now = 22_000;
  for (const fn of [...intervals.values()]) fn();
  assert.equal(intervals.size, 0, 'interval clears itself at deadline expiry');
  // Reactivating with a new future deadline restarts the interval cleanly.
  render(true, 25_000);
  assert.equal(intervals.size, 1, 'new future deadline restarts ticking');
  // Boundary case: a clock read strictly before `until` registers an interval from that same timestamp (no straddle race).
  let boundaryReads = 0;
  sandbox.Date.now = () => (boundaryReads++ === 0 ? 29_999 : 30_000);
  render(true, 30_000);
  assert.equal(boundaryReads, 1, 'initial activation reads Date.now() once so rendered clock and interval guard cannot straddle expiry');
  assert.equal(intervals.size, 1, 'boundary render strictly before until schedules interval so countdown can finish');
  sandbox.Date.now = () => now;
  cleanup?.();
  assert.equal(intervals.size, 0, 'unmounting clears interval');
}

// 4. Token & 200%-text polish checks.
{
  const signup = read('src/captain-signup-views.tsx');
  assert.doesNotMatch(signup, /gap:\s*10\b|gap=\{8\}|gap=\{12\}|width:\s*44\b|marginTop:\s*8\b|paddingHorizontal:\s*4\b/, 'captain-signup-views.tsx uses theme tokens');

  const adminIndex = read('src/app/admin/index.tsx');
  assert.doesNotMatch(adminIndex, /marginTop:\s*16\b|minWidth:\s*44\b/, 'admin/index.tsx uses space/sizes tokens');

  const receipt = read('src/app/receipt/[id].tsx');
  assert.match(receipt, /gap=\{stacked \? space\[1\] : space\[2\]\}/, 'receipt/[id].tsx uses space tokens for stacked rows');

  const book = read('src/app/book.tsx');
  assert.match(book, /<ScrollView style=\{\{ flex: 1, height: Math\.round\(PIN_ADDRESS \* pinScale\) \}\}/, 'book.tsx preserves MAP.md fixed scroll height');
  assert.match(book, /style=\{\[styles\.pinAddress, \{ minHeight: Math\.round\(PIN_ADDRESS \* pinScale\) \}\]\}/, 'book.tsx keeps minHeight on pinAddress inner view');
}

console.log('ui-scale-ux-w4 ok');
