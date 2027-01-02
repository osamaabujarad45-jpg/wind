// Wave 3A (Pilot 50 3-in-1 Ride + Parcel + Shop P0/P1 Logic & Concurrency Fixes):
// Covers P0-1 (cross-profile push urgency), P0-2 (captain->shop trigger & offline offer withdrawal),
// P0-3 (awaiting_approval shop job exclusion regardless of accountModes), P0-4 (SQLite lock timeout & N+1 elimination),
// P0-5 (support_reply push delivery & /support routing for shop owners/customers/captains),
// P0-6 (user-scoped shop cart storage & sign-out clear), P1-1/P1-2/P1-3 (weighed<->counted substitution, packing prune, weighed qty_milli).
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { callReviewedMerchant, callReviewedMerchantForAccount } from './support/admin-merchants.mjs';
import { initializeSqliteModeSwitching } from '../server/db/account-profiles.ts';
import { Persistence } from '../server/db/persistence.ts';
import { setCaptainOffline } from '../server/domain/session-mode.ts';
import { defaultSubstituteQtyMilli } from '../server/domain/shop.ts';
import { registerAdminAssignRoutes } from '../server/domain/admin-assign.ts';
import { isUrgentPushKind } from '../server/domain/native-push.ts';
import { sendExpoPush } from '../server/push.ts';
import { privateControlProxy } from './support/control-proxy.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

test('P0-2 trigger upgrade keeps user_version=3 and withdraws offers on captain->shop demotion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wind-p02-trigger-'));
  const dbPath = join(dir, 'legacy.db');
  const raw = new DatabaseSync(dbPath);
  try {
    initializeSqlite(raw);
    const now = Date.now();
    raw.prepare(`INSERT INTO users (id, phone, name, password, role, status, vehicle, approved_at, created_at)
      VALUES (1, '0599880001', 'Buyer', 'x', 'customer', 'active', NULL, NULL, ?),
             (2, '0599880002', 'Captain', 'x', 'driver', 'active', 'car', ?, ?)`).run(now, now, now);
    raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at) VALUES (?, 2, ?, ?)').run(hash('cap-tok'), now, now);
    initializeSqliteModeSwitching(raw, true);
    // Simulate an existing DB carrying the old trigger condition (`NEW.active_mode = 'personal'`).
    raw.exec(`DROP TRIGGER IF EXISTS captain_session_demoted;
      CREATE TRIGGER captain_session_demoted AFTER UPDATE OF active_mode ON sessions
      WHEN OLD.active_mode = 'captain' AND NEW.active_mode = 'personal'
      BEGIN DELETE FROM order_offers WHERE driver_id = OLD.user_id; END;`);
    // Re-running init upgrades the trigger in place without changing user_version=3.
    initializeSqliteModeSwitching(raw, true);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 3);
    const triggerSql = String(raw.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='captain_session_demoted'").get().sql);
    assert.match(triggerSql, /NEW\.active_mode <> 'captain'/);

    raw.prepare(`INSERT INTO orders (id, customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option, loading_help, price, status, created_at, updated_at)
      VALUES (10, 1, 'ride', 0, 'tulkarm', 'nablus', 'A', 'B', '0599880001', '', '1', 0, 40, 'searching', ?, ?)`).run(now, now);
    raw.prepare('INSERT INTO order_offers (order_id, driver_id, price, created_at) VALUES (10, 2, 42, ?)').run(now);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = 2').get().n, 1);
    raw.prepare("UPDATE sessions SET active_mode = 'shop', mode_revision = mode_revision + 1 WHERE user_id = 2").run();
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = 2').get().n, 0,
      'captain -> shop session demotion trigger withdraws open offers');

    // Direct setCaptainOffline withdraws offers atomically too.
    raw.prepare("UPDATE sessions SET active_mode = 'captain', captain_online_at = ? WHERE user_id = 2").run(now);
    raw.prepare('INSERT INTO order_offers (order_id, driver_id, price, created_at) VALUES (10, 2, 45, ?)').run(now);
    const p = new Persistence({ sqlite: raw });
    await setCaptainOffline(p, 2, 'idle');
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = 2').get().n, 0,
      'setCaptainOffline atomically removes open order_offers');
    assert.equal(raw.prepare('SELECT captain_online_at FROM sessions WHERE user_id = 2').get().captain_online_at, null);
  } finally {
    raw.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P0-4 SQLite Persistence defaults acquire timeout to 5s while honoring explicit bounds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wind-p04-lock-'));
  const raw = new DatabaseSync(join(dir, 'lock.db'));
  try {
    const prevBudget = process.env.WIND_TEST_DB_ACQUIRE_MS;
    delete process.env.WIND_TEST_DB_ACQUIRE_MS;
    const p = new Persistence({ sqlite: raw });
    if (prevBudget !== undefined) process.env.WIND_TEST_DB_ACQUIRE_MS = prevBudget;
    // Hold the SQLite lock for 1.15s (> old 1s timeout, < new 5s default) and confirm a concurrent reader succeeds.
    let holderRelease;
    const held = new Promise(resolve => { holderRelease = resolve; });
    const holder = p.scope(async () => {
      await p.exec('BEGIN IMMEDIATE');
      try { await held; } finally { await p.exec('ROLLBACK'); }
    });
    const waiter = p.scope(() => p.one('SELECT 1 AS ok'));
    setTimeout(() => holderRelease(), 1150);
    await holder;
    assert.equal((await waiter).ok, 1, 'SQLite waiter survives >1s burst under 5s default lock timeout');

    // Explicit short acquireTimeoutMs still rejects quickly with DB_ACQUIRE_TIMEOUT.
    const strict = new Persistence({ sqlite: raw, acquireTimeoutMs: 40 });
    let strictRelease;
    const strictHeld = new Promise(resolve => { strictRelease = resolve; });
    const strictHolder = strict.scope(async () => {
      await strict.exec('BEGIN IMMEDIATE');
      try { await strictHeld; } finally { await strict.exec('ROLLBACK'); }
    });
    await assert.rejects(strict.scope(() => strict.one('SELECT 1')), err => err.code === 'DB_ACQUIRE_TIMEOUT');
    strictRelease();
    await strictHolder;
  } finally {
    raw.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function createShopCartHarness() {
  const store = new Map();
  const modules = {
    react: 'export const useSyncExternalStore = (_sub, get) => get();',
    './storage': `export const storage = {
      get: async key => globalThis.__pilotCartStore.get(key) ?? null,
      set: async (key, value) => { if (value === null) globalThis.__pilotCartStore.delete(key); else await globalThis.__pilotCartStore.set(key, value); },
    };`,
  };
  globalThis.__pilotCartStore = store;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.includes('/src/shop-cart.ts')) {
        if (specifier in modules) return { url: `pilot-cart:${specifier}`, shortCircuit: true };
        if (specifier === './model') return next('./model.ts', context);
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      return url.startsWith('pilot-cart:') ? { format: 'module', source: modules[url.slice('pilot-cart:'.length)], shortCircuit: true } : next(url, context);
    },
  });
  const cleanup = () => {
    hooks.deregister();
    delete globalThis.__pilotCartStore;
  };
  let cartMod;
  try {
    cartMod = await import(`../src/shop-cart.ts?pilot=${Date.now()}`);
  } catch (error) {
    cleanup();
    throw error;
  }
  const shopA = { merchantId: 1, merchantName: 'Alpha Bakery', city: 'tulkarm', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0 };
  const shopB = { merchantId: 2, merchantName: 'Beta Market', city: 'tulkarm', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0 };
  const item1 = { id: 11, section: 'Main', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 1500, byWeight: false, available: true };
  const item2 = { id: 22, section: 'Main', nameAr: 'جبنة', nameEn: 'Cheese', priceAgorot: 2500, byWeight: false, available: true };
  const legacyCart = { ...shopA, lines: [{ itemId: 11, nameAr: 'خبز', nameEn: 'Bread', unitAgorot: 1500, byWeight: false, qtyMilli: 1000, policy: 'ask_first' }] };
  return { cartMod, store, shopA, shopB, item1, item2, legacyCart, cleanup };
}

async function verifyLegacyCartRejection({ cartMod, store, shopA, item1, legacyCart }) {
  // The device-wide v1 basket of older builds names no account: the first account to open Shop (maybe not the one that
  // filled it, after a forced or older-build sign-out) never receives it, and it is deleted.
  store.set('wind.shopCart.v1', JSON.stringify(legacyCart));
  assert.equal(cartMod.useCart(), null, 'before any account is known, the v1 basket is not shown');
  cartMod.setShopCartUser(101);
  assert.equal(await cartMod.currentCart(), null, 'the first signed-in account does not receive the unowned v1 basket');
  await cartMod.storedCart();
  assert.equal(store.has('wind.shopCart.v1'), false, 'the v1 key is deleted');
  assert.equal(store.has(cartMod.shopCartKey(101)), false, 'nothing is copied under user 101');
  assert.equal(cartMod.shopCartKey(0), null, 'no account, no cart key');
  // The screenshot fixture seeds the customer's own cart under the same key, or the checkout screen opens empty.
  assert.equal(cartMod.shopCartKey(7), 'wind.shopCart.v2.7');
  const screensScript = readFileSync(new URL('../scripts/screens.mjs', import.meta.url), 'utf8');
  assert.equal(screensScript.split("cartKey: `wind.shopCart.v2.${layla.user.id}`").length - 1, 2, 'both screens.mjs cart seeds use the per-account key');
  assert.ok(!screensScript.includes('wind.shopCart.v1'), 'screens.mjs never seeds the unread device-wide key');
  cartMod.setQuantity(shopA, item1, 1000);
  await cartMod.storedCart();
  assert.ok(store.has(cartMod.shopCartKey(101)), 'user 101 keeps a basket of their own');
}

async function verifyMultiUserCartIsolation({ cartMod, store, shopA, shopB, item1, item2, legacyCart }) {
  // Switching to user 202 never leaks user 101's cart.
  cartMod.setShopCartUser(202);
  assert.equal(cartMod.useCart(202), null, 'switching users clears in-memory cart synchronously');
  assert.equal(await cartMod.currentCart(), null, 'user 202 starts with empty cart');
  cartMod.setQuantity(shopB, item2, 2000);
  await cartMod.storedCart();
  assert.equal((await cartMod.currentCart())?.merchantId, 2);
  assert.equal(JSON.parse(store.get(cartMod.shopCartKey(101))).merchantId, 1, 'user 101 cart stays isolated');
  assert.equal(JSON.parse(store.get(cartMod.shopCartKey(202))).merchantId, 2, 'user 202 cart stays isolated');

  // Switching back to user 101 restores user 101's cart.
  assert.equal((await cartMod.currentCart(101))?.merchantId, 1);

  // Explicit sign-out clears both memory and storage for the signed-out user even if they never opened Shop in this run.
  await cartMod.clearShopCartForSignOut(101);
  assert.equal(cartMod.useCart(), null);
  assert.equal(store.has(cartMod.shopCartKey(101)), false, 'sign-out removes user 101 stored cart');
  assert.equal(store.has(cartMod.shopCartKey(202)), true, 'sign-out leaves other user storage untouched');
  // Calling sign-out clear with an explicit userId also clears that user while the active scope is signed_out.
  await cartMod.clearShopCartForSignOut(202);
  assert.equal(store.has(cartMod.shopCartKey(202)), false, 'explicit userId clears user 202 cart even without opening shop');
  // Explicit userId sign-out must NOT delete another active user's cart if that user already signed in.
  cartMod.setShopCartUser(303);
  cartMod.setQuantity(shopB, item2, 1000);
  await cartMod.storedCart();
  store.set(cartMod.shopCartKey(404), JSON.stringify(legacyCart));
  await cartMod.clearShopCartForSignOut(404);
  assert.equal(store.has(cartMod.shopCartKey(404)), false, 'explicit user 404 cart cleared');
  assert.equal(store.has(cartMod.shopCartKey(303)), true, 'active user 303 cart untouched by async user 404 sign-out');
  assert.equal(cartMod.useCart(303)?.merchantId, 2, 'active user 303 scope preserved');
  await cartMod.clearShopCartForSignOut(303);
  // While signed out, writes do not persist.
  cartMod.setQuantity(shopA, item1, 1000);
  assert.equal(await cartMod.currentCart(), null);
}

function createMapStoreAdapter(map, getOverride) {
  return {
    get: key => getOverride(key, map),
    set: (key, value) => { if (value === null) map.delete(key); else map.set(key, value); },
    delete: key => map.delete(key),
    has: key => map.has(key),
  };
}

async function verifyConcurrentCartLoadAndSwitch({ cartMod, store, shopB, item2, legacyCart }) {
  // Concurrent save() during an async load() must never be clobbered by the stale read.
  let releaseGet;
  const origGet = store.get.bind(store);
  const slowStore = new Map(store);
  slowStore.set(cartMod.shopCartKey(505), JSON.stringify(legacyCart));
  let firstRead = true; // only the load's read waits; later reads (storedCart) answer at once
  globalThis.__pilotCartStore = createMapStoreAdapter(slowStore, (key, map) => {
    if (key === cartMod.shopCartKey(505) && firstRead) {
      firstRead = false;
      return new Promise(r => { releaseGet = () => r(map.get(key) ?? null); });
    }
    return map.get(key) ?? null;
  });
  cartMod.setShopCartUser(505);
  const loading = cartMod.currentCart();
  await new Promise(r => setImmediate(r));
  cartMod.setQuantity(shopB, item2, 3000);
  releaseGet?.();
  await loading;
  assert.ok(releaseGet, 'the load really waited on the saved basket');
  assert.equal(cartMod.useCart(505)?.merchantId, 2, 'concurrent save wins over the stale read in memory');
  await cartMod.storedCart();
  assert.equal(JSON.parse(slowStore.get(cartMod.shopCartKey(505))).merchantId, 2, 'concurrent save wins on disk');

  // storedCart() must not return a previous user's cart if scope switches mid-read.
  let releaseRead;
  globalThis.__pilotCartStore = createMapStoreAdapter(slowStore, (key, map) => (
    key === cartMod.shopCartKey(505) ? new Promise(r => { releaseRead = () => r(map.get(key) ?? null); }) : origGet(key) ?? null
  ));
  const pendingStored = cartMod.storedCart(false, 505);
  await new Promise(r => setImmediate(r));
  cartMod.setShopCartUser(null);
  releaseRead?.();
  assert.equal(await pendingStored, null, 'storedCart returns current scope (null) after mid-read sign-out');
}

async function verifyStoredCartStaleRead({ cartMod, shopA, item1, legacyCart }) {
  // CL-06: storedCart() must not revert a concurrent setQuantity/setPolicy edit made during await storage.get(...).
  let releaseStaleStored;
  const staleCartJson = JSON.stringify(legacyCart);
  const liveStore = new Map([[cartMod.shopCartKey(606), staleCartJson]]);
  let delayNextGet = false;
  globalThis.__pilotCartStore = createMapStoreAdapter(liveStore, (key, map) => {
    if (key === cartMod.shopCartKey(606) && delayNextGet) {
      delayNextGet = false;
      return new Promise(r => { releaseStaleStored = () => r(staleCartJson); });
    }
    return map.get(key) ?? null;
  });
  cartMod.setShopCartUser(606);
  await cartMod.currentCart(606);
  delayNextGet = true;
  const readingStored = cartMod.storedCart(false, 606);
  await new Promise(r => setImmediate(r));
  cartMod.setPolicy(11, 'remove');
  cartMod.setQuantity(shopA, item1, 3000);
  releaseStaleStored?.();
  const afterStored = await readingStored;
  assert.ok(releaseStaleStored, 'storedCart waited on storage.get');
  assert.equal(afterStored?.lines[0].qtyMilli, 3000, 'storedCart returns live mutated quantity');
  assert.equal(afterStored?.lines[0].policy, 'remove', 'storedCart returns live mutated policy');
  assert.equal(cartMod.useCart(606)?.lines[0].qtyMilli, 3000, 'in-memory cart quantity is not reverted');
  assert.equal(cartMod.useCart(606)?.lines[0].policy, 'remove', 'in-memory cart policy is not reverted');
}

async function verifyStoredCartWriteDrain({ cartMod, shopA, item1 }) {
  // CL-06: an edit queued while storedCart() waits for an earlier write is not replaced by that earlier basket.
  const drainStore = new Map();
  let releaseWrite, slowWrite = true;
  globalThis.__pilotCartStore = {
    get: key => drainStore.get(key) ?? null,
    set: (key, value) => {
      const put = () => { if (value === null) drainStore.delete(key); else drainStore.set(key, value); };
      if (!slowWrite) return put();
      slowWrite = false;
      return new Promise(r => { releaseWrite = () => { put(); r(); }; });
    },
    delete: key => drainStore.delete(key),
    has: key => drainStore.has(key),
  };
  cartMod.setShopCartUser(707);
  await cartMod.currentCart(707);
  cartMod.setQuantity(shopA, item1, 1000);
  await new Promise(r => setImmediate(r));
  assert.ok(releaseWrite, 'the first write is still in flight');
  const draining = cartMod.storedCart(false, 707);
  await new Promise(r => setImmediate(r));
  cartMod.setQuantity(shopA, item1, 4000);
  releaseWrite();
  assert.equal((await draining)?.lines[0].qtyMilli, 4000, 'storedCart waits for the edit queued behind the first write');
  assert.equal(cartMod.useCart(707)?.lines[0].qtyMilli, 4000, 'the newer edit stays in memory');
  assert.equal(JSON.parse(drainStore.get(cartMod.shopCartKey(707))).lines[0].qtyMilli, 4000, 'and on disk');
}

test('P0-6 shop-cart isolates carts by userId, never adopts the unowned v1 cart, and clears on sign-out', async () => {
  const harness = await createShopCartHarness();
  try {
    await verifyLegacyCartRejection(harness);
    await verifyMultiUserCartIsolation(harness);
    await verifyConcurrentCartLoadAndSwitch(harness);
    await verifyStoredCartStaleRead(harness);
    await verifyStoredCartWriteDrain(harness);
  } finally {
    harness.cleanup();
  }
});

test('P1-1 defaultSubstituteQtyMilli and merchant order UI helpers', () => {
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 750 }, false), 1000);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 1500 }, false), 2000);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 250 }, false), 1000);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: false, qtyMilli: 60_000 }, true), 50_000);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: false, qtyMilli: 2000 }, true), 2000);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 1250 }, true), 1250);
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 25 }, true), 50, 'weighed <50g substituted with weighed item clamps to 50g');
  assert.equal(defaultSubstituteQtyMilli({ byWeight: true, qtyMilli: 60_000 }, true), 50_000);

  // Verify merchant order screen clamps qtyMilli unconditionally when chosen and prunes removed lineIds before Ready.
  const screenSrc = readFileSync(new URL('../src/app/merchant/order/[id].tsx', import.meta.url), 'utf8');
  assert.match(screenSrc, /substituteItemId:\s*Number\(substitute\),\s*qtyMilli/);
  assert.match(screenSrc, /const cleanPacking = prunePacking\(packing, liveIds\)/);
  assert.match(screenSrc, /packages:\s*cleanPacking/);
});

test('assignable-drivers checks orderPaused once and avoids double modeRefusal per driver', async () => {
  const drivers = [1, 2, 3, 4, 5].map(id => ({ id, name: `D${id}`, phone: `059900000${id}`, vehicle: 'car', plate: null, role: 'driver', status: 'active', approved_at: 1 }));
  for (const profileSwitching of [false, true]) {
    let pausedCalls = 0, modeCalls = 0;
    const handlers = new Map();
    registerAdminAssignRoutes((method, path, fn) => handlers.set(`${method} ${path}`, fn), {
      one: async sql => sql.includes('FROM orders') ? { id: 42, service: 'shop', price: 20, status: 'searching', driver_id: null, scheduled_for: null, shared: 0, option: null } : null,
      all: async () => drivers,
      run: async () => ({ changes: 1 }),
      db: { backend: 'sqlite', exec: async () => {}, one: async () => ({ role: 'admin', status: 'active', staff_role: null }) },
      fail: (s, m) => { throw Object.assign(new Error(m), { status: s }); },
      need: () => {},
      text: v => String(v ?? ''),
      enabledServices: ['ride', 'parcel', 'shop'],
      servesFor: () => ['ride', 'parcel', 'shop'],
      canTake: () => true,
      activeLoad: async () => [],
      driverRate: async () => 0.1,
      commissionOn: () => 2,
      guardCashCap: async () => {},
      safetyFree: async () => {},
      hasOpenOffer: async () => false,
      guardRideAssignment: async () => {},
      ensureAssignment: async () => {},
      assignedFrom: async () => {},
      getOrder: async () => ({}),
      queuePush: async () => {},
      permanentApprovalRequired: false,
      releaseBefore: 0,
      modeRefusal: async () => { modeCalls++; return null; },
      orderPaused: async () => { pausedCalls++; return false; },
      profileSwitching,
      eligibility: { guard: async () => {} },
      measured: async () => false,
    });
    const list = await handlers.get('GET /api/admin/orders/:id/assignable-drivers')({ user: { id: 1, role: 'admin' }, params: ['42'], body: {} });
    assert.equal(list.length, 5);
    assert.equal(pausedCalls, 1, `orderPaused checked once (profileSwitching=${profileSwitching})`);
    assert.equal(modeCalls, 5, `modeRefusal (which also keeps blocked pairs apart) called once per driver (profileSwitching=${profileSwitching})`);
  }
});

test('P0-1 sendExpoPush preserves urgency for cross-profile rewritten kinds', async () => {
  assert.equal(isUrgentPushKind('merchant_order'), true);
  assert.equal(isUrgentPushKind('shop_consent'), true);
  assert.equal(isUrgentPushKind('offer'), true);
  assert.equal(isUrgentPushKind('destination_request'), true);
  assert.equal(isUrgentPushKind('shop_update'), false);
  assert.equal(isUrgentPushKind('support_reply'), false);

  const prev = process.env.WIND_EXPO_PUSH_ENABLED;
  process.env.WIND_EXPO_PUSH_ENABLED = '1';
  const realFetch = globalThis.fetch;
  const payloads = [];
  globalThis.fetch = async (url, init) => {
    payloads.push(...JSON.parse(init.body));
    return Response.json({ data: [{ status: 'ok' }] });
  };
  try {
    await sendExpoPush({ expo_push_token: 'ExponentPushToken[urgent-rewrite]', user_id: 7 },
      JSON.stringify({ kind: 'shop_profile_update', order: 0, url: '/profiles?notice=abc', lang: 'en' }), 3600, true);
    await sendExpoPush({ expo_push_token: 'ExponentPushToken[normal-rewrite]', user_id: 7 },
      JSON.stringify({ kind: 'shop_profile_update', order: 0, url: '/profiles?notice=def', lang: 'en' }), 3600, false);
    assert.equal(payloads[0].priority, 'high');
    assert.equal(payloads[0].data.kind, 'shop_profile_update');
    assert.equal(payloads[1].priority, 'normal');
  } finally {
    globalThis.fetch = realFetch;
    if (prev === undefined) delete process.env.WIND_EXPO_PUSH_ENABLED; else process.env.WIND_EXPO_PUSH_ENABLED = prev;
  }
});

async function createPilot50Harness() {
  const dir = mkdtempSync(join(tmpdir(), 'wind-pilot50-e2e-'));
  const savedEnv = { ...process.env };
  Object.assign(process.env, {
    NODE_ENV: 'production',
    DB_PATH: join(dir, 'pilot.db'),
    WIND_IDENTITY_MODE: 'self-service',
    WIND_ENABLED_SERVICES: 'ride,parcel,shop',
    WIND_PROFILE_SWITCHING: '1',
    WIND_SHOP_TOWN: 'tulkarm',
    WIND_EXPO_PUSH_ENABLED: '1',
    WIND_MIN_CLIENT_BUILD: '10107',
    WIND_CONTACT_VERIFICATION_REQUIRED: 'false',
    WIND_TRUST_PROXY: '0',
    SUPPORT_CONTACT: 'help@wind-qa.invalid',
    WIND_PUSH_SUBJECT: 'mailto:help@wind-qa.invalid',
  });
  delete process.env.WIND_DATABASE_URL;
  delete process.env.EXPO_ACCESS_TOKEN;

  const { server, persistence, promote, shopSweep, seedCheckpoints, shutdown } = await import('../server/main.ts');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const proxy = await privateControlProxy(server.address().port);
  const realFetch = globalThis.fetch;
  const expoSent = [];
  globalThis.fetch = (url, init) => {
    if (String(url) !== 'https://exp.host/--/api/v2/push/send') return realFetch(url, init);
    expoSent.push(...JSON.parse(init.body));
    return Promise.resolve(Response.json({ data: [{ status: 'ok' }] }));
  };
  const pendingPushes = new Set();
  const origDetached = persistence.detached.bind(persistence);
  persistence.detached = work => {
    const running = origDetached(work);
    pendingPushes.add(running);
    void running.then(() => pendingPushes.delete(running), () => pendingPushes.delete(running));
    return running;
  };
  const settlePushes = async () => { while (pendingPushes.size) await Promise.allSettled([...pendingPushes]); };

  const call = async (path, token, body, { revision, expected = 200, code } = {}) => {
    const res = await realFetch(`${proxy.origin}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wind-Client': '10107',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(revision !== undefined && { 'X-Wind-Mode-Revision': String(revision) }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = await res.json();
    assert.equal(res.status, expected, `${path} -> ${res.status} ${JSON.stringify(parsed)}`);
    if (code) assert.equal(parsed.error, code);
    return parsed;
  };
  const password = 'Pilot50-Password-123';
  const reg = (suffix, extra) => call('/auth/register', null, {
    phone: `05997710${suffix}`, name: `Pilot User ${suffix}`, password, consent: true, ...extra,
  });
  const login = suffix => call('/auth/login', null, { phone: `05997710${suffix}`, password });
  const switchTo = async (token, mode, rev) => (await call('/session/mode', token, { mode, expectedRevision: rev })).accountProfile;
  const cleanup = async () => {
    await settlePushes();
    globalThis.fetch = realFetch;
    proxy.close();
    await shutdown();
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
    rmSync(dir, { recursive: true, force: true });
  };
  return { persistence, promote, shopSweep, seedCheckpoints, expoSent, settlePushes, call, reg, login, switchTo, cleanup };
}

function splitDualSessions(loginA, loginB) {
  const isACaptain = loginA.accountProfile.mode === 'captain';
  const cap = isACaptain ? loginA : loginB;
  const personal = isACaptain ? loginB : loginA;
  return {
    dualCapTok: cap.token,
    dualCapRev: cap.accountProfile.revision,
    dualPerTok: personal.token,
    dualPerRev: personal.accountProfile.revision,
  };
}

async function seedPilot50Actors(ctx) {
  const { call, reg, login, switchTo, persistence, promote, seedCheckpoints } = ctx;
  const adminReg = await reg('01');
  await persistence.run('UPDATE users SET phone_verified_at = ? WHERE id = ?', Date.now(), adminReg.user.id);
  await promote('0599771001');
  process.env.WIND_CONTROL_OWNER_ID = String(adminReg.user.id);
  const admin = (await login('01')).token;
  await seedCheckpoints();

  const dualReg = await reg('02', { role: 'driver', vehicle: 'car', plate: 'P50-2' });
  const captainReg = await reg('03', { role: 'driver', vehicle: 'car', plate: 'P50-3' });
  const buyer = (await reg('04')).token;
  const approveCaptain = async id => {
    const review = (await call('/admin/users?role=driver', admin)).find(u => u.id === id).captainApproval;
    await call(`/admin/users/${id}/approve`, admin, {
      expectedApplicationId: review.applicationId, expectedRevision: review.revision, expectedState: review.state,
    });
  };
  await approveCaptain(dualReg.user.id);
  await approveCaptain(captainReg.user.id);

  const dual = splitDualSessions(await login('02'), await login('02'));
  const capLogin = await login('03');
  const capTok = capLogin.token, capRev = capLogin.accountProfile.revision;
  await call('/session/captain/availability', capTok, { online: true, expectedRevision: capRev });

  const { merchant } = await call('/merchant/apply', dual.dualPerTok, {
    name: 'Pilot Market', category: 'grocery', city: 'tulkarm', point: { latitude: 32.312, longitude: 35.029 },
    phone: '0599771002', licenceNo: 'PM-50', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 30 * 86_400_000,
  }, { revision: dual.dualPerRev });
  const hours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 0, closeMinute: 1440 }));
  await callReviewedMerchantForAccount(call, `/admin/merchants/${merchant.id}`, admin, { status: 'active', minOrderAgorot: 500 });
  const dualShop = await login('02');
  const shopRev = (await switchTo(dualShop.token, 'shop', dualShop.accountProfile.revision)).revision;
  const shopTok = dualShop.token;

  const tomatoes = await call('/merchant/items', shopTok, { section: 'Produce', nameAr: 'بندورة', nameEn: 'Tomatoes', priceAgorot: 800, byWeight: true, requestId: randomUUID() }, { revision: shopRev });
  const cheese = await call('/merchant/items', shopTok, { section: 'Dairy', nameAr: 'جبنة', nameEn: 'Cheese', priceAgorot: 1500, byWeight: false, requestId: randomUUID() }, { revision: shopRev });
  const bread = await call('/merchant/items', shopTok, { section: 'Bakery', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 1000, byWeight: false, requestId: randomUUID() }, { revision: shopRev });
  await call('/merchant/settings', shopTok, { paused: false, hours }, { revision: shopRev });

  const ownerPersonalPush = 'ExponentPushToken[pilot50-owner-personal]';
  const buyerPush = 'ExponentPushToken[pilot50-buyer-personal]';
  const capPush = 'ExponentPushToken[pilot50-captain-mode]';
  await call('/push/native/register', dual.dualPerTok, { expoPushToken: ownerPersonalPush, deviceId: randomUUID(), platform: 'android', lang: 'en' });
  await call('/push/native/register', buyer, { expoPushToken: buyerPush, deviceId: randomUUID(), platform: 'android', lang: 'en' });
  await call('/push/native/register', capTok, { expoPushToken: capPush, deviceId: randomUUID(), platform: 'android', lang: 'en' });

  return {
    admin, dualReg, ...dual, buyer, capTok, capRev, merchant, shopTok, shopRev,
    tomatoes, cheese, bread, ownerPersonalPush, buyerPush, dropoff: { latitude: 32.315, longitude: 35.025 },
  };
}

async function verifyWeightAndApprovalFlow({ ctx, actors }) {
  const { call, expoSent, settlePushes, persistence, shopSweep } = ctx;
  const { merchant, buyer, shopTok, shopRev, capTok, capRev, tomatoes, bread, ownerPersonalPush, buyerPush, dropoff } = actors;
  // --- P0-1: merchant_order rewritten to shop_profile_update preserves priority: 'high' ---
  expoSent.length = 0;
  let order = await call('/orders', buyer, {
    service: 'shop', merchantId: merchant.id, dropoffCity: 'tulkarm', dropoffPoint: dropoff,
    dropoffNote: 'Door', contact: '0599771004', requestId: randomUUID(),
    lines: [
      { itemId: tomatoes.id, qtyMilli: 1500, policy: 'ask_first' }, // 1.5kg = 1200 agorot
      { itemId: bread.id, qtyMilli: 1000, policy: 'ask_first' }, // 1 unit = 1000 agorot
    ],
  }, { revision: 0 });
  await settlePushes();
  const merchantOrderPush = expoSent.find(m => m.to === ownerPersonalPush);
  assert.ok(merchantOrderPush, 'shop owner in Personal mode receives merchant_order push');
  assert.equal(merchantOrderPush.data.kind, 'shop_profile_update');
  assert.equal(merchantOrderPush.priority, 'high', 'P0-1: rewritten merchant_order keeps high FCM priority');

  // Accept and start preparing (non-urgent shop_update -> normal priority).
  expoSent.length = 0;
  await call(`/merchant/orders/${order.id}/accept`, shopTok, { prepMinutes: 1 }, { revision: shopRev });
  await call(`/merchant/orders/${order.id}/preparing`, shopTok, {}, { revision: shopRev });
  await settlePushes();
  const updatePush = expoSent.find(m => m.to === buyerPush && m.data.kind === 'shop_update');
  assert.ok(updatePush);
  assert.equal(updatePush.priority, 'normal', 'non-urgent shop_update stays normal priority');

  // --- P1-3: Actual weight updates BOTH finalAgorot AND qtyMilli (in-cap AND consent-approved) ---
  order = await call(`/orders/${order.id}`, shopTok);
  const tomatoLine = order.shop.lines.find(l => l.itemId === tomatoes.id);
  order = await call(`/merchant/orders/${order.id}/lines/${tomatoLine.id}`, shopTok, { weightGrams: 1625 }, { revision: shopRev });
  const weighedDirect = order.shop.lines.find(l => l.id === tomatoLine.id);
  assert.equal(weighedDirect.finalAgorot, 1300);
  assert.equal(weighedDirect.qtyMilli, 1625, 'P1-3: in-cap weight updates qtyMilli alongside finalAgorot');

  // Over-cap weight triggers awaiting_approval; release order to searching first so we also test P0-3!
  await persistence.run('UPDATE shop_orders SET dispatch_at = ? WHERE order_id = ?', Date.now() - 1000, order.id);
  await shopSweep();
  assert.ok((await call('/jobs', capTok)).some(j => j.id === order.id), 'released shop order is visible before awaiting_approval');
  order = await call(`/merchant/orders/${order.id}/lines/${tomatoLine.id}`, shopTok, { weightGrams: 3000 }, { revision: shopRev });
  assert.equal(order.shop.state, 'awaiting_approval');

  // --- P0-3 (accountModes=true): awaiting_approval shop order hidden from /api/jobs & refused on accept ---
  assert.equal((await call('/jobs', capTok)).some(j => j.id === order.id), false, 'P0-3: awaiting_approval order hidden from /api/jobs');
  await call(`/jobs/${order.id}/accept`, capTok, {}, { revision: capRev, expected: 404, code: 'not_found' });

  // Customer approves over-cap weight -> qtyMilli updates to 3000 & order reappears for captain.
  const weightChange = (await call(`/orders/${order.id}`, buyer)).shop.change;
  await call(`/orders/${order.id}/shop/consent`, buyer, { changeId: weightChange.id, decision: 'approve' }, { revision: 0 });
  order = await call(`/orders/${order.id}`, shopTok);
  const weighedConsented = order.shop.lines.find(l => l.id === tomatoLine.id);
  assert.equal(weighedConsented.finalAgorot, 2400);
  assert.equal(weighedConsented.qtyMilli, 3000, 'P1-3: consent-approved weight updates qtyMilli alongside finalAgorot');
  assert.ok((await call('/jobs', capTok)).some(j => j.id === order.id), 'order reappears on /api/jobs after consent approval');
  return order;
}

async function verifySubstitutionAndPackingFlow({ ctx, actors }) {
  const { call } = ctx;
  const { merchant, buyer, shopTok, shopRev, tomatoes, cheese, bread, dropoff } = actors;
  // --- P1-1: Substituting weighed (qtyMilli=750) -> counted succeeds without 400 invalid_input ---
  let subOrder = await call('/orders', buyer, {
    service: 'shop', merchantId: merchant.id, dropoffCity: 'tulkarm', dropoffPoint: dropoff,
    dropoffNote: 'Door', contact: '0599771004', requestId: randomUUID(),
    lines: [
      { itemId: tomatoes.id, qtyMilli: 750, policy: 'similar' }, // 0.75 kg weighed
      { itemId: bread.id, qtyMilli: 1000, policy: 'similar' },
    ],
  }, { revision: 0 });
  await call(`/merchant/orders/${subOrder.id}/accept`, shopTok, { prepMinutes: 10 }, { revision: shopRev });
  await call(`/merchant/orders/${subOrder.id}/preparing`, shopTok, {}, { revision: shopRev });
  subOrder = await call(`/orders/${subOrder.id}`, shopTok);
  const weighedSubLine = subOrder.shop.lines.find(l => l.itemId === tomatoes.id);
  // Explicit invalid qtyMilli still 400s.
  await call(`/merchant/orders/${subOrder.id}/lines/${weighedSubLine.id}`, shopTok, { substituteItemId: cheese.id, qtyMilli: 750 }, { revision: shopRev, expected: 400, code: 'invalid_input' });
  // Omitted qtyMilli defaults cleanly to 1000 (1 unit) for counted substitute!
  subOrder = await call(`/merchant/orders/${subOrder.id}/lines/${weighedSubLine.id}`, shopTok, { substituteItemId: cheese.id }, { revision: shopRev });
  if (subOrder.shop.state === 'awaiting_approval') {
    const ch = (await call(`/orders/${subOrder.id}`, buyer)).shop.change;
    await call(`/orders/${subOrder.id}/shop/consent`, buyer, { changeId: ch.id, decision: 'approve' }, { revision: 0 });
    subOrder = await call(`/orders/${subOrder.id}`, shopTok);
  }
  const substituted = subOrder.shop.lines.find(l => l.itemId === cheese.id && !l.removed);
  assert.ok(substituted, 'P1-1: weighed -> counted substitution succeeded');
  assert.equal(substituted.qtyMilli, 1000);

  // --- P1-2: Removing a line and submitting pruned open bag succeeds; stale removed lineId 400s ---
  const breadLine = subOrder.shop.lines.find(l => l.itemId === bread.id && !l.removed);
  await call(`/merchant/orders/${subOrder.id}/lines/${breadLine.id}`, shopTok, { remove: true }, { revision: shopRev });
  await call(`/merchant/orders/${subOrder.id}/ready`, shopTok, {
    packages: [{ sealed: false, lineIds: [substituted.id, breadLine.id] }],
  }, { revision: shopRev, expected: 400, code: 'invalid_input' });
  const readyOrder = await call(`/merchant/orders/${subOrder.id}/ready`, shopTok, {
    packages: [{ sealed: false, lineIds: [substituted.id] }],
  }, { revision: shopRev });
  assert.equal(readyOrder.shop.state, 'ready', 'P1-2: pruned packing bags mark order ready cleanly');
}

async function verifyCaptainDemotionAndConsentPush({ ctx, actors }) {
  const { call, switchTo, persistence, expoSent, settlePushes } = ctx;
  const { buyer, dualReg, dualCapTok, dualCapRev, dualPerTok, dualPerRev, merchant, shopTok, shopRev, bread, cheese, dropoff } = actors;
  // --- P0-2 (HTTP flow): Captain->Shop switch & Captain going offline both delete order_offers ---
  const rideOrder = await call('/orders', buyer, {
    service: 'ride', pickupCity: 'tulkarm', dropoffCity: 'nablus', option: '1', shared: false,
    pickupNote: 'A', dropoffNote: 'B', contact: '0599771004', pricing: 'smart', requestId: randomUUID(),
  }, { revision: 0 });
  await call('/session/captain/availability', dualCapTok, { online: true, expectedRevision: dualCapRev });
  await call(`/jobs/${rideOrder.id}/offer`, dualCapTok, { price: rideOrder.recommendedPrice }, { revision: dualCapRev });
  assert.equal((await persistence.one('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = ?', dualReg.user.id)).n, 1);
  await call('/session/captain/availability', dualCapTok, { online: false, expectedRevision: dualCapRev });
  assert.equal((await persistence.one('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = ?', dualReg.user.id)).n, 0,
    'P0-2: manual captain offline withdraws open offers');
  await call('/session/captain/availability', dualCapTok, { online: true, expectedRevision: dualCapRev });
  await call(`/jobs/${rideOrder.id}/offer`, dualCapTok, { price: rideOrder.recommendedPrice }, { revision: dualCapRev });
  assert.equal((await persistence.one('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = ?', dualReg.user.id)).n, 1);
  await switchTo(dualCapTok, 'shop', dualCapRev);
  assert.equal((await persistence.one('SELECT COUNT(*) AS n FROM order_offers WHERE driver_id = ?', dualReg.user.id)).n, 0,
    'P0-2: Captain -> Shop mode switch withdraws open offers');

  // --- P0-1: offer & shop_consent cross-profile urgency ---
  const dualShopPush = 'ExponentPushToken[pilot50-dual-shop-mode]';
  await call('/push/native/register', shopTok, { expoPushToken: dualShopPush, deviceId: randomUUID(), platform: 'android', lang: 'en' });
  const ownShopOrder = await call('/orders', dualPerTok, {
    service: 'shop', merchantId: merchant.id, dropoffCity: 'tulkarm', dropoffPoint: dropoff,
    dropoffNote: 'Door', contact: '0599771002', requestId: randomUUID(),
    lines: [{ itemId: bread.id, qtyMilli: 1000, policy: 'ask_first' }],
  }, { revision: dualPerRev });
  await call(`/merchant/orders/${ownShopOrder.id}/accept`, shopTok, { prepMinutes: 10 }, { revision: shopRev });
  await call(`/merchant/orders/${ownShopOrder.id}/preparing`, shopTok, {}, { revision: shopRev });
  const ownLine = (await call(`/orders/${ownShopOrder.id}`, shopTok)).shop.lines.find(l => !l.removed);
  expoSent.length = 0;
  await call(`/merchant/orders/${ownShopOrder.id}/lines/${ownLine.id}`, shopTok, { substituteItemId: cheese.id }, { revision: shopRev });
  await settlePushes();
  const consentCrossPush = expoSent.find(m => m.to === dualShopPush && m.data.kind === 'profile_update');
  assert.ok(consentCrossPush, 'shop_consent rewritten to profile_update for device currently in Shop mode');
  assert.equal(consentCrossPush.priority, 'high', 'P0-1: rewritten shop_consent keeps high FCM priority');
  return dualShopPush;
}

async function verifySupportReplyAndQueryBatching({ ctx, actors, order, dualShopPush }) {
  const { call, reg, persistence, expoSent, settlePushes } = ctx;
  const { admin, buyer, shopTok, merchant, bread, ownerPersonalPush, buyerPush, dropoff } = actors;
  // --- P0-5: Support reply pushes delivered cleanly for shop-linked tickets & deep-link to /support ---
  const shopTicket = await call('/support/messages', shopTok, { body: 'Need help with shop order', orderId: order.id, requestId: randomUUID() });
  const buyerTicket = await call('/support/messages', buyer, { body: 'Need help with my order', orderId: order.id, requestId: randomUUID() });
  expoSent.length = 0;
  await call(`/admin/support/${shopTicket.thread.id}/reply`, admin, { body: 'We checked your shop order.', requestId: randomUUID() });
  await call(`/admin/support/${buyerTicket.thread.id}/reply`, admin, { body: 'We checked your order.', requestId: randomUUID() });
  await settlePushes();
  const ownerSupportPushes = expoSent.filter(m => m.to === dualShopPush || m.to === ownerPersonalPush);
  assert.ok(ownerSupportPushes.length >= 2, 'P0-5: shop owner receives support_reply on both Shop and Personal sessions (never dropped)');
  for (const p of ownerSupportPushes) {
    assert.equal(p.data.kind, 'support_reply');
    assert.equal(p.data.url, '/support', 'P0-5: shop owner support_reply deep-links to /support');
  }
  const buyerSupportPush = expoSent.find(m => m.to === buyerPush);
  assert.ok(buyerSupportPush, 'P0-5: customer receives support_reply');
  assert.equal(buyerSupportPush.data.kind, 'support_reply');
  assert.equal(buyerSupportPush.data.url, '/support', 'P0-5: customer support_reply deep-links to /support (not /order/:id)');

  // --- P0-4: Query count verification for /api/roads, /api/merchant/orders, /api/me ---
  let sqlQueries = 0;
  const origAll = persistence.all.bind(persistence);
  const origOne = persistence.one.bind(persistence);
  persistence.all = async (...args) => { sqlQueries++; return origAll(...args); };
  persistence.one = async (...args) => { sqlQueries++; return origOne(...args); };
  try {
    sqlQueries = 0;
    const roadsList = await call('/roads', buyer);
    assert.ok(roadsList.length >= 11, 'pilot checkpoints seeded');
    assert.ok(sqlQueries <= 4, `P0-4: /api/roads batched (ran ${sqlQueries} queries for ${roadsList.length} checkpoints, not 1+2N)`);

    sqlQueries = 0;
    const merchantOrdersBefore = await call('/merchant/orders', shopTok);
    const qBefore = sqlQueries;
    assert.ok(merchantOrdersBefore.orders.length >= 3);
    // Place 3 more shop orders from a fresh buyer and confirm /api/merchant/orders query count stays O(1) batched (not O(N)).
    const buyer2 = (await reg('05')).token;
    for (let i = 0; i < 3; i++) {
      await call('/orders', buyer2, {
        service: 'shop', merchantId: merchant.id, dropoffCity: 'tulkarm', dropoffPoint: dropoff,
        dropoffNote: `Door ${i}`, contact: '0599771005', requestId: randomUUID(),
        lines: [{ itemId: bread.id, qtyMilli: 1000, policy: 'remove' }],
      }, { revision: 0 });
    }
    sqlQueries = 0;
    const merchantOrdersAfter = await call('/merchant/orders', shopTok);
    const qAfter = sqlQueries;
    assert.equal(merchantOrdersAfter.orders.length, merchantOrdersBefore.orders.length + 3);
    assert.ok(qAfter - qBefore <= 3, `P0-4: /api/merchant/orders stays batched as order count grows (${qBefore} -> ${qAfter} queries for +3 orders)`);
  } finally {
    persistence.all = origAll;
    persistence.one = origOne;
  }
}

test('End-to-end profile mode (accountModes=true): P0-1, P0-2, P0-3, P0-4, P0-5, P1-1, P1-2, P1-3', async () => {
  const ctx = await createPilot50Harness();
  try {
    const actors = await seedPilot50Actors(ctx);
    const order = await verifyWeightAndApprovalFlow({ ctx, actors });
    await verifySubstitutionAndPackingFlow({ ctx, actors });
    const dualShopPush = await verifyCaptainDemotionAndConsentPush({ ctx, actors });
    await verifySupportReplyAndQueryBatching({ ctx, actors, order, dualShopPush });
  } finally {
    await ctx.cleanup();
  }
});

test('P0-3 (accountModes=false / PG-parity mode): awaiting_approval shop orders hidden from /api/jobs & refused on accept/assign', () => {
  // Run in an isolated child process with WIND_PROFILE_SWITCHING=0 so accountModes=false.
  const dir = mkdtempSync(join(tmpdir(), 'wind-p03-legacy-'));
  const script = `
    import assert from 'node:assert/strict';
    import { randomUUID } from 'node:crypto';
    import { apiCaller } from './tests/support/api.mjs';
    const { server, persistence, promote, shopSweep, shutdown } = await import('./server/main.ts');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    const call = apiCaller(() => base);
    try {
      const admin = await call('/auth/register', { body: { phone: '0599772001', name: 'Admin', password: 'Pilot50-Password-123', consent: true } });
      await promote('0599772001');
      admin.token = (await call('/auth/login', { body: { phone: '0599772001', password: 'Pilot50-Password-123' } })).token;
      const owner = await call('/auth/register', { body: { phone: '0599772002', name: 'ShopOwner', password: 'Pilot50-Password-123', consent: true } });
      const buyer = await call('/auth/register', { body: { phone: '0599772003', name: 'Buyer', password: 'Pilot50-Password-123', consent: true } });
      const captain = await call('/auth/register', { body: { phone: '0599772004', name: 'Captain', password: 'Pilot50-Password-123', role: 'driver', vehicle: 'car', consent: true } });
      await call('/admin/users/' + captain.user.id + '/approve', { token: admin.token, body: {} });

      const { merchant } = await call('/merchant/apply', { token: owner.token, body: {
        name: 'Legacy Shop', category: 'grocery', city: 'tulkarm', point: { latitude: 32.312, longitude: 35.029 },
        phone: '0599772002', licenceNo: 'L-P03', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 86400000,
      } });
      await callReviewedMerchant(call, '/admin/merchants/' + merchant.id, { token: admin.token, body: { status: 'active', minOrderAgorot: 500 } });
      const item1 = await call('/merchant/items', { token: owner.token, body: { section: 'A', nameAr: 'بندورة', nameEn: 'Tomatoes', priceAgorot: 800, byWeight: true } });
      const item2 = await call('/merchant/items', { token: owner.token, body: { section: 'A', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 1000, byWeight: false } });
      const order = await call('/orders', { token: buyer.token, body: {
        service: 'shop', merchantId: merchant.id, dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.315, longitude: 35.025 },
        dropoffNote: 'Door', contact: '0599772003', requestId: randomUUID(),
        lines: [{ itemId: item1.id, qtyMilli: 1000, policy: 'ask_first' }],
      } });
      await call('/merchant/orders/' + order.id + '/accept', { token: owner.token, body: { prepMinutes: 1 } });
      await call('/merchant/orders/' + order.id + '/preparing', { token: owner.token, body: {} });
      await persistence.run('UPDATE shop_orders SET dispatch_at = ? WHERE order_id = ?', Date.now() - 1000, order.id);
      await shopSweep();
      assert.ok((await call('/jobs', { token: captain.token })).some(j => j.id === order.id), 'visible while preparing');

      const line = (await call('/orders/' + order.id, { token: owner.token })).shop.lines[0];
      await call('/merchant/orders/' + order.id + '/lines/' + line.id, { token: owner.token, body: { substituteItemId: item2.id } });
      assert.equal((await call('/orders/' + order.id, { token: owner.token })).shop.state, 'awaiting_approval');

      assert.equal((await call('/jobs', { token: captain.token })).some(j => j.id === order.id), false, 'P0-3: hidden from /api/jobs when accountModes=false');
      await call('/jobs/' + order.id + '/accept', { token: captain.token, body: {}, expect: 404 });
      await call('/admin/orders/' + order.id + '/assign', { token: admin.token, body: { driverId: captain.user.id, reason: 'Trying to assign paused shop order' }, expect: 409 });
    } finally {
      await shutdown();
    }
  `;
  try {
    const childEnv = { ...process.env };
    delete childEnv.WIND_IDENTITY_MODE;
    delete childEnv.WIND_CONTROL_OWNER_ID;
    delete childEnv.WIND_MIN_CLIENT_BUILD;
    delete childEnv.WIND_DATABASE_URL;
    const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], {
      cwd: new URL('..', import.meta.url),
      env: {
        ...childEnv,
        NODE_ENV: 'test',
        DB_PATH: join(dir, 'p03.db'),
        WIND_ENABLED_SERVICES: 'ride,parcel,shop',
        WIND_PROFILE_SWITCHING: '0',
        WIND_SHOP_TOWN: 'tulkarm',
      },
      encoding: 'utf8',
      timeout: 45_000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
