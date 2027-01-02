import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Exercise the real hook's focus/AppState callbacks without a renderer or device.
const state = { refs: [], cursor: 0, calls: [], sets: [], summaries: [], hook: null, listener: null, focus: null, revision: 0, revListeners: new Set() };
globalThis.__apiFocusTest = state;
const modules = {
  react: `const s=globalThis.__apiFocusTest;
    export const useRef=value=>s.refs[s.cursor++]??=( {current:value} );
    export const useState=value=>[typeof value==='function'?value():value,next=>{s.sets.push(next);}];
    export const useEffect=fn=>fn(); export const useCallback=fn=>fn;`,
  'react-native': `const s=globalThis.__apiFocusTest;export const Platform={OS:'web'};
    export const Linking={getInitialURL:async()=>null,addEventListener:()=>({remove:()=>{}})};
    export const AppState={get currentState(){return s.appState??'active';},
      addEventListener:(_event,fn)=>{s.listener=fn;return {remove:()=>{s.listener=null;}};}};`,
  'expo-constants': `export default {expoConfig:{}};`,
  'expo-secure-store': `export const getItemAsync=async()=>null; export const deleteItemAsync=async()=>{};
    export const setItemAsync=async()=>{};export const AFTER_FIRST_UNLOCK=0;`,
  'expo-router': `export const useFocusEffect=fn=>{globalThis.__apiFocusTest.focus=fn;};`,
  './api-client': `const s=globalThis.__apiFocusTest;export const request=async (url,body,method,signal)=>{s.calls.push(url);
    if(s.liveRequest)return s.liveRequest(url,signal);if(s.gate)await s.gate;return new URL(url).pathname==='/api/orders'?[]:{};};
    export const errorCode=error=>error.message;export class ApiError extends Error{};
    export const apiSessionCredential=()=>null;export const apiSessionRevision=()=>s.revision;export const subscribeApiSessionRevision=fn=>{s.revListeners.add(fn);return()=>s.revListeners.delete(fn);};export const configureApi=()=>{};export const configureOwnerDeviceToken=()=>{};export const invalidateApiSessionActions=()=>{};`,
  './owner-device': `export const isOwnerControlAndroidTarget=()=>false;export const loadOrProvisionOwnerDeviceToken=async()=>{};export const provisionOwnerDeviceTokenFromUrl=async()=>{};`,
  './web-storage': `export const webGet=()=>null;export const webSet=()=>{};`,
  './offline-recovery': `export const cacheOrderSummaries=(orders,replace)=>{globalThis.__apiFocusTest.summaries.push({orders,replace});return Promise.resolve();};`,
  './storage': `export const storage={get:async()=>null,set:async()=>{}};`,
  './wire-contracts': `export const readOrder=value=>value;`,
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/src/api.ts') && specifier in modules)
      return { url: 'api-focus:' + specifier, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('api-focus:')) return { format: 'module', source: modules[url.slice(10)], shortCircuit: true };
    return next(url, context);
  },
});
const flush = () => new Promise(resolve => setImmediate(resolve));
try {
  const { api, useApi, useLiveFix } = await import('../src/api.ts');
  const render = (path, options) => { state.cursor = 0; state.hook = useApi(path, undefined, options); return state.focus(); };
  let cleanup = render('/route/google?from=one&to=two', { refetchOnFocus: false });
  await flush();
  assert.equal(state.calls.length, 1, 'a newly shown pin pair loads once');
  for (let i = 0; i < 3; i++) {
    state.listener('background'); state.listener('active'); await flush();
  }
  assert.equal(state.calls.length, 1, 'foreground bounces must not repeat a billable route during its first focus');
  cleanup();
  cleanup = render('/route/google?from=one&to=two', { refetchOnFocus: false });
  await flush();
  assert.equal(state.calls.length, 1, 'refocus of the same route must not bill again');
  cleanup();
  cleanup = render('/route/google?from=one&to=three', { refetchOnFocus: false });
  await flush();
  assert.equal(state.calls.length, 2, 'a changed pin pair still loads');
  cleanup();
  cleanup = render('/orders');
  await flush();
  state.listener('background'); state.listener('active'); await flush();
  assert.equal(state.calls.length, 4, 'ordinary endpoints still refresh when the app returns');
  cleanup();
  assert.equal(state.summaries.at(-1).replace, true, 'the complete first page replaces stale assignments');
  await api('/orders?before=200');
  assert.equal(state.summaries.at(-1).replace, false, 'history pages do not replace current work');
  await api('/orders?status=completed');
  assert.equal(state.summaries.at(-1).replace, false, 'a filtered list is not a complete active-work snapshot');
  await api('/orders?active=1');
  assert.ok(state.calls.at(-1).endsWith('/api/orders?active=1&journeyProtocol=1'), 'active poll opts into journeyProtocol cleanly');
  assert.equal(state.summaries.at(-1).replace, true, 'active-work snapshot clears obsolete assignments from offline summary');
  // Active-only polls evict obsolete open details while preserving ended order details for offline fallback.
  state.liveRequest = async url => {
    const pathname = new URL(url).pathname;
    if (pathname === '/api/orders/42') return { id: 42, status: 'completed', updatedAt: 20 };
    if (pathname === '/api/orders/11') return { id: 11, status: 'assigned', updatedAt: 20 };
    return [];
  };
  await api('/orders/42');
  await api('/orders/11');
  await api('/orders?active=1');
  state.liveRequest = async () => { throw new Error('network'); };
  const setsBeforeOffline = state.sets.length;
  cleanup = render('/orders/42'); await flush(); cleanup();
  assert.equal(state.sets.slice(setsBeforeOffline).some(entry => entry?.path === '/orders/42' && entry.value?.id === 42), true, 'ended detail survives active=1 poll');
  const setsBeforeObsolete = state.sets.length;
  cleanup = render('/orders/11'); await flush(); cleanup();
  assert.equal(state.sets.slice(setsBeforeObsolete).some(entry => entry?.path === '/orders/11' && entry.value?.id === 11), false, 'obsolete active detail is evicted by active=1 poll');
  const cached = async path => {
    state.liveRequest = async () => { throw new Error('network'); };
    state.refs = [];
    const start = state.sets.length;
    const leave = render(path);
    await flush();
    leave();
    return state.sets.slice(start).find(entry => entry?.path === path && entry.value?.id)?.value;
  };
  const path = '/orders/23';
  const assigned = { id: 23, status: 'assigned', updatedAt: 30, pickupNote: 'Gate', pickupPoint: { latitude: 1, longitude: 2 }, contact: 'private' };
  state.liveRequest = async () => assigned;
  await api(path);
  assert.equal((await cached(path)).pickupNote, 'Gate', 'a live captain can work offline');
  const blockedActive = { ...assigned, pickupNote: '', pickupPoint: null, contact: null };
  state.refs = [];
  state.liveRequest = async () => assigned;
  const leave = render(path);
  await flush();
  const beforeWithdrawal = state.sets.length;
  state.liveRequest = async url => {
    if (new URL(url).pathname === '/api/orders') return [blockedActive];
    throw new Error('network');
  };
  await api('/orders?active=1');
  await flush();
  assert.ok(state.sets.slice(beforeWithdrawal).includes(undefined), 'an earlier mounted session discards the old detail');
  leave();
  assert.equal((await cached(path)).pickupPoint, null, 'active-only refresh can withdraw the same assignment’s stops');
  state.liveRequest = async () => assigned;
  await api(path);
  const oldReply = Promise.withResolvers();
  state.liveRequest = () => oldReply.promise;
  const delayed = api(path);
  const cancelled = { id: 23, status: 'cancelled', updatedAt: 30, pickupNote: '', pickupPoint: null, contact: null };
  state.liveRequest = async () => [cancelled];
  await api('/orders');
  oldReply.resolve(assigned);
  await delayed;
  assert.equal((await cached(path)).status, 'cancelled', 'a delayed detail cannot restore withdrawn stops at the same timestamp');
  const completed = { ...cancelled, status: 'completed', contact: 'lost-item' };
  state.liveRequest = async () => completed;
  assert.equal((await api(path)).contact, 'lost-item');
  assert.equal((await cached(path)).contact, null, 'contact after completion requires an online check');
  state.hook.setData({ ...completed, pairBlocked: true, contact: null });
  assert.equal((await cached(path)).pairBlocked, true, 'block acknowledgement replaces the cached order');
  state.liveRequest = async () => ({ ...completed, pairBlocked: false, contact: null });
  assert.equal((await api(path)).contact, null, 'refetch after expiry stays redacted');
  state.hook.invalidateOrder();
  assert.equal(await cached(path), undefined, 'a revoked assignment has no fallback');
  // Concurrent unrelated completed order detail must not suppress active-list eviction for released order B.
  const orderA = { id: 501, status: 'completed', updatedAt: 40, contact: 'lost-item' };
  const orderB = { id: 502, status: 'assigned', updatedAt: 40, pickupNote: 'Door', pickupPoint: { latitude: 3, longitude: 4 }, contact: 'secret' };
  state.liveRequest = async () => orderB;
  await api('/orders/502');
  state.refs = [];
  const leaveB = render('/orders/502');
  await flush();
  const activeListReply = Promise.withResolvers();
  const detailAReply = Promise.withResolvers();
  state.liveRequest = url => {
    const pathname = new URL(url).pathname;
    if (pathname === '/api/orders/501') return detailAReply.promise;
    if (pathname === '/api/orders') return activeListReply.promise;
    throw new Error('network');
  };
  const pendingActiveList = api('/orders?active=1');
  const pendingDetailA = api('/orders/501');
  detailAReply.resolve(orderA);
  await pendingDetailA;
  const setsBeforeEvictB = state.sets.length;
  activeListReply.resolve([]);
  await pendingActiveList;
  await flush();
  assert.equal(state.sets.slice(setsBeforeEvictB).includes(undefined), true, 'withdrawal listener fires for released order B despite concurrent unrelated order A completion');
  leaveB();
  assert.equal(await cached('/orders/502'), undefined, 'released order B is evicted from cache even after unrelated order A completed in flight');
  // A stale detail fetch for an already-evicted order A still must not resurrect A.
  state.refs = [];
  state.liveRequest = async () => orderA;
  const leaveA = render('/orders/501');
  await flush();
  const staleAReply = Promise.withResolvers();
  state.liveRequest = () => staleAReply.promise;
  const staleFetchA = api('/orders/501');
  state.hook.invalidateOrder();
  leaveA();
  staleAReply.resolve(orderA);
  await staleFetchA;
  assert.equal(await cached('/orders/501'), undefined, 'stale detail response for evicted order A does not resurrect A');
  // Invalidation-map overflow (>256 other orders invalidated) still blocks stale resurrection of order A.
  const staleTarget = { id: 601, service: 'parcel', status: 'assigned', updatedAt: 50, pickupNote: 'Lobby', contact: 'private-601' };
  const overflowDetailReply = Promise.withResolvers();
  state.liveRequest = url => {
    const pathname = new URL(url).pathname;
    if (pathname === '/api/orders/601') return overflowDetailReply.promise;
    return { id: Number(pathname.split('/').pop()), status: 'completed', updatedAt: 50 };
  };
  const overflowFetchA = api('/orders/601');
  state.refs = [];
  const leave601 = render('/orders/601');
  await flush();
  state.hook.invalidateOrder();
  leave601();
  state.liveRequest = async url => ({ id: Number(new URL(url).pathname.split('/').pop()), status: 'completed', updatedAt: 50 });
  for (let id = 1000; id < 1260; id++) await api(`/orders/${id}`);
  overflowDetailReply.resolve(staleTarget);
  await overflowFetchA;
  assert.equal(await cached('/orders/601'), undefined, 'invalidation-map overflow still blocks stale resurrection of order A');
  // Mixed unfiltered active list containing stale A and omitting released B replaces offline summaries without either.
  const mixedA = { id: 701, service: 'parcel', status: 'assigned', updatedAt: 60, pickupNote: 'Lobby', contact: 'private-701' };
  const mixedB = { id: 702, service: 'parcel', status: 'assigned', updatedAt: 60, pickupNote: 'Gate', contact: 'private-702' };
  state.liveRequest = async () => [mixedA, mixedB];
  await api('/orders?active=1');
  const seededSummary = state.summaries.at(-1);
  assert.equal(seededSummary.replace, true, 'initial unfiltered active list replaces offline summaries');
  assert.equal(seededSummary.orders.some(row => row.id === 702), true, 'released order B is initially persisted in offline summaries');
  const mixedListReply = Promise.withResolvers();
  state.liveRequest = url => new URL(url).pathname === '/api/orders' ? mixedListReply.promise : mixedA;
  const pendingMixedList = api('/orders?active=1');
  state.refs = [];
  const leave701 = render('/orders/701');
  await flush();
  state.hook.invalidateOrder();
  leave701();
  const summariesBeforeMixed = state.summaries.length;
  mixedListReply.resolve([mixedA]);
  await pendingMixedList;
  const mixedSummary = state.summaries.slice(summariesBeforeMixed).at(-1);
  assert.equal(mixedSummary.replace, true, 'mixed unfiltered active list replaces persisted offline summaries');
  assert.equal(mixedSummary.orders.some(row => row.id === 701), false, 'stale evicted order A is excluded from replaced offline summaries');
  assert.equal(mixedSummary.orders.some(row => row.id === 702), false, 'omitted released order B is evicted from replaced offline summaries');
  state.refs = [];
  state.liveRequest = null;
  // An admin saves, then searches before the save's reload runs: that reload comes from the old search's render.
  cleanup = render('/admin/users?q=spare');
  await flush();
  const staleReload = state.hook.reload;
  cleanup();
  cleanup = render('/admin/users?q=managed');
  await staleReload();
  await flush();
  assert.ok(state.calls.at(-1).includes('q=managed'), 'a stale reload refreshes what the screen shows now');
  assert.equal(state.sets.filter(set => set?.path).at(-1)?.path, '/admin/users?q=managed', 'the current search must show a result, not spin forever');
  cleanup();
  // Backgrounding nulls a Google approach's path (src/road.tsx); returning to the same URL is not a new route.
  const approach = '/route/google?from=one&to=four';
  cleanup = render(approach, { refetchOnFocus: false });
  await flush();
  const billed = state.calls.length;
  cleanup();
  cleanup = render(null, { refetchOnFocus: false });
  await flush();
  cleanup();
  cleanup = render(approach, { refetchOnFocus: false });
  await flush();
  assert.equal(state.calls.length, billed, 'a background bounce must not bill the same approach again');
  cleanup();
  cleanup = render('/route/google?from=one&to=five', { refetchOnFocus: false });
  await flush();
  assert.equal(state.calls.length, billed + 1, 'a new approach after a bounce still loads');
  cleanup();
  // The same bounce with the paid answer still on its way: the answer must not be lost, and must not be paid for twice.
  const hold = () => { let open, shut; state.gate = new Promise((resolve, reject) => { open = resolve; shut = reject; }); return { open, shut }; };
  const options = { refetchOnFocus: false };
  const answers = url => state.sets.filter(set => set?.path === url && typeof set.value !== 'string').length;
  const bounce = async url => { cleanup(); cleanup = render(null, options); await flush(); if (url) { cleanup(); cleanup = render(url, options); await flush(); } };
  const pending = async (url, landed) => {
    const gate = hold();
    cleanup = render(url, options);
    await flush();
    const paid = state.calls.length;
    await bounce(landed === 'after return' ? url : null);
    gate.open(); state.gate = null;
    await flush();
    if (landed !== 'after return') { cleanup(); cleanup = render(url, options); await flush(); }
    assert.equal(state.calls.length, paid, `an answer landing ${landed} is not paid for twice`);
    assert.equal(answers(url), 1, `an answer landing ${landed} is kept`);
    cleanup();
  };
  await pending('/route/google?from=one&to=six', 'in the background');
  await pending('/route/google?from=one&to=seven', 'after return');
  const failing = '/route/google?from=one&to=eight';
  const gate = hold();
  cleanup = render(failing, options);
  await flush();
  const asked = state.calls.length;
  await bounce(null);
  gate.shut(new Error('network')); state.gate = null;
  await flush();
  cleanup(); cleanup = render(failing, options);
  await flush();
  assert.equal(state.calls.length, asked + 1, 'a request that failed in the background left nothing kept, so returning asks again');
  assert.equal(answers(failing), 1, 'the second try is shown');
  cleanup();
  // A newer route must never be replaced by an older answer.
  const older = hold();
  cleanup = render('/route/google?from=one&to=nine', options);
  await flush();
  cleanup(); state.gate = null; cleanup = render('/route/google?from=one&to=ten', options);
  await flush();
  older.open();
  await flush();
  assert.equal(answers('/route/google?from=one&to=nine'), 0, 'an answer for a route no longer shown is dropped');
  assert.equal(answers('/route/google?from=one&to=ten'), 1);
  cleanup();
  // Two routes pending, then a bounce: the older answer landing last must not replace the latest route.
  const [routeA, routeB] = ['/route/google?from=one&to=eleven', '/route/google?from=one&to=twelve'];
  const gateA = hold();
  cleanup = render(routeA, options);
  await flush();
  cleanup();
  const gateB = hold();
  cleanup = render(routeB, options);
  await flush();
  const twoPaid = state.calls.length;
  await bounce(null);
  gateB.open();
  await flush();
  gateA.open(); state.gate = null;
  await flush();
  cleanup(); cleanup = render(routeB, options);
  await flush();
  assert.equal(state.calls.length, twoPaid, 'returning to the latest route does not pay again');
  assert.equal(answers(routeA), 0, 'the older answer is dropped');
  assert.equal(state.sets.filter(set => set?.path).at(-1)?.path, routeB, 'the latest route is still the one kept');
  cleanup();
  // The same route asked twice (it was left and came back): the first request's late result must not act as the newest.
  const twice = async url => {
    const first = hold();
    cleanup = render(url, options);
    await flush();
    cleanup(); state.gate = null; cleanup = render('/route/google?from=one&to=away', options);
    await flush();
    cleanup();
    const second = hold();
    cleanup = render(url, options);
    await flush();
    return { first, second };
  };
  const answered = '/route/google?from=one&to=thirteen';
  let requests = await twice(answered);
  requests.second.open();
  await flush();
  assert.equal(answers(answered), 1, 'the newest answer shows');
  requests.first.open(); state.gate = null;
  await flush();
  assert.equal(answers(answered), 1, 'an older answer to the same route does not replace it');
  cleanup();
  const reversed = '/route/google?from=one&to=fifteen';
  requests = await twice(reversed);
  requests.first.open();
  await flush();
  assert.equal(answers(reversed), 0, 'an older answer does not count while the newer request is on its way');
  requests.second.open(); state.gate = null;
  await flush();
  assert.equal(answers(reversed), 1, 'the newer answer is the one kept');
  cleanup();
  const retried = '/route/google?from=one&to=fourteen';
  requests = await twice(retried);
  const pendingCalls = state.calls.length;
  await bounce(null);
  requests.first.shut(new Error('network'));
  await flush();
  cleanup(); cleanup = render(retried, options);
  await flush();
  assert.equal(state.calls.length, pendingCalls, 'an older failure must not re-ask while the newer request is still on its way');
  requests.second.open(); state.gate = null;
  await flush();
  assert.equal(answers(retried), 1, 'the newer request is the one shown');
  cleanup();
  console.log('API focus: billable routes load only on path changes; ordinary endpoints refresh on foreground');

  const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
  const timers = new Map(), live = [];
  const livePath = '/orders/1/live?driver=2';
  globalThis.setTimeout = (callback, delay) => { timers.set(callback, delay); return callback; };
  globalThis.clearTimeout = handle => { timers.delete(handle); };
  const fireTimer = async delay => {
    assert.deepEqual([...timers.values()], [delay]);
    const [callback] = timers.keys();
    timers.delete(callback);
    callback();
    await flush();
  };
  // A native resume may reach the polling listener before the expired path unmounts.
  let current = true;
  const nearbyCalls = state.calls.length;
  state.cursor = 0;
  state.hook = useApi('/drivers/nearby?test=1', 15_000, { canLoad: () => current });
  const stopNearby = state.focus();
  try {
    await flush();
    assert.equal(state.calls.length, nearbyCalls + 1);
    current = false;
    await fireTimer(15_000);
    assert.equal(timers.size, 0, 'an expired hint must not rearm the poll');
    state.listener('background'); state.listener('active');
    await flush();
    await state.hook.reload();
    assert.equal(state.calls.length, nearbyCalls + 1, 'no timer, resume or reload can re-send the expired position');
  } finally { stopNearby(); }
  state.liveRequest = (url, signal) => new Promise((resolve, reject) => live.push({ url, signal, resolve, reject }));
  state.appState = 'background';
  useLiveFix(livePath);
  const stopLive = state.focus();
  try {
    assert.equal(live.length, 0, 'a view mounted in the background sends no request');
    assert.equal(timers.size, 0, 'a hidden tracking view schedules no wakeups');
    state.listener('active');
    assert.equal(live.length, 1, 'foreground resumes immediately');
    live[0].resolve({ driverLocation: { updatedAt: 100 } });
    await flush();
    await fireTimer(0);
    assert.equal(new URL(live[1].url).searchParams.get('since'), '100');
    state.listener('background');
    assert.ok(live[1].signal.aborted, 'backgrounding releases the held request');
    state.listener('active');
    assert.equal(live.length, 2, 'a quick return waits for the aborted request to settle');
    const setsBeforeAbort = state.sets.length;
    live[1].resolve({ driverLocation: { updatedAt: 200 } });
    await flush();
    assert.equal(state.sets.length, setsBeforeAbort, 'a late abandoned response is ignored');
    await fireTimer(0);
    assert.equal(new URL(live[2].url).searchParams.get('since'), '100', 'resume uses the last accepted cursor');
    live[2].reject(new Error('network'));
    await flush();
    assert.deepEqual([...timers.values()], [5_000]);
    state.listener('background');
    assert.equal(timers.size, 0, 'backgrounding cancels a scheduled retry');
    state.listener('active');
    assert.equal(live.length, 4, 'foreground bypasses the abandoned retry');
    live[3].reject(new Error('forbidden'));
    await flush();
    state.listener('background'); state.listener('active');
    assert.equal(live.length, 4, 'a terminal refusal still ends the stream');
    assert.equal(timers.size, 0);
  } finally {
    stopLive();
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
  assert.equal(state.listener, null, 'leaving unsubscribes from foreground changes');
  console.log('Live tracking lifecycle: one held request, no background timer, and resume from the last accepted fix');

  // Ticket #26: session revision change immediately clears cached order details and drops mounted useApi data even while blurred.
  const revClearSets = [];
  state.liveRequest = async url => new URL(url).pathname === '/api/orders/77' ? { id: 77, status: 'assigned', updatedAt: 50 } : [];
  await api('/orders/77');
  cleanup = render('/orders/77');
  await flush();
  cleanup(); // simulate blur while component stays mounted
  const beforeBlurRev = state.sets.length;
  state.revision++;
  for (const notify of state.revListeners) notify();
  await flush();
  revClearSets.push(...state.sets.slice(beforeBlurRev));
  assert.equal(revClearSets.includes(undefined), true, 'blurred useApi clears mounted state on session revision change');
  state.liveRequest = async () => { throw new Error('network'); };
  const setsAfterRevChange = state.sets.length;
  cleanup = render('/orders/77');
  await flush();
  cleanup();
  assert.equal(state.sets.slice(setsAfterRevChange).some(entry => entry?.path === '/orders/77' && entry.value?.id === 77), false, 'order detail cache is cleared immediately on session revision change');
  // Ticket #26: session replacement during an in-flight focused request starts a fresh poll for the new session.
  let releaseStale;
  const staleInFlight = new Promise(resolve => { releaseStale = resolve; });
  let reqCount = 0;
  state.liveRequest = async url => {
    reqCount++;
    if (reqCount === 1) { await staleInFlight; return { id: 88, owner: 'old' }; }
    return { id: 88, owner: 'new' };
  };
  const callsBeforeSwap = state.calls.length;
  cleanup = render('/orders/88');
  await flush();
  assert.equal(state.calls.length, callsBeforeSwap + 1, 'initial focused request started');
  state.revision++;
  for (const notify of state.revListeners) notify();
  await flush();
  assert.equal(state.calls.length, callsBeforeSwap + 2, 'new session starts a fresh poll immediately without waiting for stale in-flight request');
  const setsBeforeStaleResolve = state.sets.length;
  releaseStale();
  await flush();
  assert.equal(state.sets.slice(setsBeforeStaleResolve).some(entry => entry?.value?.owner === 'old'), false, 'stale in-flight response never overwrites replacement session');
  cleanup();
  state.liveRequest = null;
  console.log('Session revision change: order cache and mounted hook state cleared');
} finally { hooks.deregister(); delete globalThis.__apiFocusTest; }
