import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { initializeSqliteAccountProfiles } from './account-profiles.ts';
import { merchantsTable, sqliteShopSchema } from './sqlite-shop.ts';
type Row = Record<string, any>;

const bookingRejectionsTable = `CREATE TABLE IF NOT EXISTS order_command_rejections (
  user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
  error TEXT NOT NULL CHECK (error IN ('priority_cutoff','invalid_city','outside_area')), created_at INTEGER NOT NULL, PRIMARY KEY(user_id, request_id));`;

/**
 * A quote is a price promise; SQLite keeps it with the PostgreSQL guard's rules (postgres-quote-privacy.sql and
 * postgres-parcel-priority.sql): fare, route, scope and expiry never change; only a deleted (blocked) customer's
 * personal fields may change, and only to the scrubbed value ('' or NULL); consumption happens once. DELETE is not
 * guarded, as on PostgreSQL, so the purge of expired unconsumed quotes still runs. Startup drops both triggers
 * before its migrations and re-creates them after (as PostgreSQL's CREATE OR REPLACE), so a corrected rule reaches
 * existing databases and a table rebuild never runs under them. Exported for tests
 * that rewrite a quote on purpose (drop, write, re-run this).
 */
export const sqliteQuoteGuard = `
CREATE TRIGGER quotes_immutable BEFORE UPDATE ON quotes FOR EACH ROW WHEN
  OLD.id IS NOT NEW.id OR OLD.customer_id IS NOT NEW.customer_id OR OLD.service IS NOT NEW.service
  OR OLD.pickup_city IS NOT NEW.pickup_city OR OLD.dropoff_city IS NOT NEW.dropoff_city
  OR OLD.option IS NOT NEW.option OR OLD.loading_help IS NOT NEW.loading_help OR OLD.shared IS NOT NEW.shared
  OR OLD.scheduled_for IS NOT NEW.scheduled_for OR OLD.currency IS NOT NEW.currency
  OR OLD.price_minor IS NOT NEW.price_minor OR OLD.discount_minor IS NOT NEW.discount_minor
  OR OLD.commission_minor IS NOT NEW.commission_minor OR OLD.tariff_snapshot IS NOT NEW.tariff_snapshot
  OR OLD.tariff_basis_points IS NOT NEW.tariff_basis_points OR OLD.tariff_version IS NOT NEW.tariff_version
  OR OLD.graph_version IS NOT NEW.graph_version OR OLD.profile_version IS NOT NEW.profile_version
  OR OLD.restriction_version IS NOT NEW.restriction_version OR OLD.provider_version IS NOT NEW.provider_version
  OR OLD.eta_min_seconds IS NOT NEW.eta_min_seconds OR OLD.eta_max_seconds IS NOT NEW.eta_max_seconds
  OR OLD.feasibility IS NOT NEW.feasibility OR OLD.reasons IS NOT NEW.reasons
  OR OLD.disclosures IS NOT NEW.disclosures OR OLD.lines IS NOT NEW.lines
  OR OLD.expires_at IS NOT NEW.expires_at OR OLD.declared_scope IS NOT NEW.declared_scope
  OR OLD.created_at IS NOT NEW.created_at OR OLD.priority IS NOT NEW.priority
  OR ((OLD.pickup_lat IS NOT NEW.pickup_lat AND NEW.pickup_lat IS NOT NULL)
    OR (OLD.pickup_lng IS NOT NEW.pickup_lng AND NEW.pickup_lng IS NOT NULL)
    OR (OLD.dropoff_lat IS NOT NEW.dropoff_lat AND NEW.dropoff_lat IS NOT NULL)
    OR (OLD.dropoff_lng IS NOT NEW.dropoff_lng AND NEW.dropoff_lng IS NOT NULL)
    OR (OLD.pickup_contact IS NOT NEW.pickup_contact AND NEW.pickup_contact IS NOT NULL)
    OR (OLD.recipient_name IS NOT NEW.recipient_name AND NEW.recipient_name IS NOT NULL)
    OR (OLD.recipient_phone IS NOT NEW.recipient_phone AND NEW.recipient_phone IS NOT NULL)
    OR (OLD.pickup_note IS NOT NEW.pickup_note AND NEW.pickup_note IS NOT '')
    OR (OLD.dropoff_note IS NOT NEW.dropoff_note AND NEW.dropoff_note IS NOT '')
    OR (OLD.contact IS NOT NEW.contact AND NEW.contact IS NOT '')
    OR (OLD.detail IS NOT NEW.detail AND NEW.detail IS NOT '')
    OR (OLD.itinerary_hash IS NOT NEW.itinerary_hash AND NEW.itinerary_hash IS NOT ''))
  OR ((OLD.pickup_lat IS NOT NEW.pickup_lat OR OLD.pickup_lng IS NOT NEW.pickup_lng OR OLD.dropoff_lat IS NOT NEW.dropoff_lat
    OR OLD.dropoff_lng IS NOT NEW.dropoff_lng OR OLD.pickup_contact IS NOT NEW.pickup_contact OR OLD.recipient_name IS NOT NEW.recipient_name
    OR OLD.recipient_phone IS NOT NEW.recipient_phone OR OLD.pickup_note IS NOT NEW.pickup_note OR OLD.dropoff_note IS NOT NEW.dropoff_note
    OR OLD.contact IS NOT NEW.contact OR OLD.detail IS NOT NEW.detail OR OLD.itinerary_hash IS NOT NEW.itinerary_hash)
    AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.customer_id AND status = 'blocked'))
BEGIN SELECT RAISE(ABORT, 'quotes are immutable'); END;
CREATE TRIGGER quotes_consumed_once BEFORE UPDATE ON quotes FOR EACH ROW WHEN
  OLD.consumed_at IS NOT NULL AND (NEW.consumed_at IS NOT OLD.consumed_at OR NEW.consumed_order_id IS NOT OLD.consumed_order_id)
BEGIN SELECT RAISE(ABORT, 'quote already consumed'); END;`;

export function initializeSqlite(db: DatabaseSync) {
// A write that cannot take the lock waits a quarter of a second, then fails with a retryable 503. A long wait would
// block the event loop (one connection, synchronous SQLite) and freeze every other request behind it.
const networkJournal = process.env.SQLITE_JOURNAL === 'DELETE'; if (networkJournal) db.exec('PRAGMA journal_mode = DELETE;'); else try { db.exec('PRAGMA journal_mode = WAL;'); } catch { db.exec('PRAGMA journal_mode = DELETE;'); } db.exec(`PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL; PRAGMA busy_timeout = ${networkJournal ? 5_000 : 250};`);
if (Number(db.prepare('PRAGMA user_version').get()!.user_version) > 3) throw new Error('Database schema is newer than this API');
if (db.prepare('PRAGMA quick_check').get()!.quick_check !== 'ok') throw new Error('Database integrity check failed');
// The quote guard reads users, so a table rebuild below (DROP users + RENAME) would fail while it exists.
// Drop it before any migration; it is re-created after the last one (end of this function).
db.exec('DROP TRIGGER IF EXISTS quotes_immutable; DROP TRIGGER IF EXISTS quotes_consumed_once;');
db.exec('BEGIN IMMEDIATE');
try { db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('customer','driver','admin')),
  status TEXT NOT NULL CHECK (status IN ('active','pending','blocked')),
  vehicle TEXT CHECK (vehicle IN ('motorcycle','bicycle','car','van','truck')), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES users(id), driver_id INTEGER REFERENCES users(id),
  service TEXT NOT NULL, shared INTEGER NOT NULL, pickup_city TEXT NOT NULL, dropoff_city TEXT NOT NULL,
  pickup_lat REAL, pickup_lng REAL, pickup_note TEXT NOT NULL, dropoff_note TEXT NOT NULL, contact TEXT NOT NULL,
  detail TEXT NOT NULL, option TEXT NOT NULL, loading_help INTEGER NOT NULL, price REAL NOT NULL, commission REAL,
  status TEXT NOT NULL, handover_code TEXT, rating INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  completed_at INTEGER);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS orders_driver ON orders(driver_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer_status_id ON orders(customer_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_driver_status_id ON orders(driver_id, status, id DESC);
CREATE TABLE IF NOT EXISTS driver_locations (
  driver_id INTEGER PRIMARY KEY REFERENCES users(id), lat REAL NOT NULL, lng REAL NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), plan TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','active','rejected')), price REAL NOT NULL,
  activated_at INTEGER, ends_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value REAL NOT NULL);
CREATE TABLE IF NOT EXISTS partner_orders (
  external_ref TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id));
-- A driver who returns a job must never be offered that same job again. Keep every
-- release, not only the latest one, because multiple drivers can decline in turn.
CREATE TABLE IF NOT EXISTS order_releases (
  order_id INTEGER NOT NULL REFERENCES orders(id), driver_id INTEGER NOT NULL REFERENCES users(id), released_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, driver_id));
CREATE TABLE IF NOT EXISTS order_commands (
  user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id), PRIMARY KEY(user_id, request_id));
${bookingRejectionsTable}
CREATE TABLE IF NOT EXISTS order_actions (
  user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id), http_status INTEGER NOT NULL, error TEXT,
  PRIMARY KEY(user_id, request_id));
CREATE TABLE IF NOT EXISTS request_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proof_attempts (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id), failures INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES users(id), order_id INTEGER REFERENCES orders(id),
  action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_disputes (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id), customer_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')), resolution TEXT,
  resolved_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL, resolved_at INTEGER);
CREATE TABLE IF NOT EXISTS cash_entries (
  id INTEGER PRIMARY KEY, driver_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('remittance','adjustment')), amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
  note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK (status IN ('pending','confirmed','disputed')),
  recorded_by INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE INDEX IF NOT EXISTS cash_entries_driver ON cash_entries(driver_id, id);
CREATE TABLE IF NOT EXISTS safety_incidents (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), reporter_id INTEGER NOT NULL REFERENCES users(id),
  reporter_role TEXT NOT NULL CHECK (reporter_role IN ('customer','driver')),
  kind TEXT NOT NULL CHECK (kind IN ('unsafe_driving','harassment','accident','threat','other')), note TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')), resolution TEXT,
  resolved_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL, resolved_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS safety_incidents_open ON safety_incidents(order_id, reporter_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS safety_incidents_order ON safety_incidents(order_id, status);
CREATE TABLE IF NOT EXISTS promo_codes (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 100),
  max_uses INTEGER NOT NULL, expires_at INTEGER NOT NULL, first_order_only INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS promo_redemptions (
  promo_id INTEGER NOT NULL REFERENCES promo_codes(id), customer_id INTEGER NOT NULL REFERENCES users(id),
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id), created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS promo_redemptions_promo ON promo_redemptions(promo_id, customer_id);
CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), private_jwk TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'ar', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id, created_at);
CREATE TABLE IF NOT EXISTS promo_owners (promo_id INTEGER PRIMARY KEY REFERENCES promo_codes(id), user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS referral_codes (user_id INTEGER PRIMARY KEY REFERENCES users(id), code TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS referrals (
  referee_id INTEGER PRIMARY KEY REFERENCES users(id), referrer_id INTEGER NOT NULL REFERENCES users(id),
  order_id INTEGER NOT NULL REFERENCES orders(id), reward_promo_id INTEGER REFERENCES promo_codes(id), created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer_id);
CREATE INDEX IF NOT EXISTS referrals_order ON referrals(order_id);
CREATE TABLE IF NOT EXISTS order_messages (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), sender_id INTEGER NOT NULL REFERENCES users(id),
  driver_id INTEGER NOT NULL REFERENCES users(id), -- the assignment this thread belongs to
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer','driver')), body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS order_messages_order ON order_messages(order_id, id);
-- In-app support inbox (SPEC-support-inbox.md): one open thread per person; staff replies, closes and tags.
CREATE TABLE IF NOT EXISTS support_threads (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), order_id INTEGER REFERENCES orders(id),
  status TEXT NOT NULL CHECK (status IN ('open','closed')), tags TEXT NOT NULL DEFAULT '', last_from TEXT NOT NULL CHECK (last_from IN ('user','staff')),
  closed_by INTEGER REFERENCES users(id), closed_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  waiting_since INTEGER); -- when the person's unanswered run of messages began (NULL once staff answer)
CREATE INDEX IF NOT EXISTS support_threads_queue ON support_threads(status, updated_at);
CREATE INDEX IF NOT EXISTS support_threads_user ON support_threads(user_id, status);
CREATE INDEX IF NOT EXISTS support_threads_closed ON support_threads(status, closed_at);
CREATE UNIQUE INDEX IF NOT EXISTS support_threads_one_open ON support_threads(user_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES support_threads(id), sender_id INTEGER NOT NULL REFERENCES users(id),
  from_staff INTEGER NOT NULL CHECK (from_staff IN (0,1)), body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000), created_at INTEGER NOT NULL, request_id TEXT,
  order_id INTEGER REFERENCES orders(id)); -- the order this message is about, when it names one
CREATE INDEX IF NOT EXISTS support_messages_thread ON support_messages(thread_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS support_messages_request ON support_messages(sender_id, request_id) WHERE request_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, cities TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_by INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS checkpoint_reports (
  id INTEGER PRIMARY KEY, checkpoint_id INTEGER NOT NULL REFERENCES checkpoints(id), reporter_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('open','slow','closed')), note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS checkpoint_reports_recent ON checkpoint_reports(checkpoint_id, created_at);
CREATE TABLE IF NOT EXISTS checkpoint_confirmations (
  report_id INTEGER NOT NULL REFERENCES checkpoint_reports(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  still INTEGER NOT NULL CHECK (still IN (0,1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (report_id, user_id)
);
CREATE INDEX IF NOT EXISTS checkpoint_confirmations_user ON checkpoint_confirmations(user_id);
CREATE TABLE IF NOT EXISTS saved_places (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), label TEXT NOT NULL CHECK (label IN ('home','work','other')),
  city TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(user_id, city, note));
-- SHIP-02: recipients a sender removed from their suggestions, for good (additive; user_version stays 3).
CREATE TABLE IF NOT EXISTS hidden_recipients (
  user_id INTEGER NOT NULL REFERENCES users(id), phone TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY (user_id, phone));
CREATE TABLE IF NOT EXISTS place_suggestions (
  id INTEGER PRIMARY KEY, author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name_ar TEXT NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 90), name_en TEXT NOT NULL DEFAULT '' CHECK (length(name_en) <= 90),
  city TEXT NOT NULL, note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 180), dedupe_key TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL, phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  website TEXT NOT NULL DEFAULT '' CHECK (length(website) <= 240), hours TEXT NOT NULL DEFAULT '' CHECK (length(hours) <= 120),
  consent_at INTEGER NOT NULL, consent_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','hidden')),
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL, review_reason TEXT NOT NULL DEFAULT '', reviewed_at INTEGER, approved_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS place_suggestions_status ON place_suggestions(status, created_at, id);
CREATE INDEX IF NOT EXISTS place_suggestions_author ON place_suggestions(author_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS place_suggestions_dedupe ON place_suggestions(dedupe_key) WHERE status IN ('pending','approved');
CREATE TABLE IF NOT EXISTS place_suggestion_audit (
  id INTEGER PRIMARY KEY, suggestion_id INTEGER NOT NULL REFERENCES place_suggestions(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL, action TEXT NOT NULL CHECK (action IN ('submitted','approve','hide')),
  reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS place_suggestion_audit_suggestion ON place_suggestion_audit(suggestion_id, id);
CREATE TABLE IF NOT EXISTS place_withdrawals (
  id INTEGER PRIMARY KEY,
  target_key TEXT NOT NULL CHECK (length(target_key) BETWEEN 3 AND 240),
  folded_name TEXT NOT NULL DEFAULT '' CHECK (length(folded_name) <= 120),
  lat REAL, lng REAL,
  scope TEXT NOT NULL CHECK (scope IN ('record','phone','website','hours','contacts')),
  status TEXT NOT NULL CHECK (status IN ('active','restored')),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 240),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  restored_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, restored_at INTEGER, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS place_withdrawals_status ON place_withdrawals(status, id);
CREATE UNIQUE INDEX IF NOT EXISTS place_withdrawals_active_target ON place_withdrawals(target_key, scope) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS place_withdrawal_audit (
  id INTEGER PRIMARY KEY, withdrawal_id INTEGER NOT NULL REFERENCES place_withdrawals(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL, action TEXT NOT NULL CHECK (action IN ('withdraw','restore')),
  reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS place_withdrawal_audit_withdrawal ON place_withdrawal_audit(withdrawal_id, id);
-- Driver offers (SPEC-driver-offers.md): one pending price per driver per order; accepted or expired offers are deleted.
-- One-time email codes (verify the address, reset a password, support identity check); the hash binds the address.
CREATE TABLE IF NOT EXISTS firebase_resets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, requested_at INTEGER NOT NULL);
${readFileSync(new URL('./email-recovery.sql', import.meta.url), 'utf8')}
CREATE TABLE IF NOT EXISTS email_codes (
  user_id INTEGER NOT NULL REFERENCES users(id), purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset','support')),
  code_hash TEXT NOT NULL, sent_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, purpose));
CREATE TABLE IF NOT EXISTS order_offers (
  order_id INTEGER NOT NULL REFERENCES orders(id), driver_id INTEGER NOT NULL REFERENCES users(id), price INTEGER NOT NULL CHECK (price >= 1),
  created_at INTEGER NOT NULL, PRIMARY KEY (order_id, driver_id));
-- The amount alone cannot recover the original commission rate after rounding.
CREATE TABLE IF NOT EXISTS pickup_changes (
  id TEXT PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), customer_id INTEGER NOT NULL REFERENCES users(id),
  driver_id INTEGER NOT NULL REFERENCES users(id), original TEXT NOT NULL,
  pickup_lat REAL NOT NULL, pickup_lng REAL NOT NULL, pickup_note TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','accepted','declined','superseded')),
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS pickup_changes_pending ON pickup_changes(order_id) WHERE state = 'pending';
CREATE TABLE IF NOT EXISTS destination_changes (
  id TEXT PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), customer_id INTEGER NOT NULL REFERENCES users(id),
  driver_id INTEGER NOT NULL REFERENCES users(id), original TEXT NOT NULL, dropoff_city TEXT NOT NULL,
  dropoff_lat REAL, dropoff_lng REAL, dropoff_note TEXT NOT NULL, price REAL NOT NULL, discount REAL, commission REAL NOT NULL, route_km REAL NOT NULL,
  road_info TEXT NOT NULL, tariff_version TEXT NOT NULL, customer_plan TEXT,
  state TEXT NOT NULL CHECK (state IN ('quote','pending','accepted','declined','withdrawn')),
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER);
CREATE INDEX IF NOT EXISTS destination_changes_order ON destination_changes(order_id, state, created_at);
CREATE TRIGGER IF NOT EXISTS cash_entries_no_delete BEFORE DELETE ON cash_entries
  BEGIN SELECT RAISE(ABORT, 'cash ledger is append-only'); END;
`);
// Offer revisions are opaque consent tokens; the offer route generates a fresh one for every insert and update.
// SQLite cannot give an added column a UUID default, so every start fills any row without one: rows from before
// this column, and rows an older build wrote after a rollback. Only live offers sit in this table, so it is cheap.
if (!(db.prepare('PRAGMA table_info(order_offers)').all() as Row[]).some(r => r.name === 'revision'))
  db.exec('ALTER TABLE order_offers ADD COLUMN revision TEXT');
{
  const updateRevision = db.prepare('UPDATE order_offers SET revision = ? WHERE order_id = ? AND driver_id = ? AND revision IS NULL');
  for (const row of db.prepare('SELECT order_id, driver_id FROM order_offers WHERE revision IS NULL').all() as Row[])
    updateRevision.run(randomUUID(), row.order_id, row.driver_id);
}
// Additive columns only, without a user_version bump, so the previous build can still open this database.
for (const [column, type] of [['pickup_contact', 'TEXT'], ['return_code', 'TEXT'], ['exception_reason', 'TEXT'], ['share_token_hash', 'TEXT'], ['share_created_at', 'INTEGER'], ['scheduled_for', 'INTEGER'], ['discount', 'REAL'], ['job_alerted_at', 'INTEGER'], ['dropoff_lat', 'REAL'], ['dropoff_lng', 'REAL'], ['recommended_price', 'REAL'], ['price_rating', 'INTEGER'], ['route_km', 'REAL'], ['customer_rating', 'INTEGER'], ['recipient_name', 'TEXT'], ['recipient_phone', 'TEXT'], ['assigned_at', 'INTEGER'], ['picked_up_at', 'INTEGER'], ['commission_rate', 'REAL'], ['collected_cents', 'INTEGER'], ['variance_reason', 'TEXT'], ['door_expected_cents', 'INTEGER'], ['door_collected_by', 'INTEGER REFERENCES users(id)'], ['door_request_id', 'TEXT'], ['exception_detail', 'TEXT'], ['accepted_offer_revision', 'TEXT'], ['return_requested_at', 'INTEGER'], ['quote_id', 'TEXT REFERENCES quotes(id)'], ['resend_requested_at', 'INTEGER'], ['unaccepted_notified_at', 'INTEGER'], ['piece_count', 'INTEGER']]) {
  if (!(db.prepare('PRAGMA table_info(orders)').all() as Row[]).some(r => r.name === column)) {
    db.exec(`ALTER TABLE orders ADD COLUMN ${column} ${type}`);
    // Scheduled orders already visible to drivers before release alerts existed must not all alert at once on upgrade.
    if (column === 'job_alerted_at') db.prepare('UPDATE orders SET job_alerted_at = ? WHERE scheduled_for IS NOT NULL AND scheduled_for <= ?').run(Date.now(), Date.now() + 30 * 60_000);
  }
}
// T2 traffic metadata is additive and idempotent. Older SQLite snapshots keep their v3 user_version.
for (const [column, definition] of [
  ['level', "TEXT NOT NULL DEFAULT '' CHECK (level IN ('','light','heavy'))"],
  ['direction', "TEXT NOT NULL DEFAULT 'both' CHECK (direction IN ('both','inbound','outbound'))"],
  ['source', "TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','admin'))"],
  ['reporter_role', "TEXT NOT NULL DEFAULT 'driver' CHECK (reporter_role IN ('customer','driver','admin'))"],
  ['weight_bp', 'INTEGER NOT NULL DEFAULT 10000 CHECK (weight_bp BETWEEN 1000 AND 50000)'],
] as const) {
  if (!(db.prepare('PRAGMA table_info(checkpoint_reports)').all() as Row[]).some(r => r.name === column))
    db.exec(`ALTER TABLE checkpoint_reports ADD COLUMN ${column} ${definition}`);
}
// A11 door cash: the five door columns are one immutable fact once collected_cents is set. Created after the ALTERs above,
// because the columns do not exist in a database older than this build. Same rule as postgres-door-cash.sql.
db.exec(`CREATE TRIGGER IF NOT EXISTS orders_door_cash_write_once BEFORE UPDATE OF collected_cents, variance_reason, door_expected_cents, door_collected_by, door_request_id ON orders
  WHEN OLD.collected_cents IS NOT NULL AND (NEW.collected_cents IS NOT OLD.collected_cents OR NEW.variance_reason IS NOT OLD.variance_reason
    OR NEW.door_expected_cents IS NOT OLD.door_expected_cents OR NEW.door_collected_by IS NOT OLD.door_collected_by OR NEW.door_request_id IS NOT OLD.door_request_id)
  BEGIN SELECT RAISE(ABORT, 'door cash is write-once'); END;`);
// Covering indexes: driver and customer stats run on every driver request, so they read the index, never the rows.
// A table older than the rating column (it only ever lived in development) keeps the plain indexes.
if ((db.prepare('PRAGMA table_info(orders)').all() as Row[]).some(r => r.name === 'rating'))
  db.exec(`CREATE INDEX IF NOT EXISTS orders_driver_stats ON orders(driver_id, status, rating, price_rating);
    CREATE INDEX IF NOT EXISTS orders_customer_stats ON orders(customer_id, status, customer_rating);
    CREATE INDEX IF NOT EXISTS idx_orders_status_completed ON orders(status, completed_at, commission);`);
// good_lat/good_lng/good_at/good_acc keep the last *plausible* fix: the yardstick a new fix is measured against.
// A wild fix may be shown once, but it must not become the reference (that froze the marker kilometres away).
for (const [column, type] of [['heading', 'REAL'], ['accuracy', 'REAL'], ['good_lat', 'REAL'], ['good_lng', 'REAL'], ['good_at', 'INTEGER'], ['good_acc', 'REAL']]) {
  if (!(db.prepare('PRAGMA table_info(driver_locations)').all() as Row[]).some(r => r.name === column))
    db.exec(`ALTER TABLE driver_locations ADD COLUMN ${column} ${type}`);
}
// Recovery revisions follow every row edit, including admin changes that write no driver action receipt.
if (!(db.prepare('PRAGMA table_info(orders)').all() as Row[]).some(r => r.name === 'version'))
  db.exec('ALTER TABLE orders ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
db.exec(`CREATE TRIGGER IF NOT EXISTS orders_recovery_revision AFTER UPDATE ON orders
  WHEN NEW.version <= OLD.version BEGIN
    UPDATE orders SET version = OLD.version + 1 WHERE id = NEW.id;
  END`);
for (const column of ['lat', 'lng']) { // checkpoint position for routing (SPEC-checkpoint-routing.md)
  if (!(db.prepare('PRAGMA table_info(checkpoints)').all() as Row[]).some(r => r.name === column))
    db.exec(`ALTER TABLE checkpoints ADD COLUMN ${column} REAL`);
}
if (!(db.prepare('PRAGMA table_info(order_disputes)').all() as Row[]).some(r => r.name === 'credit_promo_id'))
  db.exec('ALTER TABLE order_disputes ADD COLUMN credit_promo_id INTEGER REFERENCES promo_codes(id)');
if (!(db.prepare('PRAGMA table_info(users)').all() as Row[]).some(r => r.name === 'phone_verified_at'))
  db.exec('ALTER TABLE users ADD COLUMN phone_verified_at INTEGER');
for (const [column, type] of [['email', 'TEXT'], ['email_verified_at', 'INTEGER'], ['approved_at', 'INTEGER'], ['consent_at', 'INTEGER'], ['consent_version', 'TEXT'], ['entra_oid', 'TEXT'], ['plate', 'TEXT']]) {
  if (!(db.prepare('PRAGMA table_info(users)').all() as Row[]).some(r => r.name === column))
    db.exec(`ALTER TABLE users ADD COLUMN ${column} ${type}`);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email COLLATE NOCASE) WHERE email IS NOT NULL');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_entra_oid_unique ON users(entra_oid) WHERE entra_oid IS NOT NULL');
if (!(db.prepare('PRAGMA table_info(sessions)').all() as Row[]).some(r => r.name === 'last_seen_at'))
  db.exec('ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER');
db.exec('CREATE TABLE IF NOT EXISTS entra_replay (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
if (!(db.prepare('PRAGMA table_info(cash_entries)').all() as Row[]).some(r => r.name === 'request_id'))
  db.exec('ALTER TABLE cash_entries ADD COLUMN request_id TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS cash_entries_request ON cash_entries(request_id) WHERE request_id IS NOT NULL');
if (!(db.prepare('PRAGMA table_info(order_messages)').all() as Row[]).some(r => r.name === 'request_id'))
  db.exec('ALTER TABLE order_messages ADD COLUMN request_id TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS order_messages_request ON order_messages(sender_id, request_id) WHERE request_id IS NOT NULL');
// Support inbox columns added after its first build: the message's own order, and when the person's wait began.
if (!(db.prepare('PRAGMA table_info(support_messages)').all() as Row[]).some(r => r.name === 'order_id'))
  db.exec('ALTER TABLE support_messages ADD COLUMN order_id INTEGER REFERENCES orders(id)');
if (!(db.prepare('PRAGMA table_info(support_threads)').all() as Row[]).some(r => r.name === 'waiting_since'))
  db.exec('ALTER TABLE support_threads ADD COLUMN waiting_since INTEGER');
// Saved places keep their own pin (research priority #6). Additive and nullable: older rows stay landmark-only.
for (const column of ['lat', 'lng'])
  if (!(db.prepare('PRAGMA table_info(saved_places)').all() as Row[]).some(r => r.name === column))
    db.exec(`ALTER TABLE saved_places ADD COLUMN ${column} REAL`);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS orders_share_token ON orders(share_token_hash) WHERE share_token_hash IS NOT NULL');
db.exec(`
CREATE TABLE IF NOT EXISTS road_restriction_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL DEFAULT 1, activated INTEGER NOT NULL DEFAULT 0,
  evidence_ref TEXT, reviewer_id INTEGER REFERENCES users(id), reason TEXT, reviewed_at INTEGER);
INSERT OR IGNORE INTO road_restriction_policy(id) VALUES(1);
CREATE TABLE IF NOT EXISTS road_restrictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, restriction_key TEXT NOT NULL, version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','closed','restricted','unknown','suspended')),
  services TEXT NOT NULL, vehicle_classes TEXT NOT NULL, geometry TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('bidirectional','forward','backward')),
  source TEXT NOT NULL, valid_from INTEGER NOT NULL, valid_until INTEGER NOT NULL,
  last_confirmed_at INTEGER NOT NULL, confidence TEXT NOT NULL CHECK (confidence IN ('high','medium','low','unknown')),
  confirmed_prohibition INTEGER NOT NULL, reviewer_id INTEGER NOT NULL REFERENCES users(id),
  evidence_ref TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(restriction_key, version));
  CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES users(id), service TEXT NOT NULL CHECK (service IN ('ride','parcel','freight')),
  pickup_city TEXT NOT NULL, dropoff_city TEXT NOT NULL, pickup_lat REAL, pickup_lng REAL, dropoff_lat REAL, dropoff_lng REAL,
  pickup_note TEXT NOT NULL, dropoff_note TEXT NOT NULL, contact TEXT NOT NULL, pickup_contact TEXT, recipient_name TEXT, recipient_phone TEXT,
  detail TEXT NOT NULL, option TEXT NOT NULL, loading_help INTEGER NOT NULL, shared INTEGER NOT NULL, scheduled_for INTEGER,
  currency TEXT NOT NULL DEFAULT 'ILS' CHECK (currency = 'ILS'), price_minor INTEGER NOT NULL, discount_minor INTEGER, commission_minor INTEGER,
  tariff_snapshot TEXT NOT NULL, tariff_basis_points TEXT NOT NULL, tariff_version TEXT NOT NULL,
  graph_version TEXT, profile_version TEXT, restriction_version TEXT, provider_version TEXT,
  eta_min_seconds INTEGER NOT NULL, eta_max_seconds INTEGER NOT NULL,
  feasibility TEXT NOT NULL CHECK (feasibility IN ('feasible','infeasible','uncertain')), reasons TEXT NOT NULL, disclosures TEXT NOT NULL, lines TEXT NOT NULL,
  itinerary_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, consumed_at INTEGER, consumed_order_id INTEGER REFERENCES orders(id), declared_scope TEXT);
`);
// Widen the receipt constraint in place. Older APIs can still read refusals and write priority cutoffs.
if (!String(db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'order_command_rejections'").get()!.sql).includes("'invalid_city'")) {
  db.exec('ALTER TABLE order_command_rejections RENAME TO legacy_order_command_rejections');
  db.exec(bookingRejectionsTable);
  db.exec(`INSERT INTO order_command_rejections (user_id, request_id, payload_hash, error, created_at)
    SELECT user_id, request_id, payload_hash, error, created_at FROM legacy_order_command_rejections;
    DROP TABLE legacy_order_command_rejections;`);
}
// A12, additive: existing orders and quotes read as standard, and user_version stays 3 for older builds.
for (const table of ['orders', 'quotes'])
  if (!(db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).some(r => r.name === 'priority'))
    db.exec(`ALTER TABLE ${table} ADD COLUMN priority TEXT NOT NULL DEFAULT 'standard' CHECK (priority IN ('standard','same_day') AND (service = 'parcel' OR priority = 'standard'))`);
if (!(db.prepare('PRAGMA table_info(quotes)').all() as Row[]).some(r => r.name === 'declared_scope'))
  db.exec('ALTER TABLE quotes ADD COLUMN declared_scope TEXT');
db.exec('PRAGMA user_version = 2; COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

// Account-level audit rows (support reset, admin identity edit) have no order. SQLite cannot drop
// NOT NULL in place, so rebuild once; existing rows keep their order reference. user_version stays
// 3 so a build from before this change can still open the database.
if ((db.prepare('PRAGMA table_info(security_events)').all() as Row[]).find(column => column.name === 'order_id')?.notnull) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      DROP TABLE IF EXISTS security_events_audit_upgrade;
      CREATE TABLE security_events_audit_upgrade (
        id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES users(id), order_id INTEGER REFERENCES orders(id),
        action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
      INSERT INTO security_events_audit_upgrade (id, actor_id, order_id, action, detail, created_at)
        SELECT id, actor_id, order_id, action, detail, created_at FROM security_events;
      DROP TABLE security_events;
      ALTER TABLE security_events_audit_upgrade RENAME TO security_events;
      COMMIT;
    `);
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

// SQLite cannot alter a CHECK constraint. Rebuild only the users table, preserving every id so child
// rows (sessions, orders, locations, subscriptions and audit events) remain valid.
function migrateVehicleChoices() {
  const sql = String((db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'users'").get() as { sql?: string } | undefined)?.sql ?? '');
  if (sql.includes("'motorcycle'") && sql.includes("'bicycle'")) return;
  const columns = new Set((db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map(column => column.name));
  const existing = (name: string) => columns.has(name) ? name : 'NULL';
  const vehicle = columns.has('vehicle') ? "CASE WHEN vehicle IN ('motorcycle','bicycle','car','van','truck') THEN vehicle ELSE NULL END" : 'NULL';
  // A legacy driver with no recognized vehicle must be reviewed again instead of falling back to a car.
  const status = `CASE WHEN role = 'driver' AND (${vehicle}) IS NULL THEN 'pending' ELSE status END`;
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DROP TABLE IF EXISTS users_vehicle_upgrade;
      CREATE TABLE users_vehicle_upgrade (
        id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('customer','driver','admin')),
        status TEXT NOT NULL CHECK (status IN ('active','pending','blocked')),
        vehicle TEXT CHECK (vehicle IN ('motorcycle','bicycle','car','van','truck')), plate TEXT, created_at INTEGER NOT NULL,
        phone_verified_at INTEGER, email TEXT, email_verified_at INTEGER, approved_at INTEGER,
        consent_at INTEGER, consent_version TEXT, entra_oid TEXT);
      INSERT INTO users_vehicle_upgrade (id, phone, name, password, role, status, vehicle, plate, created_at, phone_verified_at, email, email_verified_at, approved_at, consent_at, consent_version, entra_oid)
        SELECT id, phone, name, password, role, ${status}, ${vehicle}, ${existing('plate')}, created_at, ${existing('phone_verified_at')}, ${existing('email')}, ${existing('email_verified_at')}, ${existing('approved_at')}, ${existing('consent_at')}, ${existing('consent_version')}, ${existing('entra_oid')}
        FROM users;
      DROP TABLE users;
      ALTER TABLE users_vehicle_upgrade RENAME TO users;
      COMMIT;
    `);
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  finally { db.exec('PRAGMA foreign_keys = ON;'); }
}
migrateVehicleChoices();
// After the rebuild above, which keeps only the columns it lists (SPEC-driver-destination.md).
for (const column of ['heading_city TEXT', 'heading_until INTEGER', 'entra_oid TEXT'])
  if (!(db.prepare('PRAGMA table_info(users)').all() as Row[]).some(r => r.name === column.split(' ')[0])) db.exec(`ALTER TABLE users ADD COLUMN ${column}`);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email COLLATE NOCASE) WHERE email IS NOT NULL');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_entra_oid_unique ON users(entra_oid) WHERE entra_oid IS NOT NULL');
db.exec('BEGIN IMMEDIATE; PRAGMA user_version = 3; COMMIT');
// T22, additive and idempotent (user_version stays 3 so an older build can still open the database):
// pending subscriptions that predate the constraint collapse to the newest per user and plan — paid
// history (active and rejected rows) is untouched — before the unique index is built.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`UPDATE subscriptions SET status = 'rejected'
    WHERE status = 'pending' AND id NOT IN (SELECT MAX(id) FROM subscriptions WHERE status = 'pending' GROUP BY user_id, plan)`);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_pending ON subscriptions(user_id, plan) WHERE status = 'pending'");
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// T25, additive: an administrator who resolves a pending handover leaves an actor and a reason on the row.
for (const column of ['resolved_by INTEGER', "resolution_note TEXT"])
  if (!(db.prepare('PRAGMA table_info(cash_entries)').all() as Row[]).some(r => r.name === column.split(' ')[0])) db.exec(`ALTER TABLE cash_entries ADD COLUMN ${column}`);
// Match the PostgreSQL assignment epoch across releases and reassignments.
db.exec('BEGIN IMMEDIATE');
try {
  if (!(db.prepare('PRAGMA table_info(orders)').all() as Row[]).some(r => r.name === 'assignment_epoch')) {
    db.exec(`ALTER TABLE orders ADD COLUMN assignment_epoch INTEGER NOT NULL DEFAULT 0;
      UPDATE orders SET assignment_epoch = 1 WHERE driver_id IS NOT NULL;`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS orders_assignment_epoch_insert AFTER INSERT ON orders
  WHEN NEW.driver_id IS NOT NULL AND NEW.assignment_epoch = 0
  BEGIN UPDATE orders SET assignment_epoch = 1 WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS orders_assignment_epoch_update AFTER UPDATE OF driver_id, status ON orders
  WHEN NEW.driver_id IS NOT OLD.driver_id OR
    (OLD.status NOT IN ('assigned','at_pickup','in_transit','on_hold','returning')
      AND NEW.status IN ('assigned','at_pickup','in_transit','on_hold','returning'))
  BEGIN UPDATE orders SET assignment_epoch = OLD.assignment_epoch + 1 WHERE id = NEW.id; END;`);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

// DRV-17/18: legacy cash entries have no typed source.
for (const column of [
  'order_id INTEGER REFERENCES orders(id)',
  "source TEXT CHECK (source IS NULL OR (kind = 'adjustment' AND status = 'confirmed' AND ((source IN ('trip_pay','pickup_pay') AND order_id IS NOT NULL AND amount_cents < 0) OR (source = 'payout' AND order_id IS NULL AND amount_cents > 0 AND request_id IS NOT NULL))))",
]) {
  if (!(db.prepare('PRAGMA table_info(cash_entries)').all() as Row[]).some(r => r.name === column.split(' ')[0])) db.exec(`ALTER TABLE cash_entries ADD COLUMN ${column}`);
}
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS cash_entries_source_order ON cash_entries(source, order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS security_events_order_action ON security_events(order_id, action);
CREATE INDEX IF NOT EXISTS security_events_action_id ON security_events(action, id);
`);
// Keep the subscription, session and audit lookups aligned with the PostgreSQL indexes.
db.exec(`CREATE INDEX IF NOT EXISTS subscriptions_user_status ON subscriptions(user_id, status);
`);
// The old trigger allowed pending rows to rewrite notes and audit fields. Rebuild it after every cash column exists so
// upgraded databases receive the same state transition guard as a fresh database.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`DROP TRIGGER IF EXISTS cash_entries_no_edit;
CREATE TRIGGER cash_entries_no_edit BEFORE UPDATE ON cash_entries
  WHEN OLD.status <> 'pending'
    OR OLD.kind <> 'remittance'
    OR NEW.status NOT IN ('confirmed','disputed')
    OR NEW.decided_at IS NULL
    OR OLD.resolved_by IS NOT NULL
    OR OLD.resolution_note IS NOT NULL
    OR ((NEW.resolved_by IS NULL) <> (NEW.resolution_note IS NULL))
    OR (NEW.resolution_note IS NOT NULL AND length(trim(NEW.resolution_note)) < 5)
    OR NEW.id IS NOT OLD.id
    OR NEW.driver_id IS NOT OLD.driver_id
    OR NEW.kind IS NOT OLD.kind
    OR NEW.amount_cents IS NOT OLD.amount_cents
    OR NEW.note IS NOT OLD.note
    OR NEW.recorded_by IS NOT OLD.recorded_by
    OR NEW.created_at IS NOT OLD.created_at
    OR NEW.request_id IS NOT OLD.request_id
    OR NEW.order_id IS NOT OLD.order_id
    OR NEW.source IS NOT OLD.source
  BEGIN SELECT RAISE(ABORT, 'cash ledger is append-only'); END;`);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
const createBlockReviews = `CREATE TABLE IF NOT EXISTS courier_block_reviews (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  driver_id INTEGER NOT NULL REFERENCES users(id),
  blocked_by INTEGER NOT NULL REFERENCES users(id),
  service TEXT NOT NULL CHECK (service IN ('ride','parcel','freight','shop')),
  from_status TEXT NOT NULL,
  trip_pay_cents INTEGER NOT NULL CHECK (trip_pay_cents >= 0),
  blocked_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by INTEGER REFERENCES users(id),
  cleared INTEGER CHECK (cleared IN (0,1)),
  paid_cents INTEGER CHECK (paid_cents >= 0),
  note TEXT NOT NULL DEFAULT '',
  CHECK ((decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NULL) = (cleared IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> blocked_by)
);`;
db.exec('BEGIN IMMEDIATE');
try {
  const existing = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'courier_block_reviews'").get();
  const widening = existing && (!String(existing.sql).includes("'shop'") || !String(existing.sql).includes("'ride'"));
  if (widening) db.exec('ALTER TABLE courier_block_reviews RENAME TO legacy_courier_block_reviews');
  db.exec(createBlockReviews);
  if (widening) db.exec(`INSERT INTO courier_block_reviews (order_id, driver_id, blocked_by, service, from_status,
    trip_pay_cents, blocked_at, due_at, decided_at, decided_by, cleared, paid_cents, note)
    SELECT order_id, driver_id, blocked_by, service, from_status,
      trip_pay_cents, blocked_at, due_at, decided_at, decided_by, cleared, paid_cents, note
    FROM legacy_courier_block_reviews;
    DROP TABLE legacy_courier_block_reviews;`);
  db.exec('CREATE INDEX IF NOT EXISTS courier_block_reviews_open ON courier_block_reviews(due_at) WHERE decided_at IS NULL');
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// Native push on this runtime, additive (user_version stays 3). As on PostgreSQL, ending a session drops its token.
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_user ON sessions(token_hash, user_id);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS native_push_tokens (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), auth_session_hash TEXT NOT NULL,
  device_hash TEXT NOT NULL UNIQUE, platform TEXT NOT NULL CHECK(platform IN ('ios','android')), expo_push_token TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'ar' CHECK(lang IN ('ar','en')), prefs_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, disabled_at INTEGER,
  FOREIGN KEY(auth_session_hash, user_id) REFERENCES sessions(token_hash, user_id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS native_push_tokens_user ON native_push_tokens(user_id, created_at);`);
// NTF-01 (08a): the per-event channel set a device registered; NULL is an older build with only 'default'. Additive.
if (!(db.prepare('PRAGMA table_info(native_push_tokens)').all() as Row[]).some(r => r.name === 'channel_set'))
  db.exec('ALTER TABLE native_push_tokens ADD COLUMN channel_set INTEGER CHECK (channel_set IS NULL OR channel_set BETWEEN 1 AND 1000)');
db.exec(sqliteShopSchema); // shop delivery, additive (SRS §7)
if (!(db.prepare('PRAGMA table_info(shop_orders)').all() as Row[]).some(r => r.name === 'commission_bps'))
  db.exec('ALTER TABLE shop_orders ADD COLUMN commission_bps INTEGER CHECK (commission_bps BETWEEN 0 AND 5000)');
if (!(db.prepare('PRAGMA table_info(shop_orders)').all() as Row[]).some(r => r.name === 'min_order_agorot'))
  db.exec('ALTER TABLE shop_orders ADD COLUMN min_order_agorot INTEGER CHECK (min_order_agorot >= 0)');
// Restaurants (owner, 23 Nov 2026): the merchants category check gains 'restaurant'. SQLite cannot alter a CHECK and other shop
// tables reference merchants, so the rows move to a new table, the old one is dropped and the new one renamed into its place (the
// order SQLite's ALTER TABLE page gives for a referenced table), with foreign keys off for those statements only. Ids are kept.
if (!String((db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'merchants'").get() as Row | undefined)?.sql ?? '').includes("'restaurant'")) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DROP TABLE IF EXISTS merchants_next');
      db.exec(merchantsTable('merchants_next'));
      db.exec('INSERT INTO merchants_next SELECT * FROM merchants');
      db.exec('DROP TABLE merchants');
      db.exec('ALTER TABLE merchants_next RENAME TO merchants');
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database foreign-key check failed');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.exec('PRAGMA foreign_keys = ON'); }
}
if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database foreign-key check failed');
// Parcel cash payer & pickup code (7 Dec 2026): additive nullable columns; user_version stays 3 for older builds.
const orderCols = (db.prepare('PRAGMA table_info(orders)').all() as Row[]).map(r => r.name);
if (!orderCols.includes('cash_payer'))
  db.exec("ALTER TABLE orders ADD COLUMN cash_payer TEXT CHECK (cash_payer IS NULL OR (cash_payer IN ('sender','recipient') AND service = 'parcel'))");
if (!orderCols.includes('pickup_code'))
  db.exec("ALTER TABLE orders ADD COLUMN pickup_code TEXT CHECK (pickup_code IS NULL OR service = 'parcel')");
for (const column of ['booked_pickup_lat', 'booked_pickup_lng'])
  if (!orderCols.includes(column)) db.exec(`ALTER TABLE orders ADD COLUMN ${column} REAL`);
// Horizon 2 Pillar 4: the order's payment rail. Fresh and upgraded databases both gain it here (so their column order
// and the frozen contract schema match); every existing row reads as cash and user_version stays 3 for rollback.
if (!orderCols.includes('payment_method'))
  db.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','card','apple_pay','google_pay','mada'))");
initializeSqliteAccountProfiles(db);
// Wave 6 Step 2: additive nullable variant_groups JSON on merchant_items; user_version stays 3 for rollback.
const merchantItemCols = (db.prepare('PRAGMA table_info(merchant_items)').all() as Row[]).map(r => r.name);
if (!merchantItemCols.includes('variant_groups'))
  db.exec('ALTER TABLE merchant_items ADD COLUMN variant_groups TEXT');
// Shop kinds and content-addressed media are additive. Older clients continue to use category and simply omit photos.
const merchantColumns = (db.prepare('PRAGMA table_info(merchants)').all() as Row[]).map(r => r.name);
if (!merchantColumns.includes('kind')) db.exec('ALTER TABLE merchants ADD COLUMN kind TEXT');
if (!merchantColumns.includes('cover')) db.exec('ALTER TABLE merchants ADD COLUMN cover TEXT');
if (!merchantItemCols.includes('photo')) db.exec('ALTER TABLE merchant_items ADD COLUMN photo TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS merchant_media (
  merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, sha256 TEXT NOT NULL,
  extension TEXT NOT NULL CHECK (extension IN ('jpg','webp')), byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  created_at INTEGER NOT NULL, PRIMARY KEY (merchant_id, sha256));
CREATE INDEX IF NOT EXISTS merchant_media_hash ON merchant_media(sha256);
CREATE TABLE IF NOT EXISTS merchant_item_batches (
  merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, request_id TEXT NOT NULL,
  result TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (merchant_id, request_id));`);
// P63.3 (PR-P0-B): persisted captain document & vehicle eligibility on SQLite (additive; user_version stays 3 for rollback).
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS driver_doc_vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate TEXT NOT NULL UNIQUE,
      class TEXT NOT NULL CHECK (class IN ('bicycle','motorcycle','car','van','truck')),
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
      state TEXT NOT NULL CHECK (state IN ('approved','suspended','expired')),
      valid_until INTEGER NOT NULL,
      reviewer_id INTEGER NOT NULL REFERENCES users(id),
      evidence_ref TEXT NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 160),
      reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS driver_doc_eligibility (
      driver_id INTEGER PRIMARY KEY REFERENCES users(id),
      vehicle_id INTEGER NOT NULL REFERENCES driver_doc_vehicles(id),
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
      enrolled INTEGER NOT NULL DEFAULT 1 CHECK (enrolled IN (0,1)),
      state TEXT NOT NULL CHECK (state IN ('approved','suspended','expired')),
      valid_until INTEGER NOT NULL,
      reviewer_id INTEGER NOT NULL REFERENCES users(id),
      evidence_ref TEXT NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 160),
      reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS driver_doc_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      driver_id INTEGER REFERENCES users(id),
      vehicle_id INTEGER REFERENCES driver_doc_vehicles(id),
      vehicle_revision INTEGER,
      kind TEXT NOT NULL CHECK (kind IN ('driver_license','vehicle_registration','vehicle_inspection','insurance_or_waiver')),
      outcome TEXT NOT NULL CHECK (outcome IN ('approved','rejected','invalid','suspended')),
      valid_from INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > valid_from),
      evidence_ref TEXT NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 160),
      reviewer_id INTEGER NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
      created_at INTEGER NOT NULL,
      CHECK ((driver_id IS NULL) <> (vehicle_id IS NULL)),
      CHECK ((kind = 'driver_license' AND driver_id IS NOT NULL)
        OR (kind IN ('vehicle_registration','vehicle_inspection') AND vehicle_id IS NOT NULL AND vehicle_revision IS NOT NULL)
        OR (kind = 'insurance_or_waiver' AND (driver_id IS NOT NULL OR vehicle_id IS NOT NULL)))
    );
    CREATE INDEX IF NOT EXISTS idx_driver_doc_checks_driver_kind ON driver_doc_checks(driver_id, kind, id DESC) WHERE driver_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_driver_doc_checks_vehicle_kind ON driver_doc_checks(vehicle_id, kind, id DESC) WHERE vehicle_id IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS driver_doc_checks_no_update BEFORE UPDATE ON driver_doc_checks
      BEGIN SELECT RAISE(ABORT, 'verification checks are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS driver_doc_checks_no_delete BEFORE DELETE ON driver_doc_checks
      BEGIN SELECT RAISE(ABORT, 'verification checks are append-only'); END;
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// P0-G (E27): durable post-commit push outbox on SQLite (additive; user_version stays 3 for rollback).
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedup_key TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL DEFAULT 0,
      assignment_epoch INTEGER NOT NULL DEFAULT 0,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      transport TEXT NOT NULL CHECK (transport IN ('webpush','native')),
      destination TEXT NOT NULL,
      kind TEXT NOT NULL,
      path TEXT,
      change_id INTEGER,
      shop_step TEXT,
      occurred_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_until INTEGER,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','obsolete','review')),
      last_error TEXT,
      delivered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_push_outbox_due
      ON push_outbox(next_attempt_at, lease_until, id)
      WHERE status IN ('pending','processing');
    CREATE INDEX IF NOT EXISTS idx_push_outbox_status
      ON push_outbox(status, occurred_at);
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// Phase 23 (L1): Wind Place Codes revocable expiring capability shares (additive; user_version stays 3).
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS place_code_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      place_code TEXT NOT NULL,
      city_id TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      entrance_role TEXT NOT NULL DEFAULT 'main' CHECK (entrance_role IN ('main','building','gate','shop','loading')),
      label TEXT NOT NULL DEFAULT '',
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_place_code_shares_owner ON place_code_shares(owner_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_place_code_shares_expiry ON place_code_shares(expires_at) WHERE revoked_at IS NULL;
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// Phase 36: Merchant KDS rush-hour busy throttle & holiday closure dates (additive; user_version stays 3).
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS merchant_kds_state (
      merchant_id INTEGER PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
      busy_extra_minutes INTEGER NOT NULL DEFAULT 0 CHECK (busy_extra_minutes IN (0, 10, 15, 20, 30, 45)),
      busy_until INTEGER NOT NULL DEFAULT 0,
      holiday_dates TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
    );
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// Phase 37: Mutual customer<->captain pair_block opt-out table (additive; user_version stays 3).
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_pair_blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id <> blocked_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_pair_blocks_blocked ON user_pair_blocks(blocked_id, blocker_id);
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
// Optional ride-arrival evidence and free waiting time, keyed to the captain and assignment.
// Additive for existing databases: no backfill, change to user_version (3), or boarding codes.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`CREATE TABLE IF NOT EXISTS ride_lifecycle (
    order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
    driver_id INTEGER NOT NULL REFERENCES users(id),
    assignment_epoch INTEGER NOT NULL CHECK(assignment_epoch BETWEEN 0 AND 9007199254740991),
    arrived_at INTEGER CHECK(arrived_at BETWEEN 0 AND 9007199254740991),
    arrival_source TEXT CHECK(arrival_source IN ('gps','operator_override')),
    arrival_actor_id INTEGER REFERENCES users(id),
    grace_extended_at INTEGER CHECK(grace_extended_at BETWEEN 0 AND 9007199254740991),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    CHECK((arrived_at IS NULL AND arrival_source IS NULL AND arrival_actor_id IS NULL AND grace_extended_at IS NULL)
       OR (arrived_at IS NOT NULL AND arrival_source IS NOT NULL AND arrival_actor_id IS NOT NULL))
  ) STRICT;`);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

// W6-02: shared seats on published intercity trips (docs/requirements/W6-SHARED-SEATS.md; additive, user_version stays 3).
// Empty and unread until WIND_SHARED_TRIPS=1. PostgreSQL has the same tables from migration 72.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trips (
      id INTEGER PRIMARY KEY,
      captain_id INTEGER NOT NULL REFERENCES users(id),
      request_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      from_city TEXT NOT NULL, to_city TEXT NOT NULL,
      meet_lat REAL NOT NULL, meet_lng REAL NOT NULL, meet_note TEXT NOT NULL,
      drop_lat REAL NOT NULL, drop_lng REAL NOT NULL, drop_note TEXT NOT NULL,
      depart_from INTEGER NOT NULL, depart_to INTEGER NOT NULL,
      first_depart_from INTEGER NOT NULL,
      minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 600),
      seats INTEGER NOT NULL CHECK (seats BETWEEN 1 AND 7),
      seat_price_agorot INTEGER NOT NULL CHECK (seat_price_agorot > 0),
      state TEXT NOT NULL CHECK (state IN ('published','confirmed','withdrawn','ended')),
      state_reason TEXT,
      reminded_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE (captain_id, request_id),
      CHECK (depart_to >= depart_from AND depart_from >= first_depart_from AND from_city <> to_city)
    );
    CREATE INDEX IF NOT EXISTS trips_open ON trips(from_city, to_city, depart_from) WHERE state IN ('published','confirmed');
    CREATE INDEX IF NOT EXISTS trips_captain ON trips(captain_id, state, depart_from);

    CREATE TABLE IF NOT EXISTS trip_bookings (
      order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
      trip_id INTEGER NOT NULL REFERENCES trips(id),
      seats_booked INTEGER NOT NULL CHECK (seats_booked BETWEEN 1 AND 7),
      seat_price_agorot INTEGER NOT NULL CHECK (seat_price_agorot > 0),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS trip_bookings_trip ON trip_bookings(trip_id);

    CREATE TABLE IF NOT EXISTS seat_holds (
      rider_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      seats INTEGER NOT NULL CHECK (seats BETWEEN 1 AND 7),
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS seat_holds_trip ON seat_holds(trip_id, expires_at);
  `);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

// After every migration: the quote guard (dropped at the top) and PostgreSQL's quote indexes, which the minute
// maintenance uses to scrub by customer and purge by expiry.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(sqliteQuoteGuard);
  db.exec('CREATE INDEX IF NOT EXISTS quotes_customer_created ON quotes(customer_id, created_at); CREATE INDEX IF NOT EXISTS quotes_expires ON quotes(expires_at);');
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

// Money and dashboard reads, measured at 60,000 orders (docs/performance-2026-12.md). SQLite answers on the event loop, so a
// scan here stops every other request: without the first index one look at the dashboard held the API for over three seconds.
// The next three carry every column their totals add up, so a captain's balance or earnings never read the order rows. The last
// two are the children of a session: without them each session that ends reads every phone's push address.
db.exec('BEGIN IMMEDIATE');
try {
  db.exec(`CREATE INDEX IF NOT EXISTS shop_ledger_order ON shop_ledger(order_id);
    CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions(auth_session_hash);
    CREATE INDEX IF NOT EXISTS native_push_tokens_session ON native_push_tokens(auth_session_hash);`);
  // As above, a development table older than the rating column keeps the plain indexes: a missing column must not stop the start.
  if ((db.prepare('PRAGMA table_info(orders)').all() as Row[]).some(r => r.name === 'rating'))
    db.exec(`CREATE INDEX IF NOT EXISTS orders_driver_money ON orders(driver_id, status, completed_at, price, commission, discount, collected_cents);
      CREATE INDEX IF NOT EXISTS orders_status_money ON orders(status, service, price, commission, discount);
      CREATE INDEX IF NOT EXISTS orders_settled ON orders(status, COALESCE(completed_at, updated_at));`);
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

}
