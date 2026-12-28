import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wind-schema-parity-'));
const path = join(dir, 'schema.db');
const indexNames = db => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name));

try {
  const { initializeSqlite } = await import('../server/db/sqlite-schema.ts');
  const { Persistence } = await import('../server/db/persistence.ts');
  const { staffActor } = await import('../server/domain/ops.ts');
  const db = new DatabaseSync(path);
  initializeSqlite(db);
  const freshIndexes = indexNames(db);
  for (const index of ['subscriptions_user_status', 'sessions_user', 'security_events_action_id'])
    assert.ok(freshIndexes.has(index), `fresh schema creates ${index}`);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3, 'new trigger keeps the legacy user_version');
  db.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599000001','Cash','x','driver','active',?)").run(Date.now());
  const pending = () => db.prepare(`INSERT INTO cash_entries(driver_id,kind,amount_cents,status,recorded_by,created_at)
    VALUES(1,'remittance',100,'pending',1,?) RETURNING id`).get(Date.now());
  const entry = pending(), driverDecision = pending(), officeDecision = pending();

  // Reproduce the previous trigger, which allowed a pending note rewrite.
  db.exec(`DROP TRIGGER cash_entries_no_edit;
    CREATE TRIGGER cash_entries_no_edit BEFORE UPDATE ON cash_entries
      WHEN OLD.status <> 'pending' OR NEW.amount_cents <> OLD.amount_cents OR NEW.driver_id <> OLD.driver_id OR NEW.kind <> OLD.kind
      BEGIN SELECT RAISE(ABORT, 'cash ledger is append-only'); END;`);
  db.prepare("UPDATE cash_entries SET note = 'legacy rewrite' WHERE id = ?").run(entry.id);
  // Reproduce pre-PS-06 courier_block_reviews CHECK without 'ride' (with a preserved row) to verify upgrade widening.
  db.exec(`DROP TABLE courier_block_reviews;
    CREATE TABLE courier_block_reviews (
      order_id INTEGER PRIMARY KEY REFERENCES orders(id),
      driver_id INTEGER NOT NULL REFERENCES users(id),
      blocked_by INTEGER NOT NULL REFERENCES users(id),
      service TEXT NOT NULL CHECK (service IN ('parcel','freight','shop')),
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
    );
    INSERT INTO orders(id,customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at)
      VALUES(99,1,1,'parcel',0,'ramallah','ramallah','A','B','0599000001','box','small',0,20,2,'in_transit',1,1);
    INSERT INTO courier_block_reviews(order_id,driver_id,blocked_by,service,from_status,trip_pay_cents,blocked_at,due_at,note)
      VALUES(99,1,1,'parcel','in_transit',1000,1,2,'pre-upgrade');`);
  db.exec('DROP INDEX subscriptions_user_status; DROP INDEX sessions_user; DROP INDEX security_events_action_id;');
  db.close();

  const upgraded = new DatabaseSync(path);
  initializeSqlite(upgraded);
  const upgradedIndexes = indexNames(upgraded);
  for (const index of ['subscriptions_user_status', 'sessions_user', 'security_events_action_id'])
    assert.ok(upgradedIndexes.has(index), `upgraded schema restores ${index}`);
  assert.throws(() => upgraded.prepare("UPDATE cash_entries SET note = 'new rewrite' WHERE id = ?").run(entry.id), /append-only/,
    'the rebuilt trigger refuses the note edit the old trigger allowed');
  // Rows written before the upgrade stay decidable through both server writers.
  const decide = upgraded.prepare("UPDATE cash_entries SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'");
  assert.equal(decide.run('confirmed', Date.now(), driverDecision.id).changes, 1, 'driver confirms a pre-upgrade pending remittance');
  const resolve = upgraded.prepare("UPDATE cash_entries SET status = ?, decided_at = ?, resolved_by = ?, resolution_note = ? WHERE id = ? AND status = 'pending'");
  assert.throws(() => resolve.run('disputed', Date.now(), 1, ' no ', officeDecision.id), /append-only/, 'office decision needs a real reason');
  assert.equal(resolve.run('disputed', Date.now(), 1, 'Counted short at the office', officeDecision.id).changes, 1,
    'office resolves a pre-upgrade pending remittance');
  assert.throws(() => upgraded.prepare("UPDATE cash_entries SET status = 'confirmed', decided_at = ? WHERE id = ?").run(Date.now(), driverDecision.id),
    /append-only/, 'a decided entry stays final');
  assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version, 3, 'upgraded schema remains readable by the previous release');
  // PostgreSQL refuses these through its composite foreign key; SQLite through triggers.
  const addUser = upgraded.prepare("INSERT INTO users(id,phone,name,password,role,status,created_at) VALUES(?,?,'Person','x',?,?,1)");
  addUser.run(2, '0599000002', 'customer', 'active'); addUser.run(3, '0599000003', 'admin', 'blocked');
  for (const [hash, user] of [['one', 1], ['two', 2]]) upgraded.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,1)').run(hash, user);
  const bind = upgraded.prepare("INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash) VALUES(?,?,'k','a',1,?)");
  const mismatch = /push_subscription_session_owner_mismatch/;
  assert.throws(() => bind.run('foreign', 1, 'two'), mismatch, "a browser cannot be bound to another person's session");
  assert.throws(() => bind.run('ended', 1, 'gone'), mismatch, 'nor to a session that does not exist');
  bind.run('own', 1, 'one'); bind.run('unbound', 1, null);
  assert.throws(() => upgraded.exec("UPDATE push_subscriptions SET auth_session_hash = 'two' WHERE endpoint = 'own'"), mismatch);
  assert.throws(() => upgraded.exec("UPDATE push_subscriptions SET user_id = 2 WHERE endpoint = 'own'"), mismatch);
  upgraded.exec("UPDATE push_subscriptions SET user_id = 2, auth_session_hash = 'two' WHERE endpoint = 'own'"); // the browser changes hands
  upgraded.exec("DELETE FROM sessions WHERE token_hash = 'two'");
  assert.deepEqual(upgraded.prepare('SELECT endpoint FROM push_subscriptions').all().map(row => row.endpoint), ['unbound'], 'an ended session takes its browser with it');
  assert.match(upgraded.prepare("SELECT sql FROM sqlite_master WHERE name = 'courier_block_reviews'").get().sql, /'ride','parcel','freight','shop'/);
  assert.equal(upgraded.prepare('SELECT note FROM courier_block_reviews WHERE order_id = 99').get().note, 'pre-upgrade',
    'widening courier_block_reviews preserves existing rows');
  upgraded.exec(`INSERT INTO orders(id,customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at)
    VALUES(100,2,1,'ride',0,'ramallah','ramallah','A','B','0599000002','ride','standard',0,20,2,'in_transit',1,1);
    INSERT INTO courier_block_reviews(order_id,driver_id,blocked_by,service,from_status,trip_pay_cents,blocked_at,due_at,note)
    VALUES(100,1,3,'ride','in_transit',1000,1,2,'ride-review');`);
  assert.equal(upgraded.prepare('SELECT service FROM courier_block_reviews WHERE order_id = 100').get().service, 'ride');
  // A blocked administrator has no authority on this backend either, locked or unlocked (even with a stale active projection).
  const persistence = new Persistence({ sqlite: upgraded });
  const staff = { id: 3, role: 'admin', status: 'active' };
  assert.equal((await persistence.transaction(() => staffActor(persistence, staff, true), { commandId: 'blocked-staff' })).role, '');
  assert.equal((await staffActor(persistence, staff)).role, '');
  upgraded.close();
  console.log('Schema parity SQLite checks passed: guard replacement and fresh/upgraded indexes.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
