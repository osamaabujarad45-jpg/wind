import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { defaultSettings, quote } from '../src/model.ts';
import { orderLiveStateTag, trackLiveStateTag, isLiveWatchableStatus, orderWindows } from '../src/order-live-state.ts';

const dayMs = 86_400_000;
for (const status of ['completed', 'returned']) {
  const closed = { status, updatedAt: 2000, completedAt: 1000 };
  const contact = closed.updatedAt + dayMs, dispute = closed.completedAt + 7 * dayMs;
  assert.deepEqual(orderWindows(closed, contact), { recent: true, disputable: true, next: contact + 1 });
  assert.deepEqual(orderWindows(closed, contact + 1), { recent: false, disputable: true, next: dispute + 1 });
  assert.equal(orderWindows(closed, dispute).disputable, true);
  assert.deepEqual(orderWindows(closed, dispute + 1), { recent: false, disputable: false, next: null });
  assert.equal(orderWindows({ ...closed, completedAt: null }, dispute + 1).next, closed.updatedAt + 7 * dayMs + 1);
}
assert.deepEqual(orderWindows({ status: 'cancelled', updatedAt: 0 }, dayMs + 1), { recent: false, disputable: false, next: null });

const dir = mkdtempSync(join(tmpdir(), 'wind-live-sync-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
const PARTNER_KEY = 'live-sync-partner-key-0123456789abcdef';
process.env.SOUQ_PARTNER_KEY = PARTNER_KEY;
const { server, promote, shutdown, liveWatcherCount } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(path, { token, body, expect = 200, headers: extra } = {}) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, expect, `${path}: ${JSON.stringify(data)}`);
  return data;
}

const waitFor = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('live watcher was not registered');
};

try {
  // 1. Pure state tags & status watchability
  assert.equal(
    orderLiveStateTag({ status: 'searching', updatedAt: 1, driverId: null, offers: [{ driverId: 3, price: 25 }], destinationChange: { id: 'dc-1' }, shop: { state: 'preparing', change: { id: 7 } } }),
    '["searching",1,"","",0,"3:25","",0,"preparing","7","dc-1"]',
  );
  assert.equal(trackLiveStateTag({ status: 'assigned', updatedAt: 2, driver: { ref: 'opaque' } }), '["assigned",2,"opaque",0,""]');
  assert.equal(isLiveWatchableStatus('completed'), false);
  assert.equal(isLiveWatchableStatus('cancelled'), false);
  assert.equal(isLiveWatchableStatus('searching'), true);
  assert.equal(isLiveWatchableStatus('assigned'), true);

  const admin = await call('/auth/register', { body: { phone: '0599900001', name: 'Admin', password: 'secret1' } });
  await promote('0599900001');
  admin.token = (await call('/auth/login', { body: { phone: '0599900001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599900002', name: 'Customer', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599900003', name: 'Driver', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  const parcelInput = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599900002', detail: 'Box',
    pickupPoint: { latitude: 31.9, longitude: 35.2 }, dropoffPoint: { latitude: 32.2, longitude: 35.2 },
  };

  // 2. Legacy /live contract without state= stays byte-for-byte stable and never holds while searching
  const cancelledOrder = await call('/orders', { token: customer.token, body: { ...parcelInput, quotedPrice: quote(defaultSettings, parcelInput) } });
  const snapshot1 = await call(`/orders/${cancelledOrder.id}?liveProtocol=1`, { token: customer.token });
  const legacy = await call(`/orders/${cancelledOrder.id}/live?since=0`, { token: customer.token });
  assert.deepEqual(Object.keys(legacy).sort(), ['driverKey', 'driverLocation'].sort());
  assert.equal(liveWatcherCount(cancelledOrder.id), 0);

  // 3. Opt-in state= wakes immediately on cancel and never holds after order finishes
  const cancelHeld = call(`/orders/${cancelledOrder.id}/live?since=9999999999999&stateV=2&state=${encodeURIComponent(orderLiveStateTag(snapshot1))}`, { token: customer.token });
  await waitFor(() => liveWatcherCount(cancelledOrder.id) === 1);
  await call(`/orders/${cancelledOrder.id}/cancel`, { token: customer.token, body: { reason: 'mistake' } });
  const cancelRes = await cancelHeld;
  assert.equal(cancelRes.orderChanged, true);
  assert.equal(cancelRes.driverChanged, undefined);
  assert.equal(liveWatcherCount(cancelledOrder.id), 0);
  const finishedSnap = await call(`/orders/${cancelledOrder.id}?liveProtocol=1`, { token: customer.token });
  const finishedLive = await call(`/orders/${cancelledOrder.id}/live?since=0&stateV=2&state=${encodeURIComponent(orderLiveStateTag(finishedSnap))}`, { token: customer.token });
  assert.equal(finishedLive.orderChanged, undefined);
  assert.equal(liveWatcherCount(cancelledOrder.id), 0);

  // 4. Searching ride wakes immediately on driver offer, then driver accept / status advance / chat message
  const rideInput = {
    service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false,
    pickupNote: 'Manara', dropoffNote: 'Martyrs', contact: '0599900002', detail: '', pricing: 'smart',
    pickupPoint: { latitude: 31.904, longitude: 35.204 }, dropoffPoint: { latitude: 32.221, longitude: 35.261 },
  };
  const priceRes = await call('/price', { token: customer.token, body: rideInput });
  const ride = await call('/orders', { token: customer.token, body: { ...rideInput, quotedPrice: priceRes.price } });
  const rideSnap0 = await call(`/orders/${ride.id}?liveProtocol=1`, { token: customer.token });

  const offerHeld = call(`/orders/${ride.id}/live?since=0&stateV=2&state=${encodeURIComponent(orderLiveStateTag(rideSnap0))}`, { token: customer.token });
  await waitFor(() => liveWatcherCount(ride.id) === 1);
  await call(`/jobs/${ride.id}/offer`, { token: driver.token, body: { price: priceRes.price } });
  const offerRes = await offerHeld;
  assert.equal(offerRes.orderChanged, true);

  // Offer edit also wakes authenticated order watcher immediately (without mutating public updatedAt)
  const rideSnapOffer = await call(`/orders/${ride.id}?liveProtocol=1`, { token: customer.token });
  assert.equal(rideSnapOffer.offers?.length, 1);
  const offerEditHeld = call(`/orders/${ride.id}/live?since=0&stateV=2&state=${encodeURIComponent(orderLiveStateTag(rideSnapOffer))}`, { token: customer.token });
  await waitFor(() => liveWatcherCount(ride.id) === 1);
  const lowerPrice = Math.max(1, priceRes.price - 2);
  await call(`/jobs/${ride.id}/offer`, { token: driver.token, body: { price: lowerPrice } });
  const offerEditRes = await offerEditHeld;
  assert.equal(offerEditRes.orderChanged, true);

  // Customer accepts offer -> assigned; verify guest /track/:token/live wakes on status advance and share revoke
  const rideSnapOffer2 = await call(`/orders/${ride.id}?liveProtocol=1`, { token: customer.token });
  const acceptHeld = call(`/orders/${ride.id}/live?since=0&stateV=2&state=${encodeURIComponent(orderLiveStateTag(rideSnapOffer2))}`, { token: customer.token });
  await waitFor(() => liveWatcherCount(ride.id) === 1);
  await call(`/orders/${ride.id}/offers/${driver.user.id}/accept`, { token: customer.token, body: { expectedPrice: lowerPrice } });
  const acceptRes = await acceptHeld;
  assert.equal(acceptRes.orderChanged, true);

  const share = await call(`/orders/${ride.id}/share`, { token: customer.token, body: {} });
  const trackSnapAssigned = await call(`/track/${share.token}`);

  // Private chat message does NOT mutate public /track/:token updatedAt (no privacy side-channel)
  await call(`/orders/${ride.id}/messages`, { token: driver.token, body: { body: 'On my way' } });
  const trackAfterChat = await call(`/track/${share.token}`);
  assert.equal(trackAfterChat.updatedAt, trackSnapAssigned.updatedAt, 'private chat must not leak via public track updatedAt');

  // Status advance (at_pickup) wakes BOTH authenticated /orders/:id/live AND public /track/:token/live immediately
  const rideSnapAssigned = await call(`/orders/${ride.id}?liveProtocol=1`, { token: customer.token });
  const orderAdvanceHeld = call(
    `/orders/${ride.id}/live?driver=${rideSnapAssigned.driverId}&assignment=${rideSnapAssigned.assignmentEpoch}&since=0&stateV=2&state=${encodeURIComponent(orderLiveStateTag(rideSnapAssigned))}`,
    { token: customer.token },
  );
  const trackAdvanceHeld = call(
    `/track/${share.token}/live?driver=${trackSnapAssigned.driver.ref}&since=0&state=${encodeURIComponent(trackLiveStateTag(trackSnapAssigned))}`,
  );
  await waitFor(() => liveWatcherCount(ride.id) === 2);
  await call(`/orders/${ride.id}/advance`, {
    token: driver.token,
    body: { expectedStatus: 'assigned', requestId: '11111111-1111-4111-8111-111111111111' },
  });
  const [orderAdvanceRes, trackAdvanceRes] = await Promise.all([orderAdvanceHeld, trackAdvanceHeld]);
  assert.equal(orderAdvanceRes.orderChanged, true);
  assert.equal(trackAdvanceRes.orderChanged, true);
  assert.deepEqual(Object.keys(trackAdvanceRes).sort(), ['driverKey', 'driverLocation', 'orderChanged'].sort());

  // Share revoke immediately wakes held public watcher with 404
  const trackSnapAtPickup = await call(`/track/${share.token}`);
  const trackRevokeHeld = call(
    `/track/${share.token}/live?driver=${trackSnapAtPickup.driver.ref}&since=0&state=${encodeURIComponent(trackLiveStateTag(trackSnapAtPickup))}`,
    { expect: 404 },
  );
  await waitFor(() => liveWatcherCount(ride.id) === 1);
  await call(`/orders/${ride.id}/share/revoke`, { token: customer.token, body: {} });
  const revoked = await trackRevokeHeld;
  assert.equal(revoked.error, 'not_found');

  // 4b. Partner cancellation of an unassigned searching order wakes held public /track watcher immediately
  const partnerHeaders = { 'x-partner-key': PARTNER_KEY };
  const partnerOrder = await call('/partner/orders', {
    headers: partnerHeaders,
    body: { ...parcelInput, quotedPrice: quote(defaultSettings, parcelInput), externalRef: 'live-sync-partner-1' },
  });
  const partnerShare = await call(`/partner/orders/${partnerOrder.id}/share`, { headers: partnerHeaders, body: {} });
  const partnerTrack = await call(`/track/${partnerShare.token}`);
  const partnerCancelHeld = call(
    `/track/${partnerShare.token}/live?since=0&state=${encodeURIComponent(trackLiveStateTag(partnerTrack))}`,
  );
  await waitFor(() => liveWatcherCount(partnerOrder.id) === 1);
  await call(`/partner/orders/${partnerOrder.id}/cancel`, { headers: partnerHeaders, body: {} });
  const partnerCancelRes = await partnerCancelHeld;
  assert.equal(partnerCancelRes.orderChanged, true);
  assert.equal(liveWatcherCount(partnerOrder.id), 0);

  // 5. Client useLiveFix hook behavior (orderChangeSeq, 2s backoff, explicit null clear, stateTag repoll preserving since)
  {
    const apiSrc = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
    const js = ts.transpileModule(apiSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;

    const requests = [];
    const timers = [];
    let stateVal;
    const refs = [];
    let refIdx = 0;
    let focusCb = null;
    const effects = [];
    const reactStub = {
      useState: init => {
        if (stateVal === undefined) stateVal = typeof init === 'function' ? init() : init;
        return [stateVal, next => { stateVal = typeof next === 'function' ? next(stateVal) : next; }];
      },
      useRef: init => {
        const i = refIdx++;
        if (refs.length <= i) refs.push({ current: init });
        return refs[i];
      },
      useCallback: fn => fn,
      useEffect: (fn, deps) => { effects.push({ fn, deps }); },
    };
    const mod = { exports: {} };
    class ApiError extends Error {
      constructor(code) { super(code); this.code = code; }
    }
    const requestStub = (url, _body, _method, signal) => new Promise((resolve, reject) => {
      const entry = { url, signal, resolve, reject };
      signal?.addEventListener('abort', () => reject(new ApiError('aborted')));
      requests.push(entry);
    });
    const stubs = {
      react: reactStub,
      'react-native': { Platform: { OS: 'web' }, Linking: { getInitialURL: async () => null, addEventListener: () => ({ remove: () => {} }) }, AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) } },
      'expo-constants': { default: {} },
      'expo-router': { useFocusEffect: cb => { focusCb = cb; } },
      './api-client': { ApiError, apiSessionRevision: () => 1, configureApi: () => {}, configureOwnerDeviceToken: () => {}, errorCode: e => e?.code ?? 'network', invalidateApiSessionActions: () => {}, request: requestStub },
      './owner-device': { isOwnerControlAndroidTarget: () => false, loadOrProvisionOwnerDeviceToken: async () => {}, provisionOwnerDeviceTokenFromUrl: async () => {} },
      './api-signals.ts': { subscribeReached: () => () => {} },
      './offline-recovery': { cacheOrderSummaries: async () => {} },
      './wire-contracts': { readOrder: x => x },
      './storage': { storage: { get: async () => null, set: async () => {}, remove: async () => {} } },
    };
    runInNewContext(js, {
      module: mod,
      exports: mod.exports,
      require: id => stubs[id] ?? {},
      URLSearchParams,
      AbortController,
      setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
      clearTimeout: t => { if (t) t.cleared = true; },
      process: { env: { EXPO_PUBLIC_API_URL: 'https://wind.test/api' } },
      console,
    });
    const { useLiveFix } = mod.exports;
    const render = (path, tag) => {
      refIdx = 0;
      effects.length = 0;
      return useLiveFix(path, tag);
    };

    render('/orders/7/live?driver=9', 'tag-1');
    const cleanupFocus = focusCb();
    effects.forEach(e => e.fn());
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /since=0&stateV=2&state=tag-1(?:&|$)/);

    // Server returns fresh fix AND orderChanged: must record fix, bump orderChangeSeq, and schedule 2000ms pause (NOT 0ms tight loop)
    requests[0].resolve({ driverLocation: { latitude: 31.9, longitude: 35.2, updatedAt: 500 }, orderChanged: true });
    await new Promise(r => setImmediate(r));
    const after1 = render('/orders/7/live?driver=9', 'tag-1');
    assert.equal(after1.orderChangeSeq, 1);
    assert.equal(after1.value?.updatedAt, 500);
    assert.equal(timers.at(-1)?.ms, 2_000, 'orderChanged backs off 2000ms instead of tight-looping');

    // Updating stateTag cancels pending timer and immediately repolls with new stateTag while preserving since=500
    render('/orders/7/live?driver=9', 'tag-2');
    effects.forEach(e => e.fn());
    assert.equal(timers.at(-1)?.cleared, true);
    assert.equal(requests.length, 2);
    assert.match(requests[1].url, /since=500&stateV=2&state=tag-2(?:&|$)/);

    // Server explicitly returns driverLocation: null (fix expired/cleared) -> value becomes null (does not keep stale fix)
    requests[1].resolve({ driverLocation: null, orderChanged: false });
    await new Promise(r => setImmediate(r));
    const after2 = render('/orders/7/live?driver=9', 'tag-2');
    assert.equal(after2.value, null, 'explicit null driverLocation clears stale value');

    // Terminal not_found revocation surfaces revoked/matchEnded immediately and schedules no reconnect timer
    const timersBeforeRevoke = timers.length;
    timers.at(-1).fn();
    assert.equal(requests.length, 3);
    requests[2].reject(new ApiError('not_found'));
    await new Promise(r => setImmediate(r));
    const afterRevoke = render('/orders/7/live?driver=9', 'tag-2');
    assert.equal(afterRevoke.value, null, 'revoked live stream clears driverLocation');
    assert.equal(afterRevoke.matchEnded, true, 'revoked live stream marks matchEnded');
    assert.equal(afterRevoke.revoked, true, 'revoked live stream marks revoked');
    assert.equal(timers.length, timersBeforeRevoke, 'revoked live stream schedules no reconnect timer');
    cleanupFocus();
  }

  console.log('live order sync: ok');
} finally {
  await shutdown();
}
