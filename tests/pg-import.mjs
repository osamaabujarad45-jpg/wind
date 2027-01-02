import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { initializeSqliteModeSwitching } from '../server/db/account-profiles.ts';
import { snapshotSqlite, importSnapshot, reconcile, NON_LEGACY_TABLES } from '../server/migrate.ts';
import { Persistence } from '../server/db/persistence.ts';
import { Ledger } from '../server/domain/ledger.ts';
import { initializePostgres, MIGRATION_LOCK } from '../server/db/postgres-schema.ts';
import { connectionString, connect, freshPostgres, schemaName } from './pg-support.mjs';
import { startApiProcess } from './support/api-process.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-wp03-import-'));
const walPath=join(dir,'wal-source.sqlite');
const wal=new DatabaseSync(walPath);initializeSqlite(wal);
wal.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599000001','Committed','synthetic','customer','active',1)").run();
wal.exec('BEGIN IMMEDIATE');
wal.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599000002','Uncommitted','synthetic','customer','active',2)").run();
const online=await snapshotSqlite(walPath,join(dir,'online.sqlite'));
assert.equal(online.rows.users.length,1,'WAL snapshot excludes an uncommitted concurrent writer');
wal.exec('COMMIT');wal.close();
const frozen=await snapshotSqlite(walPath,join(dir,'frozen.sqlite'),true);
assert.equal(frozen.rows.users.length,2,'write-freeze snapshot includes the completed WAL commit');
const source = join(dir, 'legacy.sqlite');
execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','--disable-warning=ExperimentalWarning','tests/pg-contracts.mjs'],
  { cwd: resolve(import.meta.dirname, '..'), env: { ...process.env, WP03_SNAPSHOT_FILE: source }, stdio:'pipe', timeout:30_000 });
const sqlite = new DatabaseSync(source);
sqlite.exec('PRAGMA foreign_keys=ON');
const user = sqlite.prepare("SELECT id FROM users WHERE role='customer' ORDER BY id LIMIT 1").get().id;
const admin = sqlite.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get().id;
const driver = sqlite.prepare("SELECT id FROM users WHERE role='driver' ORDER BY id LIMIT 1").get().id;
const order = sqlite.prepare('SELECT id FROM orders ORDER BY id LIMIT 1').get().id;
const now = Date.now();
const payout = Number(sqlite.prepare(`INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at,request_id,source)
  VALUES(?,'adjustment',100,'Office payout on source','confirmed',?,?,'00000000-0000-4000-8000-000000000002','payout')`).run(driver,admin,now).lastInsertRowid);
const legacyNote = Number(sqlite.prepare(`INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at)
  VALUES(?,'adjustment',125,'DRV-17 manual correction','confirmed',?,?)`).run(driver,admin,now).lastInsertRowid);
const trip = sqlite.prepare("SELECT id, order_id, amount_cents FROM cash_entries WHERE source = 'trip_pay' ORDER BY id LIMIT 1").get();
const token = randomBytes(32).toString('hex');
const sessionHash = createHash('sha256').update(token).digest('hex');
sqlite.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)').run(sessionHash, driver, now);
// A driver's closed app hears jobs only through this row; a cutover must not silence it. Keys out of order: JSONB reorders them.
const pushHash = createHash('sha256').update('synthetic-expo').digest('hex');
sqlite.prepare("INSERT INTO native_push_tokens(token_hash,user_id,auth_session_hash,device_hash,platform,expo_push_token,lang,prefs_json,created_at,updated_at,disabled_at) VALUES(?,?,?,?,'android','ExpoPushToken[synthetic-import]','en',?,?,?,?)")
  .run(pushHash, driver, sessionHash, createHash('sha256').update('synthetic-device').digest('hex'), '{"zeta":true,"alpha":false,"quietHours":{"startMinute":1320,"endMinute":360,"utcOffsetMinutes":120}}', now, now, now);
sqlite.prepare('UPDATE native_push_tokens SET channel_set = 1 WHERE token_hash = ?').run(pushHash); // NTF-01 (08a): a 1.1.17 phone
// Replay entries must survive a cutover too; otherwise an already exchanged ID token could be reused.
sqlite.prepare('INSERT INTO entra_replay(token_hash,expires_at) VALUES(?,?)').run(createHash('sha256').update('synthetic-entra-replay').digest('hex'), now + 300_000);
// Synthetic Arabic, timezone and REAL rounding data. Existing installed tariff/settings stay unchanged.
sqlite.prepare("UPDATE users SET name=?,status='active',approved_at=? WHERE id=?").run('سائق تجريبي — القدس', now, driver);
sqlite.prepare("UPDATE users SET captain_state='active' WHERE id=?").run(driver);
sqlite.prepare(`INSERT INTO captain_profiles(user_id,state,vehicle,plate,approved_at,legacy_role,legacy_status)
  SELECT id,'approved',vehicle,plate,approved_at,role,status FROM users WHERE id=?`).run(driver);
sqlite.prepare("UPDATE sessions SET active_mode='captain',mode_revision=1 WHERE token_hash=?").run(sessionHash);
sqlite.prepare("INSERT INTO subscriptions(user_id,plan,status,price,activated_at,ends_at,created_at) VALUES(?,'pro','active',10,?,?,?)").run(driver, now, Date.parse('2026-10-30T23:30:00+02:00'), now);
sqlite.prepare("INSERT INTO email_codes(user_id,purpose,code_hash,sent_at,expires_at) VALUES(?,'support',?,?,?)").run(user,'synthetic-hash',now,now+300000);
const provenAddress = 'recovery-import@example.test';
sqlite.prepare('UPDATE users SET email=?,email_verified_at=? WHERE id=?').run(provenAddress,now,user);
sqlite.prepare("INSERT INTO recovery_email_proofs(user_id,email,verified_at,method) VALUES(?,?,?,'cloudflare-code')").run(user,provenAddress,now);
sqlite.prepare("INSERT INTO driver_locations(driver_id,lat,lng,updated_at) VALUES(?,31.9038,35.2034,?) ON CONFLICT(driver_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,updated_at=excluded.updated_at").run(driver,now);
sqlite.prepare("INSERT INTO checkpoints(name,cities,created_by,created_at,lat,lng) VALUES('حاجز تجريبي','[\"ramallah\"]',?,?,31.9,35.2)").run(admin,now);
const checkpoint=sqlite.prepare('SELECT max(id) id FROM checkpoints').get().id;
sqlite.prepare("INSERT INTO checkpoint_reports(checkpoint_id,reporter_id,status,note,created_at) VALUES(?,?,'slow','تجربة',?)").run(checkpoint,driver,now);
const checkpointReport = sqlite.prepare('SELECT max(id) id FROM checkpoint_reports').get().id;
sqlite.prepare('INSERT INTO checkpoint_confirmations(report_id,user_id,still,created_at) VALUES(?,?,1,?)').run(checkpointReport, user, now);
sqlite.prepare("INSERT INTO saved_places(user_id,label,city,note,lat,lng,created_at) VALUES(?,'other','ramallah','العنوان التجريبي',31.9,35.2,?)").run(user,now);
sqlite.prepare('INSERT INTO hidden_recipients(user_id,phone,hidden_at) VALUES(?,?,?)').run(user,'0599720101',now);
sqlite.prepare("INSERT INTO promo_codes(code,amount,max_uses,expires_at,created_by,created_at) VALUES('WP03X',1,10,?,?,?)").run(now+86400000,admin,now);
const promo=sqlite.prepare("SELECT id FROM promo_codes WHERE code='WP03X'").get().id;
sqlite.prepare('INSERT INTO promo_owners(promo_id,user_id) VALUES(?,?)').run(promo,user);
sqlite.prepare('INSERT INTO promo_redemptions(promo_id,customer_id,order_id,created_at) VALUES(?,?,?,?)').run(promo,user,order,now);
const secondOrder=sqlite.prepare('SELECT id FROM orders WHERE id<>? ORDER BY id LIMIT 1').get(order).id;
sqlite.prepare('INSERT INTO promo_redemptions(promo_id,customer_id,order_id,created_at) VALUES(?,?,?,?)').run(promo,user,secondOrder,now);
sqlite.prepare("INSERT INTO order_messages(order_id,sender_id,driver_id,sender_role,body,created_at) VALUES(?,?,?,'customer','رسالة تجريبية محفوظة',?)").run(order,user,driver,now);
// Support inbox (migration 42): a conversation and both sides of it.
sqlite.prepare("INSERT INTO support_threads(user_id,order_id,status,tags,last_from,created_at,updated_at) VALUES(?,?,'open','eta','staff',?,?)").run(user,order,now,now);
const supportThread=sqlite.prepare('SELECT max(id) id FROM support_threads').get().id;
sqlite.prepare("INSERT INTO support_messages(thread_id,sender_id,from_staff,body,created_at,request_id) VALUES(?,?,0,'الطرد تأخر',?,'00000000-0000-4000-8000-000000000042')").run(supportThread,user,now);
sqlite.prepare("INSERT INTO support_messages(thread_id,sender_id,from_staff,body,created_at) VALUES(?,?,1,'نتابع مع السائق',?)").run(supportThread,admin,now);
// Public place suggestions (migration 47): an approved place and its audit trail, imported after users and in FK order.
sqlite.prepare(`INSERT INTO place_suggestions(author_id,name_ar,name_en,city,note,dedupe_key,lat,lng,phone,website,hours,consent_at,consent_version,status,reviewed_by,review_reason,reviewed_at,approved_at,created_at,updated_at)
  VALUES(?,'مخبز الأمل','Al-Amal Bakery','tulkarm','','tulkarm|مخبز الامل|32.3114|35.0296',32.3114,35.0296,'09 267 1234','https://amal-bakery.ps','06:00-22:00',?,'public-place-v1','approved',?,'',?,?,?,?)`).run(user,now,admin,now,now,now,now);
const placeSuggestion=sqlite.prepare('SELECT max(id) id FROM place_suggestions').get().id;
sqlite.prepare("INSERT INTO place_suggestion_audit(suggestion_id,actor_id,action,reason,created_at) VALUES(?,?,'submitted','',?)").run(placeSuggestion,user,now);
sqlite.prepare("INSERT INTO place_suggestion_audit(suggestion_id,actor_id,action,reason,created_at) VALUES(?,?,'approve','',?)").run(placeSuggestion,admin,now);
// Runtime place withdrawals (migration 52): an active withdrawal and its audit entry cross SQLite -> PG intact.
sqlite.prepare(`INSERT INTO place_withdrawals(target_key,folded_name,lat,lng,scope,status,reason,created_by,restored_by,created_at,restored_at,updated_at)
  VALUES('osm:n100001','مخبز الامل',32.3114,35.0296,'phone','active','Operator reported stale phone',?,NULL,?,NULL,?)`).run(admin,now,now);
const placeWithdrawal=sqlite.prepare('SELECT max(id) id FROM place_withdrawals').get().id;
sqlite.prepare("INSERT INTO place_withdrawal_audit(withdrawal_id,actor_id,action,reason,created_at) VALUES(?,?,'withdraw','Operator reported stale phone',?)").run(placeWithdrawal,admin,now);
// Shop delivery (migration 33): one row in every shop table, so a cutover is shown to carry shops, baskets and their money.
sqlite.prepare("INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at) VALUES(?,'مخبز تجريبي','bakery','tulkarm',32.312,35.029,'0599000003','active',0,2000,1000,200,1000,20,'TK-1',?,?,?)").run(user,now+86400000,now,now);
const merchant=sqlite.prepare('SELECT max(id) id FROM merchants').get().id;
// W1B-1 additive state must survive a cutover, including a soft-deleted item
// and a shop that was explicitly paused before the migration.
sqlite.prepare("UPDATE merchants SET rejected_at=?, reject_reason='legacy review', auto_publish=0 WHERE id=?").run(now, merchant);
sqlite.prepare("INSERT INTO shop_towns(city,enabled,updated_by,updated_at) VALUES('tulkarm',1,?,?)").run(admin, now);
sqlite.prepare('INSERT INTO merchant_hours(merchant_id,weekday,open_min,close_min) VALUES(?,1,420,1320)').run(merchant);
const sampleVariantsJson = JSON.stringify([{ id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, minSelect: 1, maxSelect: 1, options: [{ id: 'regular', nameAr: 'عادي', nameEn: 'Regular', deltaAgorot: 0, available: true }] }]);
sqlite.prepare("INSERT INTO merchant_items(merchant_id,section,name_ar,name_en,price_agorot,by_weight,available,sort,updated_at,variant_groups) VALUES(?,'مخبوزات','خبز','Bread',500,0,1,0,?,?)").run(merchant,now,sampleVariantsJson);
const item=sqlite.prepare('SELECT max(id) id FROM merchant_items').get().id;
sqlite.prepare('UPDATE merchant_items SET deleted_at=?, unavailable_until=? WHERE id=?').run(now - 1000, now + 3600000, item);
const photoHash = 'a'.repeat(64), photo = photoHash + '.jpg';
sqlite.prepare("UPDATE merchants SET kind='bakery',cover=? WHERE id=?").run(photo, merchant);
sqlite.prepare("UPDATE merchant_items SET photo=?, description_ar='خبز طازج يومياً', description_en='Fresh daily bread' WHERE id=?").run(photo, item);
sqlite.prepare("INSERT INTO merchant_media VALUES(?,?,'jpg',1234,?)").run(merchant, photoHash, now);
const batchReply = JSON.stringify({ digest: 'synthetic', response: { items: [{ id: item, photo: '/media/' + photo }] } });
sqlite.prepare("INSERT INTO merchant_item_batches VALUES(?,'batch-1',?,?)").run(merchant, batchReply, now);
async function assertMediaImported(database) {
  assert.deepEqual(await database.one('SELECT kind, cover FROM merchants WHERE id=?', merchant), { kind: 'bakery', cover: photo });
  assert.deepEqual(await database.one('SELECT photo, description_ar, description_en FROM merchant_items WHERE id=?', item), { photo, description_ar: 'خبز طازج يومياً', description_en: 'Fresh daily bread' });
  assert.deepEqual(await database.one('SELECT * FROM merchant_media WHERE merchant_id=?', merchant),
    { merchant_id: merchant, sha256: photoHash, extension: 'jpg', byte_length: 1234, created_at: now });
  assert.deepEqual(await database.one('SELECT * FROM merchant_item_batches WHERE merchant_id=?', merchant),
    { merchant_id: merchant, request_id: 'batch-1', result: batchReply, created_at: now });
}
sqlite.prepare("INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,accept_extended,goods_estimate_agorot,goods_cap_agorot,goods_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code,pickup_failures,paused_ms,packing) VALUES(?,?,'ready',?,0,1500,1650,1500,1000,200,0.1,'4821',0,0,'[{\"no\":1,\"sealed\":true,\"lineIds\":[]}]')").run(order,merchant,now);
sqlite.prepare("UPDATE shop_orders SET cancel_requested_at=?, cancel_request_reason='legacy cancellation review' WHERE order_id=?").run(now, order);
sqlite.prepare("INSERT INTO shop_lines(order_id,item_id,name_ar,name_en,policy,by_weight,qty_milli,unit_agorot,estimate_agorot,removed) VALUES(?,?,'خبز','Bread','ask_first',0,3000,500,1500,0)").run(order,item);
const line=sqlite.prepare('SELECT max(id) id FROM shop_lines').get().id;
sqlite.prepare("INSERT INTO shop_snapshots(order_id,reason,goods_agorot,body,created_at) VALUES(?,'placement',1500,'{\"lines\":[]}',?)").run(order,now);
sqlite.prepare("INSERT INTO shop_changes(order_id,line_id,kind,payload,status,expires_at,extended,created_at,decided_at) VALUES(?,?,'substitution','{}','declined',?,0,?,?)").run(order,line,now,now,now);
sqlite.prepare("INSERT INTO shop_handover_checks(order_id,actor_id,result,exception,note,created_at) VALUES(?,?,'ok',NULL,'',?)").run(order,driver,now);
sqlite.prepare("INSERT INTO shop_seals(order_id,package_no,intact,attempt,actor_id,created_at) VALUES(?,1,1,'deliver',?,?)").run(order,driver,now);
sqlite.prepare("INSERT INTO shop_faults(order_id,result,actor_id,note,created_at) VALUES(?,'none',?,'تجربة',?)").run(order,admin,now);
sqlite.prepare("INSERT INTO shop_ledger(book,merchant_id,driver_id,order_id,kind,amount_agorot,note,reference,actor_id,business_ref,created_at) VALUES('merchant',?,NULL,?,'goods',1500,'Goods',NULL,?,'shop-goods-import',?)").run(merchant,order,admin,now);
// Wave 4 tables (migration 64): place_code_shares, merchant_kds_state, and user_pair_blocks cross SQLite -> PG intact.
sqlite.prepare(`INSERT INTO place_code_shares(token_hash,owner_user_id,place_code,city_id,lat,lng,entrance_role,label,expires_at,created_at)
  VALUES(?,?, 'WD-RAM-507S-39WK', 'ramallah', 31.9038, 35.2034, 'gate', 'Main gate', ?, ?)`).run(createHash('sha256').update('synthetic-place-share').digest('hex'), user, now + 86400000, now);
sqlite.prepare(`INSERT INTO merchant_kds_state(merchant_id,busy_extra_minutes,busy_until,holiday_dates,updated_at)
  VALUES(?,15,?,'["2027-03-20"]',?)`).run(merchant, now + 1800000, now);
sqlite.prepare(`INSERT INTO user_pair_blocks(blocker_id,blocked_id,order_id,created_at)
  VALUES(?,?,?,?)`).run(user, driver, order, now);
sqlite.prepare('INSERT OR IGNORE INTO referral_codes(user_id,code) VALUES(?,?)').run(user,'WTEST3');
sqlite.prepare('INSERT OR IGNORE INTO referrals(referee_id,referrer_id,order_id,reward_promo_id,created_at) VALUES(?,?,?,?,?)').run(driver,user,order,promo,now);
sqlite.prepare("INSERT INTO push_keys(id,private_jwk) VALUES(1,'{\"synthetic\":true}') ON CONFLICT(id) DO NOTHING").run();
sqlite.prepare("INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash) VALUES('https://push.invalid/wp03',?,'synthetic','synthetic',?,?)").run(driver,now,sessionHash);
sqlite.prepare('INSERT OR IGNORE INTO order_offers(order_id,driver_id,price,created_at) VALUES(?,?,20,?)').run(order,driver,now);
// Ensure a non-cent REAL exception is retained/reported rather than silently overwritten.
sqlite.prepare('UPDATE orders SET price=20.005,commission=1.005 WHERE id=?').run(order);
const nullableCommission=sqlite.prepare("SELECT id FROM orders WHERE status IN ('completed','returned') AND id<>? ORDER BY id LIMIT 1").get(order).id;
sqlite.prepare('UPDATE orders SET commission=NULL,discount=1 WHERE id=?').run(nullableCommission);
// A12: parcel priority and its terminal cutoff refusal must cross the cutover with the order record they describe.
const priorityOrder = sqlite.prepare("SELECT id FROM orders WHERE service='parcel' ORDER BY id LIMIT 1").get().id;
sqlite.prepare("UPDATE orders SET priority='same_day' WHERE id=?").run(priorityOrder);
sqlite.prepare("INSERT INTO order_command_rejections(user_id,request_id,payload_hash,error,created_at) VALUES(?,'00000000-0000-4000-8000-000000000001','synthetic-rejection','priority_cutoff',?)").run(user, now);
sqlite.prepare("INSERT INTO shop_money_refusals VALUES(?,'payout',?,'00000000-0000-4000-8000-000000000002','synthetic-digest','insufficient_balance',?)").run(user, merchant, now);
sqlite.close();
const snapshot = await snapshotSqlite(source,join(dir,'snapshot.sqlite'),true);
const {schema,database}=await freshPostgres('import');
let restored, sqliteApi, pgApi, restoredApi;
try {
  // A pre-A12 SQLite v3 snapshot has no priority column and no rejection table: it imports, and every order reads as standard.
  const legacySnapshot=structuredClone(snapshot);
  legacySnapshot.tables=legacySnapshot.tables.filter(table=>!['order_command_rejections','place_code_shares','merchant_kds_state','user_pair_blocks','merchant_media','merchant_item_batches','checkpoint_confirmations','shop_towns','shop_money_refusals'].includes(table.name));
  delete legacySnapshot.rows.shop_money_refusals;
  delete legacySnapshot.rows.order_command_rejections;
  delete legacySnapshot.rows.place_code_shares;
  delete legacySnapshot.rows.merchant_kds_state;
  delete legacySnapshot.rows.user_pair_blocks;
  delete legacySnapshot.rows.merchant_media;
  delete legacySnapshot.rows.merchant_item_batches;
  delete legacySnapshot.rows.checkpoint_confirmations;
  delete legacySnapshot.rows.shop_towns;
  const legacyShops = legacySnapshot.tables.find(table => table.name === 'merchants');
  legacyShops.columns = legacyShops.columns.filter(column => !['kind', 'cover', 'rejected_at', 'reject_reason', 'auto_publish'].includes(column.name));
  for (const row of legacySnapshot.rows.merchants) { delete row.cover; delete row.kind; delete row.rejected_at; delete row.reject_reason; delete row.auto_publish; }
  const legacyItems=legacySnapshot.tables.find(table=>table.name==='merchant_items');
  legacyItems.columns=legacyItems.columns.filter(column=>!['variant_groups', 'photo', 'description_ar', 'description_en', 'deleted_at', 'unavailable_until'].includes(column.name));
  for(const row of legacySnapshot.rows.merchant_items) { delete row.variant_groups; delete row.photo; delete row.description_ar; delete row.description_en; delete row.deleted_at; delete row.unavailable_until; }
  const legacyOrders=legacySnapshot.tables.find(table=>table.name==='orders');
  legacyOrders.columns=legacyOrders.columns.filter(column=>column.name!=='priority');
  for(const row of legacySnapshot.rows.orders) delete row.priority;
  const legacyShopOrders = legacySnapshot.tables.find(table=>table.name==='shop_orders');
  legacyShopOrders.columns=legacyShopOrders.columns.filter(column=>!['cancel_requested_at', 'cancel_request_reason'].includes(column.name));
  for(const row of legacySnapshot.rows.shop_orders) { delete row.cancel_requested_at; delete row.cancel_request_reason; }
  const legacyReports=legacySnapshot.tables.find(table=>table.name==='checkpoint_reports');
  legacyReports.columns=legacyReports.columns.filter(column=>!['level','direction','source','reporter_role','weight_bp'].includes(column.name));
  for(const row of legacySnapshot.rows.checkpoint_reports) {
    delete row.level; delete row.direction; delete row.source; delete row.reporter_role; delete row.weight_bp;
  }
  // A snapshot from before 08a: its native_push_tokens table has no channel_set column at all.
  const legacyPush=legacySnapshot.tables.find(table=>table.name==='native_push_tokens');
  legacyPush.columns=legacyPush.columns.filter(column=>column.name!=='channel_set');
  for(const row of legacySnapshot.rows.native_push_tokens ?? []) delete row.channel_set;
  const legacy=await freshPostgres('legacy');
  try{
    const legacyReport=await importSnapshot(legacySnapshot,legacy.database,legacy.schema,join(dir,'legacy-report.json'));
    assert.equal(legacyReport.ok,true,JSON.stringify(legacyReport.errors));
    assert.equal((await legacy.database.one("SELECT count(*) AS n FROM orders WHERE priority<>'standard'")).n,0,'pre-priority snapshots default every order to standard');
    assert.equal((await legacy.database.one('SELECT channel_set FROM native_push_tokens WHERE token_hash=?',pushHash)).channel_set,null,'a token from before 08a imports as an older build');
    assert.equal(legacyReport.reconciliation.mismatches.length,0,'a snapshot without channel_set reconciles');
    assert.deepEqual(await legacy.database.one('SELECT kind, cover FROM merchants WHERE id=?', merchant), { kind: null, cover: null });
    assert.deepEqual(await legacy.database.one('SELECT photo, description_ar, description_en FROM merchant_items WHERE id=?', item), { photo: null, description_ar: null, description_en: null });
    assert.deepEqual(await legacy.database.one('SELECT deleted_at, unavailable_until FROM merchant_items WHERE id=?', item), { deleted_at: null, unavailable_until: null });
    assert.deepEqual(await legacy.database.one('SELECT rejected_at, reject_reason, auto_publish FROM merchants WHERE id=?', merchant), { rejected_at: null, reject_reason: null, auto_publish: 0 });
    assert.deepEqual(await legacy.database.one('SELECT cancel_requested_at, cancel_request_reason FROM shop_orders WHERE order_id=?', order), { cancel_requested_at: null, cancel_request_reason: null });
    assert.equal(await legacy.database.one('SELECT 1 FROM shop_towns'), undefined);
    assert.equal(await legacy.database.one('SELECT 1 FROM merchant_media'), undefined);
    assert.equal(await legacy.database.one('SELECT 1 FROM merchant_item_batches'), undefined);
    assert.deepEqual(await legacy.database.one('SELECT level, direction, source, reporter_role, weight_bp FROM checkpoint_reports WHERE id=?', checkpointReport), { level: '', direction: 'both', source: 'app', reporter_role: 'driver', weight_bp: 10000 });
    assert.equal(await legacy.database.one('SELECT 1 FROM checkpoint_confirmations'), undefined);
  } finally { await legacy.database.close(); }
  const report=await importSnapshot(snapshot,database,schema,join(dir,'report.json'));
  assert.equal(report.ok,true,JSON.stringify(report.errors));
  assert.ok(report.rounding.some(r=>r.column==='price'));
  assert.equal(report.reconciliation.mismatches.length,0);
  await database.scope(async () => {
    await database.exec('BEGIN');
    try {
      await database.run('UPDATE orders SET updated_at=updated_at WHERE id=?', order);
      assert.equal((await reconcile(snapshot,database)).mismatches.length,0,'trigger-derived order revisions do not mask content parity');
      await database.run("UPDATE users SET name='Changed imported name' WHERE id=?", user);
      const changed=await reconcile(snapshot,database);
      assert.equal(changed.mismatches.length,1);
      assert.equal(changed.mismatches[0].table,'users','other content still fails reconciliation');
    } finally { await database.exec('ROLLBACK'); }
  });
  const finance = { id: admin, role: 'admin', status: 'active' };
  const fail = (_status, message) => { throw new Error(message); };
  const ledger = new Ledger(database, fail);
  assert.ok((await ledger.importLegacy(finance)).journals > 0);
  const postings = (db, entryId) => db.all(`SELECT a.kind, e.debit_minor, e.credit_minor FROM ledger_journals j
    JOIN ledger_entries e ON e.journal_id=j.id JOIN ledger_accounts a ON a.id=e.account_id
    WHERE j.cash_entry_id=? ORDER BY e.debit_minor DESC`, entryId);
  assert.deepEqual(await postings(database, trip.id), [
    { kind: 'operating_expense', debit_minor: -trip.amount_cents, credit_minor: 0 },
    { kind: 'driver_receivable', debit_minor: 0, credit_minor: -trip.amount_cents },
  ]);
  assert.deepEqual(await postings(database, payout), [
    { kind: 'driver_receivable', debit_minor: 100, credit_minor: 0 },
    { kind: 'provider_clearing', debit_minor: 0, credit_minor: 100 },
  ]);
  assert.deepEqual(await postings(database, legacyNote), [
    { kind: 'driver_receivable', debit_minor: 125, credit_minor: 0 },
    { kind: 'platform_revenue', debit_minor: 0, credit_minor: 125 },
  ]);
  assert.equal(await database.one('SELECT id FROM ledger_journals WHERE business_ref=?', `order:${trip.order_id}:discount`), undefined);
  assert.equal((await database.one('SELECT priority FROM orders WHERE id=?',priorityOrder)).priority,'same_day','current snapshot retains parcel priority');
  assert.equal((await database.one("SELECT error FROM order_command_rejections WHERE request_id='00000000-0000-4000-8000-000000000001'")).error,'priority_cutoff','terminal refusal survives import');
  assert.equal((await database.one("SELECT error FROM shop_money_refusals WHERE request_id='00000000-0000-4000-8000-000000000002'")).error,'insufficient_balance','shop refusal survives import');
  await assertMediaImported(database);
  assert.deepEqual(await database.one('SELECT deleted_at, unavailable_until FROM merchant_items WHERE id=?', item), { deleted_at: now - 1000, unavailable_until: now + 3600000 });
  assert.deepEqual(await database.one('SELECT rejected_at, reject_reason, auto_publish FROM merchants WHERE id=?', merchant), { rejected_at: now, reject_reason: 'legacy review', auto_publish: 0 });
  assert.deepEqual(await database.one('SELECT cancel_requested_at, cancel_request_reason FROM shop_orders WHERE order_id=?', order), { cancel_requested_at: now, cancel_request_reason: 'legacy cancellation review' });
  assert.deepEqual(await database.one('SELECT city, enabled, updated_by, updated_at FROM shop_towns WHERE city=?', 'tulkarm'), { city: 'tulkarm', enabled: 1, updated_by: admin, updated_at: now });
  assert.ok(report.reconciliation.tables.every(t=>t.sourceRows>0),'every legacy table has nonempty import evidence');
  assert.deepEqual(await database.one('SELECT state,approved_at FROM captain_profiles WHERE user_id=?', driver),
    { state: 'approved', approved_at: now });
  assert.deepEqual(await database.one('SELECT active_mode,mode_revision FROM sessions WHERE token_hash=?', sessionHash),
    { active_mode: 'captain', mode_revision: 1 });
  const recovery = await database.one('SELECT email,verified_at,method FROM recovery_email_proofs WHERE user_id=?',user);
  assert.deepEqual([recovery.email,recovery.verified_at,recovery.method],[provenAddress,now,'cloudflare-code'],'the mailbox proof survives the database import');
  assert.deepEqual(await database.one('SELECT name_en,status,website FROM place_suggestions WHERE id=?',placeSuggestion),
    { name_en: 'Al-Amal Bakery', status: 'approved', website: 'https://amal-bakery.ps' }, 'an approved public place survives the import');
  assert.deepEqual((await database.all('SELECT action FROM place_suggestion_audit WHERE suggestion_id=? ORDER BY id',placeSuggestion)).map(r=>r.action),['submitted','approve']);
  assert.deepEqual(await database.one('SELECT target_key,scope,status FROM place_withdrawals WHERE id=?',placeWithdrawal),
    { target_key: 'osm:n100001', scope: 'phone', status: 'active' }, 'runtime place withdrawal survives the import');
  assert.deepEqual((await database.all('SELECT action FROM place_withdrawal_audit WHERE withdrawal_id=? ORDER BY id',placeWithdrawal)).map(r=>r.action),['withdraw']);
  assert.deepEqual(await database.all('SELECT phone,hidden_at FROM hidden_recipients WHERE user_id=?',user), [{ phone: '0599720101', hidden_at: now }],
    "a sender's removed recipient stays removed after the import (SHIP-02)");
  assert.equal((await database.one('SELECT place_code, entrance_role FROM place_code_shares WHERE owner_user_id=?', user)).place_code, 'WD-RAM-507S-39WK');
  assert.deepEqual(await database.one('SELECT report_id, user_id, still, created_at FROM checkpoint_confirmations WHERE report_id=?', checkpointReport), { report_id: checkpointReport, user_id: user, still: 1, created_at: now });
  assert.equal((await database.one('SELECT busy_extra_minutes FROM merchant_kds_state WHERE merchant_id=?', merchant)).busy_extra_minutes, 15);
  assert.equal((await database.one('SELECT order_id FROM user_pair_blocks WHERE blocker_id=? AND blocked_id=?', user, driver)).order_id, order);
  assert.equal((await database.one('SELECT variant_groups FROM merchant_items WHERE id=?', item)).variant_groups, sampleVariantsJson);
  const redemptions=report.reconciliation.tables.find(t=>t.table==='promo_redemptions');
  assert.deepEqual(redemptions.keyColumns,['order_id'],'PK-less table uses its non-null unique natural key');
  assert.equal(redemptions.sourceRows,2);assert.equal(redemptions.targetRows,2);
  assert.ok(report.reconciliation.openCustodyCount>0,'open custody is rehearsed');
  const pushRow=await database.one('SELECT * FROM native_push_tokens WHERE token_hash=?',pushHash);
  assert.deepEqual(await database.one("SELECT user_id,auth_session_hash FROM push_subscriptions WHERE endpoint='https://push.invalid/wp03'"),
    { user_id: driver, auth_session_hash: sessionHash }, 'a browser stays bound to its sign-in');
  assert.deepEqual([pushRow.user_id,pushRow.auth_session_hash,pushRow.lang,pushRow.prefs_json,pushRow.disabled_at],[driver,sessionHash,'en',{alpha:false,zeta:true,quietHours:{startMinute:1320,endMinute:360,utcOffsetMinutes:120}},now],'the token, its session and its preferences move exactly');
  assert.equal(pushRow.channel_set,1,'the channel set moves with the token (08a)');
  const pushReport=report.reconciliation.tables.find(t=>t.table==='native_push_tokens');
  assert.deepEqual([pushReport.sourceRows,pushReport.targetRows],[1,1]);
  assert.ok(!JSON.stringify(report).includes('ExpoPushToken'),'import reports carry no push credential');
  await database.run("UPDATE native_push_tokens SET prefs_json='{\"zeta\":false}'::jsonb WHERE token_hash=?",pushHash);
  assert.ok((await reconcile(snapshot,database)).mismatches.some(m=>m.table==='native_push_tokens'),'a changed preference fails reconciliation');
  await database.run("UPDATE native_push_tokens SET prefs_json='{\"zeta\":true,\"alpha\":false,\"quietHours\":{\"startMinute\":1320,\"endMinute\":360,\"utcOffsetMinutes\":120}}'::jsonb WHERE token_hash=?",pushHash);
  // The live database runs with profile switching: its extra columns import, and a browser's alerts still end with its session.
  {
    const modePath=join(dir,'modes.sqlite'),modes=new DatabaseSync(modePath);
    initializeSqlite(modes);
    modes.prepare("INSERT INTO users(id,phone,name,password,role,status,vehicle,plate,created_at,approved_at) VALUES(1,'0599000011','Captain','synthetic','driver','active','car','QA-1',1,1)").run();
    modes.prepare("INSERT INTO users(id,phone,name,password,role,status,created_at) VALUES(2,'0599000012','Customer','synthetic','customer','active',1)").run();
    for(const [hash,id] of [['mode-captain',1],['mode-idle',2]]) modes.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)').run(hash,id,now);
    initializeSqliteModeSwitching(modes,true);
    modes.prepare("UPDATE sessions SET captain_online_at=?,last_activity_at=? WHERE token_hash='mode-captain'").run(now,now+1);
    modes.prepare("UPDATE sessions SET captain_offline_reason='launch' WHERE token_hash='mode-idle'").run();
    modes.prepare("INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash) VALUES('https://push.invalid/modes',1,'synthetic','synthetic',?,'mode-captain')").run(now);
    const applicationId=modes.prepare('SELECT application_id FROM captain_profiles WHERE user_id=1').get().application_id;
    assert.ok(applicationId);
    modes.close();
    const target=await freshPostgres('modes');
    try {
      const modeReport=await importSnapshot(await snapshotSqlite(modePath,join(dir,'modes-snapshot.sqlite')),target.database,target.schema);
      assert.equal(modeReport.ok,true,JSON.stringify([modeReport.errors,modeReport.reconciliation?.mismatches]));
      assert.deepEqual(await target.database.all('SELECT token_hash,active_mode,captain_online_at,last_activity_at,captain_offline_reason FROM sessions ORDER BY token_hash'),[
        {token_hash:'mode-captain',active_mode:'captain',captain_online_at:now,last_activity_at:now+1,captain_offline_reason:null},
        {token_hash:'mode-idle',active_mode:'personal',captain_online_at:null,last_activity_at:null,captain_offline_reason:'launch'}]);
      assert.equal((await target.database.one('SELECT application_id FROM captain_profiles WHERE user_id=1')).application_id,applicationId);
      await assert.rejects(target.database.run("UPDATE sessions SET captain_offline_reason='invented'"),e=>e.code==='23514');
      assert.equal((await target.database.one('SELECT auth_session_hash FROM push_subscriptions')).auth_session_hash,'mode-captain');
      await target.database.run("DELETE FROM sessions WHERE token_hash='mode-captain'");
      assert.equal(await target.database.one('SELECT 1 FROM push_subscriptions'),undefined,'the binding ends with its session');
    } finally { await target.database.close(); }
  }
  // A snapshot from before closed-app alerts existed still imports, with nothing to carry.
  const older=await freshPostgres('import_old');
  try {
    const oldReport=await importSnapshot({...snapshot,tables:snapshot.tables.filter(t=>t.name!=='native_push_tokens'),rows:{...snapshot.rows,native_push_tokens:undefined}},older.database,older.schema);
    assert.equal(oldReport.ok,true,JSON.stringify(oldReport.errors));
    assert.equal((await older.database.one('SELECT count(*) n FROM native_push_tokens')).n,0);
  } finally { await older.database.close(); }
  const geometry=await database.one('SELECT ST_X(point) longitude,ST_Y(point) latitude,ST_SRID(point) srid FROM driver_locations WHERE driver_id=?',driver);
  assert.deepEqual(geometry,{longitude:35.2034,latitude:31.9038,srid:4326});
  assert.ok((await database.all("SELECT indexdef FROM pg_indexes WHERE schemaname=? AND indexdef LIKE '%USING gist%'",schema)).length>=2);
  assert.equal((await database.one('SELECT capacity_state,usable_kg,usable_m3 FROM driver_run_resources WHERE driver_id=?',driver)).capacity_state,'unknown_legacy');
  for(const table of snapshot.tables.filter(t=>!NON_LEGACY_TABLES.has(t.name))) if(table.columns.some(c=>c.name==='id'&&c.pk)){
    // UUID (quotes) and singleton (road_restriction_policy) keys have no serial sequence to repair.
    if(!(await database.one("SELECT pg_get_serial_sequence(?, 'id') sequence",`${schema}.${table.name}`)).sequence) continue;
    const max=Math.max(0,...snapshot.rows[table.name].map(r=>r.id));
    const sequence=await database.one("SELECT nextval(pg_get_serial_sequence(?, 'id')) id",`${schema}.${table.name}`);
    assert.ok(sequence.id>max,`${table.name} identity sequence repaired`);
  }
  // Idempotent schema initialization under the actual same migration lock from independent pools.
  const second=connect(schema);
  const orderOf=[];let release,entered;
  const gate=new Promise(r=>release=r),start=new Promise(r=>entered=r);
  const first=database.migrate(MIGRATION_LOCK,async()=>{orderOf.push('first');entered();await gate;orderOf.push('end');});
  await start;
  const other=second.migrate(MIGRATION_LOCK,async()=>{orderOf.push('second');});
  await new Promise(r=>setTimeout(r,50));assert.deepEqual(orderOf,['first']);release();
  await Promise.all([first,other]);assert.deepEqual(orderOf,['first','end','second']);
  await initializePostgres(second,schema);await second.close();
  // Immutable cash: every forbidden mutation rolls back, including truncate and changes to audit identity.
  const entry=await database.one('SELECT id FROM cash_entries ORDER BY id LIMIT 1');
  for(const sql of ['DELETE FROM cash_entries','TRUNCATE cash_entries',`UPDATE cash_entries SET note='rewrite' WHERE id=${entry.id}`])
    await assert.rejects(database.run(sql),/append-only/);
  await assert.rejects(database.run("UPDATE orders SET price=9007199254740991 WHERE id=?",order),/unsafe legacy money/);
  await assert.rejects(database.one('SELECT 9007199254740992::bigint'),/safe-integer/);
  await assert.rejects(database.one('SELECT 9007199254740992::numeric'),/safe-number/);
  for(const amount of [0,1.005,2.005,20.005,90071992547409.9]){
    const row=await database.one('SELECT legacy_money_minor(?::float8) minor',amount);
    assert.equal(row.minor,Math.round(amount*100),'checked SQL rounding matches legacy JS at the safe-integer boundary');
  }
  // Actual pg_dump archive + pg_restore into a separate fresh database, not a table copy.
  const executable=name=>`${name}${process.platform==='win32'?'.exe':''}`;
  const bundled=resolve(import.meta.dirname,'../.expo/implementation/postgresql18/bin');
  const bin=process.env.WIND_TEST_PG_BIN??(existsSync(join(bundled,executable('pg_dump')))?bundled:execFileSync(executable('pg_config'),['--bindir'],{encoding:'utf8',windowsHide:true}).trim());
  const archive=join(dir,'import.dump');
  execFileSync(join(bin,executable('pg_dump')),['--dbname',connectionString,'--schema',schema,'--format=custom','--no-owner','--no-acl','--file',archive],{windowsHide:true,timeout:120_000});
  const freshDatabase=schemaName('restore');
  await database.run(`CREATE DATABASE ${freshDatabase}`);
  const restoreUrl=new URL(connectionString);restoreUrl.pathname=`/${freshDatabase}`;
  restored=new Persistence({connectionString:restoreUrl.href,pool:{options:`-c search_path=${schema},public`},statementTimeoutMs:30_000});
  await restored.run('CREATE EXTENSION postgis');
  execFileSync(join(bin,executable('pg_restore')),['--dbname',restoreUrl.href,'--exit-on-error','--no-owner','--no-acl',archive],{windowsHide:true,timeout:120_000,stdio:'pipe'});
  const afterRestore=await reconcile(snapshot,restored);
  assert.equal(afterRestore.ok,true,JSON.stringify(afterRestore.mismatches));
  assert.equal((await restored.one('SELECT priority FROM orders WHERE id=?',priorityOrder)).priority,'same_day','dump/restore retains parcel priority');
  await assertMediaImported(restored);
  assert.deepEqual(afterRestore.financial,report.reconciliation.financial);
  const restoredLedger = new Ledger(restored, fail);
  assert.equal((await restoredLedger.importLegacy(finance)).journals, 0);
  assert.equal(await restoredLedger.driverBalance(driver), await ledger.driverBalance(driver));
  for (const entryId of [trip.id, payout, legacyNote]) assert.deepEqual(await postings(restored, entryId), await postings(database, entryId));
  assert.equal(afterRestore.tables.find(t=>t.table==='promo_redemptions').targetRows,2,'restore retains distinct PK-less redemptions');
  writeFileSync(join(dir,'restore-report.json'),JSON.stringify({schema,database:freshDatabase,...afterRestore},null,2));
  await assert.rejects(restored.run('DELETE FROM cash_entries'),/append-only/);
  for(const table of snapshot.tables.filter(t=>!NON_LEGACY_TABLES.has(t.name)))if(table.columns.some(c=>c.name==='id'&&c.pk)){
    if(!(await restored.one("SELECT pg_get_serial_sequence(?, 'id') sequence",`${schema}.${table.name}`)).sequence) continue;
    assert.ok((await restored.one("SELECT nextval(pg_get_serial_sequence(?, 'id')) id",`${schema}.${table.name}`)).id>Math.max(0,...snapshot.rows[table.name].map(r=>r.id)));
  }
  const restoredGeometry=await restored.one('SELECT ST_AsEWKT(point) point FROM driver_locations WHERE driver_id=?',driver);
  assert.equal(restoredGeometry.point,'SRID=4326;POINT(35.2034 31.9038)');
  // Real role serialization on original SQLite, imported PG, and freshly restored PG.
  sqliteApi=await startApiProcess({DB_PATH:source});
  const env={DB_PATH:join(dir,'unused.sqlite'),WIND_DATABASE_URL:connectionString,WIND_POSTGRES_TEST_ONLY:'1',WIND_POSTGRES_TEST_SCHEMA:schema};
  pgApi=await startApiProcess(env);restoredApi=await startApiProcess({...env,WIND_DATABASE_URL:restoreUrl.href});
  const compareResponse=value=>{
    if(Array.isArray(value))return value.map(compareResponse);
    if(!value||typeof value!=='object')return value;
    const copy=Object.fromEntries(Object.entries(value).map(([key,item])=>[key,compareResponse(item)]));
    if(copy.driverLocation){
      const location=copy.driverLocation;
      assert.equal(typeof location.ageSeconds,'number');
      assert.ok(Math.abs(location.ageSeconds-Math.max(0,Math.round((Date.now()-location.updatedAt)/1000)))<=2,'live age agrees with server elapsed time');
      // Requests run at different real instants; validate this derived field before normalizing it.
      location.ageSeconds='<validated server elapsed seconds>';
    }
    return copy;
  };
  for(const path of ['/me','/orders','/driver/cash','/driver/earnings','/roads','/subscriptions']){
    const responses=[];
    for(const api of [sqliteApi,pgApi,restoredApi]){
      const response=await fetch(`${api.base}${path}`,{headers:{Authorization:`Bearer ${token}`}});
      assert.equal(response.status,path==='/subscriptions'?404:200,`${path}: ${await response.clone().text()}`);
      responses.push(compareResponse(await response.json()));
    }
    if (path === '/me') {
      // Declared freight scope is a PostgreSQL capability (migration 15); parity covers imported data, not backend features.
      assert.equal(responses[0].capabilities.declaredScope, undefined, 'legacy SQLite does not advertise the PG scope extension');
      for (const response of responses.slice(1)) {
        assert.equal(response.capabilities.declaredScope, true, 'imported PG schema advertises its verified additive scope support');
        delete response.capabilities.declaredScope;
      }
    }
    assert.deepEqual(responses[1],responses[0],`${path}: imported role serialization`);
    assert.deepEqual(responses[2],responses[0],`${path}: restored role serialization`);
  }
  // A corrupted legacy cross-mode state produces a complete error report and zero imported rows.
  const bad=structuredClone(snapshot);const template=bad.rows.orders.find(o=>o.driver_id===driver)??bad.rows.orders[0];
  bad.rows.orders.push({...template,id:999001,driver_id:driver,service:'ride',status:'assigned',commission:2,completed_at:null});
  bad.rows.orders.push({...template,id:999002,driver_id:driver,service:'parcel',status:'returning',commission:2,completed_at:null});
  const invalid=await freshPostgres('invalid');
  try{
    const rejected=await importSnapshot(bad,invalid.database,invalid.schema,join(dir,'invalid.json'));
    assert.equal(rejected.ok,false);assert.ok(rejected.errors.length>=2);
    assert.equal((await invalid.database.one('SELECT count(*) count FROM users')).count,0);
    assert.equal((await invalid.database.one('SELECT count(*) count FROM orders')).count,0);
  }finally{await invalid.database.close();}
  const malformed=structuredClone(snapshot);
  malformed.rows.users[0].email='Case@wp03.example';malformed.rows.users[1].email='CASE@wp03.example';
  malformed.rows.orders[0].status='invented';malformed.rows.orders[1].price=-1;
  const invalidRows=await freshPostgres('bad_rows');
  try{
    const rejected=await importSnapshot(malformed,invalidRows.database,invalidRows.schema,join(dir,'invalid-rows.json'));
    assert.equal(rejected.ok,false);assert.ok(rejected.errors.length>=3,JSON.stringify(rejected.errors));
    assert.ok(rejected.errors.some(e=>e.constraint==='users_email_unique'),'casefold collision is rejected, never rewritten');
    assert.equal((await invalidRows.database.one('SELECT count(*) count FROM users')).count,0);
  }finally{await invalidRows.database.close();}
  // A captain waiting at a pickup has a clock the import does not copy: the cutover is refused, never silently restarted.
  const waitingRide=structuredClone(snapshot),waitingOrder=waitingRide.rows.orders.find(o=>o.driver_id!=null);
  Object.assign(waitingOrder,{status:'at_pickup'});
  waitingRide.rows.ride_lifecycle=[{order_id:waitingOrder.id,driver_id:waitingOrder.driver_id,assignment_epoch:1,arrived_at:1,arrival_source:'gps',arrival_actor_id:waitingOrder.driver_id,grace_extended_at:null,created_at:1,updated_at:1}];
  const waitingDb=await freshPostgres('waiting_ride');
  try{
    const rejected=await importSnapshot(waitingRide,waitingDb.database,waitingDb.schema,join(dir,'waiting-ride.json'));
    assert.equal(rejected.ok,false);assert.ok(rejected.errors.some(e=>e.table==='ride_lifecycle'&&e.reason.includes('waiting at this pickup')),JSON.stringify(rejected.errors));
    assert.equal((await waitingDb.database.one('SELECT count(*) count FROM orders')).count,0);
  }finally{await waitingDb.database.close();}
  // An order booked against a SQLite quote (WIND_SQLITE_QUOTES) is refused up front: quotes are not imported yet.
  assert.ok(snapshot.rows.orders.every(o=>o.quote_id==null),'the base snapshot has no quote-bound orders');
  const quoteBound=structuredClone(snapshot);quoteBound.rows.orders[0].quote_id='00000000-0000-4000-8000-000000000001';
  const quoteBoundDb=await freshPostgres('quote_bound');
  try{
    const rejected=await importSnapshot(quoteBound,quoteBoundDb.database,quoteBoundDb.schema,join(dir,'quote-bound.json'));
    assert.equal(rejected.ok,false);
    assert.ok(rejected.errors.some(e=>e.column==='quote_id'&&e.reason.includes('quote-bound order')),JSON.stringify(rejected.errors));
    assert.equal((await quoteBoundDb.database.one('SELECT count(*) count FROM orders')).count,0);
  }finally{await quoteBoundDb.database.close();}
  const nonempty=await importSnapshot(snapshot,database,schema);
  assert.equal(nonempty.ok,false);assert.ok(nonempty.errors.some(e=>e.reason.includes('not empty')));
  // Generic fallback comparison remains a multiset when a future reviewed table has no total unique key.
  await database.run('CREATE TABLE keyless_rows(value TEXT)');
  await database.run("INSERT INTO keyless_rows(value) VALUES('same'),('same')");
  const keyless=structuredClone(snapshot);
  keyless.tables.push({name:'keyless_rows',columns:[{name:'value',type:'TEXT',pk:0,notnull:0}],keyColumns:[],foreignKeys:[]});
  keyless.rows.keyless_rows=[{value:'same'},{value:'same'}];
  assert.equal((await reconcile(keyless,database)).ok,true);
  await database.run('DELETE FROM keyless_rows WHERE ctid IN (SELECT ctid FROM keyless_rows LIMIT 1)');
  const multiplicity=await reconcile(keyless,database);
  assert.equal(multiplicity.ok,false);assert.ok(multiplicity.mismatches.some(m=>m.table==='keyless_rows'));
  console.log(JSON.stringify({suite:'pg-import',schema,restoredDatabase:freshDatabase,tables:report.reconciliation.tables.length,
    rows:report.reconciliation.tables.reduce((n,t)=>n+t.sourceRows,0),roundingExceptions:report.rounding.length,openCustody:report.reconciliation.openCustodyCount,
    snapshot: snapshot.path,report:join(dir,'report.json'),restore:'pg_dump/custom + pg_restore + exact reconciliation + HTTP parity',ok:true}));
}finally{await Promise.all([sqliteApi?.stop(),pgApi?.stop(),restoredApi?.stop()]);await restored?.close();await database.close();}
