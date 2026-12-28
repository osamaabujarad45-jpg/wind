// PostgreSQL fixture for executing existing HTTP assertions, without emulating SQLite internals.
// Verifies the real destination (loopback peer, fastship_test database, private/loopback server address, required major version)
// and schema ownership marker on the actual connection before any write and before cleanup.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { registerPostgresTestGuard } from '../../server/db/runtime.ts';
import { Persistence } from '../../server/db/persistence.ts';
import { initializePostgres } from '../../server/db/postgres-schema.ts';
import { DurableWorker } from '../../server/worker.ts';
import { ownedSchemaHook, verifyPostgresDestination } from './drill-owner.mjs';

let opened;
export async function openLegacyPgServer() {
  if (opened) return opened;
  opened = open();
  return opened;
}
// Every fixture schema is named by this module and stamped with an ownership comment, so cleanup can only drop one it created.
const ownSchema = /^wp03_legacy_[0-9a-f]{32}$/;

async function createOwnedSchema(connectionString, schema, ownerMarker, requiredMajor) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const expectedDestination = process.env.WIND_LEGACY_EXPECTED_DESTINATION
      ? JSON.parse(process.env.WIND_LEGACY_EXPECTED_DESTINATION) : undefined;
    if (process.env.WIND_LEGACY_RUN_ID && !expectedDestination) throw new Error('Missing legacy wrapper destination');
    const destination = await verifyPostgresDestination(client, connectionString, { requiredMajor, expectedDestination });
    await client.query('BEGIN');
    // A name collision must never make another schema eligible for our cleanup.
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`COMMENT ON SCHEMA "${schema}" IS '${ownerMarker.replaceAll("'", "''")}'`);
    const marker = (await client.query("SELECT obj_description(oid, 'pg_namespace') AS marker FROM pg_namespace WHERE nspname = $1", [schema])).rows[0]?.marker;
    if (marker !== ownerMarker) throw new Error(`Dedicated PostgreSQL fixture marker was not persisted for ${schema}`);
    await client.query('COMMIT');
    return destination;
  } finally { await client.end(); }
}

async function dropOwnedSchema(connectionString, schema, ownerMarker, requiredMajor, expectedDestination) {
  if (!ownSchema.test(schema)) throw new Error('Refusing to drop a schema this fixture did not create: ' + schema);
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await verifyPostgresDestination(client, connectionString, { requiredMajor, expectedDestination });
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
  const schema = `wp03_legacy_${randomUUID().replaceAll('-', '')}`;
  const ownerMarker = `wind-legacy-fixture:${runId}:${schema}`;
  const destination = await createOwnedSchema(connectionString, schema, ownerMarker, requiredMajor);
  const onConnect = ownedSchemaHook(connectionString, { requiredMajor, schema, ownerMarker, expectedDestination: destination });
  const fixture = new Persistence({ connectionString, poolSize: 4, pool: {
    options: `-c search_path=${schema},public -c application_name=wind-legacy-${runId}`,
    onConnect,
  } });
  let fixtureClosed = false;
  const cleanupFixture = async () => {
    if (fixtureClosed) return;
    fixtureClosed = true;
    let firstError;
    try { await fixture.close(); }
    catch (error) { firstError = error; }
    try { await dropOwnedSchema(connectionString, schema, ownerMarker, requiredMajor, destination); }
    catch (error) { firstError ??= error; }
    if (firstError) throw firstError;
  };
  try {
    await initializePostgres(fixture, schema);
  } catch (error) {
    let cleanupError;
    try { await cleanupFixture(); }
    catch (dropError) { cleanupError = dropError; }
    if (cleanupError) throw new Error(`${error.message}; fixture cleanup refused or failed: ${cleanupError.message}`, { cause: error });
    throw error;
  }
  let main;
  try {
    Object.assign(process.env, { NODE_ENV: 'test', WIND_DATABASE_URL: connectionString,
      WIND_POSTGRES_TEST_ONLY: '1', WIND_POSTGRES_TEST_SCHEMA: schema, WIND_POSTGRES_TEST_GUARD: 'legacy',
      // T37: the worker refuses an unconfigured VAPID subject; legacy parity suites send real Web Push
      // through the local fetch double, so the fixture supplies a synthetic operator subject.
      WIND_PUSH_SUBJECT: process.env.WIND_PUSH_SUBJECT ?? 'mailto:wind-push-suite@example.invalid' });
    registerPostgresTestGuard({ connectionString, schema, onConnect });
    main = await import('../../server/main.ts');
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
        // A cleanup failure must fail the gate without hiding an earlier assertion failure.
        await cleanupFixture().catch(error => { console.error('Legacy fixture cleanup failed: ' + error.message); process.exitCode = 1; });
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
    // Exercise the API pool before reporting a successful fixture attestation.
    await main.persistence.one('SELECT 1 AS ready');
    console.log(`Legacy HTTP parity attested: ${JSON.stringify({ runId, schema, ...destination })}`);
    return { ...main, db, shutdown, drainOutbox, fixtureSchema: schema, destination };
  } catch (error) {
    if (main) await main.shutdown().catch(shutdownError => { error.message += `; API shutdown failed: ${shutdownError.message}`; });
    await cleanupFixture().catch(cleanupError => { error.message += `; fixture cleanup failed: ${cleanupError.message}`; });
    throw error;
  }
}
