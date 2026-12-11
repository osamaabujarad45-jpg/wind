// NTF-01 (08a) on PostgreSQL: a fresh schema has native_push_tokens.channel_set, and an existing database from before
// migration 59 receives it (and the ledger row) on the next migration run.
import assert from 'node:assert/strict';
import { initializePostgres } from '../server/db/postgres-schema.ts';
import { freshPostgres } from './pg-support.mjs';

const { schema, database } = await freshPostgres('channelset');
const hasColumn = async () => !!(await database.one(`SELECT 1 FROM information_schema.columns
  WHERE table_schema = ? AND table_name = 'native_push_tokens' AND column_name = 'channel_set'`, schema));
try {
  assert.ok(await hasColumn(), 'a fresh schema has channel_set');
  await database.run('ALTER TABLE native_push_tokens DROP COLUMN channel_set');
  await database.run('DELETE FROM schema_migrations WHERE version = 59');
  await initializePostgres(database, schema);
  assert.ok(await hasColumn(), 'migration 59 adds channel_set to an existing database');
  assert.ok(await database.one('SELECT 1 FROM schema_migrations WHERE version = 59'), 'migration 59 is recorded');
  await initializePostgres(database, schema);
  await assert.rejects(database.run(`INSERT INTO native_push_tokens(token_hash,user_id,auth_session_hash,device_hash,platform,expo_push_token,created_at,updated_at,channel_set)
    VALUES(?,1,?,?,'android','ExpoPushToken[synthetic]',1,1,0)`, 'd'.repeat(64), 'e'.repeat(64), 'f'.repeat(64)), error => error.code === '23514', 'channel_set is a positive version (check_violation, not a foreign key)');
  console.log('native push channel set (PostgreSQL): fresh schema, migration 59 on an existing database passed');
} finally {
  await database.close();
}
