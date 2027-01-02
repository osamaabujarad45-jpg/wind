import { callReviewedMerchant } from './support/admin-merchants.mjs';
import { saveAdminSettings } from './support/admin-settings.mjs';
// Pricing plan ticket 04: no requeue or reassignment may raise the last accepted fare or door cash without new consent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-requeue-price-ceiling-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: join(dir, 'test.db'),
  WIND_ENABLED_SERVICES: 'parcel,shop',
  WIND_PROFILE_SWITCHING: '0',
  WIND_PUSH_SUBJECT: 'mailto:wind-requeue-price-ceiling@example.invalid',
});
for (const key of ['WIND_DATABASE_URL', 'DATABASE_URL', 'WIND_POSTGRES_STAGING', 'OSRM_URL']) delete process.env[key];
const { db, persistence, promote, server, shutdown } = await import('../server/main.ts');
assert.equal(persistence.backend, 'sqlite');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const cashCents = order => Math.round((order.price - (order.discount ?? 0)) * 100);
const assertCeiling = (accepted, after, label) => {
  assert.ok(after.price <= accepted.price, `${label}: price ${after.price} exceeds accepted ${accepted.price}`);
  assert.ok(cashCents(after) <= cashCents(accepted), `${label}: cash ${cashCents(after)} exceeds accepted ${cashCents(accepted)}`);
};
const assertShopCeiling = (accepted, after, label) => {
  assert.ok(after.price <= accepted.price, `${label}: delivery fee ${after.price} exceeds accepted ${accepted.price}`);
  assert.ok(after.shop.cashAgorot <= accepted.shop.cashAgorot,
    `${label}: cash ${after.shop.cashAgorot} exceeds accepted ${accepted.shop.cashAgorot}`);
};

try {
  const admin = await call('/auth/register', { body: { phone: '0599660001', name: 'Admin', password: 'secret1' } });
  await promote('0599660001');
  admin.token = (await call('/auth/login', { body: { phone: '0599660001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599660002', name: 'Customer', password: 'secret1' } });
  const driver = async (phone, name) => {
    const registered = await call('/auth/register', { body: { phone, name, password: 'secret1', role: 'driver', vehicle: 'car' } });
    await call(`/admin/users/${registered.user.id}/approve`, { token: admin.token, body: {} });
    return registered;
  };
  const drivers = [];
  for (let n = 3; n <= 11; n++) drivers.push(await driver(`059966${String(n).padStart(4, '0')}`, `Captain ${n}`));
  const [releaseDriver, blockedDriver, oldDriver, adminDriver, directOldDriver, directNewDriver,
    destinationDriver, shopFirstDriver, shopSecondDriver] = drivers;

  let promoSequence = 0;
  const parcel = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599660002', detail: 'Box', pricing: 'smart' };
  const acceptedAt18 = async captain => {
    const promoCode = `REQUEUE${++promoSequence}`;
    await call('/admin/promos', { token: admin.token, body: { code: promoCode, amount: 5, maxUses: 1, days: 30 } });
    const booked = await call('/orders', { token: customer.token, body: { ...parcel, quotedPrice: 20,
      promoCode, expectedDiscount: 5, requestId: randomUUID() } });
    assert.equal(booked.recommendedPrice, 20);
    await call(`/jobs/${booked.id}/offer`, { token: captain.token, body: { price: 18 } });
    const offer = (await call(`/orders/${booked.id}`, { token: customer.token })).offers.find(row => row.driverId === captain.user.id);
    const accepted = await call(`/orders/${booked.id}/offers/${captain.user.id}/accept`, { token: customer.token,
      body: { expectedPrice: 18, expectedRevision: offer.revision } });
    assert.equal(accepted.status, 'assigned');
    assert.equal(accepted.price, 18);
    assert.equal(accepted.discount, 5);
    assert.equal(cashCents(accepted), 1300);
    return accepted;
  };
  const view = id => call(`/orders/${id}`, { token: customer.token });
  const release = (order, captain) => call(`/orders/${order.id}/release`, { token: captain.token, body: {} });

  // 1. POST /api/orders/:id/release returns the exact accepted agreement to searching.
  {
    const accepted = await acceptedAt18(releaseDriver);
    await release(accepted, releaseDriver);
    const after = await view(accepted.id);
    assert.equal(after.status, 'searching');
    assertCeiling(accepted, after, 'driver release');
    console.log(`1 driver release: holds at ₪${after.price}, cash ${cashCents(after)} agorot`);
  }

  // 2. Blocking a courier before pickup requeues through the same fare ceiling.
  {
    const accepted = await acceptedAt18(blockedDriver);
    await call(`/admin/users/${blockedDriver.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked', recovery: 'return' } });
    const after = await view(accepted.id);
    assert.equal(after.status, 'searching');
    assertCeiling(accepted, after, 'courier block');
    console.log(`2 courier block: holds at ₪${after.price}, cash ${cashCents(after)} agorot`);
  }

  // 3. Admin reassignment changes only the captain, never the accepted amounts.
  {
    const accepted = await acceptedAt18(oldDriver);
    const after = await call(`/admin/orders/${accepted.id}/assign`, { token: admin.token,
      body: { driverId: adminDriver.user.id, expectedStatus: 'assigned', expectedDriverId: oldDriver.user.id, reason: 'Captain needs replacement' } });
    assert.equal(after.status, 'assigned');
    assert.equal(after.driverId, adminDriver.user.id);
    assertCeiling(accepted, after, 'admin reassignment');
    console.log(`3 admin reassignment: holds at ₪${after.price}, cash ${cashCents(after)} agorot`);
  }

  // 4. A different captain's direct accept after release cannot restore the recommendation.
  {
    const accepted = await acceptedAt18(directOldDriver);
    await release(accepted, directOldDriver);
    const after = await call(`/jobs/${accepted.id}/accept`, { token: directNewDriver.token, body: {} });
    assert.equal(after.status, 'assigned');
    assert.equal(after.driverId, directNewDriver.user.id);
    assertCeiling(accepted, after, 'direct accept after release');
    console.log(`4 direct accept after release: holds at ₪${after.price}, cash ${cashCents(after)} agorot`);
  }

  // 5. A revised destination quote changes money only after the customer proposes it and the captain accepts it.
  {
    const accepted = await acceptedAt18(destinationDriver);
    await saveAdminSettings(call, admin.token, { parcelPrice: 25 });
    try {
      const quote = await call(`/orders/${accepted.id}/destination/quote`, { token: customer.token,
        body: { city: 'hebron', note: 'Consented destination', point: { latitude: 31.5326, longitude: 35.0998 } } });
      assert.equal(quote.oldPrice, 18);
      assert.equal(quote.price, 25);
      assert.equal(quote.discount, 5);
      const pending = await call(`/orders/${accepted.id}/destination/propose`, { token: customer.token, body: { id: quote.id } });
      assert.equal(pending.destinationChange.price, 25);
      assertCeiling(accepted, pending, 'destination quote before captain consent');
      const after = await call(`/orders/${accepted.id}/destination/decision`, { token: destinationDriver.token,
        body: { id: quote.id, decision: 'accept' } });
      assert.equal(after.dropoffCity, 'hebron');
      assert.equal(after.price, 25, 'the higher fare is allowed only by the completed two-sided consent');
      assert.equal(cashCents(after), 2000);
      const audit = db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'DESTINATION_ACCEPTED'").get(accepted.id);
      assert.deepEqual(JSON.parse(audit.detail).oldPrice, 18);
      assert.deepEqual(JSON.parse(audit.detail).newPrice, 25);
      console.log('5 destination change: holds before consent; ₪25 / 2000 agorot only after both sides consent');
    } finally {
      await saveAdminSettings(call, admin.token, { parcelPrice: 20 });
    }
  }

  // 6. A shop fee lowered to ₪7 stays lowered through release and another captain's accept.
  {
    const owner = await call('/auth/register', { body: { phone: '0599660012', name: 'Shop owner', password: 'secret1' } });
    const shopPoint = { latitude: 32.3120, longitude: 35.0290 };
    const { merchant } = await call('/merchant/apply', { token: owner.token, body: { name: 'Ceiling Bakery', category: 'bakery',
      city: 'tulkarm', point: shopPoint, phone: '0599660012', licenceNo: 'CEILING-04', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 86_400_000 } });
    await callReviewedMerchant(call, `/admin/merchants/${merchant.id}`, { token: admin.token,
      body: { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, commissionBps: 500 } });
    const bread = await call('/merchant/items', { token: owner.token,
      body: { section: 'Bakery', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 2000 } });
    const placed = await call('/orders', { token: customer.token, body: { service: 'shop', merchantId: merchant.id,
      lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }], dropoffCity: 'tulkarm',
      dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'Door', contact: '0599660002', requestId: randomUUID() } });
    assert.equal(placed.shop.cashAgorot, 5000);
    await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: { prepMinutes: 15 } });
    await call(`/merchant/orders/${placed.id}/preparing`, { token: owner.token, body: {} });
    await call(`/merchant/orders/${placed.id}/ready`, { token: owner.token,
      body: { packages: [{ no: 1, sealed: true, lineIds: [placed.shop.lines[0].id] }] } });
    db.prepare('UPDATE shop_orders SET dispatch_at = ? WHERE order_id = ?').run(Date.now() - 1000, placed.id);
    const accepted = await call(`/jobs/${placed.id}/accept`, { token: shopFirstDriver.token, body: { deliveryFee: 7 } });
    assert.equal(accepted.price, 7);
    assert.equal(accepted.shop.cashAgorot, 4700);
    await release(accepted, shopFirstDriver);
    const requeued = await view(placed.id);
    assert.equal(requeued.status, 'searching');
    assertShopCeiling(accepted, requeued, 'shop release');
    const raised = await call(`/jobs/${placed.id}/accept`, { token: shopSecondDriver.token, body: { deliveryFee: 10 }, expect: 400 });
    assert.equal(raised.error, 'invalid_input');
    const after = await call(`/jobs/${placed.id}/accept`, { token: shopSecondDriver.token, body: {} });
    assert.equal(after.driverId, shopSecondDriver.user.id);
    assertShopCeiling(accepted, after, 'shop reassignment');
    assert.equal(after.shop.deliveryFeeAgorot, 700);
    console.log(`6 shop reassignment: holds at ₪${after.price}, cash ${after.shop.cashAgorot} agorot`);
  }

  console.log('requeue-price-ceiling: all 6 paths passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
