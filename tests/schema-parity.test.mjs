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
  assert.throws(() => resolve.run('disputed', Date.now(), 1, '  no  ', officeDecision.id), /append-only/, 'office decision needs five characters after trimming');
  assert.equal(resolve.run('disputed', Date.now(), 1, 'Counted short at the office', officeDecision.id).changes, 1,
    'office resolves a pre-upgrade pending remittance');
  assert.throws(() => upgraded.prepare("UPDATE cash_entries SET status = 'confirmed', decided_at = ? WHERE id = ?").run(Date.now(), driverDecision.id),
    /append-only/, 'a decided entry stays final');
  assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version, 3, 'upgraded schema remains readable by the previous release');
  upgraded.close();
  console.log('Schema parity SQLite checks passed: guard replacement and fresh/upgraded indexes.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
