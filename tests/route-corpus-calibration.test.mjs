import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const execFileAsync = promisify(execFile);
async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, args, { encoding: 'utf8' });
    return { status: 0, stdout, stderr };
  } catch (error) {
    return { status: typeof error.code === 'number' ? error.code : 1, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}
import { SLOW_MINUTES } from '../src/model.ts';
import { Dispatch, rankCandidates, straightLineEta } from '../server/domain/dispatch.ts';
import { auditRouteCorpus, MIN_CALIBRATION_SAMPLES, routeDeviationRatio, summarizeEtaCalibration, WEST_BANK_GOVERNORATES } from '../server/domain/eta-calibration.ts';

// 1. West Bank 11-governorate route corpus integrity & CLI check
const corpus = JSON.parse(fs.readFileSync(new URL('../tasks/maps-corpus.json', import.meta.url), 'utf8'));
const audit = auditRouteCorpus(corpus);
assert.equal(corpus.version, 2);
assert.ok(corpus.cases.length >= 100);
assert.equal(audit.total, 105);
assert.deepEqual(audit.missingGovernorates, []);
assert.deepEqual(audit.serviceMismatches, []);
assert.equal(audit.invalidEvidenceTier, false);
assert.deepEqual(corpus.cases.slice(0, 35).map(caseItem => caseItem.id), Array.from({ length: 35 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`));
for (const governorate of WEST_BANK_GOVERNORATES) assert.ok(audit.byGovernorate[governorate]);

assert.equal(auditRouteCorpus({ evidenceTier: '   ', cases: [] }).invalidEvidenceTier, true, 'blank evidenceTier is rejected');
assert.equal(auditRouteCorpus({ evidenceTier: 'field validation', cases: [] }).invalidEvidenceTier, true, 'unqualified field validation is rejected');
const badCoordAudit = auditRouteCorpus({
  evidenceTier: 'synthetic specification; not field validation',
  cases: [{ id: 'BAD', kind: 'boundary', from: { latitude: Number.NaN, longitude: 35.2 }, to: { latitude: 31.9, longitude: 35.2 }, serviceExpected: 'outside' }],
});
assert.deepEqual(badCoordAudit.invalidCoordinates, ['BAD']);
assert.deepEqual(badCoordAudit.serviceMismatches, [], 'invalid coordinates report once without spurious service mismatch');

// Duplicate IDs, service mismatches, unknown/spoofed governorates are all caught.
const ramallah = { latitude: 31.9038, longitude: 35.2034 };
const spoofedAudit = auditRouteCorpus({
  evidenceTier: 'synthetic specification; not field validation',
  cases: [
    ...WEST_BANK_GOVERNORATES.map((governorate, idx) => ({
      id: `S${idx}`, kind: 'same-city', from: ramallah, to: ramallah, governorate, serviceExpected: 'inside',
    })),
    { id: 'S0', kind: 'same-city', from: ramallah, to: ramallah, governorate: 'atlantis', serviceExpected: 'outside' },
  ],
});
assert.equal(spoofedAudit.ok, false);
assert.deepEqual(spoofedAudit.duplicateIds, ['S0']);
assert.deepEqual(spoofedAudit.invalidGovernorates, ['S0']);
assert.equal(spoofedAudit.serviceMismatches.length, 1);
assert.equal(spoofedAudit.missingGovernorates.length, 10, 'spoofed governorate labels on Ramallah coordinates cannot satisfy 11-governorate coverage');

const cliPath = fileURLToPath(new URL('../scripts/route-corpus-audit.mjs', import.meta.url));
const cli = await runCli([cliPath, '--json']);
assert.equal(cli.status, 0, cli.stderr);
assert.equal(JSON.parse(cli.stdout).ok, true);

const missingOsrmCli = await runCli([cliPath, '--osrm']);
assert.notEqual(missingOsrmCli.status, 0, '--osrm without URL must fail');
const badTimeoutCli = await runCli([cliPath, '--timeout-ms', '0']);
assert.notEqual(badTimeoutCli.status, 0, 'non-positive --timeout-ms must fail');

// Test --osrm failure exit code, timeout handling, and passing OSRM run against local mock servers.
const failingOsrm = createServer((_req, res) => { res.statusCode = 500; res.end('{}'); });
await new Promise(resolve => failingOsrm.listen(0, '127.0.0.1', resolve));
const failingCli = await runCli([cliPath, '--json', '--osrm', `http://127.0.0.1:${failingOsrm.address().port}`]);
await new Promise(resolve => failingOsrm.close(resolve));
assert.notEqual(failingCli.status, 0, '--osrm must exit non-zero when OSRM fails');
assert.equal(JSON.parse(failingCli.stdout).osrm.ok, false);

const okOsrm = createServer((_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 1200, duration: 120 }] }));
});
await new Promise(resolve => okOsrm.listen(0, '127.0.0.1', resolve));
const okCli = await runCli([cliPath, '--json', '--osrm', `http://127.0.0.1:${okOsrm.address().port}`]);
await new Promise(resolve => okOsrm.close(resolve));
assert.equal(okCli.status, 0, okCli.stderr);
assert.equal(JSON.parse(okCli.stdout).osrm.ok, true);

const hangingOsrm = createServer((_req, _res) => { /* intentionally never responds */ });
await new Promise(resolve => hangingOsrm.listen(0, '127.0.0.1', resolve));
const timedOutCli = await runCli([cliPath, '--json', '--timeout-ms', '20', '--osrm', `http://127.0.0.1:${hangingOsrm.address().port}`]);
hangingOsrm.closeAllConnections?.();
await new Promise(resolve => hangingOsrm.close(resolve));
assert.notEqual(timedOutCli.status, 0, '--osrm must fail non-zero on timeout');
const timedOutReport = JSON.parse(timedOutCli.stdout);
assert.equal(timedOutReport.osrm.ok, false);
assert.ok(timedOutReport.osrm.timedOut > 0, 'timeout counter records aborted hanging requests');

// Dispatch etaBatch partial / invalid / throwing fallback test (keeps WP10 ranking and falls back per candidate).
for (const batchImpl of [
  async () => { throw new Error('batch_down'); },
  async () => [{ seconds: 120, estimated: false }], // short array: second candidate must fall back
  async () => [{ seconds: -5, estimated: false }, { seconds: 180, estimated: 'nope' }], // invalid values
]) {
  const seen = [];
  const mockDb = {
    backend: 'postgres',
    one: async sql => {
      if (sql.includes('SELECT order_id FROM dispatch_rounds')) return { order_id: 1 };
      if (sql.includes('SELECT * FROM orders')) return { id: 1, service: 'ride', status: 'searching', pickup_lat: 31.9, pickup_lng: 35.2, version: 1, assignment_epoch: 1 };
      if (sql.includes('pg_advisory_xact_lock')) return {};
      if (sql.includes('SELECT * FROM dispatch_rounds')) return { id: 'r1', state: 'open', deadline_at: Date.now() + 60_000, offers_issued: 0 };
      if (sql.includes('SELECT * FROM order_requirements')) return { order_id: 1, seats: 1, equipment: '[]', revision: 1 };
      if (sql.includes('SELECT offers_issued FROM dispatch_rounds')) return { offers_issued: 0 };
      return null;
    },
    all: async () => [
      { driver_id: 10, lat: 31.905, lng: 35.205, started_at: Date.now() - 10_000, driver_revision: 1, vehicle_revision: 1, run_revision: 1 },
      { driver_id: 20, lat: 31.95, lng: 35.25, started_at: Date.now() - 10_000, driver_revision: 1, vehicle_revision: 1, run_revision: 1 },
    ],
    run: async () => {},
    memo: async (_k, fn) => fn(),
  };
  const mockEligibility = {
    lockPolicy: async () => ({ revision: 1 }),
    base: async driverId => { seen.push(driverId); throw Object.assign(new Error('skip'), { status: 409 }); },
  };
  const d = new Dispatch(mockDb, mockEligibility, (s, m) => { throw Object.assign(new Error(m), { status: s }); }, straightLineEta, batchImpl);
  await d.issueNextLocked('r1', Date.now());
  assert.equal(seen.length, 2, 'all shortlisted candidates are ranked even when etaBatch throws or returns partial/invalid rows');
  assert.equal(seen[0], 10, 'nearer candidate ranks first via valid or straight-line fallback ETA');
}

// 2. Pure ETA calibration math & honesty floors
const samples = [
  { predictedSeconds: 600, actualSeconds: 300, lowMin: 4, highMin: 6, governorate: 'ramallah', estimated: true },
  { predictedSeconds: 300, actualSeconds: 600, lowMin: 11, highMin: null, governorate: 'ramallah' },
  { predictedSeconds: 900, actualSeconds: 600, lowMin: 10, highMin: 5, governorate: 'nablus' }, // inverted band ignored
  { predictedSeconds: 0, actualSeconds: 0, lowMin: 0, highMin: 1, governorate: 'nablus' },
  { predictedSeconds: Number.NaN, actualSeconds: 2 },
];
const summary = summarizeEtaCalibration(samples);
assert.equal(summary.count, 4);
assert.equal(summary.invalidCount, 1);
assert.equal(summary.maeSeconds, 225);
assert.equal(summary.medianAbsErrorSeconds, 300);
assert.equal(summary.p90AbsErrorSeconds, 300);
assert.equal(summary.p95AbsErrorSeconds, 300);
assert.equal(summary.meanBiasSeconds, 75);
assert.equal(summary.within5MinRate, 1);
assert.equal(summary.underestimateRate, 0.25);
assert.equal(summary.estimatedShare, 0.25);
assert.equal(summary.bandSamples, 3);
assert.equal(summary.bandHitRate, 2 / 3);
assert.equal(summary.byGovernorate.ramallah.count, 2);
assert.equal(summary.calibrationStatus, 'uncalibrated_insufficient_samples');
const thirty = Array.from({ length: MIN_CALIBRATION_SAMPLES }, () => ({ predictedSeconds: 60, actualSeconds: 60 }));
assert.equal(summarizeEtaCalibration(thirty).calibrationStatus, 'synthetic_benchmark_only');
assert.equal(summarizeEtaCalibration(thirty, { source: 'field' }).calibrationStatus, 'calibrated_field_data');
assert.equal(routeDeviationRatio(0, 5), null);
assert.equal(routeDeviationRatio(100, 0), null);
assert.equal(routeDeviationRatio(Number.NaN, 1), null);
assert.equal(routeDeviationRatio(234, 150), 1.56);

// 3. Integration: checkpoint-aware dispatch pickup ETA & frozen /api/route contract
let osrmMode = 'slow-alt';
const osrm = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (osrmMode === 'error') {
    res.statusCode = 500;
    res.end(JSON.stringify({ code: 'Error' }));
    return;
  }
  const url = req.url ?? '';
  if (osrmMode === 'slow-alt') {
    // Near driver (31.90, 35.20 -> 32.20, 35.30): fast route crosses slow checkpoint at (32.00, 35.25); clear alt takes 2100s.
    res.end(JSON.stringify({ code: 'Ok', routes: [
      { distance: 20000, duration: 1800, geometry: { coordinates: [[35.2, 31.9], [35.25, 32.0], [35.3, 32.2]] } },
      { distance: 22000, duration: 2100, geometry: { coordinates: [[35.2, 31.9], [35.24, 32.06], [35.3, 32.2]] } },
    ] }));
    return;
  }
  if (osrmMode === 'slow-only') {
    // Driver A (31.91, 35.20): only route crosses slow checkpoint (600s + SLOW_MINUTES*60).
    // Driver B (31.92, 35.24): clear route (900s).
    if (url.includes('35.2,31.91')) {
      res.end(JSON.stringify({ code: 'Ok', routes: [
        { distance: 8000, duration: 600, geometry: { coordinates: [[35.2, 31.91], [35.25, 32.0], [35.3, 32.2]] } },
      ] }));
    } else {
      res.end(JSON.stringify({ code: 'Ok', routes: [
        { distance: 12000, duration: 900, geometry: { coordinates: [[35.24, 31.92], [35.28, 32.08], [35.3, 32.2]] } },
      ] }));
    }
    return;
  }
  if (osrmMode === 'closed-detour') {
    res.end(JSON.stringify({ code: 'Ok', routes: [
      { distance: 15000, duration: 1200, geometry: { coordinates: [[35.2, 31.93], [35.25, 32.0], [35.3, 32.2]] } },
      { distance: 19000, duration: 1620, geometry: { coordinates: [[35.2, 31.93], [35.18, 32.05], [35.3, 32.2]] } },
    ] }));
    return;
  }
  if (osrmMode === 'closed-trapped') {
    // Every route (including via detours) still crosses the closed checkpoint at (32.00, 35.25).
    res.end(JSON.stringify({ code: 'Ok', routes: [
      { distance: 15000, duration: 1200, geometry: { coordinates: [[35.2, 31.94], [35.25, 32.0], [35.3, 32.2]] } },
    ] }));
    return;
  }
  res.end(JSON.stringify({ code: 'NoRoute', routes: [] }));
});

const dir = mkdtempSync(join(tmpdir(), 'wind-route-corpus-'));
await new Promise(resolve => osrm.listen(0, '127.0.0.1', resolve));
process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
process.env.DB_PATH = join(dir, 'test.db');
delete process.env.WIND_ENABLED_SERVICES;
const { server, promote, shutdown, dispatchPickupEta, dispatchPickupEtas } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(path, { body, token, method = 'POST', expect = 200 } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expect, `${path}: ${JSON.stringify(result)}`);
  return result;
}

try {
  const admin = await call('/auth/register', { body: { phone: '0599701001', name: 'Corpus Admin', password: 'secret1' } });
  await promote('0599701001');
  admin.token = (await call('/auth/login', { body: { phone: '0599701001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599701002', name: 'Corpus Customer', password: 'secret1' } });
  const road = (await call('/admin/roads', {
    token: admin.token,
    body: { name: 'Corpus Test Checkpoint', cities: ['ramallah', 'nablus'], point: { latitude: 32.0, longitude: 35.25 } },
  })).find(r => r.name === 'Corpus Test Checkpoint');
  await call(`/roads/${road.id}/report`, { token: admin.token, body: { status: 'slow' } });

  // /api/route preserves frozen JSON contract (must NOT leak internal `seconds`).
  const routeResp = await call('/route?from=31.9,35.2&to=32.2,35.3', { token: customer.token, method: 'GET' });
  assert.equal('seconds' in routeResp, false, '/api/route must omit internal seconds field');
  assert.equal(routeResp.minutes, 35);

  // Slow checkpoint with clear alternative -> picks clear alternative with exact seconds, estimated=false.
  const altEta = await dispatchPickupEta({ latitude: 31.9, longitude: 35.2 }, { latitude: 32.2, longitude: 35.3 });
  assert.deepEqual(altEta, { seconds: 2100, estimated: false });

  // Single slow route adds SLOW_MINUTES*60; shortlist batch flips ranking honestly in favor of clear driver.
  osrmMode = 'slow-only';
  const driverSlow = { latitude: 31.91, longitude: 35.2 };
  const driverClear = { latitude: 31.92, longitude: 35.24 };
  const pickup = { latitude: 32.2, longitude: 35.3 };
  const [etaSlow, etaClear] = await dispatchPickupEtas([driverSlow, driverClear], pickup);
  assert.deepEqual(etaSlow, { seconds: 600 + SLOW_MINUTES * 60, estimated: false });
  assert.deepEqual(etaClear, { seconds: 900, estimated: false });
  const ranked = rankCandidates([
    { driverId: 1, pickupEtaSeconds: etaSlow.seconds, idleSeconds: 0 },
    { driverId: 2, pickupEtaSeconds: etaClear.seconds, idleSeconds: 0 },
  ]);
  assert.deepEqual(ranked.map(r => r.driverId), [2, 1], 'clear driver outranks closer driver delayed by reported slow checkpoint');

  // Closed checkpoint with detour -> picks clear detour, estimated=false.
  const reporter2 = await call('/auth/register', { body: { phone: '0599701003', name: 'Corpus Reporter 2', password: 'secret1' } });
  await promote('0599701003');
  reporter2.token = (await call('/auth/login', { body: { phone: '0599701003', password: 'secret1' } })).token;
  await call(`/roads/${road.id}/report`, { token: reporter2.token, body: { status: 'closed' } });
  osrmMode = 'closed-detour';
  const detourEta = await dispatchPickupEta({ latitude: 31.93, longitude: 35.2 }, pickup);
  assert.deepEqual(detourEta, { seconds: 1620, estimated: false });

  // Closed checkpoint with no clear detour (trapped) -> honest estimated=true without inventing delay.
  osrmMode = 'closed-trapped';
  const trappedEta = await dispatchPickupEta({ latitude: 31.94, longitude: 35.2 }, pickup);
  assert.deepEqual(trappedEta, { seconds: 1200, estimated: true });

  // OSRM failure -> clean straightLineEta fallback with estimated=true.
  osrmMode = 'error';
  const fallbackFrom = { latitude: 31.95, longitude: 35.2 };
  const fallbackEta = await dispatchPickupEta(fallbackFrom, pickup);
  assert.deepEqual(fallbackEta, await straightLineEta(fallbackFrom, pickup));
  assert.equal(fallbackEta.estimated, true);

  console.log('route-corpus-calibration: ok (105 cases, 11 governorates, calibration math, checkpoint-aware dispatch ETA)');
} finally {
  await shutdown();
  await new Promise(resolve => osrm.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
