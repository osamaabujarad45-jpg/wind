import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { normalizeRouteGroup, isLongPollRoute, OperationalTelemetry } from '../server/domain/telemetry.ts';
import { runSqliteDrRehearsal } from '../server/domain/dr-rehearsal.ts';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { hashPassword } from '../server/domain/passwords.ts';
import { apiCaller } from './support/api.mjs';
import { startApiProcess } from './support/api-process.mjs';

assert.equal(normalizeRouteGroup('/api/orders/123'), '/api/orders/:id');
assert.equal(normalizeRouteGroup('/api/orders/550e8400-e29b-41d4-a716-446655440000'), '/api/orders/:id');
assert.equal(normalizeRouteGroup(`/api/track/${'a'.repeat(64)}/eta`), '/api/track/:token/eta');
assert.equal(normalizeRouteGroup('/api/orders/0599123456'), '/api/orders/:id');
assert.equal(isLongPollRoute('/api/orders/123/live'), true);
assert.equal(isLongPollRoute(`/api/track/${'a'.repeat(64)}/live`), true);

const telemetry = new OperationalTelemetry({ maxSamples: 8 });
for (let i = 1; i <= 10; i++) telemetry.record({ pathname: '/api/route', status: i === 10 ? 500 : i === 9 ? 404 : 200, durationMs: i });
telemetry.record({ pathname: '/api/orders/1/live', status: 200, durationMs: 20_000 });
let snapshot = telemetry.snapshot(5_000);
assert.equal(snapshot.latencySamples, 8);
assert.deepEqual(snapshot.latencyMs, { p50: 6, p95: 10, p99: 10, max: 10 });
assert.equal(snapshot.status2xx, 9);
assert.equal(snapshot.status4xx, 1);
assert.equal(snapshot.status5xx, 1);
assert.equal(snapshot.longPollCount, 1);
assert.equal(snapshot.byRoute['/api/orders/:id/live'].p95Ms, null);
const empty = new OperationalTelemetry().snapshot();
assert.equal(empty.latencyMs, null);

const dir = mkdtempSync(join(tmpdir(), 'wind-telemetry-dr-'));
const dbPath = join(dir, 'wind.db');
const marker = join(dir, 'last-ok');
writeFileSync(marker, 'ok');
let api;
try {
  const fixture = new DatabaseSync(dbPath);
  initializeSqlite(fixture);
  const password = await hashPassword('secret1');
  const now = Date.now();
  fixture.prepare("INSERT INTO users (phone,name,password,role,status,created_at) VALUES (?,?,?,?,?,?)")
    .run('0599181001', 'Runtime admin', password, 'admin', 'active', now);
  fixture.prepare("INSERT INTO users (phone,name,password,role,status,created_at) VALUES (?,?,?,?,?,?)")
    .run('0599181002', 'Runtime customer', password, 'customer', 'active', now);
  const adminId = fixture.prepare("SELECT id FROM users WHERE phone='0599181001'").get().id;
  const customerId = fixture.prepare("SELECT id FROM users WHERE phone='0599181002'").get().id;
  fixture.prepare(`INSERT INTO orders (customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
    VALUES (?, 'parcel', 0, 'ramallah', 'nablus', '', '', '0599181002', 'Fixture', 'small', 0, 25, 'completed', ?, ?)`)
    .run(customerId, now - 2_000, now - 1_000);
  fixture.prepare(`INSERT INTO cash_entries (driver_id,kind,amount_cents,note,status,recorded_by,created_at)
    VALUES (?, 'adjustment', 500, 'Fixture', 'confirmed', ?, ?)`)
    .run(customerId, adminId, now - 500);
  fixture.close();
  api = await startApiProcess({ DB_PATH: dbPath, WIND_BACKUP_MARKER: marker });
  let call = apiCaller(() => api.base);
  const signedIn = await call('/auth/login', { body: { phone: '0599181001', password: 'secret1' } });
  const customer = await call('/auth/login', { body: { phone: '0599181002', password: 'secret1' } });
  const runtime = await call('/admin/runtime', { token: signedIn.token });
  assert.ok(runtime.telemetry.http.totalRequests > 0);
  assert.ok(runtime.telemetry.http.latencyMs.p95 >= 0);
  assert.equal(runtime.telemetry.backup.configured, true);
  assert.equal(runtime.telemetry.backup.markerFresh, true);
  assert.equal(runtime.telemetry.dispatch.available, false);
  await call('/admin/runtime', { token: customer.token, expect: 403 });
  const ready = await call('/ready');
  assert.equal(ready.ok, true);
  const staleAt = Date.now() - 27 * 60 * 60_000;
  utimesSync(marker, staleAt / 1000, staleAt / 1000);
  const stale = await call('/admin/runtime', { token: signedIn.token });
  assert.equal(stale.telemetry.backup.markerFresh, false);
  assert.ok(stale.telemetry.backup.ageSeconds > stale.telemetry.backup.maxAgeSeconds);
  await api.stop();

  const before = statSync(dbPath);
  const rehearsal = runSqliteDrRehearsal(dbPath);
  assert.equal(rehearsal.stopGo, 'GO');
  assert.equal(rehearsal.integrityOk, true);
  assert.equal(rehearsal.foreignKeyViolations, 0);
  assert.equal(rehearsal.users, 2);
  assert.equal(rehearsal.orders, 1);
  assert.equal(rehearsal.completedOrders, 1);
  assert.equal(rehearsal.cashEntries, 1);
  assert.equal(rehearsal.totalOrderPriceIls, 25);
  assert.equal(rehearsal.totalCashEntriesCents, 500);
  assert.equal(statSync(dbPath).size, before.size);
  assert.equal(statSync(dbPath).mtimeMs, before.mtimeMs);

  const corrupt = join(dir, 'corrupt.db');
  copyFileSync(dbPath, corrupt);
  const corruptDb = new DatabaseSync(corrupt);
  corruptDb.prepare('UPDATE orders SET price=-1').run();
  corruptDb.close();
  const noGo = runSqliteDrRehearsal(corrupt);
  assert.equal(noGo.stopGo, 'NO_GO');
  assert.ok(noGo.reasons.length);
  const cli = spawnSync(process.execPath, ['scripts/dr-rehearsal-check.mjs', '--db', corrupt, '--json'], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).stopGo, 'NO_GO');
  const missing = spawnSync(process.execPath, ['scripts/dr-rehearsal-check.mjs'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  console.log('Operational telemetry and isolated SQLite DR rehearsal passed');
} finally {
  if (api) await api.stop();
  rmSync(dir, { recursive: true, force: true });
}
