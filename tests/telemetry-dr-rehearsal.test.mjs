import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, statSync, utimesSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';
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
let journeyApi;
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

  // 4. P65.3: one business journey from a restored copy. The live server writes the journey, an online backup is taken
  // while it still runs, the rehearsal must say GO, and a fresh server process on the restored copy serves real traffic.
  const journeyPath = join(dir, 'journey.db'), restoredPath = join(dir, 'restored.db');
  const journeyPassword = 'Synthetic-restore-12345';
  const seed = new DatabaseSync(journeyPath);
  let driverId;
  try {
    initializeSqlite(seed);
    const hashed = await hashPassword(journeyPassword), at = Date.now();
    const insert = seed.prepare('INSERT INTO users (phone,name,password,role,status,vehicle,created_at) VALUES (?,?,?,?,?,?,?)');
    insert.run('0599182001', 'Restore admin', hashed, 'admin', 'active', null, at);
    insert.run('0599182002', 'Restore customer', hashed, 'customer', 'active', null, at);
    driverId = Number(insert.run('0599182003', 'Restore driver', hashed, 'driver', 'pending', 'car', at).lastInsertRowid);
  } finally { seed.close(); }
  const signIn = phone => call('/auth/login', { body: { phone, password: journeyPassword } });
  journeyApi = await startApiProcess({ DB_PATH: journeyPath });
  api = journeyApi;
  const journeyAdmin = await signIn('0599182001');
  const approved = await call(`/admin/users/${driverId}/approve`, { token: journeyAdmin.token, body: {} });
  assert.equal(approved.status, 'active', 'the operator approves the pending driver through the API');
  const journeyCustomer = await signIn('0599182002'), journeyDriver = await signIn('0599182003');
  const booked = await call('/orders', { token: journeyCustomer.token, body: { requestId: randomUUID(), service: 'parcel', pickupCity: 'ramallah',
    dropoffCity: 'nablus', option: 'small', shared: false, contact: '0599182002', detail: 'Synthetic restore box', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff' } });
  const accepted = await call(`/jobs/${booked.id}/accept`, { token: journeyDriver.token, body: {} });
  assert.equal(accepted.status, 'assigned');
  assert.equal(accepted.driverId, driverId);
  const charge = await call('/admin/cash/adjustment', { token: journeyAdmin.token,
    body: { driverId, amountCents: 700, reason: 'Synthetic restore charge', intent: 'charge', requestId: randomUUID() } });
  assert.equal(charge.amountCents, 700);
  // Online backup of the database the live server still holds open (WAL), then the source server goes away.
  const live = new DatabaseSync(journeyPath, { readOnly: true });
  try { await backup(live, restoredPath); } finally { live.close(); }
  await journeyApi.stop();
  journeyApi = undefined;
  api = undefined;
  const restoredRehearsal = await runSqliteDrRehearsal(restoredPath);
  assert.equal(restoredRehearsal.stopGo, 'GO', JSON.stringify(restoredRehearsal));
  assert.equal(restoredRehearsal.users, 3);
  assert.equal(restoredRehearsal.activeOrders, 1);
  assert.equal(restoredRehearsal.cashEntries, 1);
  assert.equal(restoredRehearsal.totalCashEntriesCents, 700);

  journeyApi = await startApiProcess({ DB_PATH: restoredPath });
  api = journeyApi;
  // A session issued before the backup still authenticates, and the persisted passwords sign in again.
  assert.equal((await call('/me', { token: journeyCustomer.token })).user.phone, '0599182002');
  const restoredCustomer = await signIn('0599182002'), restoredDriver = await signIn('0599182003'), restoredAdmin = await signIn('0599182001');
  const restoredOrder = await call(`/orders/${booked.id}`, { token: restoredCustomer.token });
  assert.equal(restoredOrder.status, 'assigned');
  assert.equal(restoredOrder.driverId, driverId);
  const restoredCash = await call('/driver/cash', { token: restoredDriver.token });
  assert.equal(restoredCash.owedCents, 700, 'restored cash balance preserves owedCents');
  assert.equal(restoredCash.adjustmentsCents, 700, 'restored cash balance preserves adjustmentsCents');
  assert.equal(restoredCash.remittedCents, 0, 'restored cash balance starts with zero remittedCents');
  assert.equal(restoredCash.pendingCents, 0, 'restored cash balance starts with zero pendingCents');
  assert.ok(restoredCash.entries.some(entry => entry.id === charge.id && entry.amountCents === 700), JSON.stringify(restoredCash.entries));
  // Authoritative mutations on the restored copy: the driver advances the job and settles a cash handover.
  const atPickup = await call(`/orders/${booked.id}/advance`, { token: restoredDriver.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
  assert.equal(atPickup.status, 'at_pickup');
  assert.equal((await call(`/orders/${booked.id}`, { token: restoredCustomer.token })).status, 'at_pickup');
  const remittance = await call('/admin/cash/remittance', { token: restoredAdmin.token,
    body: { driverId, amountCents: 300, note: 'Synthetic restore handover', requestId: randomUUID() } });
  assert.equal(remittance.status, 'pending');
  const confirmed = await call(`/driver/cash/${remittance.id}/confirm`, { token: restoredDriver.token, body: { decision: 'confirm' } });
  assert.equal(confirmed.status, 'confirmed');
  const settledCash = await call('/driver/cash', { token: restoredDriver.token });
  assert.equal(settledCash.owedCents, 400, 'confirmed remittance lowers restored owedCents');
  assert.equal(settledCash.remittedCents, 300, 'confirmed remittance updates restored remittedCents');
  assert.equal(settledCash.adjustmentsCents, 700, 'restored adjustmentsCents stays intact after remittance');
  await journeyApi.stop();
  journeyApi = undefined;
  api = undefined;
  const restoredDb = new DatabaseSync(restoredPath, { readOnly: true });
  try {
    assert.equal(restoredDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(restoredDb.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(restoredDb.prepare('SELECT status FROM orders WHERE id=?').get(booked.id).status, 'at_pickup');
    assert.equal(restoredDb.prepare("SELECT COUNT(*) AS count FROM cash_entries WHERE status='confirmed'").get().count, 2);
  } finally { restoredDb.close(); }
  const sourceDb = new DatabaseSync(journeyPath, { readOnly: true });
  try {
    assert.equal(sourceDb.prepare('SELECT status FROM orders WHERE id=?').get(booked.id).status, 'assigned', 'restored-copy traffic never reaches the source');
    assert.equal(sourceDb.prepare('SELECT COUNT(*) AS count FROM cash_entries').get().count, 1);
  } finally { sourceDb.close(); }
  assert.equal((await runSqliteDrRehearsal(restoredPath)).stopGo, 'GO', 'the restored copy stays consistent after live traffic');

  console.log('Operational telemetry, isolated SQLite DR rehearsal and restored-copy business journey passed');
} finally {
  try { openWalWriter?.close(); } catch { /* ignore */ }
  if (journeyApi && journeyApi !== api) await journeyApi.stop();
  if (api) await api.stop();
  rmSync(dir, { recursive: true, force: true });
}
