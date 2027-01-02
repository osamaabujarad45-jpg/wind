import { callReviewedMerchant } from './support/admin-merchants.mjs';
// Wind 4 Cash Pricing Group 5 (Shop): P-CartPrice, D-ShopFee, and P-DriverLowered.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';
import { defaultSettings, SHOP_DELIVERY_MIN_FARE, shopDeliveryBreakdown, shopDeliveryFeeChips } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

// 1. Pure shop delivery chips & earnings math (7 Dec 2026 handoff).
assert.equal(SHOP_DELIVERY_MIN_FARE, 7);
assert.deepEqual(shopDeliveryFeeChips(1000), [10, 9, 8, 7], '₪10 delivery offers downward chips 10..7');
assert.deepEqual(shopDeliveryFeeChips(800), [8, 7], '₪8 delivery offers 8..7');
assert.deepEqual(shopDeliveryFeeChips(700), [], '₪7 delivery is already at floor');
assert.deepEqual(shopDeliveryFeeChips(950), [], 'non-integer agorot delivery offers no integer chip list');

const at10 = shopDeliveryBreakdown(4000, 10, 0, defaultSettings.commission);
assert.deepEqual(at10, { goods: 40, delivery: 10, serviceFee: 0, collect: 50, fee: 1.5, earn: 8.5, pct: 15 });
const at8 = shopDeliveryBreakdown(4000, 8, 0, defaultSettings.commission);
assert.deepEqual(at8, { goods: 40, delivery: 8, serviceFee: 0, collect: 48, fee: 1.2, earn: 6.8, pct: 15 });
const at7 = shopDeliveryBreakdown(4000, 7, 0, defaultSettings.commission);
assert.deepEqual(at7, { goods: 40, delivery: 7, serviceFee: 0, collect: 47, fee: 1.05, earn: 5.95, pct: 15 });

for (const key of ['shopFeeTitle', 'shopFeeSubtitle', 'shopFeeGoodsLabel', 'shopFeeCollectFrom',
  'shopFeeCommission', 'shopFeeGoodsWarn', 'shopFeeAcceptAt', 'shopLoweredTag', 'shopLoweredTitle', 'shopLoweredBody',
  'shopLoweredFootnote', 'shopLoweredOk']) {
  assert.ok(copy.en[key] && copy.ar[key], `both EN and AR define ${key}`);
}

// 2. End-to-end API: captain lowers shop delivery on accept (₪10 -> ₪8), never up or below ₪7; customer sees originalDeliveryFeeAgorot.
const dir = mkdtempSync(join(tmpdir(), 'wind-shop-pricing-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
delete process.env.WIND_SHOP_TOWN;
delete process.env.OSRM_URL;
const { db, shutdown, server, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

try {
  const admin = await call('/auth/register', { body: { phone: '0599580001', name: 'Admin', password: 'secret1' } });
  await promote('0599580001');
  admin.token = (await call('/auth/login', { body: { phone: '0599580001', password: 'secret1' } })).token;
  const owner = await call('/auth/register', { body: { phone: '0599580002', name: 'Al-Rayhan', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599580003', name: 'Mahmoud', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599580004', name: 'Yousef', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });

  const shopPoint = { latitude: 32.3120, longitude: 35.0290 }, home = { latitude: 32.3150, longitude: 35.0250 };
  const { merchant } = await call('/merchant/apply', {
    token: owner.token,
    body: { name: 'Al-Rayhan Bakery', category: 'bakery', city: 'tulkarm', point: shopPoint, phone: '0599580002', licenceNo: 'TL-55', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 },
  });
  await callReviewedMerchant(call, `/admin/merchants/${merchant.id}`, {
    token: admin.token,
    body: { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, commissionBps: 500 },
  });
  const bread = await call('/merchant/items', { token: owner.token, body: { section: 'Bakery', nameAr: 'خبز طابون', nameEn: 'Taboon bread', priceAgorot: 2000 } });

  // Place ₪40 goods + ₪10 delivery + ₪0 service fee = ₪50 order.
  const placed = await call('/orders', {
    token: customer.token,
    body: {
      service: 'shop', merchantId: merchant.id,
      lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }],
      dropoffCity: 'tulkarm', dropoffPoint: home, dropoffNote: 'Thinnaba gate', contact: '0599580003', requestId: randomUUID(),
    },
  });
  assert.equal(placed.shop.goodsAgorot, 4000);
  assert.equal(placed.shop.deliveryFeeAgorot, 1000);
  assert.equal(placed.shop.serviceFeeAgorot, 0);
  assert.equal(placed.shop.cashAgorot, 5000);
  assert.equal(placed.shop.originalDeliveryFeeAgorot, undefined);

  await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: { prepMinutes: 15 } });
  await call(`/merchant/orders/${placed.id}/preparing`, { token: owner.token, body: {} });
  await call(`/merchant/orders/${placed.id}/ready`, { token: owner.token, body: { packages: [{ no: 1, sealed: true, lineIds: [placed.shop.lines[0].id] }] } });
  // Release dispatch timer so the job is open on the board immediately.
  db.prepare('UPDATE shop_orders SET dispatch_at = ? WHERE order_id = ?').run(Date.now() - 1000, placed.id);

  // Refusals: raising (11), below ₪7 floor (6), non-integer (8.5).
  for (const badFee of [11, 6, 8.5, 0, -5]) {
    const res = await call(`/jobs/${placed.id}/accept`, { token: captain.token, body: { deliveryFee: badFee }, expect: 400 });
    assert.equal(res.error, 'invalid_input', `deliveryFee=${badFee} must be rejected`);
  }

  // Also refuse deliveryFee on a non-shop parcel order.
  const parcel = await call('/orders', {
    token: customer.token,
    body: { service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', option: 'small', shared: false, pickupNote: 'A', dropoffNote: 'B', contact: '0599580003', detail: 'Box', quotedPrice: 20 },
  });
  const badParcel = await call(`/jobs/${parcel.id}/accept`, { token: captain.token, body: { deliveryFee: 8 }, expect: 400 });
  assert.equal(badParcel.error, 'invalid_input', 'deliveryFee is rejected on non-shop orders');

  // Captain accepts and lowers delivery from ₪10 to ₪8 -> customer now owes ₪48, Wind 15% = ₪1.20, captain earns ₪6.80.
  const accepted = await call(`/jobs/${placed.id}/accept`, { token: captain.token, body: { deliveryFee: 8 } });
  assert.equal(accepted.status, 'assigned');
  assert.equal(accepted.price, 8);
  assert.equal(accepted.commission, 1.2);
  assert.equal(accepted.recommendedPrice, null, 'shop order never leaks recommendedPrice into offer-bidding API');
  assert.equal(accepted.shop.deliveryFeeAgorot, 800);
  assert.equal(accepted.shop.originalDeliveryFeeAgorot, 1000);
  assert.equal(accepted.shop.cashAgorot, 4800);

  // Customer view carries originalDeliveryFeeAgorot = 1000 and new cashAgorot = 4800 (P-DriverLowered).
  const customerView = await call(`/orders/${placed.id}`, { token: customer.token });
  assert.equal(customerView.recommendedPrice, null);
  assert.equal(customerView.shop.deliveryFeeAgorot, 800);
  assert.equal(customerView.shop.originalDeliveryFeeAgorot, 1000);
  assert.equal(customerView.shop.cashAgorot, 4800);

  // Complete pickup and delivery at ₪48: shop goods stay ₪40, captain commission stays ₪1.20 on ₪8 delivery.
  const merchantView = await call(`/orders/${placed.id}`, { token: owner.token });
  const atPickup = await call(`/orders/${placed.id}/advance`, { token: captain.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
  const inTransit = await call(`/orders/${placed.id}/shop/handover`, {
    token: captain.token,
    body: { expectedStatus: atPickup.status, code: merchantView.shop.pickupCode, check: { result: 'ok' }, requestId: randomUUID() },
  });
  const completed = await call(`/orders/${placed.id}/advance`, {
    token: captain.token,
    body: { expectedStatus: inTransit.status, code: customerView.handoverCode, seals: [{ no: 1, intact: true }], collectedCents: 4800, requestId: randomUUID() },
  });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.collected.cents, 4800);
  assert.equal(completed.collected.reason, null, '₪48 matches lowered cashAgorot with zero variance');
  // Verify shop settlement: goods cash due to shop stays ₪40 (4000 agorot), captain commission is ₪1.20 (120 agorot) on ₪8 delivery.
  const captainCash = await call('/driver/cash', { token: captain.token });
  assert.equal(captainCash.commissionCents, 120, 'captain owes 15% of lowered ₪8 delivery (120 agorot)');

  console.log('shop pricing group 5: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
