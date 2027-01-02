import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as merchantOrders from '../src/merchant-orders.ts';
import * as merchantOrderState from '../src/merchant-order-state.ts';

// Execute the actual merchant offline module; only the asynchronous protected-store adapter,
// session revision and clocks are deterministic fakes. No encryption/provider/native/host calls.
const compiled = ts.transpileModule(readFileSync(new URL('../src/merchant-offline.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const plain = value => JSON.parse(JSON.stringify(value));
const row = (id, state='preparing', extras={}) => ({ id, status:'requested', service:'shop', shop:{ state, goodsAgorot:1200, lines:[{removed:false},{removed:true},{removed:false,substituteFor:1}], pickupCode:'0123', ...extras } });
function harness({ blockingWrite=false, blockingRead=false }={}) {
  let now = 1_000_000, revision = 1, maxAge = 60_000, signingOut = false, reads = 0;
  let saved = null, readSnapshot = null, runtimeExpiresAt = Infinity, fallbackMaxAge = 60_000;
  const writes = [], warnings = [], writeGate = deferred(), readGate = deferred();
  const runtimeListeners = new Set(), sessionListeners = new Set(), resumes = new Set(), timers = new Map();
  let serial = 0;
  const schedule = (fn, ms) => { const key = ++serial; timers.set(key, { fn, at: now + ms }); return key; };
  const cancel = key => timers.delete(key);
  const runTimers = () => {
    let fired = 0;
    for (const [key, timer] of [...timers]) if (timer.at <= now) { timers.delete(key); timer.fn(); fired++; }
    return fired;
  };
  const apiClient = {
    apiSessionRevision: () => revision, apiSessionSigningOut: () => signingOut, serverOffset: () => 0,
    subscribeApiSessionRevision: listener => { sessionListeners.add(listener); return () => sessionListeners.delete(listener); },
  };
  const runtime = { effectiveRuntime: () => now < runtimeExpiresAt
    ? { values: { offlineMaxAgeMs: maxAge }, expiresAt: runtimeExpiresAt }
    : { values: { offlineMaxAgeMs: fallbackMaxAge }, expiresAt: now },
    subscribeRuntime: listener => { runtimeListeners.add(listener); return () => runtimeListeners.delete(listener); } };
  const appState = { addEventListener(kind, listener) {
    assert.equal(kind, 'change'); resumes.add(listener); return { remove: () => resumes.delete(listener) };
  } };
  const storage = {
    async write(slot, snapshot, ttl) {
      assert.equal(slot, 'merchant-orders');
      const value = plain(snapshot);
      writes.push({ value, ttl, invokedAt: now });
      if (blockingWrite && writes.length === 1) await writeGate.promise;
      saved = value;
    },
    async read(slot) {
      assert.equal(slot, 'merchant-orders'); reads++;
      if (blockingRead) return readGate.promise;
      return readSnapshot ?? saved;
    },
  };
  const exports = {};
  runInNewContext(compiled, { exports, require: name => ({
    './api-client': apiClient,
    './merchant-orders.ts': merchantOrders,
    './recovery-storage': { recoveryStorage: storage },
    './runtime-config': runtime,
  })[name], Date: { now: () => now }, setTimeout: schedule, clearTimeout: cancel, console: {warn: value => warnings.push(value)} });
  return { api: exports, apiClient, appState, writes, warnings, writeGate, readGate, get saved(){return saved},
    get now(){return now}, set now(n){now=n},
    set revision(n){revision=n; for (const fn of sessionListeners) fn();},
    set maxAge(n){maxAge=n; for (const fn of runtimeListeners) fn();},
    runtimeUntil(at, fallback){runtimeExpiresAt=at;fallbackMaxAge=fallback;},
    get signingOut(){return signingOut}, set signingOut(v){signingOut=v; for (const fn of sessionListeners) fn();},
    get reads(){return reads}, get timerCount(){return timers.size}, get resumeCount(){return resumes.size},
    get deadlines(){return [...timers.values()].map(timer => timer.at)}, runTimers,
    resume(){for (const fn of [...resumes]) fn('active');},
    clear(){saved=null;readSnapshot=null;},
    set readSnapshot(v){readSnapshot=v} };
}
test('delayed queued merchant snapshot keeps observation time and only remaining permitted lifetime', async () => {
  const h = harness({ blockingWrite: true });
  const t0=h.now, first=h.api.cacheMerchantOrders(5,12,[row(1)]);
  await tick();assert.equal(h.writes.length,1);
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2,'ready')]);
  h.now=t0+10_000;h.writeGate.resolve();
  await Promise.all([first,second]);
  assert.equal(h.writes.length,2);
  assert.equal(h.writes[1].value.savedAt,t0+1_000);
  assert.equal(h.writes[1].ttl,51_000);
  assert.deepEqual(h.saved.orders,[{id:2,bucket:'ready',lines:2,goodsAgorot:1200,pickupCode:'0123'}]);
  h.now=t0+61_000;assert.equal(await h.api.savedMerchantOrders(5,12),null);
});
test('queued snapshot that expires while older storage blocks is not persisted anew', async () => {
  const h=harness({blockingWrite:true});const t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2,'ready')]);
  h.now=t0+61_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes.length,1,'the expired observation must not overwrite storage as fresh');
  assert.equal(await h.api.savedMerchantOrders(5,12),null);
});
test('offline read completing at the freshness deadline never returns an expired copy',async()=>{
  const h=harness({blockingRead:true}),t0=h.now;
  const snapshot=merchantOrders.merchantSnapshot(5,12,[row(3,'ready')],t0);
  h.now=t0+59_999;const pending=h.api.savedMerchantOrders(5,12);await tick();
  h.now=t0+60_000;h.readGate.resolve(snapshot);
  assert.equal(await pending,null);
});
test('runtime duration increase while queued does not extend its captured lifetime',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2)]);
  h.now=t0+5_000;h.maxAge=120_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes[1].value.savedAt,t0+1_000);
  assert.equal(h.writes[1].ttl,56_000);
});
test('normal serial snapshot saves only active nonremoved lines and ready code; a superseded revision does not enqueue another write',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1,'preparing'),row(2,'ready'),{...row(3),status:'completed'}]);await tick();
  h.now=t0+1000;const second=h.api.cacheMerchantOrders(5,12,[row(4)]);
  h.revision=2;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes.length,1);
  assert.deepEqual(h.saved.orders,[{id:1,bucket:'preparing',lines:2,goodsAgorot:1200,pickupCode:null},{id:2,bucket:'ready',lines:2,goodsAgorot:1200,pickupCode:'0123'}]);
  assert.equal(h.warnings.length,0);
});
test('a lower captured runtime lifetime survives inner adapter delays and subsequent runtime extension',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const write=h.api.cacheMerchantOrders(5,12,[row(8,'ready')]);await tick();
  h.now=t0+30_000;h.writeGate.resolve();await write;
  h.maxAge=120_000;
  h.now=t0+59_999;const recovered=await h.api.savedMerchantOrders(5,12);
  assert.equal(recovered.orders[0].id,8);
  h.now=t0+60_000;
  assert.equal(await h.api.savedMerchantOrders(5,12),null,'the underlying adapter can still hold a delayed envelope, but its observation lifetime must not increase');
});
test('legacy snapshots still read, optional captured deadline is bounded and expires half-open',()=>{
  const savedAt=1_000_000;
  const old=merchantOrders.merchantSnapshot(5,12,[row(1,'ready')],savedAt);
  assert.deepEqual(merchantOrders.readMerchantSnapshot(old,savedAt+1000,60_000,5,12),old);
  const newCopy={...old,expiresAt:savedAt+20_000};
  assert.deepEqual(merchantOrders.readMerchantSnapshot(newCopy,savedAt+19_999,60_000,5,12),newCopy);
  assert.equal(merchantOrders.readMerchantSnapshot(newCopy,savedAt+20_000,60_000,5,12),null);
  for(const expiresAt of [savedAt, savedAt-1, Infinity, '1020000', savedAt+24*60*60_000+1])
    assert.equal(merchantOrders.readMerchantSnapshot({...old,expiresAt},savedAt+1,60_000,5,12),null);
});
test('queued cache freezes the observed row values before an ordinary caller updates its in-memory draft',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const orders=[row(2,'preparing')];const second=h.api.cacheMerchantOrders(5,12,orders);
  orders[0].shop.state='ready';orders[0].shop.goodsAgorot=999;orders[0].shop.lines[0].removed=true;
  h.now=t0+2_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.deepEqual(h.saved.orders,[{id:2,bucket:'preparing',lines:2,goodsAgorot:1200,pickupCode:null}]);
});

// Render the actual MerchantHome and exercise the existing offline read path. The host is deterministic: fake React
// state/effect lifecycle and AppState, a fictional shop/session and a protected-store fake, never a device or network.
const screenCompiled = ts.transpileModule(readFileSync(new URL('../src/app/merchant/index.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function merchantScreen(h, language = 'en') {
  const slots = [], effects = []; let cursor = 0;
  const actor = { user: { id: 5 }, accountProfile: { mode: 'shop' } };
  let me = actor;
  const merchant = { id: 12, status: 'active', name: 'Fictional shop', pausedNew: false };
  const inbox = { error: 'network', reload() {} }, mine = { data: { merchant }, reload() {} };
  function effect(fn, deps) {
    const i = cursor++, before = slots[i];
    if (!before || deps.some((value, j) => !Object.is(value, before.deps[j]))) {
      const entry = { deps }; slots[i] = entry;
      effects.push(() => { before?.cleanup?.(); entry.cleanup = fn(); });
    }
  }
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect: effect, useLayoutEffect: effect,
    useSyncExternalStore(subscribe, getSnapshot) {
      effect(() => subscribe(() => undefined), [subscribe]);
      return getSnapshot();
    },
  };
  const jsx = (type, props) => ({ type, props });
  const components = Object.fromEntries(['Badge', 'Button', 'Choices', 'Empty', 'ErrorText', 'Field', 'Header', 'ListRow',
    'Loading', 'Press', 'Row', 'Screen', 'Txt'].map(name => [name, name]));
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-router': { router: { push() {} } }, 'react-native': { View: 'View', AppState: h.appState },
    '../../api': { api() { throw new Error('no network in fixture'); }, useApi: path => path === '/merchant' ? mine : inbox },
    '../../api-client': h.apiClient, '../../api-clock': { serverNow: () => h.now },
    '../../merchant-offline': h.api, '../../merchant-orders': merchantOrders, '../../merchant-order-state': merchantOrderState, '../../merchant-input': {},
    '../../merchant-settings': { merchantStatus: () => 'fixture', useMerchantStatement: () => ({ reload() {} }) },
    '../../profile-switch': { ProfileButton: 'ProfileButton' },
    '../../model': { isOpen: () => false, isolate: x => x, ltr: x => x, serviceCities: [] },
    '../../shop-kinds': {}, '../../shop-pictures': {}, '../../local-alert': { useNewIds() {} },
    '../../native-push': { registerNativePush() {} }, '../../pin-sheet': {},
    '../../session': { useSession: () => ({ me, signingOut: h.signingOut }) },
    '../../use-once': {}, '../../shop-ui': { shopAcceptDeadline: () => null, shopAcceptable: () => false },
    '../../ui': { ...components, fill: x => x, useCopy: () => ({ c: new Proxy({}, { get: (_o, key) => String(key) }),
      err: x => x, language, money: x => String(x) }) },
    '../../theme': { radius: {}, space: [0, 4, 8, 12, 16, 20] }, '../../light-filter': {}, '../../order-plates': { Plate: 'Plate', PlateRow: 'PlateRow' },
    '../../theme-context': { useTheme: () => ({ palette: {} }) }, '../../wind-kit': {},
  };
  const exports = {};
  runInNewContext(screenCompiled, { exports, require: name => modules[name],
    setTimeout() { throw new Error('unexpected live-order timer'); }, clearTimeout() {} }, { filename: 'merchant/index.tsx' });
  function findSaved(tree) {
    if (!tree || typeof tree !== 'object') return undefined;
    if (Array.isArray(tree)) return tree.map(findSaved).find(Boolean);
    if (tree.type?.name === 'SavedOrders') return tree.props.rows;
    return findSaved(tree.props?.children);
  }
  function render() {
    cursor = 0;
    const tree = exports.default();
    for (const run of effects.splice(0)) run();
    return findSaved(tree)?.map(row => row.id) ?? null;
  }
  async function settle() { for (let i = 0; i < 4; i++) { await tick(); render(); } return render(); }
  return { render, settle, changeActor() { me = { ...actor, user: { id: 6 } }; }, changeShop() { merchant.id = 13; }, signOut() { me = null; }, signIn() { me = actor; },
    unmount() { for (const slot of slots) slot?.cleanup?.(); } };
}
async function openOffline(language = 'en') {
  const h = harness(), start = h.now;
  await h.api.cacheMerchantOrders(5, 12, [row(7, 'ready', { pickupCode: '0000' })]);
  const screen = merchantScreen(h, language); screen.render();
  assert.deepEqual(plain(await screen.settle()), [7]);
  return { h, screen, start };
}
for (const language of ['en', 'ar']) {
  test(`${language}: an identity change hides saved orders on the very first render`, async () => {
    for (const change of ['changeActor', 'changeShop', 'revision']) {
      const { h, screen } = await openOffline(language);
      assert.deepEqual(plain(screen.render()), [7]);
      if (change === 'revision') h.revision = 2;
      else screen[change]();
      assert.equal(screen.render(), null, change);
      screen.unmount();
    }
  });
  test(`${language}: open offline merchant snapshot disappears at its exact lifetime without another read`, async () => {
    const { h, screen, start } = await openOffline(language);
    const reads = h.reads, timers = h.timerCount;
    h.now = start + 59_999; h.runTimers(); const before = plain(screen.render());
    h.now = start + 60_000; const fired = h.runTimers();
    const expired = plain(screen.render());
    screen.unmount();
    assert.deepEqual(before, [7]);
    assert.equal(expired, null, 'already-loaded snapshot expires while the screen stays open');
    assert.equal(timers, 1, 'one bounded timer, not a periodic read loop');
    assert.equal(fired, 1);
    assert.equal(h.timerCount, 0);
    assert.equal(h.resumeCount, 0);
    assert.equal(h.reads, reads);
  });
  test(`${language}: foreground resume retires an expired merchant snapshot even when background timers did not run`, async () => {
    const { h, screen, start } = await openOffline(language);
    const reads = h.reads, subscribed = h.resumeCount;
    h.now = start + 61_000; h.resume();
    const timerAfterResume = h.timerCount;
    const expired = plain(screen.render());
    screen.unmount();
    assert.equal(expired, null);
    assert.equal(subscribed, 1);
    assert.equal(timerAfterResume, 0, 'resume cancelled the paused timer before the next render');
    assert.equal(h.timerCount, 0);
    assert.equal(h.resumeCount, 0);
    assert.equal(h.reads, reads);
  });
}
test('legacy displayed snapshot cannot renew when runtime duration increases; a smaller observed duration re-arms one timer', async () => {
  const h = harness(), start = h.now;
  h.maxAge = 120_000;
  h.readSnapshot = merchantOrders.merchantSnapshot(5, 12, [row(8)], start);
  const screen = merchantScreen(h);
  screen.render(); assert.deepEqual(plain(await screen.settle()), [8]);
  h.now = start + 20_000; h.maxAge = 60_000;
  const shortened = [...h.deadlines];
  h.maxAge = 120_000; const extended = [...h.deadlines];
  h.now = start + 60_000; h.runTimers();
  const expired = plain(screen.render()); screen.unmount();
  assert.equal(expired, null);
  assert.deepEqual(shortened, [start + 60_000]);
  assert.deepEqual(extended, shortened);
  assert.equal(h.timerCount, 0);
});
test('ordinary merchant logout hides loaded display, cancels expiry watcher and same-shop sign-in with cleared cache stays empty', async () => {
  const { h, screen } = await openOffline();
  h.signingOut = true; h.revision = 2;
  const signingOut = plain(screen.render());
  h.clear(); screen.signOut(); screen.render();
  h.signingOut = false; h.revision = 3;
  screen.signIn();
  const beforeRead = plain(screen.render()), afterRead = plain(await screen.settle());
  screen.unmount();
  assert.equal(signingOut, null, 'successful ordinary logout begins by retiring the outgoing display');
  assert.equal(beforeRead, null, 'same-shop re-entry cannot flash prior loaded rows');
  assert.equal(afterRead, null);
  assert.equal(h.timerCount, 0);
  assert.equal(h.resumeCount, 0);
});

test('ordinary sign-out marker stops new saved reads/writes and discards a read that started before it', async () => {
  const h = harness({ blockingRead: true });
  const saved = merchantOrders.merchantSnapshot(5, 12, [row(9)], h.now);
  const pending = h.api.savedMerchantOrders(5, 12); await tick();
  assert.equal(h.reads, 1);
  h.signingOut = true;
  const newRead = h.api.savedMerchantOrders(5, 12);
  await h.api.cacheMerchantOrders(5, 12, [row(10)]);
  h.clear(); h.readGate.resolve(saved);
  assert.equal(await pending, null);
  assert.equal(await newRead, null);
  assert.equal(h.reads, 1);
  assert.equal(h.writes.length, 0);
});
test('leaving a fresh offline merchant screen removes its single pending timer and resume subscription', async () => {
  const { h, screen, start } = await openOffline();
  const timers = h.timerCount, subscriptions = h.resumeCount, reads = h.reads;
  screen.unmount();
  h.now = start + 61_000; const fired = h.runTimers(); h.resume();
  assert.equal(timers, 1);
  assert.equal(subscriptions, 1);
  assert.equal(h.timerCount, 0);
  assert.equal(h.resumeCount, 0);
  assert.equal(fired, 0);
  assert.equal(h.reads, reads);
});

test('configuration expiry without a publish event rechecks the display against the shorter default with one timer', async () => {
  const h = harness(), start = h.now;
  h.maxAge = 120_000; h.runtimeUntil(start + 20_000, 60_000);
  await h.api.cacheMerchantOrders(5, 12, [row(11)]);
  const screen = merchantScreen(h); screen.render();
  assert.deepEqual(plain(await screen.settle()), [11]);
  const reads = h.reads, first = h.deadlines;
  h.now = start + 20_000; const boundary = h.runTimers(), next = h.deadlines;
  h.now = start + 59_999; h.runTimers(); const before = plain(screen.render());
  h.now = start + 60_000; const fired = h.runTimers(), expired = plain(screen.render());
  screen.unmount();
  assert.deepEqual(first, [start + 20_000]);
  assert.equal(boundary, 1);
  assert.deepEqual(next, [start + 60_000]);
  assert.deepEqual(before, [11]);
  assert.equal(fired, 1);
  assert.equal(expired, null);
  assert.equal(h.reads, reads);
  assert.equal(h.timerCount, 0);
});
