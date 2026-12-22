// Phases 31-32: Owner Console CM1 Unit-Economics P&L, Treasury Closeout, Formula-Safe CSV Export, and RBAC.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { csvSafeCell, formatMinorIls, formatOwnerMoneyCsv, formatTreasuryCsv } from '../server/domain/treasury.ts';
import { aggregateOwnerMoney, ownerMoneyForOrder, readOwnerMoneyRows, readOwnerMoneyTotals } from '../server/domain/owner-money.ts';
import { apiCaller } from './support/api.mjs';

// 1. Formula-injection neutralization & RFC-4180 quoting.
assert.equal(csvSafeCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
assert.equal(csvSafeCell('+cmd|calc'), "'+cmd|calc");
assert.equal(csvSafeCell('-10+20'), "'-10+20");
assert.equal(csvSafeCell('@HYPERLINK("http://x")'), `"'@HYPERLINK(""http://x"")"`);
assert.equal(csvSafeCell('\t=1'), "'\t=1");
assert.equal(csvSafeCell('  =1+1'), "'  =1+1");
assert.equal(csvSafeCell('Ramallah, North'), '"Ramallah, North"');
assert.equal(csvSafeCell('parcel'), 'parcel');

// 2. Integer-agorot ILS formatting without float drift.
assert.equal(formatMinorIls(0), '0.00');
assert.equal(formatMinorIls(2450), '24.50');
assert.equal(formatMinorIls(-305), '-3.05');
assert.equal(formatMinorIls(50000), '500.00');

// 3. CSV formatting structure (numeric cells stay plain numbers, including negative losses, so spreadsheet SUM works).
const csvText = formatTreasuryCsv([
  { dateHebron: '2026-12-20', service: 'parcel', completedOrders: 2, gmvMinor: 4800, commissionMinor: 720, promoBurnMinor: 500, cm1NetMinor: 220 },
  { dateHebron: '2026-12-21', service: 'shop', completedOrders: 1, gmvMinor: 4000, commissionMinor: -200, promoBurnMinor: 100, cm1NetMinor: -300 },
]);
assert.equal(csvText, 'date_hebron,service,completed_orders,gmv_ils,commission_ils,promo_burn_ils,cm1_net_ils\n2026-12-20,parcel,2,48.00,7.20,5.00,2.20\n2026-12-21,shop,1,40.00,-2.00,1.00,-3.00\n');
const ownerCsvText = formatOwnerMoneyCsv([
  { line: 'ride', finishedOrders: 1, valueMovedMinor: 1800, incomeMinor: 1800, promoBurnMinor: 0 },
  { line: 'shop', finishedOrders: 1, valueMovedMinor: 4000, incomeMinor: -200, promoBurnMinor: 0 },
]);
assert.equal(ownerCsvText, 'line,finished_orders,value_moved_ils,wind_income_ils,promo_burn_ils\nride,1,18.00,18.00,0.00\nshop,1,40.00,-2.00,0.00\n');

// 3b. The shared contribution definition covers paid returns, no-fare returns, promos and shop reversals.
const order = (service, status, price, commission, discount = 0) => ({ id: 1, service, status, price, commission, discount, settled_at: 1 });
assert.deepEqual(ownerMoneyForOrder(order('parcel', 'completed', 25, 3.75, 1)), {
  orderId: 1, service: 'parcel', settledAt: 1, completed: true, finished: true, valueMovedMinor: 2500, incomeMinor: 375, promoBurnMinor: 100,
});
assert.equal(ownerMoneyForOrder(order('parcel', 'returned', 25, 3.75), [], false).incomeMinor, 375, 'paid return keeps booked income');
assert.deepEqual(ownerMoneyForOrder(order('parcel', 'returned', 25, 3.75, 5), [], true), {
  orderId: 1, service: 'parcel', settledAt: 1, completed: false, finished: true, valueMovedMinor: 0, incomeMinor: 0, promoBurnMinor: 0,
});
// A failed trip costs Wind the captain's pay, and a cancelled pickup counts only its cost.
assert.deepEqual(ownerMoneyForOrder(order('parcel', 'returned', 25, 3.75, 5), [], true, -5000), {
  orderId: 1, service: 'parcel', settledAt: 1, completed: false, finished: true, valueMovedMinor: 0, incomeMinor: -5000, promoBurnMinor: 0,
});
assert.deepEqual(ownerMoneyForOrder(order('parcel', 'cancelled', 25, 3.75, 5), [], false, -1200), {
  orderId: 1, service: 'parcel', settledAt: 1, completed: false, finished: false, valueMovedMinor: 0, incomeMinor: -1200, promoBurnMinor: 0,
});
assert.equal(ownerMoneyForOrder(order('parcel', 'completed', 25, 3.75), [], false, -2500).incomeMinor, -2125, 'an extra attempt comes off the commission');
assert.deepEqual(ownerMoneyForOrder(order('shop', 'returned', 10, 0), [
  { order_id: 1, book: 'wind', kind: 'opex_trip', amount_agorot: -2000 },
  { order_id: 1, book: 'wind', kind: 'opex_unsellable', amount_agorot: -900 },
  { order_id: 1, book: 'wind', kind: 'commission', amount_agorot: 90 },
], true), {
  orderId: 1, service: 'shop', settledAt: 1, completed: false, finished: true, valueMovedMinor: 0, incomeMinor: -2810, promoBurnMinor: 0,
});
assert.deepEqual(ownerMoneyForOrder(order('shop', 'completed', 10, 0), [
  { order_id: 1, book: 'merchant', kind: 'goods', amount_agorot: 3000 },
  { order_id: 1, book: 'wind', kind: 'service_fee', amount_agorot: 500 },
  { order_id: 1, book: 'wind', kind: 'commission', amount_agorot: 150 },
  { order_id: 1, book: 'wind', kind: 'door_short', amount_agorot: -400 },
  { order_id: 1, book: 'wind', kind: 'refund', amount_agorot: -200 },
  { order_id: 1, book: 'merchant', kind: 'refund', amount_agorot: -1000 },
  { order_id: 1, book: 'captain', kind: 'refund', amount_agorot: -999 },
  { order_id: 1, book: 'captain', kind: 'reversal', amount_agorot: -888 },
  { order_id: 1, book: 'wind', kind: 'commission', amount_agorot: -50 },
]), {
  orderId: 1, service: 'shop', settledAt: 1, completed: true, finished: true, valueMovedMinor: 3300, incomeMinor: 0, promoBurnMinor: 0,
});

// 4. Live SQLite API test: RBAC (401/403/200), exact CM1 integer-agorot math, cash entries, window validation, zero PII.
const dir = mkdtempSync(join(tmpdir(), 'wind-treasury-'));
process.env.DB_PATH = join(dir, 'treasury.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { server, db, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async (path, token) => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

try {
  // Anonymous refused (401).
  assert.equal((await raw('/admin/treasury/summary')).status, 401);
  assert.equal((await raw('/admin/treasury/export')).status, 401);

  const customer = await call('/auth/register', { body: { phone: '0599661101', name: 'Cust One', email: 'tr1@example.test', password: 'Password_123', consent: true } });
  const driverReg = await call('/auth/register', { body: { phone: '0599661102', name: 'Capt One', email: 'tr2@example.test', password: 'Password_123', consent: true, role: 'driver', vehicle: 'van' } });
  const adminReg = await call('/auth/register', { body: { phone: '0599661100', name: 'Owner Admin', email: 'tr0@example.test', password: 'Password_123', consent: true } });
  await promote('0599661100');
  const admin = await call('/auth/login', { body: { identifier: '0599661100', password: 'Password_123' } });

  // Non-admins refused (403).
  assert.equal((await raw('/admin/treasury/summary', customer.token)).status, 403);
  assert.equal((await raw('/admin/treasury/summary', driverReg.token)).status, 403);
  assert.equal((await raw('/admin/treasury/export', customer.token)).status, 403);

  // Seed deterministic completed/cancelled orders + cash entries in a fixed window.
  const t0 = Date.UTC(2026, 11, 20, 8, 0, 0);
  const t1 = t0 + 3_600_000;
  const insertOrder = db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,discount,commission,status,handover_code,created_at,updated_at,completed_at,assigned_at)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Shop A','Gate B','0599661101','Box','small',0,?,?,?,?,'1234',?,?,?,?)`);
  insertOrder.run(customer.user.id, driverReg.user.id, 25, 5, 3.75, 'completed', t0, t0, t0, t0);
  insertOrder.run(customer.user.id, driverReg.user.id, 30, 0, 4.5, 'completed', t1, t1, t1, t1);
  insertOrder.run(customer.user.id, null, 20, 0, 0, 'cancelled', t1, t1, null, null);

  const insertCash = db.prepare(`INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at,decided_at) VALUES(?,?,?,?,?,?,?,?)`);
  insertCash.run(driverReg.user.id, 'remittance', 500, 'SAFE-2026-01', 'confirmed', admin.user.id, t1, t1);
  insertCash.run(driverReg.user.id, 'remittance', 325, 'SAFE-2026-02', 'pending', driverReg.user.id, t1, null);
  insertCash.run(driverReg.user.id, 'adjustment', -100, 'ADJ-2026-01', 'confirmed', admin.user.id, t1, t1);

  const q = `?from=${t0 - 1000}&to=${t1 + 60_000}`;
  const summary = await call(`/admin/treasury/summary${q}`, { token: admin.token });
  assert.equal(summary.currency, 'ILS');
  assert.equal(summary.completedCount, 2);
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.returnedCount, 0);
  assert.equal(summary.gmvMinor, 5500);
  assert.equal(summary.commissionMinor, 825);
  assert.equal(summary.promoBurnMinor, 500);
  assert.equal(summary.cm1NetMinor, 325); // 8.25 - 5.00 = 3.25 ILS
  assert.equal(summary.cm1MarginBps, Math.round((325 * 10_000) / 5500));
  assert.equal(summary.confirmedRemittancesMinor, 500);
  assert.equal(summary.pendingRemittancesMinor, 325);
  assert.equal(summary.adjustmentsMinor, -100);
  assert.equal(summary.byService.parcel.completedCount, 2);
  assert.equal(summary.byService.parcel.cm1NetMinor, 325);
  const stats = await call('/admin/stats', { token: admin.token });
  assert.equal(stats.gmv, summary.gmvMinor / 100, 'Dashboard and Treasury share value moved');
  assert.equal(stats.commission, summary.commissionMinor / 100, 'Dashboard and Treasury share Wind income');
  assert.equal(stats.discounts, summary.promoBurnMinor / 100, 'Dashboard and Treasury share promo cost');

  const exported = await call(`/admin/treasury/export${q}`, { token: admin.token });
  assert.equal(exported.contentType, 'text/csv; charset=utf-8');
  assert.equal(exported.rowCount, 1);
  assert.match(exported.csv, /2026-12-20,parcel,2,55\.00,8\.25,5\.00,3\.25/);
  assert.ok(!exported.csv.includes('0599661101'), 'CSV export contains zero phone numbers / PII');

  // Invalid windows refused cleanly (400).
  assert.equal((await raw(`/admin/treasury/summary?from=${t1}&to=${t0}`, admin.token)).status, 400);
  assert.equal((await raw(`/admin/treasury/summary?from=0&to=${400 * 86_400_000}`, admin.token)).status, 400);

  // Owner money by line endpoint + formula-safe CSV export: authz (401/403), days validation (400), exact totals.
  assert.equal((await raw('/admin/owner-money?days=30')).status, 401);
  assert.equal((await raw('/admin/owner-money/export?days=30')).status, 401);
  assert.equal((await raw('/admin/owner-money?days=30', driverReg.token)).status, 403);
  assert.equal((await raw('/admin/owner-money/export?days=30', customer.token)).status, 403);
  assert.equal((await raw('/admin/owner-money?days=14', admin.token)).status, 400);
  assert.equal((await raw('/admin/owner-money?days=30.0', admin.token)).status, 400);
  assert.equal((await raw('/admin/owner-money?days=0x1e', admin.token)).status, 400);
  assert.equal((await raw('/admin/owner-money/export?days=14', admin.token)).status, 400);
  const recent = Date.now() - 60_000;
  db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,discount,commission,status,handover_code,created_at,updated_at,completed_at,assigned_at)
    VALUES(?,?,'ride',0,'ramallah','nablus','Center','Square','0599661101','Ride','private',0,40,0,6,'completed','4321',?,?,?,?)`)
    .run(customer.user.id, driverReg.user.id, recent, recent, recent, recent);
  // Seed a completed shop order with net-negative Wind income (goods + service_fee + commission + door_short + refund + opex_trip; door_over stays out).
  const shopRow = db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,discount,commission,status,handover_code,created_at,updated_at,completed_at,assigned_at)
    VALUES(?,?,'shop',0,'tulkarm','tulkarm','Shop','Door','0599661101','Order','standard',0,10,0,0,'completed','5678',?,?,?,?)`)
    .run(customer.user.id, driverReg.user.id, recent, recent, recent, recent);
  const shopOrderId = Number(shopRow.lastInsertRowid);
  const insertLedger = db.prepare(`INSERT INTO shop_ledger(book,merchant_id,driver_id,order_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at) VALUES(?,NULL,?,?,?,?,?,?,?, ?,?)`);
  insertLedger.run('merchant', driverReg.user.id, shopOrderId, 'goods', 3000, 'goods', null, admin.user.id, `goods-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'service_fee', 150, 'fee', null, admin.user.id, `fee-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'commission', 150, 'comm', null, admin.user.id, `comm-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'door_short', -300, 'short', null, admin.user.id, `short-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'refund', -200, 'wref', null, admin.user.id, `wref-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'door_over', 120, 'over', null, admin.user.id, `over-${shopOrderId}`, recent);
  insertLedger.run('wind', driverReg.user.id, shopOrderId, 'opex_trip', -450, 'opex', null, admin.user.id, `opex-${shopOrderId}`, recent);
  // A no-fare parcel return and a cancelled pickup, each with captain pay, and a plain cancellation that must not appear.
  const stopped = status => Number(db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,discount,commission,status,handover_code,created_at,updated_at,completed_at,assigned_at)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Center','Square','0599661101','Box','small',0,30,0,4,?,'9876',?,?,?,?)`)
    .run(customer.user.id, driverReg.user.id, status, recent, recent, recent, recent).lastInsertRowid);
  const pay = db.prepare(`INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at,source,order_id) VALUES(?,'adjustment',?,'pay','confirmed',?,?,?,?)`);
  const before = await call('/admin/owner-money?days=7', { token: admin.token });
  const statsBefore = await call('/admin/stats', { token: admin.token });
  const sendBefore = before.lines.find(l => l.line === 'send') ?? { finishedOrders: 0, valueMovedMinor: 0, incomeMinor: 0 };
  const noFareId = stopped('returned');
  db.prepare("INSERT INTO security_events(actor_id,order_id,action,created_at) VALUES(?,?,'RETURN_NO_FARE',?)").run(admin.user.id, noFareId, recent);
  pay.run(driverReg.user.id, -6000, admin.user.id, recent, 'trip_pay', noFareId);
  pay.run(driverReg.user.id, -1500, admin.user.id, recent, 'pickup_pay', stopped('cancelled'));
  stopped('cancelled');
  const sendAfter = (await call('/admin/owner-money?days=7', { token: admin.token })).lines.find(l => l.line === 'send');
  assert.equal(sendAfter.incomeMinor, sendBefore.incomeMinor - 7500, 'captain pay on stopped orders comes off the send line');
  assert.equal(sendAfter.valueMovedMinor, sendBefore.valueMovedMinor, 'stopped orders move no value');
  assert.equal(sendAfter.finishedOrders, sendBefore.finishedOrders + 1, 'only the return is a finished order');
  assert.equal(Math.round((await call('/admin/stats', { token: admin.token })).profit * 100), Math.round(statsBefore.profit * 100) - 7500, 'the dashboard profit carries the same cost');
  // SQL-aggregated dashboard totals must match JS row-level aggregation to the exact agora across parcel, ride, and shop ledger rows.
  const rowAgg = aggregateOwnerMoney(await readOwnerMoneyRows(persistence));
  const sqlTotals = await readOwnerMoneyTotals(persistence);
  assert.deepEqual(sqlTotals, {
    completedOrders: rowAgg.completedOrders,
    finishedOrders: rowAgg.finishedOrders,
    valueMovedMinor: rowAgg.valueMovedMinor,
    incomeMinor: rowAgg.incomeMinor,
    promoBurnMinor: rowAgg.promoBurnMinor,
  });
  const byLine = await call('/admin/owner-money?days=7', { token: admin.token });
  assert.equal(byLine.currency, 'ILS');
  assert.equal(byLine.days, 7);
  const rideLine = byLine.lines.find(l => l.line === 'ride');
  assert.deepEqual(rideLine, { line: 'ride', finishedOrders: 1, valueMovedMinor: 4000, incomeMinor: 600, promoBurnMinor: 0 });
  const shopLine = byLine.lines.find(l => l.line === 'shop');
  assert.deepEqual(shopLine, { line: 'shop', finishedOrders: 1, valueMovedMinor: 3950, incomeMinor: -650, promoBurnMinor: 0 });
  assert.equal(byLine.total.finishedOrders, byLine.lines.reduce((sum, l) => sum + l.finishedOrders, 0));
  const lineExport = await call('/admin/owner-money/export?days=7', { token: admin.token });
  assert.equal(lineExport.contentType, 'text/csv; charset=utf-8');
  assert.match(lineExport.filename, /^wind-owner-money-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(lineExport.csv, /^line,finished_orders,value_moved_ils,wind_income_ils,promo_burn_ils\n/);
  assert.match(lineExport.csv, /ride,1,40\.00,6\.00,0\.00/);
  assert.match(lineExport.csv, /shop,1,39\.50,-6\.50,0\.00/);
  assert.ok(!lineExport.csv.includes("'-6.50"), 'negative numeric amounts export as numbers, not apostrophe-prefixed text');
  assert.ok(!lineExport.csv.includes('0599661101'), 'owner-money CSV export contains zero phone numbers / PII');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('treasury-cm1-w3: ok');
