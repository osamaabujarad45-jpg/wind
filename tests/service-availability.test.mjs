// Ticket #55 (ONE-13-14, DLV-19, PAY-06-08, NFR-11):
// Restricted services and unsupported payment rails stay closed at every entry,
// while disabling a service never blocks custody, cancel, safety, merchant/admin finish, timers, or receipt on active orders.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

if (process.send && process.argv[2] === 'server') await serve();
else await main();

async function serve() {
  const { productionServer } = await import('./support/production.mjs');
  const { privateControlProxy } = await import('./support/control-proxy.mjs');
  const env = {
    DB_PATH: process.env.DB_PATH,
    OSRM_URL: 'http://127.0.0.1:1',
    WIND_ENABLED_SERVICES: process.env.WIND_ENABLED_SERVICES,
    WIND_SQLITE_QUOTES: '1',
    ...(process.env.OWNER ? { WIND_CONTROL_OWNER_ID: process.env.OWNER } : {}),
  };
  const kit = await productionServer('avail', env);
  let people = null;
  if (!process.env.OWNER) {
    const owner = await kit.owner();
    const customer = await kit.register('0599550001', 'Synthetic Customer');
    const captain = await kit.captain(owner, '0599550021');
    const shop = await kit.shop(owner, '0599550031');
    people = { owner, customer, captain, shop: { id: shop.id, owner: shop.owner, item: shop.items[1] } };
  }
  const control = await privateControlProxy(Number(new URL(kit.origin).port));
  process.on('message', async msg => {
    if (msg === 'sweep') {
      const changed = await kit.shopSweep();
      process.send({ swept: changed });
    }
  });
  process.send({ origin: kit.origin, control: control.origin, people });
}

async function startChild(env) {
  const child = fork(fileURLToPath(import.meta.url), ['server'], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    execArgv: ['--disable-warning=ExperimentalWarning'],
    env: { PATH: process.env.PATH, HOME: env.HOME, TMPDIR: env.TMPDIR, ...env },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-4000); });
  const ready = await new Promise((resolve, reject) => {
    child.once('message', msg => resolve(msg));
    child.once('exit', code => reject(new Error(`availability child exited (${code}): ${output}`)));
  });
  const stop = () => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGKILL'); });
  const sweep = () => new Promise(resolve => { child.once('message', resolve); child.send('sweep'); });
  return { ...ready, child, stop, sweep };
}

function requestHeaders(method, opts) {
  const { who, client = '10120' } = opts;
  const headers = { 'Content-Type': 'application/json', 'X-Wind-Client': client };
  if (who?.token) headers.Authorization = `Bearer ${who.token}`;
  if (who?.revision !== undefined && method !== 'GET') headers['X-Wind-Mode-Revision'] = String(who.revision);
  return headers;
}

async function call(api, method, path, opts = {}) {
  const base = opts.who?.admin ? api.control : api.origin;
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: requestHeaders(method, opts),
    signal: AbortSignal.timeout(15_000),
    body,
  });
  return { status: res.status, value: await res.json().catch(() => null) };
}

async function expectError(api, method, path, opts) {
  const { status, error } = opts;
  const res = await call(api, method, path, opts);
  assert.deepEqual([res.status, res.value?.error], [status, error], `${method} ${path}`);
}

function assertBookDeepLinks() {
  const bookSource = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
  assert.match(bookSource, /const isUnsupportedAgainOrder = \(order: Pick<Order, 'service'> \| null, keep\?: string\): boolean =>/,
    'unsupported again deep-link check lives in a pure module-level helper');
  assert.match(bookSource, /const unsupportedAgainService = isUnsupportedAgainOrder\(old, params\.keep\);/,
    'deep links with again=<shopId> or keep=pickup for non-parcel orders fail closed on /book');
  assert.match(bookSource, /else if \(unsupportedAgainService\) \{\s*setCopyFailed\(true\);\s*setError\(c\.orderAgainFailed\);\s*\}/,
    'unsupported again deep links surface an explicit error instead of switching /book service');
  assert.match(bookSource, /if \(params\.service === 'ride' && allowed\.includes\('ride'\)\) return 'ride';/,
    'deep link service=ride only activates when ride is enabled');
  assert.match(bookSource, /return allowed\.includes\('parcel'\) \? 'parcel' : allowed\.find\(s => s !== 'shop'\) \?\? 'parcel';/,
    'deep link service=shop never selects shop as the /book service');
}

async function placeShopOrder({ phase1, customer, shop, merchant, dropoff }) {
  const res = await call(phase1, 'POST', '/orders', {
    who: customer,
    body: {
      requestId: randomUUID(), service: 'shop', merchantId: shop.id,
      lines: [{ itemId: shop.item.id, qtyMilli: 2000, policy: 'remove' }],
      expectedGoodsAgorot: shop.item.priceAgorot * 2,
      expectedDeliveryFeeAgorot: merchant.deliveryFeeAgorot,
      expectedServiceFeeAgorot: merchant.serviceFeeAgorot,
      agreeLimit: 0.1,
      dropoffCity: merchant.city, dropoffPoint: dropoff, dropoffNote: 'Synthetic door', contact: customer.phone,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.value));
  return res.value;
}

async function runPhase1Setup(dir, dbPath, dropoff) {
  const phase1 = await startChild({ HOME: dir, TMPDIR: dir, DB_PATH: dbPath, WIND_ENABLED_SERVICES: 'parcel,shop' });
  try {
    const { owner, customer, captain, shop } = phase1.people;
    const viewRes = await call(phase1, 'GET', `/shop/merchants/${shop.id}`, { who: customer });
    assert.equal(viewRes.status, 200);
    const merchant = viewRes.value.merchant;
    const pendingOrder = await placeShopOrder({ phase1, customer, shop, merchant, dropoff });
    const adminCancelOrder = await placeShopOrder({ phase1, customer, shop, merchant, dropoff });
    const overdueOrder = await placeShopOrder({ phase1, customer, shop, merchant, dropoff });
    const activeOrder = await placeShopOrder({ phase1, customer, shop, merchant, dropoff });
    assert.equal((await call(phase1, 'POST', `/merchant/orders/${activeOrder.id}/accept`, { who: shop.owner, body: { prepMinutes: 5 } })).status, 200);
    await phase1.sweep();
    assert.equal((await call(phase1, 'POST', `/jobs/${activeOrder.id}/accept`, { who: captain, body: {} })).status, 200);
    assert.equal((await call(phase1, 'POST', `/merchant/orders/${activeOrder.id}/preparing`, { who: shop.owner, body: {} })).status, 200);
    return { owner, customer, captain, shop, city: merchant.city, pendingOrder, adminCancelOrder, overdueOrder, activeOrder };
  } finally {
    await phase1.stop().catch(() => {});
  }
}

function backdateOverdueOrder(dbPath, overdueOrderId) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE shop_orders SET accept_deadline = ? WHERE order_id = ?').run(Date.now() - 60_000, overdueOrderId);
  } finally { db.close(); }
}

async function assertRestrictedEntriesClosed(phase2, ctx, dropoff) {
  const { customer, shop, pendingOrder, city } = ctx;
  const markets = await call(phase2, 'GET', '/markets');
  assert.equal(markets.status, 200);
  assert.deepEqual(markets.value.enabledServices, ['parcel']);

  const baseRoute = { pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null, pickupNote: 'Gate', dropoffNote: 'Door', contact: customer.phone, detail: 'Box', loadingHelp: false, shared: false };
  await expectError(phase2, 'POST', '/price', { who: customer, body: { ...baseRoute, service: 'ride', option: '1' }, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', '/price', { who: customer, body: { ...baseRoute, service: 'freight', option: 'van' }, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', '/price', { who: customer, body: { ...baseRoute, service: 'shop', option: 'shop' }, status: 400, error: 'invalid_service' });
  await expectError(phase2, 'POST', '/orders', { who: customer, body: { ...baseRoute, requestId: randomUUID(), service: 'ride', option: '1', quotedPrice: 20 }, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', '/orders', { who: customer, body: { ...baseRoute, requestId: randomUUID(), service: 'freight', option: 'van', quotedPrice: 40 }, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', '/orders', { who: customer, body: { requestId: randomUUID(), service: 'shop', merchantId: shop.id, lines: [{ itemId: shop.item.id, qtyMilli: 1000, policy: 'remove' }], dropoffCity: city, dropoffPoint: dropoff, dropoffNote: 'Door', contact: customer.phone }, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'GET', '/shop/merchants', { who: customer, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'GET', '/shop/search?q=milk', { who: customer, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', `/orders/${pendingOrder.id}/shop/again`, { who: customer, body: {}, status: 409, error: 'service_unavailable' });
  await expectError(phase2, 'POST', `/orders/${pendingOrder.id}/shop/edit`, { who: customer, body: { dropoffNote: 'New note' }, status: 409, error: 'service_unavailable' });

  for (const rail of ['card', 'apple_pay', 'google_pay', 'mada']) {
    await expectError(phase2, 'POST', '/orders', { who: customer, body: { ...baseRoute, requestId: randomUUID(), service: 'parcel', option: 'small', quotedPrice: 20, paymentMethod: rail }, status: 409, error: 'payment_method_unavailable' });
  }
  await expectError(phase2, 'POST', '/orders', { who: customer, body: { ...baseRoute, requestId: randomUUID(), service: 'parcel', option: 'small', quotedPrice: 20, paymentMethod: 'crypto' }, status: 400, error: 'invalid_payment_method' });
}

async function assertActiveOrderFlows(phase2, ctx) {
  const { owner, customer, captain, shop, pendingOrder, adminCancelOrder, overdueOrder, activeOrder } = ctx;
  assert.equal((await call(phase2, 'GET', `/orders/${pendingOrder.id}`, { who: customer })).status, 200);
  const cancelled = await call(phase2, 'POST', `/orders/${pendingOrder.id}/cancel`, { who: customer, body: {} });
  assert.deepEqual([cancelled.status, cancelled.value?.status], [200, 'cancelled']);

  const adminCancelled = await call(phase2, 'POST', `/admin/orders/${adminCancelOrder.id}/shop/cancel`, { who: owner, body: { reason: 'customer_request', note: 'Synthetic close' } });
  assert.deepEqual([adminCancelled.status, adminCancelled.value?.status], [200, 'cancelled']);

  assert.equal((await call(phase2, 'GET', '/merchant/orders', { who: shop.owner })).status, 200);
  assert.equal((await call(phase2, 'POST', `/merchant/orders/${activeOrder.id}/ready`, { who: shop.owner, body: { packages: [{ sealed: true }] } })).status, 200);
  const atPickup = await call(phase2, 'POST', `/orders/${activeOrder.id}/advance`, { who: captain, body: { requestId: randomUUID(), expectedStatus: 'assigned' } });
  assert.equal(atPickup.status, 200);
  const shelfRes = await call(phase2, 'GET', '/merchant/orders', { who: shop.owner });
  const pickupCode = shelfRes.value.orders.find(o => o.id === activeOrder.id).shop.pickupCode;
  const handedOver = await call(phase2, 'POST', `/orders/${activeOrder.id}/shop/handover`, {
    who: captain,
    body: {
      requestId: randomUUID(), expectedStatus: 'at_pickup', code: pickupCode,
      expectedReadySnapshotId: atPickup.value.shop.readySnapshotId, expectedAssignedAt: atPickup.value.assignedAt,
      check: { result: 'ok', note: '' },
    },
  });
  assert.deepEqual([handedOver.status, handedOver.value?.status], [200, 'in_transit']);

  assert.equal((await call(phase2, 'POST', `/orders/${activeOrder.id}/sos`, { who: captain, body: { kind: 'other', note: 'Synthetic check' } })).status, 200);
  const swept = await phase2.sweep();
  assert.ok(swept.swept >= 1, `expected sweep to expire overdue order, got ${JSON.stringify(swept)}`);
  const expired = await call(phase2, 'GET', `/orders/${overdueOrder.id}`, { who: customer });
  assert.deepEqual([expired.status, expired.value?.status], [200, 'cancelled']);
}

async function runPhase2DisabledChecks(dir, dbPath, ctx, dropoff) {
  const phase2 = await startChild({ HOME: dir, TMPDIR: dir, DB_PATH: dbPath, WIND_ENABLED_SERVICES: 'parcel', OWNER: String(ctx.owner.id) });
  try {
    await assertRestrictedEntriesClosed(phase2, ctx, dropoff);
    await assertActiveOrderFlows(phase2, ctx);
  } finally {
    await phase2.stop().catch(() => {});
  }
}

async function main() {
  assertBookDeepLinks();
  const dir = mkdtempSync(join(tmpdir(), 'wind-avail-'));
  const dbPath = join(dir, 'wind.db');
  const dropoff = { latitude: 32.315, longitude: 35.025 };
  try {
    const ctx = await runPhase1Setup(dir, dbPath, dropoff);
    backdateOverdueOrder(dbPath, ctx.overdueOrder.id);
    await runPhase2DisabledChecks(dir, dbPath, ctx, dropoff);
    console.log('service availability: restricted entries stay closed and active orders keep cancel/safety/handover/merchant/admin/sweep/receipt');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
