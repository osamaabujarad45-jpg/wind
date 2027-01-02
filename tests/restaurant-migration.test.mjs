// Restaurants (owner, 23 Nov 2026): an existing SQLite database whose merchants table predates the 'restaurant' category is
// rebuilt once at startup. Rows, ids and the rows that point at them survive; the foreign keys still hold; a second start is a no-op.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApiProcess } from './support/api-process.mjs';
import { merchantsTable } from '../server/db/sqlite-shop.ts';

const path = join(await mkdtemp(join(tmpdir(), 'wind-restaurant-')), 'synthetic.sqlite');
const merchantsSql = db => String(db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'merchants'").get().sql);

// 1. A current schema, then the merchants table put back the way migration 33 created it, with a shop and an item in it.
let api = await startApiProcess({ DB_PATH: path });
await api.stop();
let db = new DatabaseSync(path);
db.exec('PRAGMA foreign_keys = OFF; BEGIN');
db.exec(merchantsTable('merchants_old').replace("'goods','restaurant'", "'goods'"));
db.exec('DROP TABLE merchants; ALTER TABLE merchants_old RENAME TO merchants; COMMIT; PRAGMA foreign_keys = ON');
assert.ok(!merchantsSql(db).includes("'restaurant'"), 'the old check is in place');
const now = Date.now();
const owner = Number(db.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599310001','Synthetic owner','x','customer','active',?)").run(now).lastInsertRowid);
const shop = Number(db.prepare(`INSERT INTO merchants (owner_user_id, name, category, city, lat, lng, phone, status, paused_new, min_order_agorot, delivery_fee_agorot,
  service_fee_agorot, commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at)
  VALUES (?, 'Synthetic bakery', 'bakery', 'tulkarm', 32.31, 35.03, '0599310001', 'active', 0, 3000, 1000, 200, 1000, 20, 'SYN', ?, ?, ?)`).run(owner, now + 1e10, now, now).lastInsertRowid);
db.prepare("INSERT INTO merchant_items (merchant_id, section, name_ar, name_en, price_agorot, updated_at) VALUES (?, 'خبز', 'كعك', 'Kaak', 500, ?)").run(shop, now);
assert.throws(() => db.prepare("UPDATE merchants SET category = 'restaurant' WHERE id = ?").run(shop), /CHECK/, 'the old table refuses a restaurant');
db.close();

// 2. Start: the table is rebuilt with the new check; the shop, its id and its item are kept.
api = await startApiProcess({ DB_PATH: path });
await api.stop();
db = new DatabaseSync(path);
assert.ok(merchantsSql(db).includes("'restaurant'"), 'the new check is in place');
assert.equal(db.prepare('SELECT name FROM merchants WHERE id = ?').get(shop).name, 'Synthetic bakery');
assert.equal(db.prepare('SELECT COUNT(*) n FROM merchant_items WHERE merchant_id = ?').get(shop).n, 1);
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name = 'merchants_next'").get().n, 0, 'no work table is left behind');
db.prepare("UPDATE merchants SET category = 'restaurant' WHERE id = ?").run(shop);
assert.match(String(db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'merchant_items'").get().sql), /REFERENCES merchants\(id\)/, 'items still point at merchants');
db.close();

// 3. A second start changes nothing.
api = await startApiProcess({ DB_PATH: path });
await api.stop();
db = new DatabaseSync(path);
assert.equal(db.prepare('SELECT category FROM merchants WHERE id = ?').get(shop).category, 'restaurant');
db.close();

// 4. A pre-restaurant table that already carries additive & payout columns preserves every value across the rebuild.
const payoutPath = join(await mkdtemp(join(tmpdir(), 'wind-restaurant-payout-')), 'synthetic.sqlite');
api = await startApiProcess({ DB_PATH: payoutPath });
await api.stop();
db = new DatabaseSync(payoutPath);
db.exec('PRAGMA foreign_keys = OFF; BEGIN');
db.exec(merchantsTable('merchants_old').replace("'goods','restaurant'", "'goods'"));
db.exec(`ALTER TABLE merchants_old ADD COLUMN kind TEXT;
ALTER TABLE merchants_old ADD COLUMN cover TEXT;
ALTER TABLE merchants_old ADD COLUMN rejected_at INTEGER;
ALTER TABLE merchants_old ADD COLUMN reject_reason TEXT;
ALTER TABLE merchants_old ADD COLUMN auto_publish INTEGER NOT NULL DEFAULT 1;
ALTER TABLE merchants_old ADD COLUMN payout_channel TEXT CHECK (payout_channel IS NULL OR payout_channel IN ('bank_transfer','office_cash'));
ALTER TABLE merchants_old ADD COLUMN payout_frequency TEXT CHECK (payout_frequency IS NULL OR payout_frequency IN ('weekly','biweekly','monthly'));
ALTER TABLE merchants_old ADD COLUMN payout_min_agorot INTEGER CHECK (payout_min_agorot IS NULL OR payout_min_agorot >= 100);
ALTER TABLE merchants_old ADD COLUMN payout_account_ref TEXT;
ALTER TABLE merchants_old ADD COLUMN payout_terms_verified_at INTEGER;
ALTER TABLE merchants_old ADD COLUMN payout_terms_version INTEGER NOT NULL DEFAULT 0;
DROP TABLE merchants; ALTER TABLE merchants_old RENAME TO merchants; COMMIT; PRAGMA foreign_keys = ON`);
const payoutNow = Date.now();
const payoutOwner = Number(db.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599310002','Payout owner','x','customer','active',?)").run(payoutNow).lastInsertRowid);
const payoutShop = Number(db.prepare(`INSERT INTO merchants (
  owner_user_id, name, category, kind, cover, city, lat, lng, phone, status, paused_new,
  min_order_agorot, delivery_fee_agorot, service_fee_agorot, commission_bps, prep_minutes,
  licence_no, licence_expires_at, rejected_at, reject_reason, auto_publish,
  payout_channel, payout_frequency, payout_min_agorot, payout_account_ref, payout_terms_verified_at, payout_terms_version,
  created_at, updated_at
) VALUES (?, 'Payout bakery', 'bakery', 'bakery', 'a.jpg', 'tulkarm', 32.31, 35.03, '0599310002', 'active', 0,
  3000, 1000, 200, 1000, 20, 'SYN-PAY', ?, 1234, 'Prior note', 0,
  'bank_transfer', 'biweekly', 2500, 'IBAN-PRESERVED-42', 5678, 3, ?, ?)`).run(payoutOwner, payoutNow + 1e10, payoutNow, payoutNow).lastInsertRowid);
db.prepare("INSERT INTO merchant_items (merchant_id, section, name_ar, name_en, price_agorot, updated_at) VALUES (?, 'خبز', 'كعك', 'Kaak', 500, ?)").run(payoutShop, payoutNow);
assert.ok(!merchantsSql(db).includes("'restaurant'"), 'pre-restaurant payout table starts without restaurant check');
db.close();

api = await startApiProcess({ DB_PATH: payoutPath });
await api.stop();
db = new DatabaseSync(payoutPath);
assert.ok(merchantsSql(db).includes("'restaurant'"), 'rebuilt payout table allows restaurant');
assert.deepEqual({ ...db.prepare(`SELECT name, kind, cover, rejected_at, reject_reason, auto_publish,
  payout_channel, payout_frequency, payout_min_agorot, payout_account_ref, payout_terms_verified_at, payout_terms_version
  FROM merchants WHERE id = ?`).get(payoutShop) }, {
  name: 'Payout bakery',
  kind: 'bakery',
  cover: 'a.jpg',
  rejected_at: 1234,
  reject_reason: 'Prior note',
  auto_publish: 0,
  payout_channel: 'bank_transfer',
  payout_frequency: 'biweekly',
  payout_min_agorot: 2500,
  payout_account_ref: 'IBAN-PRESERVED-42',
  payout_terms_verified_at: 5678,
  payout_terms_version: 3,
});
assert.equal(db.prepare('SELECT COUNT(*) n FROM merchant_items WHERE merchant_id = ?').get(payoutShop).n, 1);
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name = 'merchants_next'").get().n, 0);
assert.throws(() => db.prepare("UPDATE merchants SET payout_channel = 'wire' WHERE id = ?").run(payoutShop), /CHECK/, 'payout_channel check constraint survives rebuild');
db.prepare("UPDATE merchants SET category = 'restaurant' WHERE id = ?").run(payoutShop);
db.close();
console.log('Restaurant migration: old merchants table rebuilt once with rows, ids, payout columns and references kept; second start is a no-op');
