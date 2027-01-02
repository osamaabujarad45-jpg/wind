import { callReviewedMerchant, reviewMerchant } from './support/admin-merchants.mjs';
// Wave 1B-2 runtime coverage. This starts the real SQLite HTTP server and uses
// the same API boundary as the app, while keeping fixture-only clock changes in
// the database so the Hebron range boundaries remain deterministic.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiCaller } from './support/api.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wind-merchant-w1b2-'));
const saved = { ...process.env };
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(dir, 'merchant-w1b2.db'), WIND_ENABLED_SERVICES: 'shop', WIND_PROFILE_SWITCHING: '0' });
for (const key of ['WIND_SHOP_TOWN', 'WIND_DATABASE_URL', 'WIND_POSTGRES_STAGING', 'WIND_CONTROL_OWNER_ID']) delete process.env[key];

const { db, persistence, server, promote, shutdown, sqliteOutbox } = await import('../server/main.ts');
const { city, serviceCities } = await import('../src/model.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const now = Date.now(), day = 86_400_000;
const insert = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const expectError = (path, options, status, code) => call(path, { ...options, expect: status }).then(result => assert.equal(result.error, code));
const register = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, password: 'W1B2_secret1', ...extra } });
const login = phone => call('/auth/login', { body: { phone, password: 'W1B2_secret1' } });

async function verifyFirstPickup({ owner, admin, driver, merchantId, point, phone }) {
  const token = owner.token;
  await callReviewedMerchant(call, '/admin/merchants/' + merchantId, { token: admin.token, body: { status: 'active' } });
  const hours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 0, closeMinute: 1440 }));
  await call('/merchant/settings', { token, body: { hours, paused: false } });
  for (const bad of [[null], [{ weekday: 1, openMinute: 1440, closeMinute: 60 }],
    [{ weekday: 6, openMinute: 1300, closeMinute: 60 }, { weekday: 0, openMinute: 30, closeMinute: 120 }]]) {
    await expectError('/merchant/settings', { token, body: { hours: bad } }, 400, 'invalid_input');
  }
  assert.deepEqual((await call('/merchant', { token })).merchant.hours, hours, 'refused changes preserve the whole week');
  const nextHours = [{ weekday: 6, openMinute: 1200, closeMinute: 60 }, { weekday: 0, openMinute: 60, closeMinute: 120 }];
  await call('/merchant/settings', { token, body: { hours: nextHours, expectedHours: [...hours].reverse() } });
  await expectError('/merchant/settings', { token, body: { hours, expectedHours: hours } }, 409, 'shop_hours_changed');
  assert.deepEqual((await call('/merchant', { token })).merchant.hours, [...nextHours].reverse(), 'a stale form cannot overwrite a newer week');
  await call('/merchant/settings', { token, body: { hours, expectedHours: nextHours } });
  const item = await call('/merchant/items', { token, body: { section: 'Bread', nameAr: 'خبز', priceAgorot: 3500 } });
  const buyer = await register('0599800013', 'Pickup Customer');
  const visible = (await call('/shop/merchants/' + merchantId, { token: buyer.token })).merchant;
  assert.equal(visible.phone, phone);
  assert.equal(visible.ownerPhone, undefined);
  assert.equal(visible.updatedAt, undefined);
  assert.equal(visible.licenceNo, undefined);
  const basket = { service: 'shop', merchantId, lines: [{ itemId: item.id, qtyMilli: 1000, policy: 'remove' }],
    dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.315, longitude: 35.025 }, dropoffNote: 'Door', contact: buyer.user.phone };
  const order = await call('/orders', { token: buyer.token, body: basket });
  await call('/merchant/orders/' + order.id + '/accept', { token, body: { prepMinutes: 12 } });
  await call('/merchant/orders/' + order.id + '/preparing', { token, body: {} });
  await call('/merchant/orders/' + order.id + '/ready', { token, body: { packages: [{ sealed: true }] } });
  await call('/admin/users/' + driver.user.id + '/approve', { token: admin.token, body: {} });
  const pickup = await call('/jobs/' + order.id + '/accept', { token: driver.token, body: {} });
  assert.equal(new Set([owner.user.phone, buyer.user.phone, phone]).size, 3);
  assert.deepEqual(pickup.pickupPoint, point);
  assert.equal(pickup.pickupContact, phone);
  assert.equal(pickup.contact, buyer.user.phone);
  assert.equal(pickup.shop.pickupCode, null);
  assert.ok(!JSON.stringify(pickup).includes(owner.user.phone));
  // A historical shop with no public number must not silently use the buyer's phone.
  db.prepare('UPDATE merchants SET phone=NULL WHERE id=?').run(merchantId);
  const later = await register('0599800014', 'Another Customer');
  const unknown = await call('/orders', { token: later.token, body: { ...basket, contact: later.user.phone } });
  assert.equal(unknown.pickupContact, null);
  assert.equal(db.prepare('SELECT pickup_contact FROM orders WHERE id=?').get(unknown.id).pickup_contact, null);
  assert.equal((await call('/orders/' + order.id, { token: driver.token })).pickupContact, phone);
  return order.id;
}

// The two-second outbox sweep calls one() even for an empty queue, and one() uses all().
// Measure on the HTTP handler's async chain, excluding detached jobs and other requests.
function createGate() {
  let open = () => {};
  const ready = new Promise(resolve => { open = resolve; });
  return { ready, open };
}

function createOverlap(sweep) {
  const entered = createGate(), queried = createGate();
  const request = { queries: 0 }, outbox = { queries: 0 };
  const tick = async scope => {
    if (!scope) return;
    scope.queries++;
    if (!sweep) return;
    if (scope !== request) return;
    if (request.queries !== 1) return;
    entered.open();
    await queried.ready;
  };
  const finish = scope => { if (sweep && scope === outbox) queried.open(); };
  return { request, outbox, entered, queried, tick, finish };
}

async function listingQueries(token, sweep = false) {
  const listing = new AsyncLocalStorage();
  const [handle] = server.listeners('request');
  const { all, detached } = persistence;
  const overlap = createOverlap(sweep);
  let timeout;
  const measure = (req, res) => {
    const target = req.method === 'GET' && req.url === '/api/admin/merchants';
    return listing.run(target ? overlap.request : undefined, handle, req, res);
  };
  server.off('request', handle).on('request', measure);
  persistence.detached = work => listing.exit(() => detached.call(persistence, work));
  persistence.all = async (...args) => {
    const scope = listing.getStore();
    await overlap.tick(scope);
    const rows = await all.apply(persistence, args);
    overlap.finish(scope);
    return rows;
  };
  try {
    const drain = () => persistence.detached(() => listing.run(overlap.outbox, () => sqliteOutbox.drainBatch()));
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Timed out waiting for the listing and outbox queries to overlap')), 10_000);
    });
    const [page] = await Promise.race([deadline, Promise.all([
      call('/admin/merchants', { token }),
      sweep && overlap.entered.ready.then(drain).finally(overlap.queried.open),
    ])]);
    assert.ok(overlap.request.queries > 0, 'the listing was measured');
    if (sweep) assert.ok(overlap.outbox.queries > 0, 'the outbox overlapped while the listing was in flight');
    return { queries: overlap.request.queries, shops: page.merchants.length };
  } finally {
    clearTimeout(timeout);
    overlap.queried.open();
    server.off('request', measure).on('request', handle);
    Object.assign(persistence, { all, detached });
    listing.disable();
  }
}

try {
  const adminUser = await register('0599800001', 'W1B2 Admin');
  await promote(adminUser.user.phone);
  const admin = await login(adminUser.user.phone);
  const owner = await register('0599800002', 'W1B2 Owner');
  const customer = await register('0599800003', 'W1B2 Customer');
  const driver = await register('0599800004', 'W1B2 Captain', { role: 'driver', vehicle: 'car' });
  const center = city('tulkarm');
  const apply = await call('/merchant/apply', { token: owner.token, body: {
    name: 'W1B2 Bakery', kind: 'bakery', category: 'bakery', city: 'tulkarm', point: center,
    phone: owner.user.phone, licenceNo: 'W1B2', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: now + 365 * day,
  } });
  const merchantId = apply.merchant.id;
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 100, deliveryFeeAgorot: 100, serviceFeeAgorot: 0, commissionBps: 1000 } });
  const itemA = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 } });
  const itemB = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'كعك', nameEn: 'Kaak', priceAgorot: 700 } });
  const itemC = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'حلوى', nameEn: 'Sweet', priceAgorot: 900 } });
  const place = (buyer, item, qty) => call('/orders', { token: buyer.token, body: {
    service: 'shop', merchantId, lines: [{ itemId: item.id, qtyMilli: qty, policy: 'remove' }], dropoffCity: 'tulkarm',
    dropoffPoint: { latitude: center.latitude + 0.002, longitude: center.longitude + 0.002 }, dropoffNote: 'Door', contact: buyer.user.phone,
  } });
  const todayOrder = await place(customer, itemA, 1000);
  const threeDayOrder = await place(customer, itemB, 2000);
  const oldOrder = await place(customer, itemC, 3000);
  const complete = (id, at, acceptedAt, readyAt, pausedMs = 0, captain = false) => {
    db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ?, driver_id = ?, collected_cents = CASE WHEN ? IS NULL THEN NULL ELSE 1000 END WHERE id = ?")
      .run(at, at, captain ? driver.user.id : null, captain ? driver.user.id : null, id);
    db.prepare("UPDATE shop_orders SET merchant_state = 'handed_over', goods_agorot = goods_estimate_agorot, accepted_at = ?, ready_at = ?, paused_ms = ? WHERE order_id = ?").run(acceptedAt, readyAt, pausedMs, id);
  };
  complete(todayOrder.id, now, now - 20 * 60_000, now - 5 * 60_000, 2 * 60_000, true);
  complete(threeDayOrder.id, now - 3 * day, now - 3 * day - 30 * 60_000, now - 3 * day - 10 * 60_000, 25 * 60_000, true);
  complete(oldOrder.id, now - 8 * day, now - 8 * day - 30 * 60_000, now - 8 * day - 10 * 60_000);
  const ledger = (orderId, kind, amount, ref, at) => insert(`INSERT INTO shop_ledger(book,merchant_id,order_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at)
    VALUES('merchant',?,?,?,?,?,?,?,?,?)`, merchantId, orderId, kind, amount, 'W1B2 fixture', ref, admin.user.id, `w1b2-${ref}`, at);
  ledger(todayOrder.id, 'goods', 500, 'today-goods', now);
  ledger(todayOrder.id, 'commission', -50, 'today-commission', now);
  ledger(threeDayOrder.id, 'goods', 1400, 'three-goods', now - 3 * day);
  ledger(threeDayOrder.id, 'commission', -140, 'three-commission', now - 3 * day);
  ledger(threeDayOrder.id, 'refund', -200, 'three-refund', now - 3 * day);
  ledger(oldOrder.id, 'goods', 2700, 'old-goods', now - 8 * day);
  ledger(oldOrder.id, 'commission', -270, 'old-commission', now - 8 * day);

  const today = await call('/merchant/summary?range=today', { token: owner.token });
  const week = await call('/merchant/summary?range=7d', { token: owner.token });
  assert.equal(today.completedOrders, 1);
  assert.equal(week.completedOrders, 2);
  assert.equal(today.grossGoodsAgorot, 500);
  assert.equal(week.grossGoodsAgorot, 1700);
  assert.equal(today.commissionAgorot, 50);
  assert.equal(week.commissionAgorot, 190);
  assert.equal(today.avgPrepMinutes, 13);
  assert.equal(week.avgPrepMinutes, 7);
  assert.deepEqual(week.topItems.map(item => item.itemId), [itemB.id, itemA.id]);
  await expectError('/merchant/summary?range=month', { token: owner.token }, 400, 'invalid_input');

  const statementPages = [];
  let statement = await call('/merchant/statement?limit=2', { token: owner.token });
  assert.ok(statement.heldAgorot > 0);
  while (true) {
    statementPages.push(...statement.entries.map(entry => entry.id));
    if (statement.nextBefore == null) break;
    statement = await call(`/merchant/statement?before=${statement.nextBefore}&limit=2`, { token: owner.token });
  }
  assert.equal(new Set(statementPages).size, statementPages.length);
  assert.ok(statementPages.every((id, index) => index === 0 || id < statementPages[index - 1]));
  await expectError('/merchant/statement?limit=2.5', { token: owner.token }, 400, 'invalid_input');
  await expectError('/merchant/statement?before=9999999999999999999999', { token: owner.token }, 400, 'invalid_input');
  const legacyStatement = await call('/merchant/statement', { token: owner.token });
  assert.equal(legacyStatement.entries.length, statementPages.length);
  assert.ok(legacyStatement.heldAgorot > 0);
  insert("INSERT INTO security_events(actor_id, order_id, action, detail, created_at) VALUES(?, ?, 'SHOP_GOODS_CASH_CLEARED', '{}', ?)", admin.user.id, todayOrder.id, now);
  insert("INSERT INTO security_events(actor_id, order_id, action, detail, created_at) VALUES(?, ?, 'SHOP_GOODS_CASH_CLEARED', '{}', ?)", admin.user.id, threeDayOrder.id, now);
  assert.equal((await call('/merchant/statement?limit=2', { token: owner.token })).heldAgorot, 0);

  const adminOwner = await register('0599800005', 'Admin Created Owner');
  const adminShopBody = { ownerPhone: adminOwner.user.phone, phone: '0599800011', name: 'Admin Bakery', kind: 'bakery', city: 'tulkarm', point: center, licenceNo: 'ADMIN-W1B2', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: now + 365 * day };
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, licenceNo: '' } }, 400, 'invalid_input');
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, licenceExpiresAt: undefined } }, 400, 'invalid_input');
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, phone: undefined } }, 400, 'invalid_phone');
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, ownerPhone: undefined } }, 400, 'invalid_phone');
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, licenceExpiresAt: Date.UTC(10000, 0) } }, 400, 'invalid_input');
  const initialHours = [{ weekday: 5, openMinute: 1200, closeMinute: 60 }];
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, hours: [null] } }, 400, 'invalid_input');
  const adminCreated = await call('/admin/merchants', { token: admin.token, body: { ...adminShopBody, hours: initialHours } });
  assert.deepEqual(adminCreated.merchant.hours, initialHours);
  const applicationPath = '/admin/merchants/' + adminCreated.merchant.id;
  const review = (path, body) => reviewMerchant(call, path, { token: admin.token, body });
  await expectError(applicationPath, await review(applicationPath, { licenceExpiresAt: Number.MAX_SAFE_INTEGER }), 400, 'invalid_input');
  await expectError(applicationPath + '/reject', { token: admin.token, body: { reason: 'Blind review' } }, 409, 'settings_changed');
  await expectError(applicationPath + '/reject', { token: admin.token, body: { reason: 'Old review', expectedUpdatedAt: 0 } }, 409, 'settings_changed');
  assert.equal(adminCreated.merchant.phone, adminShopBody.phone);
  assert.equal(adminCreated.merchant.licenceExpiresAt, adminShopBody.licenceExpiresAt);
  const adminStatement = await call(`/admin/merchants/${adminCreated.merchant.id}/statement?limit=1`, { token: admin.token });
  assert.ok(Array.isArray(adminStatement.entries));
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, name: 'Duplicate' } }, 409, 'merchant_exists');
  await expectError('/admin/merchants', { token: admin.token, body: { ...adminShopBody, ownerPhone: '0599899999', name: 'Missing' } }, 404, 'not_found');
  await expectError('/admin/merchants', { token: customer.token, body: adminShopBody }, 403, 'forbidden');
  await expectError(applicationPath + '/reject', await review(applicationPath + '/reject', { reason: 'no' }), 400, 'invalid_input');
  await callReviewedMerchant(call, `/admin/merchants/${adminCreated.merchant.id}/reject`, { token: admin.token, body: { reason: 'Licence needs review' } });
  const rejected = db.prepare('SELECT status, rejected_at, reject_reason FROM merchants WHERE id = ?').get(adminCreated.merchant.id);
  assert.equal(rejected.status, 'pending');
  assert.ok(rejected.rejected_at);
  assert.equal(rejected.reject_reason, 'Licence needs review');
  const correctedPin = { latitude: 32.3124, longitude: 35.0293 };
  const shopPhone = '0599800012';
  await expectError('/merchant/apply', { token: adminOwner.token, body: { ...adminShopBody, licenceExpiresAt: Number.MAX_SAFE_INTEGER } }, 400, 'invalid_input');
  const beforeEdit = (await call('/merchant', { token: adminOwner.token })).merchant;
  assert.equal(beforeEdit.rejectedAt, rejected.rejected_at);
  assert.ok(Number.isSafeInteger(beforeEdit.updatedAt));
  const latest = await call(applicationPath + '/identity', { token: admin.token, body: {
    ...adminShopBody, name: 'Updated Bakery', expectedUpdatedAt: beforeEdit.updatedAt,
  } });
  await expectError('/merchant/apply', { token: adminOwner.token, body: {
    ...adminShopBody, expectedRejectedAt: beforeEdit.rejectedAt, expectedUpdatedAt: beforeEdit.updatedAt,
  } }, 409, 'settings_changed');
  assert.equal((await call('/merchant', { token: adminOwner.token })).merchant.name, latest.merchant.name);
  await expectError('/merchant/apply', { token: adminOwner.token, body: {
    ...adminShopBody, licenceExpiresAt: now - day,
  } }, 400, 'invalid_input');
  await expectError('/merchant/apply', { token: adminOwner.token, body: {
    ...adminShopBody, payoutChannel: 'bank_transfer', payoutAccountRef: '   ',
  } }, 400, 'invalid_input');
  const correction = await call('/merchant/apply', { token: adminOwner.token, body: {
    name: 'Admin Bakery Reapplied', kind: 'bakery', category: 'bakery', city: 'tulkarm', point: correctedPin, phone: shopPhone,
    payoutChannel: 'bank_transfer', payoutAccountRef: '  PRIVATE-W1B2  ', payoutFrequency: 'monthly', payoutMinAgorot: 150,
    licenceNo: 'REAPPLY', licenceExpiresAt: now + 365 * day,
  } });
  assert.equal(correction.merchant.id, adminCreated.merchant.id);
  assert.equal(correction.merchant.payoutAccountRef, 'PRIVATE-W1B2');
  assert.equal(correction.merchant.payoutTermsVersion, 2);
  assert.equal(correction.merchant.payoutTermsVerifiedAt, null);
  assert.deepEqual(correction.merchant.hours, initialHours, 'an older correction without hours keeps the existing shifts');
  const reapplied = db.prepare('SELECT rejected_at, reject_reason FROM merchants WHERE id = ?').get(adminCreated.merchant.id);
  assert.equal(reapplied.rejected_at, null);
  assert.equal(reapplied.reject_reason, null);

  const open = await place(customer, itemA, 1000);
  const identityPath = `/admin/merchants/${merchantId}/identity`;
  await expectError(identityPath, await review(identityPath, { name: 'Moved', kind: 'bakery', city: 'tulkarm', point: { latitude: center.latitude + 0.004, longitude: center.longitude } }), 409, 'open_orders');
  const identity = await callReviewedMerchant(call, `/admin/merchants/${merchantId}/identity`, { token: admin.token, body: { name: 'W1B2 Patisserie', kind: 'sweets', city: 'tulkarm', point: center } });
  assert.equal(identity.merchant.name, 'W1B2 Patisserie');
  assert.equal(identity.merchant.kind, 'sweets');
  const update = { name: identity.merchant.name, kind: 'sweets', city: 'tulkarm', point: center, phone: '0599800015' };
  const endpoint = '/admin/merchants/' + merchantId + '/identity';
  await expectError(endpoint, { token: admin.token, body: { ...update, expectedUpdatedAt: 0 } }, 409, 'settings_changed');
  await expectError(endpoint, await review(endpoint, { ...update, phone: 'not mobile' }), 400, 'invalid_phone');
  const change = await call(endpoint, { token: admin.token, body: { ...update, expectedUpdatedAt: identity.merchant.updatedAt } });
  assert.equal(change.merchant.phone, update.phone);
  assert.equal((await call('/orders/' + open.id, { token: customer.token })).pickupContact, owner.user.phone);
  assert.ok(open.id);

  const townRevision = result => result.towns.find(town => town.city === 'tulkarm').updatedAt;
  const freshTowns = await call('/admin/shop/towns', { token: admin.token });
  assert.deepEqual(freshTowns.towns.map(town => town.city), serviceCities.map(item => item.id));
  assert.ok(freshTowns.towns.every(town => town.enabled && town.updatedBy === null && town.updatedAt === null));
  await expectError('/admin/shop/towns', { token: customer.token, body: { city: 'tulkarm', enabled: false } }, 403, 'forbidden');
  const disabled = await call('/admin/shop/towns', { token: admin.token, body: { city: 'tulkarm', enabled: false, expectedEnabled: true, expectedUpdatedAt: townRevision(freshTowns) } });
  assert.equal(disabled.town.enabled, false);
  const afterDisable = await call('/admin/shop/towns', { token: admin.token });
  assert.equal(afterDisable.towns.find(town => town.city === 'tulkarm').enabled, false);
  assert.ok(afterDisable.towns.filter(town => town.city !== 'tulkarm').every(town => town.enabled));
  assert.equal((await call('/shop/merchants', { token: customer.token })).merchants.some(merchant => merchant.id === merchantId), false);
  await expectError(`/shop/merchants/${merchantId}`, { token: customer.token }, 404, 'not_found');
  await expectError(`/orders/${open.id}/shop/again`, { token: customer.token, body: {} }, 409, 'shop_town_closed');
  await expectError(applicationPath, await review(applicationPath, { status: 'active' }), 409, 'shop_town_closed');
  await call('/admin/shop/towns', { token: admin.token, body: { city: 'tulkarm', enabled: true, expectedEnabled: false, expectedUpdatedAt: townRevision(afterDisable) } });

  const captainOrderId = await verifyFirstPickup({ owner: adminOwner, admin, driver, merchantId: adminCreated.merchant.id, point: correctedPin, phone: shopPhone });
  insert(`INSERT INTO shop_ledger(book,merchant_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at)
    VALUES('merchant',?,'payout',-100,'Payout','W1B2-LAST-PAYOUT',?,?,?)`, adminCreated.merchant.id, admin.user.id, 'w1b2-last-payout', now);
  const payoutFields = ['payoutAccountRef', 'payoutChannel', 'payoutFrequency', 'payoutMinAgorot', 'payoutTermsVerifiedAt', 'payoutTermsVersion', 'lastPayoutAt'];
  const assertNoPayoutFields = (value, label) => {
    const serialized = JSON.stringify(value);
    for (const key of payoutFields) assert.equal(serialized.includes(`"${key}"`), false, `${label} must omit ${key}`);
    assert.equal(serialized.includes('PRIVATE-W1B2'), false, `${label} must omit payout account ref`);
  };
  const assertHasPayoutFields = (merchant, label, expectLastPayout = false) => {
    for (const key of payoutFields) {
      if (key === 'lastPayoutAt' && !expectLastPayout) continue;
      assert.equal(Object.hasOwn(merchant, key), true, `${label} must include ${key}`);
    }
    assert.equal(merchant.payoutAccountRef, 'PRIVATE-W1B2', label);
    assert.equal(merchant.payoutChannel, 'bank_transfer', label);
    assert.equal(merchant.payoutFrequency, 'monthly', label);
    assert.equal(merchant.payoutMinAgorot, 150, label);
    assert.equal(typeof merchant.payoutTermsVerifiedAt, 'number', label);
    assert.equal(typeof merchant.payoutTermsVersion, 'number', label);
    if (expectLastPayout) assert.equal(typeof merchant.lastPayoutAt, 'number', label);
  };
  const customerShop = await call(`/shop/merchants/${adminCreated.merchant.id}`, { token: customer.token });
  assertNoPayoutFields(await call('/shop/merchants', { token: customer.token }), 'GET /shop/merchants');
  assertNoPayoutFields(customerShop, 'GET /shop/merchants/:id');
  assert.equal(customerShop.merchant.payoutTermsVersion, undefined, 'customer must not receive payoutTermsVersion');
  assert.equal(customerShop.merchant.lastPayoutAt, undefined, 'customer must not receive lastPayoutAt');
  const captainOrder = await call(`/orders/${captainOrderId}`, { token: driver.token });
  assertNoPayoutFields(captainOrder, 'captain GET /orders/:id');
  assert.equal(captainOrder.payoutTermsVersion, undefined, 'captain must not receive payoutTermsVersion');
  assert.equal(captainOrder.lastPayoutAt, undefined, 'captain must not receive lastPayoutAt');
  assertNoPayoutFields(await call('/jobs', { token: driver.token }), 'captain GET /jobs');
  assertHasPayoutFields((await call('/merchant', { token: adminOwner.token })).merchant, 'owner GET /merchant');
  const adminMerchantRow = (await call('/admin/merchants', { token: admin.token })).merchants.find(row => row.id === adminCreated.merchant.id);
  assertHasPayoutFields(adminMerchantRow, 'platform_admin GET /admin/merchants', true);
  await expectError('/admin/merchants', { token: customer.token }, 403, 'forbidden');
  await expectError('/admin/merchants', { token: driver.token }, 403, 'forbidden');
  const attention = await call('/admin/shop/attention', { token: admin.token });
  const stats = await call('/admin/stats', { token: admin.token });
  assert.equal(stats.shopAttention, attention.orders.length);
  const noOrderBuyer = await register('0599800006', 'No Order Buyer');
  assert.deepEqual(await call(`/admin/users/${noOrderBuyer.user.id}/shop-review`, { token: admin.token }), { paused: false, reason: null });
  await expectError(`/admin/users/${noOrderBuyer.user.id}/shop-review`, { token: customer.token }, 403, 'forbidden');
  const pausedBuyer = await register('0599800007', 'Paused Buyer');
  for (let i = 0; i < 2; i++) {
    const order = await place(pausedBuyer, itemA, 1000);
    const at = now - (i + 1) * day;
    db.prepare("UPDATE orders SET status = 'returned', exception_reason = 'absent', updated_at = ? WHERE id = ?").run(at, order.id);
    db.prepare("INSERT INTO shop_faults(order_id, result, actor_id, note, created_at) VALUES(?, 'none', ?, 'W1B2', ?)").run(order.id, admin.user.id, at);
  }
  const paused = await call(`/admin/users/${pausedBuyer.user.id}/shop-review`, { token: admin.token });
  assert.deepEqual(paused, { paused: true, reason: 'cash_review_required' });
  await expectError(`/admin/users/${pausedBuyer.user.id}/shop-review`, { token: admin.token, body: { note: 'no' } }, 400, 'invalid_input');
  await call(`/admin/users/${pausedBuyer.user.id}/shop-review`, { token: admin.token, body: { note: 'Reviewed with customer' } });
  assert.equal((await call(`/admin/users/${pausedBuyer.user.id}/shop-review`, { token: admin.token })).paused, false);

  const source = readFileSync(join(root, 'src/app/admin/merchants.tsx'), 'utf8');
  assert.match(source, /kindOf\(m\)/);
  assert.doesNotMatch(source, /shopCat_\$\{m\.category\}/);
  assert.match(source, /expectedTermsVersion: m.payoutTermsVersion/);
  assert.doesNotMatch(source, /payoutAccountRef/, 'no account detail in the payout command');
  await call('/admin/merchants', { token: admin.token });
  const before = await listingQueries(admin.token);
  for (let i = 0; i < 45; i++) {
    const user = await register(`059981${String(i).padStart(4, '0')}`, `Seed ${i}`);
    insert(`INSERT INTO merchants(owner_user_id,name,category,kind,city,lat,lng,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, user.user.id, `Seed ${i}`, 'bakery', 'bakery', 'ramallah', city('ramallah').latitude, city('ramallah').longitude, 'active', 0, 100, 100, 0, 1000, 20, `SEED-${i}`, now + day, now, now);
  }
  const after = await listingQueries(admin.token, true); // deliberately overlap a real detached sweep
  assert.equal(after.shops, before.shops + 45);
  assert.equal(after.queries, before.queries, `admin merchants query count changed from ${before.queries} to ${after.queries}`);
  console.log('merchant W1B-2 runtime: summary ranges, prep clamp, statement cursor, admin identity/rejection, town policy, PAY-09, stats parity, and O(1) merchant listing passed');
} finally {
  await shutdown();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  rmSync(dir, { recursive: true, force: true });
}
