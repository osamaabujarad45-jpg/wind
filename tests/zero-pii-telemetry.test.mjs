// Phases 3-5: WIND_DB_MODE isolation boundary, additive GET /api/runtime/flags (preserving vc77 /api/runtime/configuration),
// 14+ explicit telemetry route buckets, and 500+ adversarial zero-PII URL fuzz checks.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveDbMode, runtimePersistence } from '../server/db/runtime.ts';
import { diagnosticsSummary, registerRuntimeRoutes, runtimeFlagsSnapshot } from '../server/domain/runtime-readiness.ts';
import { normalizeRouteGroup, OperationalTelemetry } from '../server/domain/telemetry.ts';
import { logServerError } from '../server/domain/diagnostics.ts';
import { createDiagnosticBuffer, readDiagnostics } from '../src/client-diagnostics.ts';
import { randomUUID } from 'node:crypto';

// 1. Phase 4: WIND_DB_MODE isolation boundary.
{
  assert.equal(resolveDbMode({}), 'sqlite');
  assert.equal(resolveDbMode({ WIND_DB_MODE: 'sqlite' }), 'sqlite');
  assert.equal(resolveDbMode({ WIND_DATABASE_URL: 'postgresql://127.0.0.1:5432/wind' }), 'postgres');
  assert.equal(resolveDbMode({ WIND_DB_MODE: 'postgres', WIND_DATABASE_URL: 'postgresql://127.0.0.1:5432/wind' }), 'postgres');
  assert.throws(() => resolveDbMode({ WIND_DB_MODE: 'mysql' }), /Invalid WIND_DB_MODE/);
  assert.throws(() => resolveDbMode({ WIND_DB_MODE: 'sqlite', WIND_DATABASE_URL: 'postgresql://127.0.0.1:5432/wind' }), /forbids WIND_DATABASE_URL/);
  assert.throws(() => resolveDbMode({ WIND_DB_MODE: 'postgres' }), /requires WIND_DATABASE_URL/);

  const mem = new DatabaseSync(':memory:');
  try {
    assert.throws(
      () => runtimePersistence(mem, {
        WIND_DB_MODE: 'postgres',
        WIND_DATABASE_URL: 'postgresql://127.0.0.1:5432/wind',
        NODE_ENV: 'test',
        WIND_POSTGRES_TEST_ONLY: '1',
        WIND_POSTGRES_TEST_SCHEMA: 'wp01_test',
      }),
      /must not receive a SQLite handle/,
    );
  } finally {
    mem.close();
  }
}

// 2. Phase 5: 14+ domain route buckets split cleanly out of /api/other + 500+ adversarial zero-PII URL fuzz test.
{
  const domainSamples = [
    ['/api/places/suggest?q=المنارة&near=31.9038,35.2034', '/api/places/suggest'],
    ['/api/places/search?q=0599123456', '/api/places/search'],
    ['/api/places/pin?lat=31.9038&lng=35.2034', '/api/places/pin'],
    ['/api/places/nearby?near=31.5326,35.0998', '/api/places/nearby'],
    ['/api/places/resolve-link?url=https://maps.app.goo.gl/abc', '/api/places/resolve-link'],
    ['/api/places/unknown/secret', '/api/places/*'],
    ['/api/location', '/api/location'],
    ['/api/location/session', '/api/location'],
    ['/api/presence/heartbeat', '/api/presence'],
    ['/api/push/subscribe', '/api/push'],
    ['/api/driver/heading', '/api/driver'],
    ['/api/drivers/nearby?near=32.31,35.03', '/api/drivers'],
    ['/api/markets', '/api/markets'],
    ['/api/promos/check?code=RAMADAN50', '/api/promos'],
    ['/api/support/threads/42', '/api/support'],
    ['/api/subscriptions', '/api/subscriptions'],
    ['/api/shop/merchants/12', '/api/shop'],
    ['/api/merchant/orders/7', '/api/merchant'],
    ['/api/partner/orders/ext-99', '/api/partner'],
    ['/api/partner/orders/by-reference?externalRef=ext-0599123456', '/api/partner'],
    ['/api/partner/orders/42/cancel', '/api/partner'],
    ['/api/roads/checkpoints', '/api/roads'],
    ['/api/earnings/summary', '/api/earnings'],
    ['/api/cash/handovers', '/api/cash'],
    ['/api/payments/intents', '/api/payments'],
    ['/api/account/profile', '/api/account'],
    ['/api/objects/abc123def456', '/api/objects'],
  ];
  for (const [input, expected] of domainSamples) {
    assert.equal(normalizeRouteGroup(input), expected, `${input} -> ${expected}`);
  }

  const telemetry = new OperationalTelemetry({ maxSamples: 64, maxRoutes: 64 });
  const piiTokens = [
    '0599123456', '+970599123456', '0568999111', 'user@example.ps', '31.9038', '35.2034',
    'a'.repeat(64), '550e8400-e29b-41d4-a716-446655440000', 'أحمد', 'secretToken987',
  ];
  const roots = [
    'orders', 'jobs', 'offers', 'track', 'places', 'location', 'presence', 'push',
    'driver', 'drivers', 'markets', 'promos', 'support', 'subscriptions', 'shop',
    'merchant', 'partner', 'roads', 'earnings', 'cash', 'payments', 'account',
    'objects', 'admin', 'auth', 'me', 'runtime', 'unknown_root',
  ];
  let fuzzed = 0;
  for (const root of roots) {
    for (const secret of piiTokens) {
      for (const suffix of ['', '/eta', `?phone=${secret}&token=${secret}`]) {
        const path = `/api/${root}/${secret}${suffix}`;
        const bucket = normalizeRouteGroup(path);
        for (const needle of piiTokens) {
          assert.ok(!bucket.includes(needle), `PII leaked into bucket ${bucket} from ${path}`);
        }
        assert.ok(!bucket.includes('?'), `query string leaked into bucket ${bucket}`);
        telemetry.record({ pathname: path, status: 200, durationMs: 5 });
        fuzzed++;
      }
    }
  }
  assert.ok(fuzzed >= 500, `fuzzed ${fuzzed} adversarial paths`);
  const serialized = JSON.stringify(telemetry.snapshot());
  for (const needle of piiTokens) {
    assert.ok(!serialized.includes(needle), `PII token ${needle} leaked into telemetry snapshot`);
  }
}

// 2b. Ticket #44: client-diagnostics & logServerError zero-PII + timeline replay checks.
{
  const baseNow = 1_700_000_000_000;
  const id1 = randomUUID();
  const valid = readDiagnostics([{ id: id1, category: 'map_ready', at: baseNow, durationMs: 250, provider: 'maplibre', outcome: 'ok' }], baseNow);
  assert.equal(valid.length, 1);

  // Reject non-UUID strings, arrays, PII fields, stale (>30m) and future (>+5s) timestamps.
  assert.throws(() => readDiagnostics([{ id: '-'.repeat(36), category: 'api_result', at: baseNow }], baseNow));
  assert.throws(() => readDiagnostics([[]], baseNow));
  for (const bad of [
    { phone: '0599887766' }, { name: 'SecretRider' }, { note: 'Door code 44' },
    { latitude: 31.9 }, { longitude: 35.2 }, { token: 'bearer-secret' },
  ]) {
    assert.throws(() => readDiagnostics([{ ...valid[0], ...bad }], baseNow));
  }
  assert.throws(() => readDiagnostics([{ ...valid[0], at: baseNow - 30 * 60_000 - 1 }], baseNow));
  assert.throws(() => readDiagnostics([{ ...valid[0], at: baseNow + 5_001 }], baseNow));

  // Deduplicate duplicate IDs on hydrate.
  const buf = createDiagnosticBuffer(() => baseNow);
  buf.hydrate([valid[0], { ...valid[0] }]);
  assert.equal(buf.snapshot().length, 1);

  // Empty server diagnostics summary reports null percentiles instead of 0.
  const emptyDiag = diagnosticsSummary();
  assert.equal(emptyDiag.mapReadyMs.count, 0);
  assert.equal(emptyDiag.mapReadyMs.p50, null);
  assert.equal(emptyDiag.mapReadyMs.p95, null);

  // logServerError strips all untrusted error details and invalid context IDs.
  const logged = [];
  const origError = console.error;
  console.error = line => logged.push(String(line));
  try {
    logServerError('http_request_failed', {
      code: '23505',
      message: 'duplicate phone 0599887766 SecretRider',
      detail: 'Key (phone)=(0599887766) token=secretToken987 lat=31.9038',
      where: 'SecretNoteText',
    }, { correlationId: '-'.repeat(36), orderId: -1, driverId: 0, httpStatus: 500 });
  } finally {
    console.error = origError;
  }
  assert.equal(logged.length, 1);
  const parsed = JSON.parse(logged[0]);
  assert.equal(parsed.sqlstate, '23505');
  assert.equal(parsed.httpStatus, 500);
  assert.equal(parsed.correlationId, undefined);
  assert.equal(parsed.orderId, undefined);
  assert.equal(parsed.driverId, undefined);
  for (const needle of ['0599887766', 'SecretRider', 'secretToken987', '31.9038', 'SecretNoteText']) {
    assert.ok(!logged[0].includes(needle), `PII leaked into logServerError: ${needle}`);
  }
}

// 3. Phase 5: runtimeFlagsSnapshot deterministic hashing & validation + live HTTP test.
{
  const snap1 = runtimeFlagsSnapshot({ dbBackend: 'sqlite', intakePaused: false }, {}, 1_700_000_000_000);
  const snap2 = runtimeFlagsSnapshot({ intakePaused: false, dbBackend: 'sqlite' }, {}, 1_700_000_000_000);
  assert.equal(snap1.revision, snap2.revision, 'flag revision is key-order independent');
  assert.equal(snap1.schemaVersion, 1);
  assert.equal(snap1.expiresAt - snap1.issuedAt, 5 * 60_000);

  const withOverride = runtimeFlagsSnapshot({ dbBackend: 'sqlite' }, { WIND_RUNTIME_FLAGS: '{"pilotBadge":true,"corridorTier":"v1"}' }, 1_700_000_000_000);
  assert.equal(withOverride.flags.pilotBadge, true);
  assert.equal(withOverride.flags.corridorTier, 'v1');
  assert.throws(() => runtimeFlagsSnapshot({}, { WIND_RUNTIME_FLAGS: 'not-json' }), /invalid_runtime_flags/);
  assert.throws(() => runtimeFlagsSnapshot({}, { WIND_RUNTIME_FLAGS: '[]' }), /invalid_runtime_flags/);
  assert.throws(() => runtimeFlagsSnapshot({}, { WIND_RUNTIME_FLAGS: '{"bad-key":true}' }), /invalid_runtime_flags/);
  assert.throws(() => runtimeFlagsSnapshot({}, { WIND_RUNTIME_FLAGS: '{"nested":{"a":1}}' }), /invalid_runtime_flags/);

  // Boot-time fail-fast: registerRuntimeRoutes throws immediately on malformed WIND_RUNTIME_FLAGS instead of serving 500s.
  const prevFlags = process.env.WIND_RUNTIME_FLAGS;
  process.env.WIND_RUNTIME_FLAGS = '{broken';
  try {
    assert.throws(
      () => registerRuntimeRoutes(() => {}, { db: { backend: 'sqlite' }, need: () => {}, needActive: () => {}, fail: () => { throw new Error('fail'); }, limit: async () => {} }),
      /invalid_runtime_flags/,
    );
  } finally {
    if (prevFlags === undefined) delete process.env.WIND_RUNTIME_FLAGS; else process.env.WIND_RUNTIME_FLAGS = prevFlags;
  }
}

// 4. Live API integration: GET /api/runtime/flags (401 anonymous, 200 authenticated, reflects intakePaused toggle)
// while GET /api/runtime/configuration remains vc77 schemaVersion 1 unchanged.
const dir = mkdtempSync(join(tmpdir(), 'wind-p35-flags-'));
process.env.DB_PATH = join(dir, 'wind.db');
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_DB_MODE = 'sqlite';

const { server, shutdown, promote } = await import('../server/main.ts');
let base = '';
const req = async (method, path, body, token) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await req('GET', '/api/runtime/flags')).status, 401, 'anonymous /api/runtime/flags returns 401');

  const reg = await req('POST', '/api/auth/register', { phone: '0599210001', name: 'Ops', password: 'Password123!' });
  assert.equal(reg.status, 200);
  await promote('0599210001');
  const adminToken = (await req('POST', '/api/auth/login', { phone: '0599210001', password: 'Password123!' })).json.token;

  const cfg = await req('GET', '/api/runtime/configuration', undefined, adminToken);
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.schemaVersion, 1);
  assert.ok(cfg.json.values && cfg.json.mapProviders);

  const flagsBefore = await req('GET', '/api/runtime/flags', undefined, adminToken);
  assert.equal(flagsBefore.status, 200);
  assert.equal(flagsBefore.json.schemaVersion, 1);
  assert.deepEqual(flagsBefore.json.flags.enabledServices, ['parcel']);
  assert.equal(flagsBefore.json.flags.dbBackend, 'sqlite');
  assert.equal(flagsBefore.json.flags.intakePaused, false);

  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: 'Flag live check' }, adminToken)).status, 200);
  const flagsAfter = await req('GET', '/api/runtime/flags', undefined, adminToken);
  assert.equal(flagsAfter.status, 200);
  assert.equal(flagsAfter.json.flags.intakePaused, true);
  assert.notEqual(flagsAfter.json.revision, flagsBefore.json.revision);

  console.log('zero-pii-telemetry: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
