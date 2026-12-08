import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, statSync, utimesSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { normalizeRouteGroup, isLongPollRoute, OperationalTelemetry } from '../server/domain/telemetry.ts';
import { EXPECTED_SQLITE_SCHEMA_VERSION, runSqliteDrRehearsal } from '../server/domain/dr-rehearsal.ts';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { hashPassword } from '../server/domain/passwords.ts';
import { apiCaller } from './support/api.mjs';
import { startApiProcess } from './support/api-process.mjs';

const cliPath = fileURLToPath(new URL('../scripts/dr-rehearsal-check.mjs', import.meta.url));

// 1. Route normalization & strict long-poll classification (zero PII, no metric poisoning on malformed paths)
assert.equal(normalizeRouteGroup('/api/orders/123'), '/api/orders/:id');
assert.equal(normalizeRouteGroup('/api/orders/550e8400-e29b-41d4-a716-446655440000'), '/api/orders/:id');
assert.equal(normalizeRouteGroup(`/api/track/${'a'.repeat(64)}/eta`), '/api/track/:token/eta');
assert.equal(normalizeRouteGroup('/api/orders/0599123456'), '/api/orders/:id');
assert.equal(isLongPollRoute('/api/orders/123/live'), true);
assert.equal(isLongPollRoute(`/api/track/${'a'.repeat(64)}/live`), true);
assert.equal(isLongPollRoute('/api/orders/not-id/live'), false, 'non-numeric order ID cannot poison long-poll count');
assert.equal(isLongPollRoute('/api/orders/123/live/extra'), false, 'trailing segments cannot poison long-poll count');
assert.equal(isLongPollRoute('/api/orders/123/live/'), false, 'trailing slash 404 cannot poison long-poll count');
assert.equal(isLongPollRoute('/api/orders//123/live'), false, 'repeated slash 404 cannot poison long-poll count');
assert.equal(isLongPollRoute('/api/track/short/live'), false, 'non-64-hex token cannot poison long-poll count');
assert.equal(isLongPollRoute(`/api/track/${'a'.repeat(64)}/live/`), false, 'trailing slash on track live cannot poison long-poll count');
assert.equal(isLongPollRoute(`/api/track//${'a'.repeat(64)}/live`), false, 'repeated slash on track live cannot poison long-poll count');
assert.equal(normalizeRouteGroup('/api/orders/123/live/'), '/api/orders/:id', 'trailing slash live 404 does not bucket under /live');

const telemetry = new OperationalTelemetry({ maxSamples: 8, maxRoutes: 3 });
for (let i = 1; i <= 10; i++) telemetry.record({ pathname: '/api/route', status: i === 10 ? 500 : i === 9 ? 404 : 200, durationMs: i });
telemetry.record({ pathname: '/api/orders/1/live', status: 200, durationMs: 20_000 });
telemetry.record({ pathname: '/api/orders/not-id/live', status: 404, durationMs: 2 });
let snapshot = telemetry.snapshot(5_000);
assert.equal(snapshot.latencySamples, 8);
assert.equal(snapshot.longPollCount, 1, 'malformed /live 404 is not counted as a long poll');
assert.equal(snapshot.status2xx, 9);
assert.equal(snapshot.status4xx, 2);
assert.equal(snapshot.status5xx, 1);
assert.equal(snapshot.byRoute['/api/orders/:id/live'].p95Ms, null);

// Route-cap eviction folds overflow cleanly into '/api/other' without fragmenting onto 'other'.
telemetry.record({ pathname: '/api/price', status: 200, durationMs: 4 });
telemetry.record({ pathname: '/api/health', status: 200, durationMs: 5 });
snapshot = telemetry.snapshot(6_000);
assert.ok(Object.keys(snapshot.byRoute).length <= 3, 'route map stays strictly bounded by maxRoutes');
assert.equal('other' in snapshot.byRoute, false, 'overflow uses /api/other, never fragmented bare other key');
assert.ok('/api/other' in snapshot.byRoute, 'overflow folds into /api/other');

const empty = new OperationalTelemetry().snapshot();
assert.equal(empty.latencyMs, null);

// 2. Integration: /api/admin/runtime telemetry, fresh/stale/future clock-skew backup marker, /ready unchanged
const dir = mkdtempSync(join(tmpdir(), 'wind-telemetry-dr-'));
const dbPath = join(dir, 'wind.db');
const marker = join(dir, 'last-ok');
writeFileSync(marker, 'ok');
let api;
let openWalWriter;
try {
  const fixture = new DatabaseSync(dbPath);
  try {
    initializeSqlite(fixture);
    const password = await hashPassword('secret1');
    const now = Date.now();
    fixture.prepare('INSERT INTO users (phone,name,password,role,status,created_at) VALUES (?,?,?,?,?,?)')
      .run('0599181001', 'Runtime admin', password, 'admin', 'active', now);
    fixture.prepare('INSERT INTO users (phone,name,password,role,status,created_at) VALUES (?,?,?,?,?,?)')
      .run('0599181002', 'Runtime customer', password, 'customer', 'active', now);
    const adminId = fixture.prepare("SELECT id FROM users WHERE phone='0599181001'").get().id;
    const customerId = fixture.prepare("SELECT id FROM users WHERE phone='0599181002'").get().id;
    fixture.prepare(`INSERT INTO orders (customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
      VALUES (?, 'parcel', 0, 'ramallah', 'nablus', '', '', '0599181002', 'Fixture', 'small', 0, 25, 'completed', ?, ?)`)
      .run(customerId, now - 2_000, now - 1_000);
    fixture.prepare(`INSERT INTO cash_entries (driver_id,kind,amount_cents,note,status,recorded_by,created_at)
      VALUES (?, 'adjustment', 500, 'Fixture', 'confirmed', ?, ?)`)
      .run(customerId, adminId, now - 500);
  } finally {
    fixture.close();
  }

  api = await startApiProcess({ DB_PATH: dbPath, WIND_BACKUP_MARKER: marker });
  const call = apiCaller(() => api.base);
  const signedIn = await call('/auth/login', { body: { phone: '0599181001', password: 'secret1' } });
  const customer = await call('/auth/login', { body: { phone: '0599181002', password: 'secret1' } });
  const runtime = await call('/admin/runtime', { token: signedIn.token });
  assert.ok(runtime.telemetry.http.totalRequests > 0);
  assert.ok(runtime.telemetry.http.latencyMs.p95 >= 0);
  assert.equal(runtime.telemetry.backup.configured, true);
  assert.equal(runtime.telemetry.backup.markerFresh, true);
  assert.equal(runtime.telemetry.backup.clockSkew, false);
  assert.equal(runtime.telemetry.dispatch.available, false);
  await call('/admin/runtime', { token: customer.token, expect: 403 });
  const ready = await call('/ready');
  assert.equal(ready.ok, true);

  // Stale backup marker
  const staleAt = Date.now() - 27 * 60 * 60_000;
  utimesSync(marker, staleAt / 1000, staleAt / 1000);
  const stale = await call('/admin/runtime', { token: signedIn.token });
  assert.equal(stale.telemetry.backup.markerFresh, false);
  assert.ok(stale.telemetry.backup.ageSeconds > stale.telemetry.backup.maxAgeSeconds);

  // Future backup marker (clock skew) is treated as stale consistently across backupStatus() and /admin/stats backupStale.
  const futureAt = Date.now() + 10 * 60_000;
  utimesSync(marker, futureAt / 1000, futureAt / 1000);
  const skewed = await call('/admin/runtime', { token: signedIn.token });
  assert.equal(skewed.telemetry.backup.clockSkew, true);
  assert.equal(skewed.telemetry.backup.markerFresh, false);
  assert.ok(skewed.telemetry.backup.ageSeconds < 0);
  const skewedStats = await call('/admin/stats', { token: signedIn.token });
  assert.equal(skewedStats.backupStale, true, 'dashboard backupStale agrees with runtime future-marker clock skew');

  await api.stop();
  api = undefined;

  // 3. Isolated online SQLite backup DR rehearsal (including live open WAL writer)
  openWalWriter = new DatabaseSync(dbPath);
  openWalWriter.exec('PRAGMA journal_mode = WAL');
  openWalWriter.prepare("INSERT INTO security_events (actor_id, order_id, action, created_at) VALUES (1, 1, 'dr_wal_probe', ?)").run(Date.now());
  const before = statSync(dbPath);
  const rehearsal = await runSqliteDrRehearsal(dbPath);
  assert.equal(rehearsal.stopGo, 'GO', JSON.stringify(rehearsal));
  assert.equal(rehearsal.snapshotMethod, 'sqlite_online_backup');
  assert.equal(rehearsal.schemaVersion, EXPECTED_SQLITE_SCHEMA_VERSION);
  assert.equal(rehearsal.integrityOk, true);
  assert.equal(rehearsal.foreignKeyViolations, 0);
  assert.equal(rehearsal.users, 2);
  assert.equal(rehearsal.orders, 1);
  assert.equal(rehearsal.completedOrders, 1);
  assert.equal(rehearsal.cashEntries, 1);
  assert.equal(rehearsal.totalOrderPriceIls, 25);
  assert.equal(rehearsal.totalCashEntriesCents, 500);
  assert.ok(typeof rehearsal.recoveryPointAt === 'number' && rehearsal.recoveryPointAt > 0);
  assert.equal(statSync(dbPath).size, before.size);
  assert.equal(statSync(dbPath).mtimeMs, before.mtimeMs);
  openWalWriter.close();
  openWalWriter = undefined;

  // Direct API timeout validation (NaN, 0, -1 -> NO_GO)
  for (const badMs of [Number.NaN, 0, -5]) {
    const badTimeout = await runSqliteDrRehearsal(dbPath, { maxRecoveryMs: badMs });
    assert.equal(badTimeout.stopGo, 'NO_GO');
    assert.ok(badTimeout.reasons.includes('invalid_max_recovery_ms'));
  }

  // Minimal 4-table database / wrong schema version / empty recovery point MUST return NO_GO.
  const minimalPath = join(dir, 'minimal.db');
  const minimalDb = new DatabaseSync(minimalPath);
  try {
    minimalDb.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY);
      CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, driver_id INTEGER, price INTEGER, status TEXT, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE cash_entries (id INTEGER PRIMARY KEY, driver_id INTEGER, amount_cents INTEGER, created_at INTEGER);
      CREATE TABLE security_events (id INTEGER PRIMARY KEY, created_at INTEGER);
    `);
  } finally {
    minimalDb.close();
  }
  const minimalResult = await runSqliteDrRehearsal(minimalPath);
  assert.equal(minimalResult.stopGo, 'NO_GO');
  assert.ok(minimalResult.reasons.some(r => r.startsWith('unexpected_schema_version:')));
  assert.ok(minimalResult.reasons.some(r => r.startsWith('missing_core_tables:')));

  // Empty full-schema DB without recovery point returns NO_GO by default (missing_recovery_point).
  const emptySchemaPath = join(dir, 'empty-schema.db');
  const emptySchemaDb = new DatabaseSync(emptySchemaPath);
  try {
    initializeSqlite(emptySchemaDb);
  } finally {
    emptySchemaDb.close();
  }
  const emptyResult = await runSqliteDrRehearsal(emptySchemaPath);
  assert.equal(emptyResult.stopGo, 'NO_GO');
  assert.equal(emptyResult.recoveryPointAt, null);
  assert.ok(emptyResult.reasons.includes('missing_recovery_point'));

  // Negative price / corrupted financial invariant returns NO_GO and CLI exits 1.
  const corrupt = join(dir, 'corrupt.db');
  copyFileSync(dbPath, corrupt);
  const corruptDb = new DatabaseSync(corrupt);
  try {
    corruptDb.prepare('UPDATE orders SET price=-1').run();
  } finally {
    corruptDb.close();
  }
  const noGo = await runSqliteDrRehearsal(corrupt);
  assert.equal(noGo.stopGo, 'NO_GO');
  assert.ok(noGo.reasons.includes('negative_order_price'));

  const cliOk = spawnSync(process.execPath, [cliPath, '--db', dbPath, '--json'], { encoding: 'utf8' });
  assert.equal(cliOk.status, 0, cliOk.stderr);
  assert.equal(JSON.parse(cliOk.stdout).stopGo, 'GO');

  const cliFail = spawnSync(process.execPath, [cliPath, '--db', corrupt, '--json'], { encoding: 'utf8' });
  assert.equal(cliFail.status, 1, cliFail.stderr);
  assert.equal(JSON.parse(cliFail.stdout).stopGo, 'NO_GO');

  // Strict CLI arg rejection (missing, stray positional, short flag, duplicate, bad max-ms -> exit 2).
  for (const badArgs of [
    [],
    ['--db', dbPath, 'typo'],
    ['--db', dbPath, '-x'],
    ['--db', '--json'],
    ['--db', dbPath, '--max-ms', '0'],
  ]) {
    const res = spawnSync(process.execPath, [cliPath, ...badArgs], { encoding: 'utf8' });
    assert.equal(res.status, 2, `args ${JSON.stringify(badArgs)} must exit 2 (got ${res.status})`);
  }

  console.log('Operational telemetry and isolated SQLite DR rehearsal passed');
} finally {
  try { openWalWriter?.close(); } catch { /* ignore */ }
  if (api) await api.stop();
  rmSync(dir, { recursive: true, force: true });
}
