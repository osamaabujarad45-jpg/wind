// NTF-01 (08a): native_push_tokens.channel_set exists on a fresh SQLite database and is added to an older one.
// tests/pg-native-push-channel-set.mjs covers PostgreSQL (fresh, existing database, migration 59); pg-import.mjs the import.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';

const dir = mkdtempSync(join(tmpdir(), 'wind-channel-set-'));
const columns = db => db.prepare('PRAGMA table_info(native_push_tokens)').all().map(row => row.name);
try {
  const fresh = new DatabaseSync(join(dir, 'fresh.db'));
  initializeSqlite(fresh);
  assert.ok(columns(fresh).includes('channel_set'), 'a fresh database has channel_set');
  fresh.close();

  // An older database: create the table as it was before 08a, with a token in it, then start the current build twice.
  const older = new DatabaseSync(join(dir, 'older.db'));
  initializeSqlite(older);
  older.exec('ALTER TABLE native_push_tokens DROP COLUMN channel_set');
  assert.ok(!columns(older).includes('channel_set'));
  older.exec(`INSERT INTO users(id,phone,name,password,role,status,created_at) VALUES(1,'0599822998','Old','synthetic','driver','active',1);
    INSERT INTO sessions(token_hash,user_id,created_at) VALUES('${'a'.repeat(64)}',1,1);
    INSERT INTO native_push_tokens(token_hash,user_id,auth_session_hash,device_hash,platform,expo_push_token,created_at,updated_at)
      VALUES('${'b'.repeat(64)}',1,'${'a'.repeat(64)}','${'c'.repeat(64)}','android','ExpoPushToken[synthetic-old]',1,1);`);
  initializeSqlite(older);
  initializeSqlite(older);
  assert.ok(columns(older).includes('channel_set'), 'an older database gains channel_set');
  assert.equal(older.prepare('SELECT channel_set FROM native_push_tokens').get().channel_set, null, 'an existing token reads as an older build');
  assert.throws(() => older.prepare(`INSERT INTO native_push_tokens(token_hash,user_id,auth_session_hash,device_hash,platform,expo_push_token,created_at,updated_at,channel_set)
    VALUES('${'d'.repeat(64)}',1,'${'a'.repeat(64)}','${'e'.repeat(64)}','android','ExpoPushToken[synthetic-zero]',1,1,0)`).run(), /CHECK constraint failed/, 'channel_set 0 is refused, as on PostgreSQL');
  older.close();
  console.log('native push channel set (SQLite): fresh and upgraded databases passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
