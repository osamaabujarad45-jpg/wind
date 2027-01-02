import { callReviewedMerchant } from './support/admin-merchants.mjs';
// Wave 1B-1 merchant contract checks.  This suite intentionally keeps the
// customer-facing fields and the merchant-only fields in one place so a new
// route cannot accidentally widen the shop's view or its offline copy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { acceptDeadlineTone, filterOrders, merchantFilters, merchantSnapshot, readMerchantSnapshot } from '../src/merchant-orders.ts';
import { hebronClock, nextDates } from '../src/merchant-schedule.ts';
import { apiCaller } from './support/api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

assert.deepEqual(merchantFilters, ['new', 'preparing', 'ready', 'done']);
const inbox = [
  { id: 1, status: 'requested', shop: { state: 'pending' } },
  { id: 2, status: 'requested', shop: { state: 'accepted' } },
  { id: 3, status: 'cancelled', shop: { state: 'ready' } },
  { id: 4, status: 'searching', shop: { state: 'ready' } },
  { id: 5, status: 'requested', shop: { state: 'awaiting_approval' } },
  { id: 6, status: 'in_transit', shop: { state: 'handed_over' } },
  { id: 7, status: 'requested', shop: { state: 'preparing' } },
];
assert.deepEqual(merchantFilters.map(tab => filterOrders(inbox, tab).map(order => order.id)),
  [[1], [2, 5, 7], [4], [3, 6]]);
assert.equal(acceptDeadlineTone(6 * 60_000), 'ink');
assert.equal(acceptDeadlineTone(4 * 60_000), 'amber');
assert.equal(acceptDeadlineTone(90_000), 'red');

const shopSource = read('server/domain/shop.ts');
const offlineSource = read('src/merchant-offline.ts');
const indexSource = read('src/app/merchant/index.tsx');
const orderSource = read('src/app/merchant/order/[id].tsx');
const catalogueSource = read('src/app/merchant/catalogue.tsx');
const formSource = read('src/merchant-item-form.tsx');
const hoursSource = read('src/merchant-hours.tsx');

assert.match(shopSource, /GET', '\/api\/merchant\/orders\/history/);
assert.match(shopSource, /cancel-request/);
assert.match(shopSource, /shopNote/);
assert.match(shopSource, /customerPhone/);
assert.match(shopSource, /dispatchPickupEta/);
assert.match(shopSource, /deleted_at IS NULL/);
assert.match(shopSource, /unavailable_until/);
assert.match(shopSource, /publishIfReady/);
assert.match(shopSource, /auto_publish = 0/);
assert.match(shopSource, /Asia\/Hebron|hebronClock/);
assert.match(shopSource, /hoursInput/);
assert.doesNotMatch(indexSource, /merchantFilter_all/);
assert.match(indexSource, /Choices/);
assert.match(orderSource, /merchantAskCancel/);
assert.match(orderSource, /<MerchantPrepStatus\b/);
assert.match(read('src/merchant-prep-status.tsx'), /merchantCallCustomer/);
assert.match(orderSource, /title=\{c\.merchantReady\}/);
assert.match(catalogueSource, /merchantOut2h/);
assert.match(catalogueSource, /merchantOutToday/);
assert.match(formSource, /maxLength=\{160\}/);
assert.match(formSource, /merchantDeleteItem/);
assert.match(formSource, /setByWeight\(false\); setDescriptionAr\(''\); setDescriptionEn\(''\)/);
assert.doesNotMatch(shopSource, /description_en = \?, unavailable_until = NULL, updated_at/);
assert.match(hoursSource, /merchantAddShift/);
assert.match(hoursSource, /merchantOverlap/);
assert.match(offlineSource, /offline copy/);
assert.doesNotMatch(offlineSource, /customerPhone|landmark|shopNote/);

// The snapshot is rebuilt field by field.  Extras such as a customer phone or
// landmark cannot survive either write or read, even if a caller supplies them.
const sampleOrder = { id: 7, status: 'requested', detail: 'Gate', contact: '0599000000', shop: {
  state: 'preparing', goodsAgorot: 1200, pickupCode: '1234', lines: [{ removed: false }],
  shopNote: 'private note', landmark: 'school', customerPhone: '0599000000',
} };
const snapshot = merchantSnapshot(4, 9, [sampleOrder], 10_000);
assert.equal(JSON.stringify(snapshot).includes('0599000000'), false);
assert.equal(JSON.stringify(snapshot).includes('school'), false);
assert.equal(readMerchantSnapshot({ ...snapshot, customerPhone: 'leak' }, 10_001, 60_000, 4, 9).customerPhone, undefined);

// This is a small end-to-end SQLite pass for the state gates that are easiest
// to regress when the PostgreSQL suite is not available locally.
const dir = mkdtempSync(join(tmpdir(), 'wind-merchant-w1b-'));
process.env.DB_PATH = join(dir, 'merchant.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
process.env.WIND_SHOP_TOWN = 'tulkarm';
delete process.env.OSRM_URL;
const { server, db, promote, shutdown, shopSweep } = await import('../server/main.ts');
const { initializeSqliteModeSwitching } = await import('../server/db/account-profiles.ts');
initializeSqliteModeSwitching(db, true);
if (!server.listening) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const expectError = async (route, options, status, code) => {
  const response = await call(route, { ...options, expect: status });
  assert.equal(response.error, code, `${route}: ${JSON.stringify(response)}`);
};
try {
  const register = (phone, name) => call('/auth/register', { body: { phone, name, password: 'secret1' } });
  await register('0599701000', 'Admin');
  await promote('0599701000');
  const admin = await call('/auth/login', { body: { phone: '0599701000', password: 'secret1' } });
  const owner = await register('0599701001', 'Owner');
  const other = await register('0599701002', 'Other');
  const customer = await register('0599701003', 'Customer');
const applyBody = { name: 'W1B Bakery', category: 'bakery', city: 'tulkarm', point: { latitude: 32.312, longitude: 35.029 },
    phone: '0599701001', licenceNo: 'W1B-1', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000,
    hours: Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 0, closeMinute: 1440 })) };
  const applied = await call('/merchant/apply', { token: owner.token, body: applyBody });
  await callReviewedMerchant(call, `/admin/merchants/${applied.merchant.id}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 100, deliveryFeeAgorot: 100, serviceFeeAgorot: 0, commissionBps: 500 } });
  await expectError('/merchant/settings', { token: owner.token, body: { hours: [
    { weekday: 1, openMinute: 600, closeMinute: 800 }, { weekday: 1, openMinute: 700, closeMinute: 900 },
  ] } }, 400, 'invalid_input');
  await expectError('/merchant/settings', { token: owner.token, body: { hours: [] } }, 400, 'invalid_input');
  const added = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 } });
  const merchant = (await call('/merchant', { token: owner.token })).merchant;
  assert.ok(merchant.publishedAt, 'approval plus hours and stock auto-publishes');

  // Timed snooze, manual override and idempotent sweep.
  await call(`/merchant/items/${added.id}`, { token: owner.token, body: { available: false, until: '2h' } });
  let item = db.prepare('SELECT available, unavailable_until, deleted_at FROM merchant_items WHERE id = ?').get(added.id);
  assert.equal(item.available, 0);
  assert.ok(item.unavailable_until > Date.now());
  await call(`/merchant/items/${added.id}`, { token: owner.token, body: { available: true } });
  item = db.prepare('SELECT available, unavailable_until FROM merchant_items WHERE id = ?').get(added.id);
  assert.deepEqual({ ...item }, { available: 1, unavailable_until: null });
  await call(`/merchant/items/${added.id}`, { token: owner.token, body: { available: false, until: 'today' } });
  db.prepare('UPDATE merchant_items SET unavailable_until = ? WHERE id = ?').run(Date.now() - 1, added.id);
  await shopSweep(Date.now());
  await shopSweep(Date.now());
  item = db.prepare('SELECT available, unavailable_until FROM merchant_items WHERE id = ?').get(added.id);
  assert.deepEqual({ ...item }, { available: 1, unavailable_until: null });

  // Full edits (price/name/description) must not wipe stock state. A timed restock
  // and an indefinite stockout both survive a full edit, and the sweep restores
  // the timed one when its boundary passes.
  const timedItem = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'كعك', nameEn: 'Cake', priceAgorot: 800, byWeight: true, descriptionAr: 'وصف', descriptionEn: 'desc' } });
  const indefiniteItem = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'معجنات', nameEn: 'Pastry', priceAgorot: 900 } });
  await call(`/merchant/items/${timedItem.id}`, { token: owner.token, body: { available: false, until: '2h' } });
  await call(`/merchant/items/${indefiniteItem.id}`, { token: owner.token, body: { available: false } });
  const timedEdit = await call(`/merchant/items/${timedItem.id}`, { token: owner.token, body: { section: 'Bread', nameAr: 'كعك طازج', nameEn: 'Fresh Cake', priceAgorot: 850, byWeight: false, descriptionAr: 'وصف جديد', descriptionEn: 'new desc' } });
  assert.equal(timedEdit.available, false, 'timed stockout survives full edit');
  assert.ok(timedEdit.unavailableUntil > Date.now(), 'timed restock boundary preserved after full edit');
  assert.equal(timedEdit.byWeight, false, 'byWeight updated by full edit');
  const indefEdit = await call(`/merchant/items/${indefiniteItem.id}`, { token: owner.token, body: { section: 'Bread', nameAr: 'معجنات طازجة', nameEn: 'Fresh Pastry', priceAgorot: 950 } });
  assert.equal(indefEdit.available, false, 'indefinite stockout survives full edit');
  assert.equal(indefEdit.unavailableUntil, null, 'indefinite stockout has no boundary');
  const timedRow = db.prepare('SELECT available, unavailable_until FROM merchant_items WHERE id = ?').get(timedItem.id);
  assert.equal(timedRow.available, 0);
  assert.ok(timedRow.unavailable_until > Date.now());
  const indefRow = db.prepare('SELECT available, unavailable_until FROM merchant_items WHERE id = ?').get(indefiniteItem.id);
  assert.equal(indefRow.available, 0);
  assert.equal(indefRow.unavailable_until, null);
  // Cross the scheduled boundary: the sweep restores only the timed item.
  db.prepare('UPDATE merchant_items SET unavailable_until = ? WHERE id = ?').run(Date.now() - 1, timedItem.id);
  await shopSweep(Date.now());
  const catalogue = await call('/merchant/catalogue', { token: owner.token });
  const timedAfter = catalogue.items.find(i => i.id === timedItem.id);
  const indefAfter = catalogue.items.find(i => i.id === indefiniteItem.id);
  assert.equal(timedAfter.available, true, 'sweep auto-restores timed item');
  assert.equal(timedAfter.unavailableUntil, null);
  assert.equal(indefAfter.available, false, 'indefinite stockout untouched by sweep');
  assert.equal(indefAfter.unavailableUntil, null);
  // Buyer view reflects the restored state accurately.
  const shopView = await call(`/shop/${applied.merchant.id}`, { token: customer.token });
  const buyerTimed = shopView.items.find(i => i.id === timedItem.id);
  const buyerIndef = shopView.items.find(i => i.id === indefiniteItem.id);
  assert.equal(buyerTimed.available, true, 'buyer sees restored item as available');
  assert.equal(buyerIndef.available, false, 'buyer sees indefinite stockout as unavailable');

  // Restore stock and place one order with both private notes.
  const orderInput = { service: 'shop', merchantId: applied.merchant.id, lines: [{ itemId: added.id, qtyMilli: 1000, policy: 'remove' }],
    dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.313, longitude: 35.03 }, dropoffNote: 'Blue gate', contact: '0599701003', detail: 'Leave by bell' };
  const placed = await call('/orders', { token: customer.token, body: { ...orderInput, requestId: randomUUID() } });
  const before = (await call(`/orders/${placed.id}`, { token: owner.token })).shop;
  assert.equal(before.shopNote, 'Leave by bell');
  assert.equal('landmark' in before, false);
  assert.equal('customerPhone' in before, false);
  await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: { prepMinutes: 20 } });
  const after = (await call(`/orders/${placed.id}`, { token: owner.token })).shop;
  assert.equal(after.landmark, 'Blue gate');
  assert.equal(after.customerPhone, '0599701003');
  assert.equal(typeof after.prepDueAt, 'number');
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(placed.id);
  const cancelled = (await call(`/orders/${placed.id}`, { token: owner.token })).shop;
  assert.equal('landmark' in cancelled, false);
  assert.equal('customerPhone' in cancelled, false);
  db.prepare("UPDATE orders SET status = 'requested' WHERE id = ?").run(placed.id);
  // The state transition itself is covered by shop-flow.  Pin the state here
  // so this suite focuses on the cancel-request contract and its replay.
  db.prepare("UPDATE shop_orders SET merchant_state = 'preparing', preparing_at = ? WHERE order_id = ?").run(Date.now(), placed.id);
  const requestId = randomUUID();
  await call(`/merchant/orders/${placed.id}/cancel-request`, { token: owner.token, body: { reason: 'shop closed', requestId } });
  const replay = await call(`/merchant/orders/${placed.id}/cancel-request`, { token: owner.token, body: { reason: 'shop closed', requestId } });
  assert.equal(replay.status, 'requested', 'support request does not cancel the order');
  assert.equal(db.prepare('SELECT cancel_request_reason FROM shop_orders WHERE order_id = ?').get(placed.id).cancel_request_reason, 'shop closed');

db.prepare('UPDATE merchants SET published_at = NULL, auto_publish = 1, paused_new = 1 WHERE id = ?').run(applied.merchant.id);
  await call('/merchant/settings', { token: owner.token, body: { paused: false } });
  assert.ok(db.prepare('SELECT published_at FROM merchants WHERE id = ?').get(applied.merchant.id).published_at, 'unpausing republishes without resending hours');

  // A different shop cannot read the order, and deletion stays blocked while it is open.
  await expectError(`/orders/${placed.id}`, { token: other.token }, 404, 'not_found');
  await expectError(`/merchant/items/${added.id}/delete`, { token: owner.token, method: 'POST' }, 409, 'item_in_open_order');
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(Date.now(), placed.id);
  db.prepare("UPDATE shop_orders SET merchant_state = 'handed_over' WHERE order_id = ?").run(placed.id);
  const handed = (await call(`/orders/${placed.id}`, { token: owner.token })).shop;
  assert.equal('landmark' in handed, false);
  // Cursor pages are strict descending IDs with no repeated boundary.
  const historyItem = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'سمسم', nameEn: 'Sesame', priceAgorot: 700 } });
  const historyInput = { ...orderInput, lines: [{ itemId: historyItem.id, qtyMilli: 1000, policy: 'remove' }] };
  for (let i = 0; i < 3; i++) {
    const row = await call('/orders', { token: customer.token, body: { ...historyInput, requestId: randomUUID() } });
    db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(Date.now() + i, row.id);
  }
  const first = await call('/merchant/orders/history?limit=2', { token: owner.token });
  const second = first.nextBefore == null ? { orders: [] } : await call(`/merchant/orders/history?limit=2&before=${first.nextBefore}`, { token: owner.token });
  const ids = [...first.orders, ...second.orders].map(row => row.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id, index) => index === 0 || id < ids[index - 1]));

  await call(`/merchant/items/${added.id}/delete`, { token: owner.token, method: 'POST' });
  assert.equal(db.prepare('SELECT deleted_at, available FROM merchant_items WHERE id = ?').get(added.id).available, 0);
  assert.equal((await call('/merchant/catalogue', { token: owner.token })).items.some(row => row.id === added.id), false);

  assert.equal(hebronClock(Date.UTC(2026, 9, 24, 21)).date, '2026-10-24');
  assert.equal(nextDates(Date.UTC(2026, 9, 24, 21), 14).length, 14, 'Hebron calendar dates remain unique across DST');

  // Re-running startup migration 73 must preserve a deliberate unpublished shop.
  const migrationDb = new DatabaseSync(':memory:');
  const { initializeSqlite } = await import('../server/db/sqlite-schema.ts');
  initializeSqlite(migrationDb);
  initializeSqliteModeSwitching(migrationDb, true);
  const migrationNow = Date.now();
  migrationDb.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES(?,?,?,?,?,?)").run('0599701999', 'Migration owner', 'secret1', 'customer', 'active', migrationNow);
  const migrationOwner = migrationDb.prepare("SELECT id FROM users WHERE phone = '0599701999'").get().id;
  migrationDb.prepare(`INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(migrationOwner, 'Migration shop', 'bakery', 'tulkarm', 32.312, 35.029, '0599701999', 'active', 0, 100, 100, 0, 500, 20, 'MIG-1', migrationNow + 86_400_000, migrationNow, migrationNow);
  const migrationId = migrationDb.prepare("SELECT id FROM merchants WHERE owner_user_id = ?").get(migrationOwner).id;
  migrationDb.prepare('UPDATE merchants SET paused_new = 1, published_at = NULL, auto_publish = 1 WHERE id = ?').run(migrationId);
  initializeSqlite(migrationDb);
  initializeSqliteModeSwitching(migrationDb, true);
  migrationDb.prepare('UPDATE merchants SET paused_new = 1, published_at = NULL, auto_publish = 1 WHERE id = ?').run(migrationId);
  initializeSqlite(migrationDb);
  const migrationRow = migrationDb.prepare('SELECT published_at, auto_publish FROM merchants WHERE id = ?').get(migrationId);
  assert.equal(migrationRow.published_at, null);
  assert.equal(migrationRow.auto_publish, 1);
  assert.deepEqual({ ...migrationDb.prepare(`SELECT payout_channel, payout_frequency, payout_min_agorot,
    payout_account_ref, payout_terms_verified_at, payout_terms_version FROM merchants WHERE id = ?`).get(migrationId) },
  { payout_channel: null, payout_frequency: null, payout_min_agorot: null, payout_account_ref: null,
    payout_terms_verified_at: null, payout_terms_version: 0 });
  migrationDb.close();
  console.log('merchant W1B-1: privacy, history, delete, snooze, hours and publish gates passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
