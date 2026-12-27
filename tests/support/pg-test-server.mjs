// PostgreSQL fixture for executing existing HTTP assertions, without emulating SQLite internals.
// Verifies the real destination (loopback peer, fastship_test database, private/loopback server address, required major version)
// and schema ownership marker on the actual connection before any write and before cleanup.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../../server/db/persistence.ts';
import { initializePostgres } from '../../server/db/postgres-schema.ts';
import { DurableWorker } from '../../server/worker.ts';
import { verifyPostgresDestination } from './drill-owner.mjs';

let opened;
export async function openLegacyPgServer() {
  if (opened) return opened;
  opened = open();
  return opened;
}
// Every fixture schema is named by this module and stamped with an ownership comment, so cleanup can only drop one it created.
const ownSchema = /^wp03_legacy_[0-9a-f]{32}$/;

async function attestConnection(connectionString, requiredMajor) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await verifyPostgresDestination(client, connectionString, { requiredMajor });
  } finally {
    await client.end();
  }
}

async function dropOwnedSchema(connectionString, schema, ownerMarker, requiredMajor) {
  if (!ownSchema.test(schema)) throw new Error('Refusing to drop a schema this fixture did not create: ' + schema);
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await verifyPostgresDestination(client, connectionString, { requiredMajor });
    const desc = (await client.query("SELECT obj_description(oid, 'pg_namespace') AS marker FROM pg_namespace WHERE nspname = $1", [schema])).rows[0];
    if (!desc) return; // already absent
    if (desc.marker !== ownerMarker) {
      throw new Error(`Refusing to drop schema ${schema}: ownership marker mismatch (expected ${ownerMarker}, got ${desc.marker ?? 'none'})`);
    }
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await client.end();
  }
}

async function open() {
  const connectionString = process.env.WIND_TEST_DATABASE_URL ?? 'postgresql://fastship_test@127.0.0.1:55473/fastship_test';
  const requiredMajor = process.env.WIND_REQUIRE_PG_MAJOR || undefined;
  const runId = process.env.WIND_LEGACY_RUN_ID || `child-${process.pid}-${randomUUID().slice(0, 8)}`;
  const destination = await attestConnection(connectionString, requiredMajor);
  const schema = `wp03_legacy_${randomUUID().replaceAll('-', '')}`;
  const ownerMarker = `wind-legacy-fixture:${runId}:${schema}`;
  const fixture = new Persistence({ connectionString, pool: { options: `-c search_path=${schema},public` } });
  try {
    await initializePostgres(fixture, schema);
    await fixture.run(`COMMENT ON SCHEMA "${schema}" IS '${ownerMarker.replaceAll("'", "''")}'`);
  } catch (error) {
    await fixture.close().catch(() => {});
    await dropOwnedSchema(connectionString, schema, ownerMarker, requiredMajor).catch(() => {});
    throw error;
  }
  Object.assign(process.env, { NODE_ENV: 'test', WIND_DATABASE_URL: connectionString,
    WIND_POSTGRES_TEST_ONLY: '1', WIND_POSTGRES_TEST_SCHEMA: schema,
    // T37: the worker refuses an unconfigured VAPID subject; legacy parity suites send real Web Push
    // through the local fetch double, so the fixture supplies a synthetic operator subject.
    WIND_PUSH_SUBJECT: process.env.WIND_PUSH_SUBJECT ?? 'mailto:wind-push-suite@example.invalid' });
  const main = await import('../../server/main.ts');
  const worker = new DurableWorker(fixture);
  const drainOutbox = async () => {
    // Use the actual encryption/transport path and the fixture's fetch double. No timer races.
    for (let count = 0; count < 10_000; count++) {
      if (!(await worker.runOnce())) {
        const failed = await fixture.one("SELECT COUNT(*) AS count FROM outbox WHERE status IN ('pending','processing','review')");
        if (failed.count) throw new Error(`Legacy push fixture left ${failed.count} undelivered outbox rows`);
        return;
      }
    }
    throw new Error('Legacy push fixture exceeded bounded outbox drain');
  };
  let closed = false;
  const shutdown = async () => {
    if (closed) return;
    closed = true;
    try { await main.shutdown(); }
    finally {
      try { await fixture.close(); }
      // A cleanup failure must fail the gate without hiding an earlier assertion failure.
      finally { await dropOwnedSchema(connectionString, schema, ownerMarker, requiredMajor).catch(error => { console.error('Legacy fixture cleanup failed: ' + error.message); process.exitCode = 1; }); }
    }
  };
  const prepare = sql => {
    if (/\b(?:PRAGMA|sqlite_schema|sqlite_master)\b/i.test(sql)) throw new Error('SQLite-specific inspection requires separate PostgreSQL evidence');
    return { get: (...params) => fixture.one(sql, ...params), all: (...params) => fixture.all(sql, ...params),
      run: (...params) => fixture.run(sql, ...params) };
  };
  const db = { prepare, exec: sql => {
    if (/\b(?:PRAGMA|RAISE\s*\(|BEGIN IMMEDIATE)\b/i.test(sql)) throw new Error('SQLite-specific fixture SQL requires an explicit PostgreSQL adaptation');
    return fixture.run(sql);
  }, close: shutdown };
  console.log(`Legacy HTTP parity attested: ${JSON.stringify({ runId, schema, ...destination })}`);
  return { ...main, db, shutdown, drainOutbox, fixtureSchema: schema, destination };
}
