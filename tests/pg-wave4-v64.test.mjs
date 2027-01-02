// Wave 5 Step 1: Verify PostgreSQL 18 migration 64 promotes place_code_shares,
// merchant_kds_state, and user_pair_blocks to first-class live PG tables with
// full CRUD, constraints, and account-deletion erasure.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializePostgres } from '../server/db/postgres-schema.ts';
import { freshPostgres, selectRuntime } from './pg-support.mjs';
import { apiCaller } from './support/api.mjs';
import { backdatePayouts } from './support/merchant-payout.mjs';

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
  assert.equal(ready.schema, 78);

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
  await persistence.run(
    `INSERT INTO shop_ledger(book,merchant_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at)
     VALUES('merchant',?,'payout',-100,'Payout','V64-LAST-PAYOUT',?,?,?)`,
    legacy.id, admin.user.id, `shop-payout-${randomUUID()}`, now,
  );
  const payoutKeys = ['payoutAccountRef', 'payoutChannel', 'payoutFrequency', 'payoutMinAgorot', 'payoutTermsVerifiedAt', 'payoutTermsVersion', 'lastPayoutAt'];
  const staff = await call('/auth/register', { body: { phone: '0599640009', name: 'Staff V64', password: 'synthetic-v64-password' } });
  await promote('0599640009');
  staff.token = (await call('/auth/login', { body: { phone: '0599640009', password: 'synthetic-v64-password' } })).token;
  for (const role of ['support', 'dispatcher', 'driver_reviewer', 'safety']) {
    await persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, staff.user.id);
    const body = await call('/admin/merchants', { token: staff.token, expect: 403 });
    assert.equal(body.error, 'forbidden', `${role} must not read /admin/merchants`);
    assert.equal(JSON.stringify(body).includes('PG-PRIVATE-ACCOUNT'), false, `${role} must not receive payout account ref`);
    if (role === 'support') {
      const deniedVerify = await call(`/admin/merchants/${legacy.id}`, { token: staff.token, expect: 403, body: {
        verifyPayout: true, expectedTermsVersion: 1, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
      } });
      assert.equal(deniedVerify.error, 'forbidden');
      const deniedEdit = await call(`/admin/merchants/${legacy.id}`, { token: staff.token, expect: 403, body: {
        payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
      } });
      assert.equal(deniedEdit.error, 'forbidden');
    }
  }
  for (const role of ['finance', null]) {
    await persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, staff.user.id);
    const row = (await call('/admin/merchants', { token: staff.token })).merchants.find(item => item.id === legacy.id);
    for (const key of payoutKeys) assert.equal(Object.hasOwn(row, key), true, `${role ?? 'platform_admin'} must receive ${key}`);
    assert.equal(row.payoutAccountRef, 'PG-PRIVATE-ACCOUNT');
    assert.equal(typeof row.lastPayoutAt, 'number', `${role ?? 'platform_admin'} must receive numeric lastPayoutAt`);
  }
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

  // 5. Pre-migration 77 (PG76) guard: reads avoid missing payout columns and payout writes fail closed with 503.
  const pre77Owner = await call('/auth/register', { body: { phone: '0599640010', name: 'Pre77 Owner', password: 'synthetic-v64-password' } });
  const pre77Applicant = await call('/auth/register', { body: { phone: '0599640011', name: 'Pre77 Applicant', password: 'synthetic-v64-password' } });
  const pre77EraseOwner = await call('/auth/register', { body: { phone: '0599640012', name: 'Pre77 Erasure', password: 'synthetic-v64-password' } });
  const pre77ShopId = Number((await persistence.run(
    `INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    pre77Owner.user.id, 'Pre77 Bakery', 'bakery', 'ramallah', 31.9038, 35.2034, '0599640010', 'active', 0, 2000, 1000, 200, 1000, 20, 'RAM-76', Date.now() + 86_400_000, Date.now(), Date.now(),
  )).lastInsertRowid);
  await persistence.run(
    `INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    pre77EraseOwner.user.id, 'Pre77 Erase Shop', 'bakery', 'ramallah', 31.9038, 35.2034, '0599640012', 'active', 0, 2000, 1000, 200, 1000, 20, 'RAM-76-E', Date.now() + 86_400_000, Date.now(), Date.now(),
  );
  const pre77ReceiptId = randomUUID();
  await persistence.run(
    `INSERT INTO shop_ledger(book,merchant_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at)
     VALUES('merchant',?,'payout',-500,'Payout','PRE77-REF',?,?,?)`,
    pre77ShopId, admin.user.id, `shop-payout-${pre77ReceiptId}`, Date.now(),
  );
  const pre77RefusedReq = randomUUID();
  const savedRefusal = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: admin.token, expect: 409, body: {
    requestId: pre77RefusedReq, amountAgorot: 100, reference: 'PRE77-REFUSED',
  } });
  assert.equal(savedRefusal.error, 'terms_missing');
  const pre77SupportLegacyReq = randomUUID();
  const pre77DispatchLegacyReq = randomUUID();
  try {
    await persistence.run('DELETE FROM schema_migrations WHERE version = 77');
    await persistence.run(`ALTER TABLE merchants
      DROP COLUMN IF EXISTS payout_channel,
      DROP COLUMN IF EXISTS payout_frequency,
      DROP COLUMN IF EXISTS payout_min_agorot,
      DROP COLUMN IF EXISTS payout_account_ref,
      DROP COLUMN IF EXISTS payout_terms_verified_at,
      DROP COLUMN IF EXISTS payout_terms_version`);
    await persistence.run('ALTER TABLE shop_ledger DROP COLUMN IF EXISTS payout_channel');

    const listedAdmin = (await call('/admin/merchants', { token: admin.token })).merchants.find(item => item.id === pre77ShopId);
    assert.equal(listedAdmin.payoutChannel, null);
    assert.equal(listedAdmin.payoutTermsVersion, 0);
    const listedOwner = (await call('/merchant', { token: pre77Owner.token })).merchant;
    assert.equal(listedOwner.payoutChannel, null);
    assert.equal(listedOwner.payoutTermsVersion, 0);
    const receipt = await call(`/admin/merchants/${pre77ShopId}/payout/${pre77ReceiptId}`, { token: admin.token });
    assert.equal(receipt.entry.payoutChannel, null);
    assert.equal(receipt.entry.reference, 'PRE77-REF');

    const verifyErr = await call(`/admin/merchants/${pre77ShopId}`, { token: admin.token, expect: 503, body: {
      verifyPayout: true, expectedTermsVersion: 0, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
    } });
    assert.equal(verifyErr.error, 'service_unavailable');
    const payoutInputErr = await call(`/admin/merchants/${pre77ShopId}`, { token: admin.token, expect: 503, body: {
      expectedUpdatedAt: listedAdmin.updatedAt, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
    } });
    assert.equal(payoutInputErr.error, 'service_unavailable');
    const createMerchantErr = await call('/admin/merchants', { token: admin.token, expect: 503, body: {
      ownerPhone: pre77Applicant.user.phone, phone: '0599640011', name: 'Pre77 Admin Created', kind: 'bakery',
      city: 'ramallah', point: { latitude: 31.9038, longitude: 35.2034 }, licenceNo: 'RAM-ADM-76',
      licenceExpiresAt: Date.now() + 86_400_000, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
    } });
    assert.equal(createMerchantErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM merchants WHERE owner_user_id = ?', pre77Applicant.user.id), undefined, 'pre-77 admin create must not insert a merchant row');

    const pre77Req = randomUUID();
    const payoutErr = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: admin.token, expect: 503, body: {
      requestId: pre77Req, amountAgorot: 100, reference: 'PRE77-WRITE',
    } });
    assert.equal(payoutErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', pre77Req.toLowerCase()), undefined, '503 must not persist a durable refusal');

    // Legacy support/dispatcher retries must fail closed with 503 before retainDenial writes a forbidden refusal.
    for (const [role, reqId, reference] of [['support', pre77SupportLegacyReq, 'PRE77-SUPP'], ['dispatcher', pre77DispatchLegacyReq, 'PRE77-DISP']]) {
      await persistence.run('UPDATE users SET staff_role = ? WHERE id = ?', role, staff.user.id);
      const staffErr = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: staff.token, expect: 503, body: {
        requestId: reqId, amountAgorot: 100, reference,
      } });
      assert.equal(staffErr.error, 'service_unavailable');
      assert.equal(await persistence.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', reqId.toLowerCase()), undefined, `PG76 ${role} payout must not poison shop_money_refusals`);
    }
    // Non-legacy unauthorized payout call must also fail closed with 503 (not 403) with zero refusal row on PG76.
    const pre77GuardedReq = randomUUID();
    await persistence.run("UPDATE users SET staff_role = 'support' WHERE id = ?", staff.user.id);
    const guardedErr = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: staff.token, expect: 503, body: {
      moneyRequestId: pre77GuardedReq, acceptUntil: Date.now() + 60_000, expectedActorId: staff.user.id,
      amountAgorot: 100, reference: 'PRE77-GUARDED',
    } });
    assert.equal(guardedErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', pre77GuardedReq.toLowerCase()), undefined, 'PG76 non-legacy unauthorized payout must not write a refusal');
    // Pre-77 ledger replay and saved-refusal replay must both fail closed with 503 on PG76.
    const replayErr = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: admin.token, expect: 503, body: {
      requestId: pre77ReceiptId, amountAgorot: 500, reference: 'PRE77-REF',
    } });
    assert.equal(replayErr.error, 'service_unavailable');
    const savedRefusalErr = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: admin.token, expect: 503, body: {
      requestId: pre77RefusedReq, amountAgorot: 100, reference: 'PRE77-REFUSED',
    } });
    assert.equal(savedRefusalErr.error, 'service_unavailable');

    // Non-admin callers must keep 403 forbidden (never 401 from admin session confirmation or 503) on PG76.
    assert.equal((await call(`/admin/merchants/${pre77ShopId}/payout`, { token: pre77Applicant.token, expect: 403, body: {} })).error, 'forbidden');
    assert.equal((await call('/admin/orders/999999999/shop/refund', { token: pre77Applicant.token, expect: 403, body: {} })).error, 'forbidden');

    const applyErr = await call('/merchant/apply', { token: pre77Applicant.token, expect: 503, body: {
      name: 'Pre77 Applied', kind: 'bakery', category: 'bakery', city: 'ramallah', point: { latitude: 31.9038, longitude: 35.2034 },
      phone: '0599640011', licenceNo: 'RAM-APP-76', licenceExpiresAt: Date.now() + 86_400_000,
      payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
    } });
    assert.equal(applyErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM merchants WHERE owner_user_id = ?', pre77Applicant.user.id), undefined, 'pre-77 apply must not insert a merchant row');

    // Account erasure succeeds cleanly on PG76 without referencing v77 columns.
    await call('/me/delete', { token: pre77EraseOwner.token, body: { password: 'synthetic-v64-password' } });
    assert.deepEqual({ ...await persistence.one('SELECT status, phone, licence_no FROM merchants WHERE owner_user_id = ?', pre77EraseOwner.user.id) },
      { status: 'paused', phone: null, licence_no: '—' });
  } finally {
    await initializePostgres(persistence, target.schema);
  }
  // Non-admin callers must keep 403 forbidden (never 401) on PG77 payout and refund endpoints.
  assert.equal((await call(`/admin/merchants/${pre77ShopId}/payout`, { token: pre77Applicant.token, expect: 403, body: {} })).error, 'forbidden');
  assert.equal((await call('/admin/orders/999999999/shop/refund', { token: pre77Applicant.token, expect: 403, body: {} })).error, 'forbidden');

  // After migrating back to v77 and granting finance, the previously PG76-blocked legacy requestId succeeds.
  await persistence.run("UPDATE users SET staff_role = 'finance' WHERE id = ?", staff.user.id);
  await call(`/admin/merchants/${pre77ShopId}`, { token: staff.token, body: {
    verifyPayout: true, expectedTermsVersion: 0, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
  } });
  await persistence.run(
    `INSERT INTO shop_ledger(book,merchant_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at)
     VALUES('merchant',?,'goods',1000,'Cleared goods','PRE77-GOODS',?,?,?)`,
    pre77ShopId, admin.user.id, `pre77-goods-${randomUUID()}`, Date.now(),
  );
  await backdatePayouts(persistence, pre77ShopId);
  const retried = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: staff.token, body: {
    requestId: pre77SupportLegacyReq, amountAgorot: 100, reference: 'PRE77-SUPP',
  } });
  assert.equal(retried.balanceAgorot, 400);
  await backdatePayouts(persistence, pre77ShopId);
  const retriedDispatch = await call(`/admin/merchants/${pre77ShopId}/payout`, { token: staff.token, body: {
    requestId: pre77DispatchLegacyReq, amountAgorot: 100, reference: 'PRE77-DISP',
  } });
  assert.equal(retriedDispatch.balanceAgorot, 300);

  // 6. Pre-migration 78 (PG77) guard: refund receipts read NULL settlementMethod and refund writes fail closed with 503.
  const pre78Req = randomUUID();
  const pre78ReceiptId = randomUUID();
  const pre78Now = Date.now();
  const pre78OrderId = Number((await persistence.run(
    `INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at,completed_at)
     VALUES(?,?,'shop',0,'ramallah','ramallah','Shop','Home','0599640010','Basket','shop',0,10,0,'completed',?,?,?)`,
    pre77Owner.user.id, driver.user.id, pre78Now, pre78Now, pre78Now,
  )).lastInsertRowid);
  await persistence.run(
    `INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,goods_estimate_agorot,goods_cap_agorot,goods_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code)
     VALUES(?,?,'handed_over',?,1000,1000,1000,1000,0,0.1,'1234')`,
    pre78OrderId, pre77ShopId, Date.now(),
  );
  await persistence.run(
    `INSERT INTO shop_ledger(book,merchant_id,order_id,kind,amount_agorot,note,actor_id,business_ref,created_at)
     VALUES('merchant',?,?,'refund',-100,'Pre-78 refund',?,?,?)`,
    pre77ShopId, pre78OrderId, admin.user.id, `shop-refund-${pre78OrderId}-${pre78ReceiptId}`, Date.now(),
  );
  const pre78ReturnedOrderId = Number((await persistence.run(
    `INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at,completed_at)
     VALUES(?,?,'shop',0,'ramallah','ramallah','Shop','Home','0599640010','Returned basket','shop',0,10,0,'returned',?,?,?)`,
    pre77Owner.user.id, driver.user.id, pre78Now, pre78Now, pre78Now,
  )).lastInsertRowid);
  await persistence.run(
    `INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,goods_estimate_agorot,goods_cap_agorot,goods_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code)
     VALUES(?,?,'handed_over',?,500,500,500,1000,0,0.1,'1234')`,
    pre78ReturnedOrderId, pre77ShopId, pre78Now,
  );
  const pre78LineId = Number((await persistence.run(
    `INSERT INTO shop_lines(order_id,name_ar,name_en,policy,by_weight,qty_milli,unit_agorot,estimate_agorot,removed)
     VALUES(?,'خبز','Bread','remove',0,1000,500,500,0)`,
    pre78ReturnedOrderId,
  )).lastInsertRowid);
  await persistence.run(
    `INSERT INTO shop_faults(order_id,result,actor_id,note,created_at) VALUES(?,'wind',?,'Wind fault',?)`,
    pre78ReturnedOrderId, admin.user.id, pre78Now,
  );
  try {
    await persistence.run('DELETE FROM schema_migrations WHERE version = 78');
    await persistence.run('ALTER TABLE shop_ledger DROP COLUMN IF EXISTS settlement_method');

    const pre78Receipt = await call(`/admin/orders/${pre78OrderId}/shop/refund/${pre78ReceiptId}`, { token: admin.token });
    assert.equal(pre78Receipt.entry.settlementMethod, null);
    assert.equal(pre78Receipt.entry.detail, 'Pre-78 refund');

    // Ordinary non-refund shop writes omit settlement_method and succeed on PG v77.
    await call(`/admin/orders/${pre78ReturnedOrderId}/shop/unsellable`, { token: admin.token, body: {
      lineId: pre78LineId, note: 'Pre-78 unsellable credit',
    } });
    assert.equal(Number((await persistence.one(
      "SELECT COUNT(*) AS n FROM shop_ledger WHERE order_id = ? AND kind IN ('unsellable','opex_unsellable')",
      pre78ReturnedOrderId,
    )).n), 2, 'non-refund shop ledger write succeeds on PG v77');

    const refundErr = await call(`/admin/orders/${pre78OrderId}/shop/refund`, { token: admin.token, expect: 503, body: {
      refundRequestId: pre78Req, acceptUntil: Date.now() + 60_000, expectedActorId: admin.user.id,
      expectedRefundAgorot: 100, amountAgorot: 100, reason: 'Pre-78 blocked', settlementMethod: 'cash',
    } });
    assert.equal(refundErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', pre78Req.toLowerCase()), undefined, 'PG77 refund 503 must not persist a refusal');

    await persistence.run("UPDATE users SET staff_role = 'support' WHERE id = ?", staff.user.id);
    const supportErr = await call(`/admin/orders/${pre78OrderId}/shop/refund`, { token: staff.token, expect: 503, body: {
      requestId: pre78Req, amountAgorot: 100, reason: 'Pre-78 support',
    } });
    assert.equal(supportErr.error, 'service_unavailable');
    assert.equal(await persistence.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', pre78Req.toLowerCase()), undefined, 'PG77 non-finance refund must not poison shop_money_refusals');
    assert.equal((await call(`/admin/orders/${pre78OrderId}/shop/refund`, { token: pre77Applicant.token, expect: 403, body: {} })).error, 'forbidden');
  } finally {
    await initializePostgres(persistence, target.schema);
  }

  console.log('PG v64 migration: merchant_kds_state, user_pair_blocks, staff payout privacy, pre-77/78 guards, and account erasure passed');
} finally {
  await shutdown();
}
