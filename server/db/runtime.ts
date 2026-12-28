import type { ClientBase } from 'pg';
import type { DatabaseSync } from 'node:sqlite';
import { Persistence } from './persistence.ts';

export type DbMode = 'sqlite' | 'postgres';

/** Phase 4: explicit WIND_DB_MODE isolation boundary. SQLite boots without PG; PG never opens :memory: SQLite. */
export function resolveDbMode(env: NodeJS.ProcessEnv = process.env): DbMode {
  const raw = env.WIND_DB_MODE?.trim().toLowerCase();
  const hasPgUrl = !!env.WIND_DATABASE_URL?.trim();
  if (raw) {
    if (raw !== 'sqlite' && raw !== 'postgres') {
      throw new Error(`Invalid WIND_DB_MODE (${raw}). Expected "sqlite" or "postgres".`);
    }
    if (raw === 'sqlite' && hasPgUrl) {
      throw new Error('WIND_DB_MODE=sqlite forbids WIND_DATABASE_URL');
    }
    if (raw === 'postgres' && !hasPgUrl) {
      throw new Error('WIND_DB_MODE=postgres requires WIND_DATABASE_URL');
    }
    return raw;
  }
  return hasPgUrl ? 'postgres' : 'sqlite';
}

// Test bootstrap registers its guard before importing main. Never import drill code into the server.
type TestPoolGuard = { connectionString: string; schema: string; onConnect: (client: ClientBase) => Promise<void> };
let testGuard: TestPoolGuard | undefined;
export function registerPostgresTestGuard(guard: TestPoolGuard) {
  if (process.env.NODE_ENV !== 'test' || process.env.WIND_POSTGRES_TEST_ONLY !== '1' || testGuard)
    throw new Error('PostgreSQL test guard requires a fresh isolated test process');
  testGuard = guard;
}

/** PostgreSQL is an isolated test target until WP03 schema/import acceptance. Never auto-fail over writes. */
export function runtimePersistence(sqlite?: DatabaseSync, env: NodeJS.ProcessEnv = process.env) {
  const mode = resolveDbMode(env);
  const connectionString = env.WIND_DATABASE_URL;
  if (mode === 'sqlite') {
    if (env.WIND_POSTGRES_STAGING === '1') throw new Error('WP16 staging requires WIND_DATABASE_URL');
    return new Persistence({ sqlite });
  }
  if (sqlite) throw new Error('PostgreSQL mode must not receive a SQLite handle');
  if (env.WIND_POSTGRES_STAGING === '1') {
    const url = new URL(connectionString!);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !host || host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') || host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('::ffff:7f') || host.startsWith('::ffff:127.'))
      throw new Error('WP16 staging requires a non-loopback PostgreSQL URL');
    if ([...url.searchParams.keys()].some(key => key !== 'sslmode') || url.searchParams.getAll('sslmode').length !== 1 || url.searchParams.get('sslmode') !== 'verify-full')
      throw new Error('WP16 staging requires sslmode=verify-full with no other URL options');
    return new Persistence({ connectionString, pool: { options: '-c search_path=wp16_staging,public', ssl: { rejectUnauthorized: true } } });
  }
  if (env.NODE_ENV !== 'test' || env.WIND_POSTGRES_TEST_ONLY !== '1')
    throw new Error('PostgreSQL API cutover is gated on WP03 schema/import parity; isolated tests require NODE_ENV=test and WIND_POSTGRES_TEST_ONLY=1');
  const url = new URL(connectionString!);
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) throw new Error('WP02 PostgreSQL API tests require loopback');
  const schema = env.WIND_POSTGRES_TEST_SCHEMA;
  if (!schema || !/^wp0[0-9]_[a-z0-9_]{1,48}$/.test(schema)) throw new Error('Invalid isolated PostgreSQL test schema');
  if (env.WIND_POSTGRES_TEST_GUARD && !testGuard) throw new Error('Missing PostgreSQL fixture guard');
  if (testGuard && (testGuard.schema !== schema || testGuard.connectionString !== connectionString))
    throw new Error('PostgreSQL test guard is bound to another fixture');
  const pool = { options: `-c search_path=${schema},public`, ...(testGuard && { onConnect: testGuard.onConnect }) };
  return new Persistence({ connectionString, pool });
}
