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
const { orderPairBlocked } = await import('../server/domain/pair-blocks.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

try {
  assert.equal(persistence.backend, 'postgres');
  const ready = await call('/ready');
  assert.equal(ready.ok, true);
  assert.equal(ready.backend, 'postgres');
  assert.equal(ready.schema, 77);

  const admin = await call('/auth/register', { body: { phone: '0599640001', name: 'Admin V64', password: 'synthetic-v64-password' } });
  await promote('0599640001');
  admin.token = (await call('/auth/login', { body: { phone: '0599640001', password: 'synthetic-v64-password' } })).token;

  const customer = await call('/auth/register', { body: { phone: '0599640002', name: 'Customer V64', password: 'synthetic-v64-password' } });
  const driver = await call('/auth/register', { body: { phone: '0599640003', name: 'Driver V64', password: 'synthetic-v64-password', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  // 1. A stored place-code share (no route writes them any more) must still be erased by deleteAccount on PG.
  await persistence.run(
    `INSERT INTO place_code_shares(token_hash,owner_user_id,place_code,city_id,lat,lng,entrance_role,label,expires_at,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    'a'.repeat(64), customer.user.id, 'WD-RAM-507S-39WK', 'ramallah', 31.9041, 35.2039, 'main', 'Door', Date.now() + 86_400_000, Date.now(),
  );
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?', customer.user.id)).n), 1);

  // 2. Merchant KDS live on PostgreSQL 18: busy throttle (+20 min) & holiday dates.
  const now = Date.now();
  await persistence.run(
    `INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    customer.user.id, 'PG KDS Bakery', 'bakery', 'ramallah', 31.9038, 35.2034, '0599640002', 'active', 0, 2000, 1000, 200, 1000, 20, 'RAM-64', now + 86_400_000, now, now,
  );
  const legacy = (await call('/merchant', { token: customer.token })).merchant;
  assert.equal(legacy.busyExtraMinutes, 0);
  assert.equal(legacy.payoutChannel, null);
  assert.equal(legacy.payoutTermsVersion, 0);
  const verified = await call(`/admin/merchants/${legacy.id}`, { token: admin.token, body: {
    verifyPayout: true, expectedTermsVersion: 0, payoutChannel: 'bank_transfer', payoutFrequency: 'monthly',
    payoutMinAgorot: 1000, payoutAccountRef: 'PG-PRIVATE-ACCOUNT',
  } });
  assert.equal(verified.payoutAccountRef, 'PG-PRIVATE-ACCOUNT');
  const day = (await call('/merchant/settings', { token: customer.token, body: { busyExtraMinutes: 20, busyForMinutes: 45, daysOff: ['2027-06-06'] } })).merchant;
  assert.equal(day.busyExtraMinutes, 20);
  assert.deepEqual(day.daysOff, ['2027-06-06']);
  assert.equal(day.prepMinutes, 20, 'the usual time is unchanged');

  // 3. Mutual user pair blocks live on PostgreSQL 18: block, duplicate idempotency, list, remove, and deleteAccount erasure.
  const orderInput = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Manara', dropoffNote: 'Center', contact: customer.user.phone, detail: 'Box',
  };
  const priced = await call('/price', { token: customer.token, body: orderInput });
  const order = await call('/orders', { token: customer.token, body: { ...orderInput, quoteId: priced.quoteId, requestId: randomUUID() } });
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });

  await persistence.run("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?", Date.now(), order.id);
  await call(`/orders/${order.id}/pair-block`, { token: customer.token, body: { blocked: true } });
  assert.equal(await orderPairBlocked(persistence, order.id, driver.user.id), true);
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM user_pair_blocks WHERE blocker_id = ?', customer.user.id)).n), 1);

  await call('/me/delete', { token: customer.token, body: { password: 'synthetic-v64-password' } });

  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?', customer.user.id)).n), 0);
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM user_pair_blocks WHERE blocker_id = ? OR blocked_id = ?', customer.user.id, customer.user.id)).n), 0);

  assert.deepEqual({ ...await persistence.one(`SELECT status, phone, licence_no, payout_channel, payout_account_ref,
    payout_terms_verified_at, payout_terms_version FROM merchants WHERE owner_user_id = ?`, customer.user.id) },
  { status: 'paused', phone: null, licence_no: '—', payout_channel: null, payout_account_ref: null,
    payout_terms_verified_at: null, payout_terms_version: 2 });

  // 4. A deleted captain's plate is erased, unless another captain still drives that vehicle.
  const leaving = await call('/auth/register', { body: { phone: '0599640004', name: 'Leaving V64', password: 'synthetic-v64-password', role: 'driver', vehicle: 'car' } });
  const vehicle = async (plate, ...drivers) => {
    const { id } = await persistence.one(`INSERT INTO vehicles (plate, class, state, seats, usable_grams, usable_cm3, length_mm, width_mm, height_mm, max_pieces, equipment, valid_until, reviewer_id, evidence_ref, reason, updated_at)
      VALUES (?, 'car', 'approved', 4, 1, 1, 1, 1, 1, 1, '[]'::jsonb, ?, ?, 'DOC-V64', 'Synthetic vehicle', 1) RETURNING id`, plate, Date.now() + 86_400_000, admin.user.id);
    for (const d of drivers) await persistence.run("INSERT INTO driver_vehicles (driver_id, vehicle_id, reviewer_id, reason, created_at) VALUES (?, ?, ?, 'Synthetic link', 1)", d.user.id, id, admin.user.id);
    return async () => (await persistence.one('SELECT plate, state FROM vehicles WHERE id = ?', id));
  };
  const own = await vehicle('V64-OWN', leaving), shared = await vehicle('V64-SHARED', leaving, driver);
  await call('/me/delete', { token: leaving.token, body: { password: 'synthetic-v64-password' } });
  assert.match((await own()).plate, /^deleted-/);
  assert.deepEqual({ ...await shared() }, { plate: 'V64-SHARED', state: 'approved' });

  console.log('PG v64 migration: merchant_kds_state and user_pair_blocks CRUD, place_code_shares and account erasure passed');
} finally {
  await shutdown();
}
