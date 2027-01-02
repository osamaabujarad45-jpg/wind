import { callReviewedMerchant } from './support/admin-merchants.mjs';
import { saveAdminSettings } from './support/admin-settings.mjs';
// Shop delivery, end to end (SRS §18 Delivery acceptance): browse → place (minimum, ceiling) → merchant accepts →
// substitution asks → approve / decline → weighed final → ready with packing → captain → merchant pickup code (lockout,
// audited reset) → handover exception reopens preparing → delivery with seals, code and door cash → money rows →
// captain cash → payout only after the captain's handover.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pendingShopRequests, registerShop } from '../server/domain/shop.ts';
import { copy, statusText } from '../src/copy.ts';
import { merchantCommission } from '../src/merchant-order-state.ts';
import { city, commissionOn, defaultSettings, goodsCapFor } from '../src/model.ts';
import { apiCaller, assertDamageCaught, assertShiftMatchesApp } from './support/api.mjs';
import { privateControlProxy } from './support/control-proxy.mjs';
import { backdatePayouts, bankTerms, checkIntervals, checkLegacyTerms, checkMalformedPayoutReplay, checkPayoutApplication, noPayoutData } from './support/merchant-payout.mjs';
import { checkMoneyLogout, checkShopMoney } from './support/shop-money.mjs';
import { checkRefundCustody } from './support/shop-refund.mjs';
import { checkCancellationRequests } from './support/shop-cancellation.mjs';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-push-suite@example.invalid';

const dir = mkdtempSync(join(tmpdir(), 'wind-shop-flow-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
process.env.WIND_PROFILE_SWITCHING = '0';
delete process.env.WIND_SHOP_TOWN;
delete process.env.OSRM_URL;
const { persistence, shutdown, server, promote, shopSweep, remindOfficeJobs, recoverBlockReviews } = await import('../server/main.ts');
// One reader for both backends: tests/pg-shop.mjs runs this same file on PostgreSQL.
const one = (sql, ...args) => persistence.atomic({ purpose: 'test' }, () => persistence.one(sql, ...args));
export let refundCases;
await new Promise(resolve => server.listen(0, resolve));
const realFetch = globalThis.fetch;
const sends = [];
globalThis.fetch = (url, init) => String(url).startsWith('https://fcm.googleapis.com/')
  ? (sends.push(String(url)), Promise.resolve(new Response(null, { status: 201 }))) : realFetch(url, init);
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, realFetch);
const err = async (path, options, status, code) => assert.equal((await call(path, { ...options, expect: status })).error, code, `${path} → ${code}`);

async function checkApplicationHours(admin, point) {
  const phone = '0599510096';
  const { token } = await call('/auth/register', { body: { phone, name: 'Shift owner', password: 'secret1' } });
  const hours = [{ weekday: 6, openMinute: 1200, closeMinute: 90 }];
  const shop = { ...bankTerms, name: 'Weekly bakery', kind: 'bakery', city: 'tulkarm', point, phone, licenceNo: 'WH-1',
    licenceExpiresAt: Date.now() + 365 * 86_400_000, hours };
  const apply = '/merchant/apply';
  await err(apply, { token, body: { ...shop, hours: [] } }, 400, 'invalid_input');
  const { merchant } = await call(apply, { token, body: shop });
  assert.deepEqual(merchant.hours, hours);
  await callReviewedMerchant(call, '/admin/merchants/' + merchant.id + '/reject', { token: admin.token, body: { reason: 'Check opening hours' } });
  const read = async () => (await call('/merchant', { token })).merchant;
  const rejected = await read();
  const revised = { ...shop, name: 'Revised bakery', expectedRejectedAt: rejected.rejectedAt, expectedUpdatedAt: rejected.updatedAt,
    expectedHours: hours, hours: [{ ...hours[0], closeMinute: 120 }] };
  await err(apply, { token, body: { ...revised, hours: [null] } }, 400, 'invalid_input');
  await err(apply, { token, body: { ...revised, expectedHours: [] } }, 409, 'shop_hours_changed');
  const after = await read();
  assert.equal(after.name, shop.name);
  assert.equal(after.rejectedAt, rejected.rejectedAt);
  assert.equal(after.updatedAt, rejected.updatedAt);
  assert.deepEqual(after.hours, hours);
  const corrected = await call(apply, { token, body: revised });
  assert.equal(corrected.merchant.id, merchant.id);
  assert.equal(corrected.merchant.status, 'pending');
  assert.equal(corrected.merchant.rejectedAt, null);
  assert.deepEqual((await read()).hours, revised.hours);
}

try {
  const admin = await call('/auth/register', { body: { phone: '0599510001', name: 'Admin', password: 'secret1' } });
  await promote('0599510001');
  admin.token = (await call('/auth/login', { body: { phone: '0599510001', password: 'secret1' } })).token;
  const owner = await call('/auth/register', { body: { phone: '0599510002', name: 'Baker', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599510003', name: 'Maha', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599510004', name: 'Sami', password: 'secret1', role: 'driver', vehicle: 'motorcycle' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });

  // ---- the line shows itself only because it is enabled; with shop on, the cash cap defaults to ₪1000 (ADM-12) ----
  const me = await call('/me', { token: customer.token });
  assert.equal(me.accountProfile, undefined, 'the legacy session does not require a profile');
  assert.ok(me.capabilities.enabledServices.includes('shop'));
  assert.equal(me.settings.driverCashCap, 1000);
  await err('/admin/settings', { token: admin.token, body: { orderCashCeiling: 1001 } }, 409, 'ceiling_above_cap');

  // ---- merchant application (ACC-06) and approval (MER-08) ----
  const shopPoint = { latitude: 32.3120, longitude: 35.0290 }, home = { latitude: 32.3150, longitude: 35.0250 };
  await checkApplicationHours(admin, shopPoint);
  await err('/merchant/apply', { token: owner.token, body: { name: 'Bakery', category: 'bakery', city: 'rafah', point: city('rafah'),
    phone: '0599510002', licenceNo: 'TL-2', licenceExpiresAt: Date.now() + 365 * 86_400_000 } }, 400, 'invalid_city');
  await err('/merchant/apply', { token: owner.token, body: { name: 'Bakery', category: 'bakery', city: 'tulkarm', point: city('qalqilya'),
    phone: '0599510002', licenceNo: 'TL-2', licenceExpiresAt: Date.now() + 365 * 86_400_000 } }, 409, 'shop_town_closed');
  await err('/merchant/apply', { token: owner.token, body: { name: 'Pharmacy', category: 'pharmacy', city: 'tulkarm', point: shopPoint, phone: '0599510002',
    licenceNo: 'TL-1', licenceExpiresAt: Date.now() + 365 * 86_400_000 } }, 409, 'category_closed'); // DLV-19
  const applied = await call('/merchant/apply', { token: owner.token, body: { ...bankTerms, name: 'Fresh Bakery', category: 'bakery', city: 'tulkarm', point: shopPoint,
    phone: '0599510002', licenceNo: 'TL-2', licenceExpiresAt: Date.now() + 365 * 86_400_000 } });
  assert.equal(applied.merchant.status, 'pending');
  assert.equal(applied.merchant.deliveryFeeAgorot, 1000, 'new shops charge ₪10 for delivery');
  assert.equal(applied.merchant.serviceFeeAgorot, 0, 'new shops have no extra service fee by default');
  await err('/merchant/apply', { token: owner.token, body: { name: 'Again', category: 'bakery', city: 'tulkarm', point: shopPoint, phone: '0599510002',
    licenceNo: 'TL-3', licenceExpiresAt: Date.now() + 365 * 86_400_000 } }, 409, 'merchant_exists');
  await err('/merchant/catalogue', { token: owner.token }, 403, 'not_merchant');
  assert.equal((await call('/shop/merchants?city=tulkarm', { token: customer.token })).merchants.length, 0, 'a pending shop is not listed');
  const merchantId = applied.merchant.id;
  const approved = await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 3000, deliveryFeeAgorot: 1000,
    serviceFeeAgorot: 200, commissionBps: 1000 } });
  assert.equal(approved.status, 'active');
  assert.equal(applied.merchant.payoutTermsVerifiedAt, null);
  assert.equal(approved.payoutAccountRef, bankTerms.payoutAccountRef);
  assert.equal(approved.payoutTermsVersion, 1);
  assert.ok(approved.payoutTermsVerifiedAt);
  assert.equal((await call('/merchant', { token: owner.token })).merchant.payoutAccountRef, bankTerms.payoutAccountRef);
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE action = 'MERCHANT_APPROVED'")).n), 1);

  // ---- catalogue (DLV-01, MER-02) ----
  const item = body => call('/merchant/items', { token: owner.token, body });
  const bread = await item({ section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 });
  const tomatoes = await item({ section: 'Vegetables', nameAr: 'بندورة', nameEn: 'Tomatoes', priceAgorot: 800, byWeight: true });
  const cheese = await item({ section: 'Dairy', nameAr: 'جبنة', nameEn: 'Cheese', priceAgorot: 2500 });
  const labneh = await item({ section: 'Dairy', nameAr: 'لبنة', nameEn: 'Labneh', priceAgorot: 2000 });
  const oil = await item({ section: 'Pantry', nameAr: 'زيت', nameEn: 'Olive oil', priceAgorot: 4000 });
  const hidden = await item({ section: 'Pantry', nameAr: 'سكر', nameEn: 'Sugar', priceAgorot: 300 });
  await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: { available: false } });
  const renamed = { section: 'Pantry', nameAr: 'سكر', nameEn: 'Sugar', priceAgorot: 350 };
  assert.equal((await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: renamed })).available, false, 'editing details leaves a sold-out item sold out');
  assert.equal((await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: { ...renamed, available: true } })).available, false, 'a stale full edit cannot restock the item');
  await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: { available: true } });
  assert.equal((await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: { ...renamed, available: false } })).available, true, 'a stale full edit cannot sell out an item');
  await call(`/merchant/items/${hidden.id}`, { token: owner.token, body: { available: false } });
  const listed = await call(`/shop/merchants/${merchantId}`, { token: customer.token });
  assert.equal(listed.merchant.open, true);
  noPayoutData(listed);
  noPayoutData(await call('/shop/merchants?city=tulkarm', { token: customer.token }));
  assert.equal(listed.items.find(i => i.id === hidden.id)?.available, false, 'an unavailable item remains visible as sold out');
  assert.equal(listed.merchant.commissionBps, undefined, 'customers do not see the commission');

  // ---- place: server-priced basket, minimum, promo refusal, idempotent ----
  const basket = [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }, { itemId: tomatoes.id, qtyMilli: 1500, policy: 'similar' },
    { itemId: cheese.id, qtyMilli: 1000, policy: 'ask_first' }];
  const estimate = 1000 + 1200 + 2500;
  const placeBody = { service: 'shop', merchantId, lines: basket, dropoffCity: 'tulkarm', dropoffPoint: home, dropoffNote: 'Second floor',
    contact: '0599510003', expectedGoodsAgorot: estimate, expectedDeliveryFeeAgorot: 1000, expectedServiceFeeAgorot: 200 };
  await err('/orders', { token: customer.token, body: { ...placeBody, expectedGoodsAgorot: estimate + 1 } }, 409, 'price_changed');
  await err('/orders', { token: customer.token, body: { ...placeBody, expectedDeliveryFeeAgorot: 999 } }, 409, 'price_changed');
  await err('/orders', { token: customer.token, body: { ...placeBody, expectedServiceFeeAgorot: 201 } }, 409, 'price_changed');
  await err('/orders', { token: customer.token, body: { ...placeBody, lines: [basket[0]], expectedGoodsAgorot: 1000 } }, 409, 'below_minimum');
  await err('/orders', { token: customer.token, body: { ...placeBody, promoCode: 'WELCOME' } }, 409, 'promo_wrong_service');
  await err('/orders', { token: customer.token, body: { ...placeBody, lines: [{ itemId: hidden.id, qtyMilli: 1000, policy: 'remove' }] } }, 409, 'unavailable_item');
  await err('/orders', { token: customer.token, body: { ...placeBody, dropoffCity: 'nablus' } }, 409, 'shop_town_closed');
  await err('/orders', { token: customer.token, body: { ...placeBody, dropoffPoint: city('qalqilya') } }, 409, 'shop_town_closed');
  const requestId = randomUUID();
  sends.length = 0;
  const commandExpiresAt = Date.now() + 60_000;
  const placement = { ...placeBody, requestId, commandExpiresAt };
  let order = await call('/orders', { token: customer.token, body: placement });
  noPayoutData(order);
  assert.equal((await one('SELECT commission_bps FROM shop_orders WHERE order_id = ?', order.id)).commission_bps, 1000);
  // Older releases accepted this pickup within 20 km of Tulkarm. It resolves to Qalqilya.
  const setStoredPin = (lat, lng) => persistence.atomic({ purpose: 'test' }, () =>
    persistence.run('UPDATE merchants SET lat = ?, lng = ? WHERE id = ?', lat, lng, merchantId));
  await setStoredPin(32.2500, 35.0080);
  const legacyShop = (await call('/shop/merchants?city=tulkarm', { token: customer.token })).merchants.find(m => m.id === merchantId);
  assert.equal(legacyShop.status, 'active');
  assert.equal(legacyShop.open, false);
  await err('/orders', { token: customer.token, body: { ...placement, requestId: randomUUID() } }, 409, 'shop_town_closed');
  const booked = await call('/orders', { token: customer.token, body: placement });
  assert.equal(booked.id, order.id);
  assert.deepEqual(booked.pickupPoint, shopPoint);
  assert.equal(booked.shop.cashAgorot, estimate + 1200);
  await setStoredPin(shopPoint.latitude, shopPoint.longitude);
  const moveShop = (town, point) => persistence.atomic({ purpose: 'test' }, () =>
    persistence.run('UPDATE merchants SET city = ?, lat = ?, lng = ? WHERE id = ?', town, point.latitude, point.longitude, merchantId));
  await moveShop('gaza', city('gaza'));
  await err('/shop/merchants?city=gaza', { token: customer.token }, 400, 'invalid_city');
  assert.ok(!(await call('/shop/merchants', { token: customer.token })).merchants.some(m => m.id === merchantId));
  await err(`/shop/merchants/${merchantId}`, { token: customer.token }, 404, 'not_found');
  await err(`/orders/${order.id}/shop/again`, { token: customer.token, body: {} }, 409, 'shop_town_closed');
  await err('/orders', { token: customer.token, body: { ...placement, requestId: randomUUID(), dropoffCity: 'gaza', dropoffPoint: city('gaza') } }, 409, 'shop_town_closed');
  assert.equal((await call('/orders', { token: customer.token, body: placement })).id, order.id);
  await moveShop('tulkarm', shopPoint);
  assert.deepEqual(await call(`/orders/commands/${requestId}`, { token: customer.token }), { orderId: order.id }, 'a restarted cart recovers the committed order without posting again');
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { deliveryFeeAgorot: 1100 } });
  const replayed = await call('/orders', { token: customer.token, body: placement });
  assert.equal(replayed.id, order.id, 'a fee change cannot invalidate an exact committed replay');
  assert.equal(replayed.shop.cashAgorot, estimate + 1200);
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { deliveryFeeAgorot: 1000 } });
  await err('/orders', { token: customer.token, body: { ...placement, requestId: randomUUID(), commandExpiresAt: Date.now() - 1 } }, 409, 'booking_command_expired');
  assert.equal(order.status, 'requested');
  assert.equal(order.shop.state, null);
  assert.equal(order.shop.goodsEstimateAgorot, estimate);
  assert.equal(order.shop.goodsCapAgorot, goodsCapFor(estimate, defaultSettings.shopAgreeLimit));
  assert.equal(order.shop.cashAgorot, estimate + 1200);
  assert.equal(order.shop.pickupCode, null, 'the customer never sees the shop pickup code');
  assert.match(order.handoverCode, /^\d{4}$/, 'the customer holds the delivery code');
  assert.equal(order.price, 10, 'the order fee is the delivery fee in shekels');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM shop_snapshots WHERE order_id = ?", order.id)).n), 1);
  assert.equal((await call('/jobs', { token: captain.token })).length, 0, 'captains do not see a requested order');

  // ---- the customer may still change the basket before the shop accepts (DLV-11) ----
  order = await call(`/orders/${order.id}/shop/edit`, { token: customer.token, body: { lines: basket, expectedGoodsAgorot: estimate } });
  assert.equal(Number((await one("SELECT COUNT(*) n FROM shop_snapshots WHERE order_id = ?", order.id)).n), 1, 'a basket already as sent is not written again');

  // Both parts of one customer edit commit together, including inside PG's handled-refusal envelope.
  {
    const id = order.id, path = `/orders/${id}/shop/edit`, pg = persistence.backend === 'postgres';
    const changed = [{ ...basket[0], qtyMilli: 3000 }, ...basket.slice(1)];
    const edit = { lines: changed, expectedGoodsAgorot: estimate + 500, dropoffNote: 'New landing' };
    const state = () => persistence.atomic({ purpose: 'test' }, async () => ({
      order: await persistence.one(`SELECT status, updated_at, dropoff_note${pg ? ', version' : ''} FROM orders WHERE id = ?`, id),
      goods: await persistence.one('SELECT goods_estimate_agorot, goods_cap_agorot FROM shop_orders WHERE order_id = ?', id),
      lines: await persistence.all('SELECT * FROM shop_lines WHERE order_id = ? ORDER BY id', id),
      snapshots: await persistence.all('SELECT * FROM shop_snapshots WHERE order_id = ? ORDER BY id', id),
      items: await persistence.all('SELECT id, price_agorot, available FROM merchant_items WHERE merchant_id = ? ORDER BY id', merchantId),
      ledger: await persistence.one('SELECT COUNT(*) n FROM shop_ledger WHERE order_id = ?', id),
      events: pg ? await persistence.one('SELECT COUNT(*) n FROM domain_events WHERE order_id = ?', id) : null,
      outbox: await persistence.one(pg
        ? 'SELECT COUNT(*) n FROM outbox b JOIN domain_events e ON e.id = b.event_id WHERE e.order_id = ?'
        : 'SELECT COUNT(*) n FROM push_outbox WHERE order_id = ?', id),
    }));
    const before = await state();
    await err(path, { token: customer.token, body: { ...edit, dropoffNote: ' ' } }, 400, 'invalid_input');
    assert.deepEqual(await state(), before, 'a refused note cannot save new quantities, prices or snapshots');
    await err(path, { token: customer.token, body: { ...edit, expectedGoodsAgorot: estimate } }, 409, 'price_changed');
    assert.deepEqual(await state(), before, 'a refused basket cannot save a valid note');

    // Inject a business refusal at the final read, after rows and deferred effects have been written.
    // Catch it inside the outer transaction, as HTTP does; a plain transaction around the test would mask this regression.
    const late = new Error('fixture projection refused'), effects = [];
    let handler;
    registerShop((method, route, fn) => { if (method === 'POST' && route === '/api/orders/:id/shop/edit') handler = fn; }, {
      db: persistence, enabled: () => true, settings: async () => defaultSettings, text: v => v.trim(),
      need: (actor, role) => assert.equal(actor.role, role), fail: (_status, code) => assert.fail(code),
      owedCents: async () => 0, lockCashDriver: async () => {}, cashSnapshot: async () => ({ owedCents: 0, settledCents: 0, cashSeq: 0 }),
      wakeOrderLive: () => persistence.defer(() => effects.push('wake')),
      queuePush: async () => persistence.defer(() => effects.push('push')),
      getOrder: async () => {
        assert.equal((await persistence.one('SELECT goods_estimate_agorot FROM shop_orders WHERE order_id = ?', id)).goods_estimate_agorot, edit.expectedGoodsAgorot);
        assert.equal((await persistence.one('SELECT dropoff_note FROM orders WHERE id = ?', id)).dropoff_note, edit.dropoffNote);
        throw late;
      },
    });
    await persistence.atomic({ id: customer.user.id }, async () => {
      await assert.rejects(handler({ user: customer.user, params: [String(id)], body: edit }), error => error === late);
    });
    assert.deepEqual(await state(), before, 'a handled refusal after the writes rolls back the whole edit');
    assert.deepEqual(effects, [], 'a refused mutation does not deliver post-commit effects');

    const committed = await call(path, { token: customer.token, body: edit });
    assert.equal(committed.shop.lines.find(l => l.itemId === bread.id).qtyMilli, 3000);
    assert.equal(committed.shop.goodsEstimateAgorot, edit.expectedGoodsAgorot);
    assert.equal(committed.dropoffNote, edit.dropoffNote);
    assert.equal((await state()).snapshots.length, before.snapshots.length + 1);
    // Back to the first basket: without a revision this could be an old screen, so the edit names its lines and the basket it saw.
    const back = basket.map(l => ({ ...l, lineId: committed.shop.lines.find(line => line.itemId === l.itemId).id }));
    await err(path, { token: customer.token, body: { lines: basket, expectedGoodsAgorot: estimate } }, 409, 'edit_closed');
    order = await call(path, { token: customer.token, body: { lines: back, basketRevision: committed.shop.basketRevision, expectedGoodsAgorot: estimate, dropoffNote: placeBody.dropoffNote } });
  }

  // ---- merchant inbox: the pickup code is the shop's to show ----
  const inbox = await call('/merchant/orders', { token: owner.token });
  const mine = inbox.orders.find(o => o.id === order.id);
  assert.match(mine.shop.pickupCode, /^\d{4}$/);
  const ownerMe = await call('/me', { token: owner.token });
  assert.equal(ownerMe.accountProfile, undefined, 'the legacy shop inbox works with profile switching off');
  const pendingRequests = () => persistence.atomic({ purpose: 'test' }, () => pendingShopRequests(persistence, owner.user.id));
  assert.deepEqual(await pendingRequests(), { count: 1, newest: order.id }, 'the badge query finds the request on either backend without push registration');
  assert.equal(mine.handoverCode, null, 'the shop never sees the delivery code');
  assert.equal(mine.dropoffPoint, null, "the shop does not get the customer's address");
  const pickupCode = mine.shop.pickupCode;

  await persistence.atomic({ purpose: 'test' }, async () => {
    const saved = await persistence.one('SELECT licence_expires_at FROM merchants WHERE id = ?', merchantId);
    await persistence.run('UPDATE merchants SET licence_expires_at = ? WHERE id = ?', Date.now() - 1, merchantId);
    assert.deepEqual(await pendingShopRequests(persistence, owner.user.id), { count: 0, newest: null }, 'expiry hides the badge before the sweep');
    await persistence.run('UPDATE merchants SET licence_expires_at = ? WHERE id = ?', saved.licence_expires_at, merchantId);
  });

  const rejectClock = Date.now;
  try {
    Date.now = () => order.shop.acceptDeadline + 1;
    assert.deepEqual(await pendingRequests(), { count: 0, newest: null });
    await err(`/merchant/orders/${order.id}/reject`, { token: owner.token, body: { reason: 'out_of_stock' } }, 409, 'accept_expired');
  } finally { Date.now = rejectClock; }

  // ---- the public page names the shop's step and nothing else: no shop, phone, goods or codes (TRK-05, Wave 3B) ----
  const { token: shopShare } = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  const publicStep = async state => {
    const view = await call(`/track/${shopShare}`);
    assert.equal(view.shopState, state);
    const mine = await call(`/orders/${order.id}`, { token: customer.token });
    const text = JSON.stringify(view);
    assert.match(mine.handoverCode, /^\d{4}$/);
    assert.ok(!text.includes(`"${mine.handoverCode}"`), 'the delivery code is never on the public page');
    for (const secret of [mine.contact, owner.user.phone, 'Fresh Bakery', 'Second floor']) assert.ok(!text.includes(secret), `the public page never carries ${secret}`);
    const allowed = ['orderCode', 'status', 'service', 'pickupCity', 'dropoffCity', 'updatedAt', 'scheduledFor', 'driver', 'driverLocation', 'driverTrackingEnded', 'shopState'];
    assert.deepEqual(Object.keys(view).filter(key => !allowed.includes(key)), [], 'the public page keeps its allowlist');
  };
  await publicStep('pending');

  // ---- accept and prepare (DLV-07, DLV-08); free cancel ends at acceptance (D-2) ----
  order = await call(`/merchant/orders/${order.id}/accept`, { token: owner.token, body: { prepMinutes: 30 } });
  assert.equal(order.shop.state, 'accepted');
  await publicStep('accepted');
  assert.deepEqual(await pendingRequests(), { count: 0, newest: null });
  await err(`/orders/${order.id}/cancel`, { token: customer.token, body: {} }, 409, 'cancel_refused');
  await err(`/orders/${order.id}/shop/edit`, { token: customer.token, body: { lines: basket } }, 409, 'edit_closed');
  order = await call(`/merchant/orders/${order.id}/preparing`, { token: owner.token, body: {} });
  assert.equal(order.shop.state, 'preparing');
  const lineOf = id => order.shop.lines.find(l => l.itemId === id && !l.removed);

  // ---- weighed final inside the cap applies at once (DLV-04) ----
  order = await call(`/merchant/orders/${order.id}/lines/${lineOf(tomatoes.id).id}`, { token: owner.token, body: { weightGrams: 1600 } });
  assert.equal(order.shop.state, 'preparing');
  assert.equal(lineOf(tomatoes.id).finalAgorot, 1280);

  // ---- "ask me first" always asks, even when cheaper (DLV-05/06) ----
  order = await call(`/merchant/orders/${order.id}/lines/${lineOf(cheese.id).id}`, { token: owner.token, body: { substituteItemId: labneh.id } });
  assert.equal(order.shop.state, 'awaiting_approval');
  const customerView = await call(`/orders/${order.id}`, { token: customer.token });
  assert.equal(customerView.shop.change.nameEn, 'Labneh');
  assert.equal(customerView.shop.change.goodsAfterAgorot, 1000 + 1280 + 2000);
  await err(`/merchant/orders/${order.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }] } }, 409, 'change_pending');
  await err(`/merchant/orders/${order.id}/lines/${lineOf(bread.id).id}`, { token: owner.token, body: { remove: true } }, 409, 'shop_state');
  order = await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: customerView.shop.change.id, extend: true } });
  const extendedOnce = order.shop.change;
  assert.equal(extendedOnce.extended, true);
  // The reply was lost and the customer taps again: the same one extension, not a second one and not an error.
  order = await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: customerView.shop.change.id, extend: true } });
  assert.deepEqual([order.shop.change.id, order.shop.change.expiresAt], [extendedOnce.id, extendedOnce.expiresAt]);
  order = await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: customerView.shop.change.id, decision: 'approve' } });
  // The reply was lost and the customer taps again: the same order, one substitute, one record. Another answer stays refused.
  const approvedAgain = await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: customerView.shop.change.id, decision: 'approve' } });
  assert.deepEqual(approvedAgain.shop.lines, order.shop.lines);
  await err(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: customerView.shop.change.id, decision: 'decline' } }, 409, 'consent_closed');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_CHANGE_APPROVED'", order.id)).n), 1);
  assert.equal(order.shop.state, 'preparing');
  assert.equal(order.shop.goodsCapAgorot, goodsCapFor(estimate, defaultSettings.shopAgreeLimit), 'approving a lower total never lowers the cap');
  order = await call(`/orders/${order.id}`, { token: owner.token });
  assert.ok(lineOf(labneh.id), 'the substitute is in the basket');

  // ---- a weight past the cap pauses; a decline removes the line and stays above the minimum ----
  order = await call(`/merchant/orders/${order.id}/lines/${lineOf(tomatoes.id).id}`, { token: owner.token, body: { weightGrams: 5000 } });
  assert.equal(order.shop.state, 'awaiting_approval');
  const pending = (await call(`/orders/${order.id}`, { token: customer.token })).shop.change;
  order = await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: pending.id, decision: 'decline' } });
  assert.deepEqual((await call(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: pending.id, decision: 'decline' } })).shop.lines, order.shop.lines);
  await err(`/orders/${order.id}/shop/consent`, { token: customer.token, body: { changeId: pending.id, decision: 'approve' } }, 409, 'consent_closed');
  assert.equal(order.shop.state, 'preparing');
  assert.equal(order.shop.goodsAgorot, 1000 + 2000, 'the declined line came off');

  // ---- a change past the per-order cash ceiling is refused and does not pause (DLV-06 step 1, ADM-12) ----
  await saveAdminSettings(call, admin.token, { orderCashCeiling: 50 });
  order = await call(`/orders/${order.id}`, { token: owner.token });
  await err(`/merchant/orders/${order.id}/lines/${lineOf(bread.id).id}`, { token: owner.token, body: { substituteItemId: oil.id } }, 409, 'substitution_refused');
  await err(`/merchant/orders/${order.id}/lines/${lineOf(labneh.id).id}`, { token: owner.token, body: { substituteItemId: oil.id, qtyMilli: 2000 } }, 409, 'over_cash_ceiling');
  assert.equal((await call(`/orders/${order.id}`, { token: owner.token })).shop.state, 'preparing');
  await saveAdminSettings(call, admin.token, { orderCashCeiling: 500 });

  // ---- ready needs the packing record; marking ready early releases the job to captains (DLV-12, MER-03) ----
  await err(`/merchant/orders/${order.id}/ready`, { token: owner.token, body: {} }, 409, 'packing_required');
  const labnehLine = lineOf(labneh.id).id, breadLine = lineOf(bread.id).id;
  await err(`/merchant/orders/${order.id}/ready`, { token: owner.token, body: { packages: [{ sealed: false, lineIds: [labnehLine] }] } }, 409, 'packing_required');
  order = await call(`/merchant/orders/${order.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }, { sealed: false, lineIds: [labnehLine, breadLine] }] } });
  assert.equal(order.shop.state, 'ready');
  assert.equal(order.status, 'searching');
  await publicStep('ready');
  const [job] = await call('/jobs', { token: captain.token });
  assert.equal(job.id, order.id);
  assert.equal(job.shop.pickupCode, null);
  assert.equal(job.shop.captainName, undefined);
  assert.equal((await call(`/orders/${order.id}`, { token: owner.token })).shop.captainName, undefined, 'no captain is assigned yet');
  assert.equal(job.handoverCode, null);
  assert.equal(job.pickupContact, null, 'the job board hides the shop phone');

  // ---- the captain accepts; codes stay hidden from them (§2.1a) ----
  order = await call(`/jobs/${order.id}/accept`, { token: captain.token, body: {} });
  noPayoutData(order);
  assert.equal(order.status, 'assigned');
  assert.equal(order.commission, commissionOn(10, defaultSettings.commission), 'commission is on the delivery fee only');
  assert.equal(order.shop.pickupCode, null);
  const merchantOrderView = () => call(`/orders/${order.id}`, { token: owner.token });
  const merchantAssigned = await merchantOrderView();
  assert.ok(merchantAssigned.shop.captainName);
  assert.equal(merchantAssigned.shop.captainName, order.driverName);
  assert.equal(merchantAssigned.driverPhone, undefined);
  assert.equal(order.shop.captainName, undefined, 'the display field belongs to the shop view only');
  const advance = (expectedStatus, extra = {}, expect = 200) => call(`/orders/${order.id}/advance`, { token: captain.token, body: {
    expectedStatus, expectedProofVersion: order.proofVersion ?? null, requestId: randomUUID(), ...extra }, expect });
  const handoverBody = (code) => ({ expectedStatus: 'at_pickup', expectedProofVersion: order.proofVersion ?? null,
    requestId: randomUUID(), code, check: { result: 'ok' } });
  const captainView = () => call(`/orders/${order.id}`, { token: captain.token });
  order = await advance('assigned');
  assert.equal(order.status, 'at_pickup');
  const blockPair = [customer.user.id, captain.user.id];
  await persistence.atomic({ purpose: 'test' }, () => persistence.run(
    'INSERT INTO user_pair_blocks (blocker_id, blocked_id, order_id, created_at) VALUES (?, ?, ?, ?)', ...blockPair, order.id, Date.now()));
  try {
    assert.equal((await merchantOrderView()).shop.captainName, undefined);
  } finally {
    await persistence.atomic({ purpose: 'test' }, () => persistence.run('DELETE FROM user_pair_blocks WHERE blocker_id = ? AND blocked_id = ?', ...blockPair));
  }
  assert.deepEqual([order.pickupContact, order.contact], ['0599510002', '0599510003'], 'pickup exposes the shop phone separately');
  await persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE orders SET pickup_contact = NULL WHERE id = ?', order.id));
  try {
    const missingShopPhone = await captainView();
    assert.deepEqual([missingShopPhone.pickupContact, missingShopPhone.contact], [null, '0599510003'], 'an active shop order never defaults its pickup phone to the customer');
  } finally {
    await persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE orders SET pickup_contact = ? WHERE id = ?', '0599510002', order.id));
  }
  await err(`/orders/${order.id}/advance`, { token: captain.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID() } }, 409, 'use_shop_handover');

  const pickup = handoverBody(pickupCode);
  const held = await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'other' } });
  assert.equal(held.safetyHold, true);
  await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: handoverBody(pickupCode) }, 409, 'safety_hold');
  const beforeResolution = await captainView();
  assert.equal(beforeResolution.shop.state, 'ready');
  assert.equal(beforeResolution.status, 'at_pickup');
  assert.equal(Number((await one('SELECT COUNT(*) AS n FROM shop_handover_checks WHERE order_id = ?', order.id)).n), 0);
  const incident = (await call('/admin/incidents', { token: admin.token })).find(row => row.orderId === order.id);
  assert.ok(incident);
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Synthetic safety check resolved' } });
  await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: pickup }, 409, 'order_changed');
  order = await captainView();
  assert.equal(order.shop.readySnapshotId, beforeResolution.shop.readySnapshotId, 'the packing snapshot did not change during the hold');

  // ---- shop settings: a refused part leaves the rest of the same tap unsaved ----
  const shopRow = () => one('SELECT prep_minutes, paused_new FROM merchants WHERE owner_user_id = ?', owner.user.id);
  const savedShop = await shopRow();
  await err('/merchant/settings', { token: owner.token, body: { prepMinutes: Number(savedShop.prep_minutes) + 7, paused: true, cover: `${'a'.repeat(64)}.jpg` } }, 403, 'photo_not_owned');
  assert.deepEqual(await shopRow(), savedShop);

  // ---- pickup code: five misses lock it, on its own counter; the reset is audited ----
  for (let i = 0; i < 5; i++) await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: handoverBody('0000') }, 400, 'wrong_code');
  await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: handoverBody(pickupCode) }, 409, 'proof_locked');
  assert.equal(Number((await one('SELECT COUNT(*) n FROM proof_attempts WHERE order_id = ?', order.id)).n), 0, 'the delivery code counter is untouched');
  const resetPickup = `/admin/orders/${order.id}/shop/reset-pickup`, resetReason = { reason: 'Shop confirmed the captain at the counter' };
  if (persistence.backend === 'postgres') {
    const duty = role => persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, admin.user.id));
    await duty('finance');
    try { await err(resetPickup, { token: admin.token, body: resetReason }, 403, 'forbidden'); } finally { await duty(null); }
  }
  await call(resetPickup, { token: admin.token, body: resetReason });
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_PICKUP_RESET'", order.id)).n), 1);
  order = await captainView();

  // ---- a handover exception reopens preparing; the shop fixes it and marks ready again (DLV-13) ----
  order = await call(`/orders/${order.id}/shop/handover`, { token: captain.token, body: {
    expectedStatus: 'at_pickup', expectedProofVersion: order.proofVersion, requestId: randomUUID(), check: { result: 'exception', exception: 'missing_item' } } });
  assert.equal(order.shop.state, 'preparing');
  assert.equal(order.shop.handoverException, 'missing_item');
  assert.equal(order.status, 'at_pickup');
  await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: handoverBody(pickupCode) }, 409, 'exception_open');
  // Inside the owner-set 10 minutes the shop fixes it: support can neither cancel for it nor remove a line, and it is not on the stuck list.
  await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: { action: 'cancel_handover_exception', note: 'Synthetic early decision' } }, 409, 'cancel_refused');
  await err(`/admin/orders/${order.id}/shop/lines/${breadLine}/remove`, { token: admin.token, body: {} }, 409, 'handover_not_overdue');
  assert.ok(!(await call('/admin/shop/attention', { token: admin.token })).orders.some(o => o.id === order.id));
  await shopSweep(Date.now() + 9 * 60_000);
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_HANDOVER_ESCALATED'", order.id)).n), 0, 'nothing escalates before the minutes pass');
  // Past them, the sweep tells support once per exception and the order joins the stuck list; it never cancels by itself.
  // Handover checks are append-only, so the clock moves instead of the row (the API runs in this process).
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60_000;
  await shopSweep();
  await shopSweep();
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_HANDOVER_ESCALATED'", order.id)).n), 1, 'one escalation per exception');
  const stuck = (await call('/admin/shop/attention', { token: admin.token })).orders.find(o => o.id === order.id);
  const staleCancel = { action: 'cancel_handover_exception', note: 'Synthetic stale decision' };
  await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: { ...staleCancel, reason: 'operational',
    exceptionAt: stuck.shop.handoverExceptionAt } }, 400, 'invalid_input');
  await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: { reason: 'handover_exception_unresolved',
    exceptionAt: stuck.shop.handoverExceptionAt, note: staleCancel.note } }, 400, 'invalid_input');
  await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: staleCancel }, 400, 'invalid_input');
  await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: { ...staleCancel, exceptionAt: stuck.shop.handoverExceptionAt - 1 } }, 409, 'exception_changed');
  if (persistence.backend === 'postgres') {
    const duty = role => persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, admin.user.id));
    await duty('finance');
    try {
      await err(`/admin/orders/${order.id}/shop/cancel`, { token: admin.token, body: { ...staleCancel, exceptionAt: stuck.shop.handoverExceptionAt } }, 403, 'forbidden');
    } finally { await duty(null); }
  }
  // A removal binds to the exception episode support saw, with a reason (Sol R2-M3).
  await err(`/admin/orders/${order.id}/shop/lines/${breadLine}/remove`, { token: admin.token, body: { exceptionAt: stuck.shop.handoverExceptionAt - 1, note: 'Synthetic stale decision' } }, 409, 'exception_changed');
  await err(`/admin/orders/${order.id}/shop/lines/${breadLine}/remove`, { token: admin.token, body: { exceptionAt: stuck.shop.handoverExceptionAt } }, 400, 'invalid_input');
  assert.equal(stuck?.shop.handoverOverdue, true, 'an overdue exception is on the stuck list, marked for support to decide');
  assert.equal((await call(`/orders/${order.id}`, { token: owner.token })).shop.handoverOverdue, false, 'only support sees the overdue flag');
  Date.now = realNow;
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).status, 'at_pickup');
  const priorSnapshot = order.shop.readySnapshotId;
  await call(`/merchant/orders/${order.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }, { sealed: false, lineIds: [labnehLine, breadLine] }] } });
  order = await call(`/orders/${order.id}`, { token: captain.token });
  assert.ok(Number.isSafeInteger(order.shop.readySnapshotId));
  assert.notEqual(order.shop.readySnapshotId, priorSnapshot);
  const confirmedPacking = { ...handoverBody(pickupCode),
    expectedAssignedAt: order.assignedAt, expectedReadySnapshotId: order.shop.readySnapshotId };
  await err(`/orders/${order.id}/shop/handover`, { token: captain.token, body: { ...confirmedPacking, requestId: randomUUID(),
    expectedReadySnapshotId: order.shop.readySnapshotId - 1 } }, 409, 'order_changed');
  order = await call(`/orders/${order.id}/shop/handover`, { token: captain.token, body: confirmedPacking });
  assert.equal((await call(`/orders/${order.id}/shop/handover`, { token: captain.token, body: confirmedPacking })).status, 'in_transit');
  await err(resetPickup, { token: admin.token, body: resetReason }, 409, 'shop_state'); // the goods left: no code is being entered
  assert.equal(order.status, 'in_transit');
  assert.equal(order.shop.state, 'handed_over');
  await err(`/orders/${order.id}/release`, { token: captain.token, body: {} }, 409, 'cannot_release');

  // ---- delivery: seals first, then the code and the door cash: goods + delivery fee + service fee (DLV-14/15) ----
  const goods = 1000 + 2000, due = goods + 1000 + 200;
  const deliveryCode = (await call(`/orders/${order.id}`, { token: customer.token })).handoverCode;
  const delivery = { code: deliveryCode, seals: [{ no: 1, intact: true }], collectedCents: due };
  const staleDelivery = { ...delivery, expectedProofVersion: order.proofVersion };
  await call(`/orders/${order.id}/sos`, { token: captain.token, body: { kind: 'other' } });
  const safety = (await call('/admin/incidents', { token: admin.token })).find(row => row.orderId === order.id && row.status === 'open');
  await call(`/admin/incidents/${safety.id}/resolve`, { token: admin.token, body: { resolution: 'Synthetic delivery pause resolved' } });
  order = await captainView();
  assert.equal((await advance('in_transit', staleDelivery, 409)).error, 'order_changed');
  assert.equal(Number((await one('SELECT COUNT(*) n FROM shop_seals WHERE order_id = ?', order.id)).n), 0);
  const advancePath = `/orders/${order.id}/advance`;
  const atDoor = { expectedStatus: 'in_transit', expectedProofVersion: order.proofVersion, code: deliveryCode };
  await err(advancePath, { token: captain.token, body: { ...atDoor, requestId: randomUUID(), collectedCents: due } }, 400, 'invalid_input');
  await err(advancePath, { token: captain.token, body: { ...atDoor, requestId: randomUUID(), seals: delivery.seals, collectedCents: due - 100 } }, 400, 'invalid_input');
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { commissionBps: 1500 } });
  order = await advance('in_transit', delivery);
  assert.equal(order.status, 'completed');
  assert.deepEqual([order.pickupContact, order.contact], [null, '0599510003'], 'the captain loses the shop phone at completion');
  const completedForCustomer = await call(`/orders/${order.id}`, { token: customer.token });
  assert.equal(completedForCustomer.pickupContact, '0599510002', 'the owner still has the pickup phone during the contact window');
  assert.equal(Number((await one('SELECT COUNT(*) n FROM shop_seals WHERE order_id = ?', order.id)).n), 1);
  assert.equal(Number((await one('SELECT door_expected_cents d FROM orders WHERE id = ?', order.id)).d), due);

  // ---- money: goods to the shop less its commission, the service fee to Wind, commission only on the delivery fee ----
  const book = async (b, kind) => Number((await one('SELECT COALESCE(SUM(amount_agorot), 0) n FROM shop_ledger WHERE book = ? AND kind = ? AND order_id = ?', b, kind, order.id)).n);
  assert.equal(await book('merchant', 'goods'), goods);
  assert.equal(await book('merchant', 'commission'), -300, 'BE-10: use the placement rate despite a later merchant edit');
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { commissionBps: 1000 } });
  assert.equal(await book('wind', 'commission'), 300);
  assert.equal(await book('wind', 'service_fee'), 200);
  await assert.rejects(one('UPDATE shop_ledger SET amount_agorot = 1'), /append-only/);
  const cash = await call('/driver/cash', { token: captain.token });
  assert.equal(cash.shopCents, goods + 200, 'the captain owes the goods and the service fee they collected');
  assert.equal(cash.owedCents, Math.round(commissionOn(10, defaultSettings.commission) * 100) + goods + 200);
  // BE-09: the captain is known to the board. Eligibility changes apply before the next board poll.
  const nearbyCount = async () => (await call('/drivers/nearby?service=parcel&near=32.312,35.029', { token: customer.token })).count;
  await call('/jobs?near=32.312,35.029', { token: captain.token });
  assert.equal(await nearbyCount(), 1);
  await call(`/orders/${order.id}/pair-block`, { token: captain.token, body: { blocked: true } });
  assert.equal(await nearbyCount(), 0);
  await call(`/orders/${order.id}/pair-block`, { token: captain.token, body: { blocked: false } });
  const changeCap = value => persistence.atomic({ purpose: 'test' }, () => persistence.run(
    "INSERT INTO settings(key,value) VALUES('driverCashCap',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", value));
  await changeCap(cash.owedCents / 100);
  assert.equal(await nearbyCount(), 0, 'exactly at the cap');
  await changeCap(me.settings.driverCashCap);
  assert.equal(await nearbyCount(), 1);
  const vehicle = value => persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET vehicle=? WHERE id=?', value, captain.user.id));
  await vehicle('car');
  assert.equal(await nearbyCount(), 0, 'the board remembers a different vehicle');
  await vehicle('motorcycle');

  // ---- payout waits for the captain's handover (MER-07) ----
  let statement = await call('/merchant/statement', { token: owner.token });
  assert.equal(statement.balanceAgorot, goods - 300);
  // The order names the rate it was placed at, so "Your share" on the shop's order is the amount its balance grew by.
  const sold = (await call(`/orders/${order.id}`, { token: owner.token })).shop;
  assert.equal(sold.commissionBps, 1000);
  assert.equal(sold.captainName, undefined, 'a completed order omits the assigned captain name field');
  assert.deepEqual([sold.shareAgorot, sold.goodsAgorot - merchantCommission(sold.goodsAgorot, sold.commissionBps)], [statement.balanceAgorot, statement.balanceAgorot]);
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).shop.commissionBps, undefined, 'the commission is between Wind and the shop');
  assert.ok(statement.entries.every(e => e.createdAt > 0), 'every row of the statement has its day');
  assert.equal(statement.payableAgorot, 0, 'nothing is payable while the captain still holds the cash');
  const blockedPayout = { token: admin.token, body: { amountAgorot: 100, reference: 'BANK-1', requestId: randomUUID() } };
  await err(`/admin/merchants/${merchantId}/payout`, blockedPayout, 409, 'insufficient_balance');
  const remit = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: cash.owedCents, requestId: randomUUID() } });
  await call(`/driver/cash/${remit.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
  assert.equal((await call(`/driver/cash/${remit.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } })).status, 'confirmed', 'a resend reads back the saved answer');
  await err(`/driver/cash/${remit.id}/confirm`, { token: captain.token, body: { decision: 'dispute' } }, 409, 'already_decided');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'", order.id)).n), 1);
  // BE-06: a pending handover still reserves the charge. A dispute releases it.
  const charge = await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: captain.user.id, amountCents: 10000,
    intent: 'charge', reason: 'Wrong captain', requestId: randomUUID() } });
  const reserved = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: 10000, requestId: randomUUID() } });
  const undoPath = `/admin/cash/${charge.id}/reverse`;
  const undo = { token: admin.token, body: { reason: 'Wrong captain', requestId: randomUUID() } };
  await err(undoPath, undo, 409, 'remittance_pending');
  await call(`/driver/cash/${reserved.id}/confirm`, { token: captain.token, body: { decision: 'dispute' } });
  await call(undoPath, undo);
  assert.equal((await call('/driver/cash', { token: captain.token })).owedCents, 0);
  // A payout taken back lowers the balance the same way, so it waits for the handover too.
  const owe = amountCents => call('/admin/cash/adjustment', { token: admin.token, body: { driverId: captain.user.id, amountCents, intent: 'charge', reason: 'Synthetic charge', requestId: randomUUID() } });
  const fee = await owe(5000), paid = Number((await persistence.run(`INSERT INTO cash_entries (driver_id, kind, amount_cents, note, status, recorded_by, created_at, source, request_id)
    VALUES (?, 'adjustment', 700, 'Synthetic payout', 'confirmed', ?, ?, 'payout', ?)`, captain.user.id, admin.user.id, Date.now(), randomUUID())).lastInsertRowid);
  const waiting = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: 5700, requestId: randomUUID() } });
  await err(`/admin/cash/${paid}/reverse`, { token: admin.token, body: { reason: 'Never handed over', requestId: randomUUID() } }, 409, 'remittance_pending');
  await call(`/driver/cash/${waiting.id}/confirm`, { token: captain.token, body: { decision: 'dispute' } });
  for (const id of [paid, fee.id]) await call(`/admin/cash/${id}/reverse`, { token: admin.token, body: { reason: 'Synthetic undo', requestId: randomUUID() } });
  assert.equal((await call('/driver/cash', { token: captain.token })).owedCents, 0);
  if (persistence.backend === 'sqlite') {
    assert.equal((await call('/driver/cash', { token: captain.token })).owedCents, 0);
    const copyPath = join(dir, 'legacy-rollback.db');
    await persistence.run('VACUUM INTO ?', copyPath);
    const rollback = spawnSync(process.execPath, [fileURLToPath(new URL('../server/main.ts', import.meta.url)), 'rollback-profiles', '--confirm'], {
      env: { ...process.env, DB_PATH: copyPath, WIND_PROFILE_SWITCHING: '0' }, encoding: 'utf8', timeout: 8000,
    });
    assert.equal(rollback.status, 1, rollback.stderr);
    assert.match(rollback.stderr, /PROFILE_ROLLBACK_LEGACY_PAYOUT/, 'shadow rollback protects cleared shop cash before a later job creates debt');
  }
  const parcel = await call('/orders', { token: customer.token, body: { service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus',
    pickupNote: 'Shop door', dropoffNote: 'East door', contact: '0599510003', option: 'small', detail: 'Synthetic later parcel' } });
  await call(`/jobs/${parcel.id}/accept`, { token: captain.token, body: {} });
  for (const status of ['assigned', 'at_pickup', 'in_transit'])
    await call(`/orders/${parcel.id}/advance`, { token: captain.token, body: { expectedStatus: status, requestId: randomUUID(), ...(status === 'in_transit' && { code: parcel.handoverCode }) } });
  assert.ok((await call('/driver/cash', { token: captain.token })).owedCents > 0);
  statement = await call('/merchant/statement', { token: owner.token });
  assert.equal(statement.payableAgorot, goods - 300, 'new parcel cash cannot freeze already remitted shop goods');
  assert.ok(statement.payableAgorot >= 100);
  await err(`/admin/merchants/${merchantId}/payout`, blockedPayout, 409, 'insufficient_balance');
  await err(`/admin/merchants/${merchantId}/payout`, { ...blockedPayout, body: { ...blockedPayout.body,
    amountAgorot: 99 } }, 409, 'idempotency_conflict');
  await err(`/admin/merchants/${merchantId}/payout`, { ...blockedPayout, body: { ...blockedPayout.body,
    requestId: blockedPayout.body.requestId.toUpperCase() } }, 409, 'insufficient_balance');
  checkIntervals();
  await checkLegacyTerms({ call, err, admin, db: persistence, merchantId });
  const payoutId = randomUUID();
  statement = await call(`/admin/merchants/${merchantId}/payout`, { token: admin.token,
    body: { amountAgorot: goods - 300, reference: 'BANK-2', requestId: payoutId, expectedTermsVersion: 2 } });
  assert.equal(statement.entries[0].payoutChannel, 'bank_transfer');
  assert.equal(typeof (await call('/admin/merchants', { token: admin.token })).merchants.find(m => m.id === merchantId).lastPayoutAt, 'number');
  assert.equal(statement.balanceAgorot, 0);
  assert.equal((await call(`/admin/merchants/${merchantId}/payout`, { token: admin.token, body: { amountAgorot: goods - 300, reference: 'BANK-2', requestId: payoutId } })).balanceAgorot, 0, 'a retried payout is not paid twice');
  await checkMalformedPayoutReplay({ err, admin, merchantId, requestId: payoutId, amountAgorot: goods - 300, reference: 'BANK-2' });

  // ---- ratings, each party once (CON-08) ----
  await call(`/orders/${order.id}/shop/rate`, { token: customer.token, body: { rating: 5 } });
  await err(`/orders/${order.id}/shop/rate`, { token: customer.token, body: { rating: 3 } }, 409, 'cannot_rate');
  await call(`/orders/${order.id}/shop/rate`, { token: owner.token, body: { rating: 4 } });
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).shop.merchantRating, 5);

  // ---- order again: today's prices and stock, with what changed (DLV-18) ----
  await call(`/merchant/items/${bread.id}`, { token: owner.token, body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 600 } });
  await call(`/merchant/items/${tomatoes.id}`, { token: owner.token, body: { available: false } });
  const again = await call(`/orders/${order.id}/shop/again`, { token: customer.token, body: {} });
  noPayoutData(again);
  assert.deepEqual(again.changes.map(c => c.kind).sort(), ['price', 'unavailable']);
  assert.equal(again.lines.length, 2);

  // ---- DLV-13 removal past the minutes: above the minimum the order goes on, a retry replays, below it cancels (Sol R2-H6) ----
  const second = [{ itemId: labneh.id, qtyMilli: 1000, policy: 'remove' }, { itemId: cheese.id, qtyMilli: 1000, policy: 'remove' }, { itemId: bread.id, qtyMilli: 2000, policy: 'remove' }];
  const placeAnother = () => call('/orders', { token: customer.token, body: { ...placeBody, lines: second,
    expectedGoodsAgorot: 2000 + 2500 + 1200, requestId: randomUUID(), commandExpiresAt: Date.now() + 60_000 } });
  await checkCancellationRequests({ admin, owner, customer, captain, db: persistence, call, err, one, place: placeAnother });
  async function stuckAtHandover() {
    const placed = await placeAnother();
    await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: { prepMinutes: 30 } });
    await call(`/merchant/orders/${placed.id}/preparing`, { token: owner.token, body: {} });
    await call(`/merchant/orders/${placed.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }] } });
    await call(`/jobs/${placed.id}/accept`, { token: captain.token, body: {} });
    await call(`/orders/${placed.id}/advance`, { token: captain.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
    return call(`/orders/${placed.id}/shop/handover`, { token: captain.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), check: { result: 'exception', exception: 'missing_item' } } });
  }
  let o2 = await stuckAtHandover();
  const line2 = id => o2.shop.lines.find(l => l.itemId === id && !l.removed).id;
  const cheese2 = line2(cheese.id), labneh2 = line2(labneh.id);
  const realNow2 = Date.now;
  Date.now = () => realNow2() + 11 * 60_000;
  try {
    const episode = (await call(`/orders/${o2.id}`, { token: admin.token })).shop.handoverExceptionAt;
    const remove = (line, expect) => call(`/admin/orders/${o2.id}/shop/lines/${line}/remove`, { token: admin.token, body: { exceptionAt: episode, note: 'Synthetic: the shop has none left' }, expect });
    o2 = await remove(cheese2);
    assert.ok(o2.shop.lines.find(l => l.id === cheese2).removed, 'the line at fault comes off');
    assert.equal(o2.status, 'at_pickup', 'above the minimum the order goes on');
    assert.equal((await remove(cheese2)).id, o2.id, 'a retry of the same decision replays');
    assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_LINE_REMOVED_BY_SUPPORT'", o2.id)).n), 1, 'and records one decision');
    assert.match((await one("SELECT detail FROM security_events WHERE order_id = ? AND action = 'SHOP_LINE_REMOVED_BY_SUPPORT'", o2.id)).detail, /Synthetic: the shop has none left/, 'with the operator reason');
    o2 = await remove(labneh2);
    assert.equal(o2.status, 'cancelled', 'below the minimum the removal cancels (DLV-06)');
    assert.equal(o2.shop.cancelReason, 'below_minimum');
  } finally { Date.now = realNow2; }

  const toCancel = await stuckAtHandover();
  Date.now = () => realNow2() + 11 * 60_000;
  try {
    const episode = (await call(`/orders/${toCancel.id}`, { token: admin.token })).shop.handoverExceptionAt;
    const cancelled = await call(`/admin/orders/${toCancel.id}/shop/cancel`, { token: admin.token,
      body: { action: 'cancel_handover_exception', exceptionAt: episode, note: 'Synthetic handover could not be resolved' } });
    assert.equal(cancelled.shop.cancelReason, 'handover_exception_unresolved');
    const event = await one("SELECT detail FROM security_events WHERE order_id = ? AND action = 'SHOP_CANCELLED'", toCancel.id);
    assert.equal(JSON.parse(event.detail).exceptionAt, episode);
  } finally { Date.now = realNow2; }

  async function shopInTransit() {
    const atShop = await stuckAtHandover();
    await call(`/merchant/orders/${atShop.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }] } });
    const code = (await call(`/orders/${atShop.id}`, { token: admin.token })).shop.pickupCode;
    return call(`/orders/${atShop.id}/shop/handover`, { token: captain.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code, check: { result: 'ok' } } });
  }
  // ---- DLV-22: a refund never exceeds the goods paid in cash, and gives back commission from the running total (MER-09) ----
  const soldFor = async (paidGoods, varianceReason, fault) => { // paidGoods(goods) is what reached the goods after the delivery fee
    const { id } = await shopInTransit();
    const row = await one('SELECT delivery_fee_agorot f, service_fee_agorot s FROM shop_orders WHERE order_id = ?', id);
    const lines = (await call(`/orders/${id}`, { token: owner.token })).shop.lines.filter(l => !l.removed);
    const value = lines.reduce((sum, l) => sum + Number(l.finalAgorot ?? l.estimateAgorot), 0);
    const { handoverCode, proofVersion } = await call(`/orders/${id}`, { token: customer.token });
    const sold = await call(`/orders/${id}/advance`, { token: captain.token, body: { expectedStatus: 'in_transit', expectedProofVersion: proofVersion, requestId: randomUUID(),
      code: handoverCode, seals: [{ no: 1, intact: true }], collectedCents: Math.max(0, paidGoods(value, Number(row.s)) + Number(row.f)), ...(varianceReason && { varianceReason }) } });
    assert.equal(sold.status, 'completed');
    if (fault) await call(`/admin/orders/${id}/shop/fault`, { token: admin.token, body: { result: fault, note: 'Checked with the customer' } });
    return { id, value };
  };
  const refundOf = (id, amountAgorot, requestId = randomUUID()) => ['/admin/orders/' + id + '/shop/refund', { token: admin.token, body: { amountAgorot, reason: 'Goods were damaged', requestId } }];
  const net = async (id, b, kinds) => Number((await one(`SELECT COALESCE(SUM(amount_agorot), 0) n FROM shop_ledger WHERE order_id = ? AND book = ? AND kind IN (${kinds.map(() => '?').join(',')})`, id, b, ...kinds)).n);
  // BE-01: the two earlier cancelled trips left the captain in credit. A short door clears at completion.
  assert.ok((await call('/driver/cash', { token: captain.token })).owedCents < 0);
  for (const [paid, why] of [[() => -Infinity, 'CUSTOMER_DID_NOT_PAY'], [() => 0, 'PARTIAL_PAYMENT']]) { // nothing, then only the delivery fee
    for (const fault of ['merchant', 'wind']) {
      const { id } = await soldFor(paid, why, fault);
      assert.ok(await one("SELECT 1 FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'", id));
      await err(...refundOf(id, 1), 400, 'invalid_amount');
      assert.equal(await one("SELECT 1 FROM shop_ledger WHERE order_id = ? AND kind = 'refund'", id), undefined, 'goods nobody paid for are not refunded');
    }
  }
  const payable = async () => (await call('/merchant/statement', { token: owner.token })).payableAgorot;
  const cleared = await payable();
  assert.ok(cleared > 0);
  // Keep one agora outstanding even after all paid goods are refunded, so
  // the earlier trip credits cannot settle this shop during the hold test.
  const startDebt = (await call('/driver/cash', { token: captain.token })).owedCents;
  if (startDebt <= 0) await owe(1 - startDebt);
  const short = await soldFor(value => value - 1000, 'PARTIAL_PAYMENT', 'wind');
  assert.equal(await payable(), cleared, 'a new unpaid delivery holds only its net merchant contribution');
  await err(...refundOf(short.id, short.value - 999), 400, 'invalid_amount');
  const race = await Promise.all([0, 1].map(() => { const [path, options] = refundOf(short.id, short.value - 1000);
    return realFetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` }, body: JSON.stringify(options.body) }); }));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 400], 'two refunds at once cannot pass the paid goods');
  assert.equal(await net(short.id, 'wind', ['refund']), 1000 - short.value);
  const full = await soldFor((value, service) => value + service, null, 'merchant');
  assert.ok(await net(full.id, 'wind', ['commission']) > 0);
  assert.equal(await payable(), cleared);
  const part = Math.floor(full.value / 3) + 4; // each piece alone rounds its commission down
  const [firstPartPath, firstPart] = refundOf(full.id, part);
  await call(firstPartPath, firstPart);
  assert.equal((await one('SELECT settlement_method FROM shop_ledger WHERE business_ref = ?',
    `shop-refund-${full.id}-${firstPart.body.requestId}`)).settlement_method, 'cash', 'legacy refund defaults to cash');
  await err(...refundOf(full.id, part), 409, 'refund_already_recorded');
  const [repeatPath, repeat] = refundOf(full.id, part);
  await call(repeatPath, { ...repeat, body: { ...repeat.body, expectedRefundAgorot: part, additionalRefund: true } });
  await call(...refundOf(full.id, full.value - 2 * part));
  await err(...refundOf(full.id, 1), 400, 'invalid_amount');
  assert.equal(await payable(), cleared, 'a refunded delivery cannot hold unrelated settled goods');
  assert.deepEqual([await net(full.id, 'merchant', ['goods', 'refund']), await net(full.id, 'merchant', ['commission']), await net(full.id, 'wind', ['commission'])], [0, 0, 0],
    'goods refunded in pieces leave no commission');
  assert.equal((await call(`/orders/${full.id}`, { token: owner.token })).shop.shareAgorot, 0, 'the shop reads that nothing of a refunded order is left to it');
  const over = await soldFor((value, service) => value + service + 700, 'INCORRECT_CASH', 'wind');
  await err(...refundOf(over.id, over.value + 1), 400, 'invalid_amount'); // the excess is its own debt, not goods
  await call(...refundOf(over.id, over.value));

  // ---- MER-07 FIFO settlement: every shop order keeps its own cash snapshot ----
  const captainCash = () => call('/driver/cash', { token: captain.token });
  const zeroCaptainBalance = async () => {
    const current = (await captainCash()).owedCents;
    if (current > 0) {
      const handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: current, requestId: randomUUID() } });
      await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
    } else if (current < 0) await owe(-current);
    assert.equal((await captainCash()).owedCents, 0, 'the FIFO scenario starts with a zero captain balance');
  };
  const finishHeldShop = async () => {
    const inTransit = await shopInTransit();
    const row = await one('SELECT delivery_fee_agorot f, service_fee_agorot s FROM shop_orders WHERE order_id = ?', inTransit.id);
    const lines = (await call(`/orders/${inTransit.id}`, { token: owner.token })).shop.lines.filter(line => !line.removed);
    const goods = lines.reduce((sum, line) => sum + Number(line.finalAgorot ?? line.estimateAgorot), 0);
    const door = await call(`/orders/${inTransit.id}`, { token: customer.token });
    await call(`/orders/${inTransit.id}/advance`, { token: captain.token, body: {
      expectedStatus: 'in_transit', expectedProofVersion: door.proofVersion, requestId: randomUUID(), code: door.handoverCode,
      seals: [{ no: 1, intact: true }], collectedCents: goods + Number(row.f) + Number(row.s),
    } });
    return { id: inTransit.id, orderDue: (await captainCash()).owedCents, held: await call('/merchant/statement', { token: owner.token }) };
  };
  const reverseSynthetic = id => call(`/admin/cash/${id}/reverse`, { token: admin.token, body: { reason: 'MER-07 cleanup', requestId: randomUUID() } });

  refundCases = await checkRefundCustody({ call, err, db: persistence, one, admin, owner, captain,
    soldFor, captainCash, zeroCaptainBalance, owe });
  // A newer cash job must not release goods until the last agora of this order is handed over.
  await zeroCaptainBalance();
  const fifo = await finishHeldShop();
  const newer = await owe(2000);
  const fifoDue = (await captainCash()).owedCents - 2000;
  let handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: fifoDue - 1, requestId: randomUUID() } });
  await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
  assert.ok(await payable() < fifo.held.balanceAgorot, 'one agora short keeps FIFO goods held');
  handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: 1, requestId: randomUUID() } });
  await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
  assert.equal((await captainCash()).owedCents, 2000);
  assert.equal(await payable(), fifo.held.balanceAgorot);
  await reverseSynthetic(newer.id);

  // Reversing a post-order charge cannot manufacture settlement for the order that was already held.
  await zeroCaptainBalance();
  const postOrder = await finishHeldShop();
  const postCharge = await owe(5000);
  await reverseSynthetic(postCharge.id);
  assert.ok(await payable() < postOrder.held.balanceAgorot, 'a reversed post-order charge does not release goods');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'", postOrder.id)).n), 0,
    'post-order charge plus reverse writes no clear event');
  handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: (await captainCash()).owedCents, requestId: randomUUID() } });
  await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });

  // A pre-order charge reversal counts, while a newer job remains owed after the order clears.
  await zeroCaptainBalance();
  const preCharge = await owe(5000);
  const preOrder = await finishHeldShop();
  const orderDebt = preOrder.orderDue - 5000;
  await reverseSynthetic(preCharge.id);
  const newerPre = await owe(2000);
  handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: captain.user.id, amountCents: orderDebt, requestId: randomUUID() } });
  await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
  assert.equal((await captainCash()).owedCents, 2000);
  assert.equal(await payable(), preOrder.held.balanceAgorot, 'pre-order reversal plus the order remittance clears its goods');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'", preOrder.id)).n), 1);
  await reverseSynthetic(newerPre.id);

  // Wind trip pay from a later cancelled shop job settles the earlier order without touching newer cash.
  await zeroCaptainBalance();
  const opexOrder = await finishHeldShop();
  const newerOpex = await owe(2000);
  const beforeCancel = (await captainCash()).owedCents;
  const cancelledAtShop = await stuckAtHandover();
  await call(`/admin/orders/${cancelledAtShop.id}/shop/cancel`, { token: admin.token, body: { reason: 'operational', note: 'Wind operational stop' } });
  const tripPay = Number((await one("SELECT COALESCE(SUM(amount_agorot), 0) n FROM shop_ledger WHERE order_id = ? AND kind = 'trip_pay'", cancelledAtShop.id)).n);
  assert.ok(tripPay > 0, 'the cancelled shop job paid the captain trip pay');
  const orderDueBeforeTripPay = beforeCancel - 2000;
  handover = await call('/admin/cash/remittance', { token: admin.token, body: {
    driverId: captain.user.id, amountCents: orderDueBeforeTripPay - tripPay, requestId: randomUUID(),
  } });
  await call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
  assert.equal((await captainCash()).owedCents, 2000);
  assert.equal(await payable(), opexOrder.held.balanceAgorot, 'post-order trip pay clears the earlier goods');
  for (const action of ['SHOP_GOODS_CASH_OWED', 'SHOP_GOODS_CASH_CLEARED'])
    assert.equal(Number((await one('SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = ?', opexOrder.id, action)).n), 1, `${action} is recorded once`);
  await reverseSynthetic(newerOpex.id);

  // ---- Ticket #31: changed basket (lost connection, reject substitute, accept another, deliver/return, receipt parity) ----
  {
    const apples = await item({ section: 'Fruit', nameAr: 'تفاح', nameEn: 'Apples', priceAgorot: 1000, byWeight: true });
    const butter = await item({ section: 'Dairy', nameAr: 'زبدة', nameEn: 'Butter', priceAgorot: 1800 });
    const t31Lines = [
      { itemId: oil.id, qtyMilli: 1000, policy: 'remove' },
      { itemId: apples.id, qtyMilli: 1000, policy: 'similar' },
      { itemId: cheese.id, qtyMilli: 1000, policy: 'ask_first' },
      { itemId: labneh.id, qtyMilli: 1000, policy: 'ask_first' },
    ];
    const t31Estimate = 4000 + 1000 + 2500 + 2000;
    const t31Req = randomUUID();
    const t31Place = { ...placeBody, lines: t31Lines, expectedGoodsAgorot: t31Estimate, requestId: t31Req, commandExpiresAt: Date.now() + 60_000 };
    // Simulate lost connection on placement: look up command receipt and replay exact request.
    let t31Order = await call('/orders', { token: customer.token, body: t31Place });
    assert.deepEqual(await call(`/orders/commands/${t31Req}`, { token: customer.token }), { orderId: t31Order.id });
    assert.equal((await call('/orders', { token: customer.token, body: t31Place })).id, t31Order.id);

    await call(`/merchant/orders/${t31Order.id}/accept`, { token: owner.token, body: { prepMinutes: 25 } });
    t31Order = await call(`/merchant/orders/${t31Order.id}/preparing`, { token: owner.token, body: {} });
    const t31Line = id => t31Order.shop.lines.find(l => l.itemId === id && !l.removed);
    // In-cap weighed final price (1.05 kg = 1050 agorot).
    t31Order = await call(`/merchant/orders/${t31Order.id}/lines/${t31Line(apples.id).id}`, { token: owner.token, body: { weightGrams: 1050 } });
    assert.equal(t31Line(apples.id).finalAgorot, 1050);

    // Merchant proposes first ask_first substitute (cheese -> butter); lost-connection replay keeps one pending change.
    const sub1Line = t31Line(cheese.id).id;
    const sub1Body = { substituteItemId: butter.id, qtyMilli: 1000, expectedAgorot: 1800 };
    await call(`/merchant/orders/${t31Order.id}/lines/${sub1Line}`, { token: owner.token, body: sub1Body });
    const replayedSub1 = await call(`/merchant/orders/${t31Order.id}/lines/${sub1Line}`, { token: owner.token, body: sub1Body });
    assert.equal(replayedSub1.shop.state, 'awaiting_approval');
    assert.equal(Number((await one("SELECT COUNT(*) n FROM shop_changes WHERE order_id = ? AND status = 'pending'", t31Order.id)).n), 1);

    // Duplicate lineId in batch changes must be rejected as invalid_input, never replayed.
    await err(`/merchant/orders/${t31Order.id}/changes/batch`, { token: owner.token, body: { changes: [
      { lineId: sub1Line, ...sub1Body },
      { lineId: sub1Line, ...sub1Body },
    ] } }, 400, 'invalid_input');

    // Customer rejects first substitute; line comes off, order stays above minimum and returns to preparing.
    const change1 = (await call(`/orders/${t31Order.id}`, { token: customer.token })).shop.change;
    t31Order = await call(`/orders/${t31Order.id}/shop/consent`, { token: customer.token, body: { changeId: change1.id, decision: 'decline' } });
    assert.equal(t31Order.shop.state, 'preparing');
    assert.equal(t31Line(cheese.id), undefined);
    // Malformed partial replay on a declined change must be refused.
    await err(`/orders/${t31Order.id}/shop/consent`, { token: customer.token, body: { changeId: change1.id, decision: 'partial', lineDecisions: [] } }, 409, 'consent_closed');
    await err(`/orders/${t31Order.id}/shop/consent`, { token: customer.token, body: { changeId: change1.id, decision: 'partial', lineDecisions: null } }, 409, 'consent_closed');

    // Merchant proposes second ask_first substitute (labneh -> butter); customer accepts (with replay).
    const sub2Line = t31Line(labneh.id).id;
    await call(`/merchant/orders/${t31Order.id}/lines/${sub2Line}`, { token: owner.token, body: { substituteItemId: butter.id, qtyMilli: 1000, expectedAgorot: 1800 } });
    const change2 = (await call(`/orders/${t31Order.id}`, { token: customer.token })).shop.change;
    await call(`/orders/${t31Order.id}/shop/consent`, { token: customer.token, body: { changeId: change2.id, decision: 'approve' } });
    t31Order = await call(`/orders/${t31Order.id}/shop/consent`, { token: customer.token, body: { changeId: change2.id, decision: 'approve' } });
    assert.equal(t31Order.shop.state, 'preparing');
    assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_CHANGE_APPROVED'", t31Order.id)).n), 1);

    // Ready, collect, deliver with seals + code + exact door cash.
    const t31Goods = 4000 + 1050 + 1800;
    const t31Due = t31Goods + 1000 + 200;
    const t31Pickup = (await call(`/orders/${t31Order.id}`, { token: owner.token })).shop.pickupCode;
    await call(`/merchant/orders/${t31Order.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }] } });
    await call(`/jobs/${t31Order.id}/accept`, { token: captain.token, body: {} });
    await call(`/orders/${t31Order.id}/advance`, { token: captain.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
    await call(`/orders/${t31Order.id}/shop/handover`, { token: captain.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: t31Pickup, check: { result: 'ok' } } });
    const t31Door = await call(`/orders/${t31Order.id}`, { token: customer.token });
    await call(`/orders/${t31Order.id}/advance`, { token: captain.token, body: { expectedStatus: 'in_transit', expectedProofVersion: t31Door.proofVersion,
      requestId: randomUUID(), code: t31Door.handoverCode, seals: [{ no: 1, intact: true }], collectedCents: t31Due } });

    // Reconcile receipts across customer, merchant and captain.
    const cView = await call(`/orders/${t31Order.id}`, { token: customer.token });
    const mView = await call(`/orders/${t31Order.id}`, { token: owner.token });
    const dView = await call(`/orders/${t31Order.id}`, { token: captain.token });
    assert.deepEqual([cView.shop.goodsAgorot, mView.shop.goodsAgorot, dView.shop.goodsAgorot], [t31Goods, t31Goods, t31Goods]);
    assert.deepEqual([cView.shop.cashAgorot, mView.shop.cashAgorot, dView.shop.cashAgorot], [t31Due, t31Due, t31Due]);
    assert.equal(Number((await one('SELECT door_expected_cents d FROM orders WHERE id = ?', t31Order.id)).d), t31Due);
    assert.equal(mView.shop.shareAgorot, t31Goods - merchantCommission(t31Goods, mView.shop.commissionBps));
    assert.equal(cView.shop.commissionBps, undefined);
    assert.equal(cView.shop.pickupCode, null);
    assert.equal(mView.handoverCode, null);
    assert.equal(dView.shop.pickupCode, null);
    assert.equal(dView.handoverCode, null);
    await zeroCaptainBalance();

    // Returned path: no silent charge to customer/merchant, trip pay recorded for captain.
    const retOrder = await shopInTransit();
    const retDoor = `/orders/${retOrder.id}/exception`;
    await call(retDoor, { token: captain.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', seals: [{ no: 1, intact: true }] } });
    await call(`/admin/orders/${retOrder.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient absent' } });
    const retCode = (await call(`/orders/${retOrder.id}`, { token: owner.token })).shop.returnCode;
    await call(`/orders/${retOrder.id}/advance`, { token: captain.token, body: { expectedStatus: 'returning', requestId: randomUUID(), code: retCode } });
    const rc = await call(`/orders/${retOrder.id}`, { token: customer.token });
    const rm = await call(`/orders/${retOrder.id}`, { token: owner.token });
    const rd = await call(`/orders/${retOrder.id}`, { token: captain.token });
    assert.deepEqual([rc.status, rm.status, rd.status], ['returned', 'returned', 'returned']);
    assert.deepEqual([rc.shop.goodsAgorot, rm.shop.goodsAgorot, rd.shop.goodsAgorot], [rc.shop.goodsAgorot, rc.shop.goodsAgorot, rc.shop.goodsAgorot]);
    assert.equal(Number((await one('SELECT commission FROM orders WHERE id = ?', retOrder.id)).commission), 0);
    assert.equal(Number((await one("SELECT COUNT(*) n FROM shop_ledger WHERE order_id = ? AND kind IN ('goods','commission','service_fee')", retOrder.id)).n), 0);
    assert.ok(Number((await one("SELECT COALESCE(SUM(amount_agorot), 0) n FROM shop_ledger WHERE order_id = ? AND kind = 'trip_pay'", retOrder.id)).n) > 0);
  }

  const officeOrder = await shopInTransit();
  const officeId = officeOrder.id;
  // Old pre-pickup blocks recorded a pool release in the same audit format as a custody block.
  await persistence.atomic({ purpose: 'test' }, () => persistence.run(
    "INSERT INTO security_events(actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'COURIER_BLOCKED', ?, ?)",
    admin.user.id, officeId, JSON.stringify({ driverId: captain.user.id, from: 'assigned' }), Date.now()));
  const resolveReturn = `/admin/orders/${officeId}/resolve`;
  const doorFailure = reason => call(`/orders/${officeId}/exception`, { token: captain.token, body: { expectedStatus: 'in_transit',
    requestId: randomUUID(), reason, seals: [{ no: 1, intact: true }] } });
  await doorFailure('rescheduled');
  await call(resolveReturn, { token: admin.token, body: { action: 'reattempt', reason: 'Customer approved another delivery time' } });
  await doorFailure('absent');
  await call(resolveReturn, { token: admin.token, body: { action: 'return', reason: 'Recipient absent' } });
  assert.match((await call(`/orders/${officeId}`, { token: owner.token })).shop.returnCode, /^\d{4}$/);
  await call(resolveReturn, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'captain', reason: 'Shop closed, brought to office' } });
  const trip = await one("SELECT amount_agorot FROM shop_ledger WHERE business_ref = ?", `shop-trip-${officeId}`);
  assert.equal(trip.amount_agorot, 4000, 'captain gets both attempts, the return and the office leg');
  const officePath = `/admin/orders/${officeId}/office`;
  assert.equal((await call(officePath, { token: admin.token })).canReceive, true);
  if (persistence.backend === 'postgres') {
    for (const account of [owner, customer]) await call('/push/native/register', { token: account.token,
      body: { expoPushToken: `ExpoPushToken[synthetic-office-${account.user.id}]`, deviceId: randomUUID(), platform: 'android' } });
    const duty = role => persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, admin.user.id));
    await duty('finance');
    try {
      assert.equal((await call(officePath, { token: admin.token })).canManage, false);
      await err(officePath, { token: admin.token, body: { action: 'received', note: 'Shop order on shelf A' } }, 403, 'forbidden');
    } finally { await duty(null); }
  }
  const kept = await call(officePath, { token: admin.token, body: { action: 'received', perishable: true, note: 'Shop order on shelf A' } });
  assert.equal(kept.office.until - kept.office.receivedAt, 24 * 3_600_000);
  const ownerOrder = await call(`/orders/${officeId}`, { token: owner.token });
  assert.equal(ownerOrder.shop.office.until, kept.office.until);
  assert.equal(ownerOrder.shop.office.closed, null);
  assert.ok(!JSON.stringify(ownerOrder.shop.office).includes('shelf A'), 'the shop sees the deadline without the office note');
  assert.equal((await call(`/orders/${officeId}`, { token: customer.token })).shop.office, undefined);
  assert.equal(await remindOfficeJobs(kept.office.receivedAt + 24 * 3_600_000), 1);
  if (persistence.backend === 'postgres') {
    const notices = await persistence.atomic({ purpose: 'test' }, () => persistence.all(`SELECT q.destination, e.payload->>'path' AS url
      FROM outbox q JOIN domain_events e ON e.id = q.event_id
      WHERE e.order_id = ? AND e.type = 'notification.requested' AND e.payload->>'kind' = 'office'
      AND q.destination LIKE 'expon:%'`, officeId));
    assert.equal(notices.length, 2);
    assert.ok(notices.every(notice => notice.destination.startsWith(`expon:${owner.user.id}:`) && notice.url === `/merchant/order/${officeId}`));
  }
  assert.equal((await call(officePath, { token: admin.token, body: { action: 'collected' } })).office.closed.action, 'collected');

  const carried = await shopInTransit();
  const carriedId = carried.id;
  const { token: shared } = await call(`/orders/${carriedId}/share`, { token: customer.token, body: {} });
  const reviewPath = `/admin/orders/${carriedId}/block-review`;
  await call(`/admin/users/${captain.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked', recovery: 'return' } });
  const carriedResolve = `/admin/orders/${carriedId}/resolve`;
  await err(carriedResolve, { token: admin.token,
    body: { action: 'confirm_office_return', carrier: 'staff', reason: 'Wrong carrier' } }, 409, 'cannot_resolve');
  assert.equal(statusText(copy.en, await call(`/track/${shared}`)), copy.en.returning_shop);
  await call(carriedResolve, { token: admin.token, body: { action: 'support_takeover', reason: 'Support collected the goods' } });
  assert.equal(statusText(copy.en, await call(`/track/${shared}`)), copy.en.returning_support);
  const afterTakeover = await call(`/orders/${carriedId}`, { token: owner.token });
  assert.deepEqual([afterTakeover.status, afterTakeover.driverTrackingEnded, afterTakeover.shop.returnCode], ['returning', true, null]);
  const afterTakeoverInbox = await call('/merchant/orders', { token: owner.token });
  assert.equal(afterTakeoverInbox.orders.find(o => o.id === carriedId).shop.returnCode, null);
  assert.match((await call(`/orders/${carriedId}`, { token: admin.token })).shop.returnCode, /^\d{4}$/, 'support retains its shop return-code view');
  const returned = await call(carriedResolve, { token: admin.token,
    body: { action: 'confirm_office_return', carrier: 'support', reason: 'Support delivered the recovered goods' } });
  assert.equal(returned.blockReview.tripPayCents, 1000, 'the block opens a one-leg review on both databases');
  assert.equal(await one('SELECT 1 FROM shop_ledger WHERE order_id = ? AND kind = ?', carriedId, 'trip_pay'), undefined);
  // Older releases could leave only the audit and no review row.
  await persistence.atomic({ purpose: 'test' }, async () => {
    await persistence.run('DELETE FROM courier_block_reviews WHERE order_id = ?', carriedId);
    await persistence.run("UPDATE security_events SET detail = ? WHERE order_id = ? AND action = 'COURIER_BLOCKED'",
      JSON.stringify({ driverId: captain.user.id, from: 'in_transit' }), carriedId);
    await persistence.run("INSERT INTO security_events(actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'COURIER_BLOCKED', ?, ?)",
      admin.user.id, officeId, JSON.stringify({ driverId: captain.user.id, from: 'in_transit' }), Date.now());
  });
  await recoverBlockReviews();
  assert.equal((await call(`/orders/${carriedId}`, { token: admin.token })).blockReview.tripPayCents, 1000);
  assert.equal(await one('SELECT 1 FROM courier_block_reviews WHERE order_id = ?', officeId), undefined, 'an already-paid legacy return cannot be paid again');
  const verdict = { cleared: true, note: 'Support cleared the captain' };
  await err(reviewPath, { token: admin.token, body: verdict }, 409, 'second_admin_required');
  const reviewerPhone = '0599510091';
  await call('/auth/register', { body: { phone: reviewerPhone, name: 'Second admin', password: 'secret1' } });
  await promote(reviewerPhone);
  const reviewer = await call('/auth/login', { body: { phone: reviewerPhone, password: 'secret1' } });
  const approvedPay = await call(reviewPath, { token: reviewer.token, body: verdict });
  assert.equal(approvedPay.paidCents, 1000);
  assert.deepEqual(await call(reviewPath, { token: reviewer.token, body: verdict }), approvedPay);
  assert.equal(Number((await one("SELECT COUNT(*) n FROM shop_ledger WHERE order_id = ? AND kind IN ('trip_pay','opex_trip')", carriedId)).n), 2);

  // A paid, cleared sale with room for several partial refunds and payouts on both backends.
  await checkShopMoney({ db: persistence, admin, reviewer, customer, call, err, one, fetch: realFetch,
    base: `http://127.0.0.1:${server.address().port}/api` }, merchantId, fifo.id);

  // A second writer can hold a different merchant lock. Exercise the database
  // constraint independently of the HTTP handler's case-insensitive lookup.
  const duplicate = await persistence.atomic({ purpose: 'test' }, () => persistence.run(`
    INSERT INTO shop_ledger (book, merchant_id, kind, amount_agorot, note, reference, actor_id, business_ref, created_at)
    SELECT book, merchant_id, kind, amount_agorot, note, reference, actor_id, LOWER(business_ref), created_at
    FROM shop_ledger WHERE merchant_id = ? AND reference = 'BANK-LEGACY' ON CONFLICT DO NOTHING`, merchantId));
  assert.equal(duplicate.changes, 0, 'the ledger rejects a second spelling of the same payout request');

  if (persistence.backend === 'postgres') {
    const denied = [
      [`/admin/merchants/${merchantId}/payout`, { amountAgorot: 100, reference: 'DUTY-CHANGE', requestId: randomUUID() }],
      [`/admin/orders/${fifo.id}/shop/refund`, { amountAgorot: 1, reason: 'Duty changed', requestId: randomUUID() }],
    ];
    await persistence.atomic({ purpose: 'test' }, () => persistence.run("UPDATE users SET staff_role='support' WHERE id=?", reviewer.user.id));
    try {
      await err('/admin/merchants', { token: reviewer.token }, 403, 'forbidden');
      await err(`/admin/merchants/${merchantId}`, { token: reviewer.token, body: {
        verifyPayout: true, expectedTermsVersion: 2, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
      } }, 403, 'forbidden');
      await err(`/admin/merchants/${merchantId}`, { token: reviewer.token, body: {
        payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
      } }, 403, 'forbidden');
      await err(`/admin/merchants/${merchantId}/statement`, { token: reviewer.token }, 403, 'forbidden');
      for (const [path, body] of denied) {
        await err(path + '/' + randomUUID(), { token: reviewer.token }, 403, 'forbidden');
        await err(path, { token: reviewer.token, body }, 403, 'forbidden');
      }
    } finally {
      await persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET staff_role=NULL WHERE id=?', reviewer.user.id));
    }
    const payoutPath = `/admin/merchants/${merchantId}`;
    await persistence.atomic({ purpose: 'test' }, () => persistence.run("UPDATE users SET staff_role='finance' WHERE id=?", reviewer.user.id));
    try {
      const finRow = (await call('/admin/merchants', { token: reviewer.token })).merchants.find(m => m.id === merchantId);
      assert.equal(Object.hasOwn(finRow, 'payoutTermsVersion'), true, 'finance must receive payoutTermsVersion');
      assert.equal(typeof finRow.lastPayoutAt, 'number', 'finance must receive numeric lastPayoutAt');
      const changed = await call(payoutPath, { token: reviewer.token, body: {
        verifyPayout: true, expectedTermsVersion: 2, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
      } });
      assert.equal(changed.payoutTermsVersion, 3);
      assert.equal(changed.payoutAccountRef, null);
      await err(payoutPath, { token: reviewer.token, body: { commissionBps: 0 } }, 403, 'forbidden');
      const old = await call(payoutPath + '/payout/' + payoutId, { token: reviewer.token });
      assert.equal(old.entry.payoutChannel, 'bank_transfer');
      assert.equal(old.entry.reference, 'BANK-2');
    } finally {
      await persistence.atomic({ purpose: 'test' }, () => persistence.run('UPDATE users SET staff_role=NULL WHERE id=?', reviewer.user.id));
    }
    for (const [path, body] of denied) {
      // A lost 403 can be automatically replayed by an installed client.
      await err(path, { token: reviewer.token, body }, 403, 'forbidden');
      assert.equal((await call(path + '/' + body.requestId, { token: reviewer.token })).entry, null);
      if (path.endsWith('/payout')) await backdatePayouts(persistence, merchantId);
      await call(path, { token: reviewer.token, body: { ...body, requestId: randomUUID() } });
    }
    await checkMoneyLogout({ db: persistence, call, phone: reviewerPhone, fetch: realFetch, one,
      base: `http://127.0.0.1:${server.address().port}/api` }, merchantId, fifo.id);
  }

  // A rollback to the old writer must not turn a lost refusal into a debit.
  // Reproduce its insert without consulting the new decision handler.
  const refusedRefund = await one(`SELECT request_id FROM shop_money_refusals
    WHERE actor_id = ? AND kind = 'refund' AND target_id = ? AND error = 'refund_already_recorded'`, admin.user.id, fifo.id);
  for (const [kind, orderId, businessRef] of [
    ['payout', null, `shop-payout-${blockedPayout.body.requestId.toUpperCase()}`],
    ['refund', fifo.id, `shop-refund-${fifo.id}-${refusedRefund.request_id}`],
  ]) {
    await assert.rejects(persistence.atomic({ purpose: 'test' }, () => persistence.run(`
      INSERT INTO shop_ledger (book, merchant_id, order_id, kind, amount_agorot, note, actor_id, business_ref, created_at)
      VALUES ('merchant', ?, ?, ?, -100, 'Legacy retry', ?, ?, ?)`,
      merchantId, orderId, kind, admin.user.id, businessRef, Date.now())), /refused shop money command/);
  }

  if (persistence.backend === 'sqlite') {
    await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });
    captain.token = (await call('/auth/login', { body: { phone: '0599510004', password: 'secret1' } })).token;
    const recovered = await shopInTransit();
    // Legacy states can remain at pickup after the merchant has handed over the goods (DRV-17).
    await persistence.atomic({ purpose: 'test' }, () => persistence.run("UPDATE orders SET status = 'at_pickup' WHERE id = ?", recovered.id));
    const proxy = await privateControlProxy(server.address().port);
    process.env.WIND_CONTROL_OWNER_ID = String(admin.user.id);
    try {
      const control = apiCaller(() => proxy.origin + '/api', realFetch);
      const get = await control(`/orders/${recovered.id}`, { token: admin.token });
      assert.deepEqual([get.status, get.shop.state, get.canSupportTakeover], ['at_pickup', 'handed_over', true]);
      const resolve = `/admin/orders/${recovered.id}/resolve`;
      const took = await control(resolve, { token: admin.token, body: { action: 'support_takeover', reason: 'Support took custody of the packages' } });
      assert.deepEqual([took.status, took.supportHasGoods], ['returning', true]);
      await control(`/admin/users/${captain.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked' } });
      const closed = await control(resolve, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'support', reason: 'Received the packages at the office' } });
      assert.deepEqual([closed.status, closed.commission, closed.blockReview], ['returned', 0, undefined]);
      assert.equal((await one('SELECT amount_agorot FROM shop_ledger WHERE business_ref = ?', `shop-trip-${recovered.id}`)).amount_agorot, 1000);
    } finally { proxy.close(); delete process.env.WIND_CONTROL_OWNER_ID; }
  }

  if (persistence.backend === 'sqlite') {
    assert.notEqual((await assertShiftMatchesApp(call, admin.token, process.env.DB_PATH)).totals.shiftShopCents, 0);
    const refundedSale = refundCases.merchant;
    const sold = (await one("SELECT order_id FROM shop_ledger WHERE book = 'wind' AND kind = 'commission' ORDER BY id LIMIT 1")).order_id;
    assertDamageCaught(process.env.DB_PATH, [
      ['shop_refund_transfer', refundedSale, "DELETE FROM shop_ledger WHERE kind = 'refund_relief' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "UPDATE shop_ledger SET amount_agorot = 999 WHERE kind = 'refund_relief' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "UPDATE shop_ledger SET driver_id = actor_id WHERE kind = 'refund_relief' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "UPDATE shop_ledger SET reference = 'other' WHERE kind = 'refund_relief' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "UPDATE shop_ledger SET order_id = NULL WHERE kind = 'refund_relief' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "DELETE FROM security_events WHERE action = 'SHOP_REFUND' AND order_id = ?"],
      ['shop_refund_transfer', refundedSale, "UPDATE shop_ledger SET driver_id = actor_id WHERE kind = 'refund' AND order_id = ?"],
      ['shop_commission', sold, "UPDATE shop_ledger SET amount_agorot = amount_agorot + 1 WHERE book = 'wind' AND kind = 'commission' AND order_id = ?"],
      ['shop_goods', sold, "UPDATE shop_ledger SET amount_agorot = amount_agorot + 1 WHERE book = 'merchant' AND kind = 'goods' AND order_id = ?"],
      ['shop_service_fee', sold, 'UPDATE shop_orders SET service_fee_agorot = service_fee_agorot + 1 WHERE order_id = ?'],
      ['shop_door', sold, 'UPDATE orders SET collected_cents = collected_cents + 1 WHERE id = ?'],
    ]);
  }

  await checkPayoutApplication({ call, err, admin, point: shopPoint });
  console.log('Shop flow: place, edit, accept, weighed and substituted lines with consent, ceiling, packing, pickup code lockout and reset, handover exception, sealed delivery with door cash, money rows, captain cash, payout after handover, ratings and order-again passed');
} finally {
  globalThis.fetch = realFetch;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
