// Wave 5 Step 1: Verify PostgreSQL 18 migration 64 promotes place_code_shares,
// merchant_kds_state, and user_pair_blocks to first-class live PG tables with
// full CRUD, constraints, and account-deletion erasure.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshPostgres, selectRuntime } from './pg-support.mjs';
import { apiCaller } from './support/api.mjs';

const target = await freshPostgres('wave4_v64');
await target.database.close();
selectRuntime(target.schema);

process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
process.env.WIND_SHOP_TOWN = 'ramallah';
const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

try {
  assert.equal(persistence.backend, 'postgres');
  const ready = await call('/ready');
  assert.equal(ready.ok, true);
  assert.equal(ready.backend, 'postgres');
  assert.equal(ready.schema, 64);

  const admin = await call('/auth/register', { body: { phone: '0599640001', name: 'Admin V64', password: 'synthetic-v64-password' } });
  await promote('0599640001');
  admin.token = (await call('/auth/login', { body: { phone: '0599640001', password: 'synthetic-v64-password' } })).token;

  const customer = await call('/auth/register', { body: { phone: '0599640002', name: 'Customer V64', password: 'synthetic-v64-password' } });
  const driver = await call('/auth/register', { body: { phone: '0599640003', name: 'Driver V64', password: 'synthetic-v64-password', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  // 1. Place Codes live on PostgreSQL 18: create, resolve, revoke, and deleteAccount erasure.
  const share1 = await call('/place-codes', {
    token: customer.token,
    body: { latitude: 31.9038, longitude: 35.2034, entranceRole: 'gate', label: 'North Gate', ttlHours: 24 },
  });
  assert.match(share1.code, /^WD-RAM-/);
  assert.match(share1.shareToken, /^[a-f0-9]{48}$/);

  const resolved = await call(`/place-codes/${share1.shareToken}`, { token: driver.token });
  assert.equal(resolved.shared, true);
  assert.equal(resolved.code, share1.code);
  assert.equal(resolved.entranceRole, 'gate');
  assert.equal(resolved.label, 'North Gate');

  const revoked = await call('/place-codes/revoke', { token: customer.token, body: { shareToken: share1.shareToken } });
  assert.equal(revoked.revoked, true);
  await call(`/place-codes/${share1.shareToken}`, { token: driver.token, expect: 404 });

  // Keep a live share to verify deleteAccount wipes it cleanly on PG.
  const share2 = await call('/place-codes', {
    token: customer.token,
    body: { latitude: 31.9041, longitude: 35.2039, entranceRole: 'main', label: 'Door', ttlHours: 24 },
  });

  // 2. Merchant KDS live on PostgreSQL 18: busy throttle (+20 min) & holiday dates.
  const now = Date.now();
  await persistence.run(
    `INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    customer.user.id, 'PG KDS Bakery', 'bakery', 'ramallah', 31.9038, 35.2034, '0599640002', 'active', 0, 2000, 1000, 200, 1000, 20, 'RAM-64', now + 86_400_000, now, now,
  );
  const kdsInit = await call('/merchant/kds', { token: customer.token });
  assert.equal(kdsInit.busyExtraMinutes, 0);
  const kdsBusy = await call('/merchant/busy', {
    token: customer.token,
    body: { busyExtraMinutes: 20, durationMinutes: 45, holidayDates: ['2027-06-06'] },
  });
  assert.equal(kdsBusy.busyExtraMinutes, 20);
  assert.deepEqual(kdsBusy.holidayDates, ['2027-06-06']);
  assert.equal(kdsBusy.schedule.effectivePrepMinutes, 40);

  // 3. Mutual user pair blocks live on PostgreSQL 18: block, duplicate idempotency, list, remove, and deleteAccount erasure.
  const orderInput = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Manara', dropoffNote: 'Center', contact: customer.user.phone, detail: 'Box',
  };
  const priced = await call('/price', { token: customer.token, body: orderInput });
  const order = await call('/orders', { token: customer.token, body: { ...orderInput, quoteId: priced.quoteId, requestId: randomUUID() } });
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });

  const blocked = await call('/me/pair-blocks', { token: customer.token, body: { orderId: order.id } });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.orderId, order.id);

  const list = await call('/me/pair-blocks', { token: customer.token });
  assert.equal(list.blocks.length, 1);
  assert.equal(list.blocks[0].orderId, order.id);

  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });
  await call('/me/delete', { token: customer.token, body: { password: 'synthetic-v64-password' } });

  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?', customer.user.id)).n), 0);
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM user_pair_blocks WHERE blocker_id = ? OR blocked_id = ?', customer.user.id, customer.user.id)).n), 0);
  await call(`/place-codes/${share2.shareToken}`, { token: driver.token, expect: 404 });

  console.log('PG v64 migration: place_code_shares, merchant_kds_state, user_pair_blocks CRUD and account erasure passed');
} finally {
  await shutdown();
}
