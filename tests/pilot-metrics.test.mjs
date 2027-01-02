import { saveAdminSettings } from './support/admin-settings.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { collectPilotMetrics } from '../server/domain/pilot-metrics.ts';
import { parseArgs } from '../scripts/pilot-metrics.mjs';
import { defaultSettings, smartPrice } from '../src/model.ts';
import { readPriceQuote } from '../src/wire-contracts.ts';
import { apiCaller } from './support/api.mjs';

const from = 1_000_000, to = from + 3_600_000, now = to + 1_000;
const pii = ['0599887766', 'SecretCustomerName', 'SecretNoteText', 'SecretSupportBody'];
const orders = [
  { id: 1, customer_id: 10, driver_id: 20, quote_id: 7, phone: '0599887766', name: 'SecretCustomerName', note: 'SecretNoteText', service: 'ride', status: 'completed', shared: 0, created_at: from + 100, updated_at: to, assigned_at: from + 200, picked_up_at: from + 10_000, completed_at: from + 610_000, rating: 5, collected_cents: 1000, door_expected_cents: 900 },
  { id: 2, customer_id: 10, driver_id: null, service: 'parcel', status: 'searching', created_at: from + 200, assigned_at: null, completed_at: null },
  { id: 3, customer_id: 11, driver_id: 21, service: 'ride', status: 'in_transit', created_at: from - 86_400_000, updated_at: from - 86_400_000, assigned_at: from - 86_399_000 },
];
const optionalTables = new Set(['security_events', 'order_releases', 'driver_locations', 'quotes', 'shop_orders', 'shop_lines', 'shop_changes', 'shop_handover_checks', 'shop_seals', 'shop_faults', 'cash_entries', 'proof_attempts', 'push_outbox', 'support_threads', 'support_messages', 'order_disputes', 'safety_incidents']);
const events = [{ order_id: 1, action: 'RIDE_ARRIVED', detail: JSON.stringify({ distanceMeters: 120 }), created_at: from + 300 }];
const db = { backend: 'sqlite', lastName: '', async one(sql, name) { if (sql.includes('sqlite_master')) { this.lastName = name; return optionalTables.has(name) ? { name } : undefined; } return undefined; }, async all(sql) {
  if (sql.includes('FROM orders WHERE created_at')) return orders.filter(row => row.created_at >= from && row.created_at < to);
  if (sql.includes("status = 'searching'")) return [{ id: 2, service: 'parcel', created_at: from - 700_000, scheduled_for: null, job_alerted_at: null, dispatch_at: null }];
  if (sql.includes('COUNT(DISTINCT driver_id)')) return [{ count: 1 }];
  if (sql.includes('FROM security_events')) return events;
  if (sql.includes('FROM order_releases')) return [{ count: 2 }];
  if (sql.includes('FROM driver_locations')) return [{ count: 2 }];
  if (sql.includes('FROM quotes')) return [{ eta_min_seconds: 480, eta_max_seconds: 720, pickup_city: 'bireh', picked_up_at: from + 10_000, completed_at: from + 610_000 }];
  if (sql.includes('FROM shop_orders')) return [{ order_id: 4, order_created_at: from + 100, order_status: 'on_hold', accepted_at: from + 200, ready_at: from + 70_000, prep_minutes: 1, paused_ms: 0 }];
  if (sql.includes('JOIN shop_orders') && sql.includes('NOT EXISTS')) return [{ count: 1 }];
  if (sql.includes('FROM cash_entries')) return [{ status: 'pending', created_at: from - 86_400_000, amount_cents: 100 }, { status: 'disputed', created_at: from - 100, amount_cents: 50 }];
  if (sql.includes('FROM push_outbox')) return [{ kind: 'receipt', status: 'delivered', occurred_at: from + 1, delivered_at: from + 101 }];
  if (sql.includes('FROM support_threads')) return [{ id: 1, status: 'open', last_from: 'user', created_at: from, updated_at: to, waiting_since: from }];
  if (sql.includes('FROM support_messages')) return [{ thread_id: 1, from_staff: 0, body: 'SecretSupportBody', created_at: from + 1 }, { thread_id: 1, from_staff: 1, created_at: from + 101 }];
  return []; } };

const metrics = await collectPilotMetrics(db, { from, to, now, routingCounters: { routeRequests: 2 }, cashCapRefusalsSession: 1 });
assert.equal(metrics.schemaVersion, 1);
assert.equal(metrics.d11_dispatch.stuckSearchingOver10m, 1);
assert.equal(metrics.d11_dispatch.driverReleases, 2);
assert.ok(metrics.d11_dispatch.captainSnapshot.busyNow >= 1);
assert.equal(metrics.d12_routing.etaCalibration.count, 1);
assert.equal(metrics.d12_routing.etaCalibration.maeSeconds, 0);
assert.equal(metrics.d12_routing.etaCalibration.bandHitRate, 1);
assert.equal(metrics.d12_routing.etaCalibration.byGovernorate.ramallah.count, 1);
assert.equal(metrics.d13_merchant.faultOverdueCount, 1);
assert.equal(metrics.d14_cash.remittancesPending, 1);
assert.equal(metrics.d14_cash.oldestPendingRemittanceAt, from - 86_400_000);
assert.equal(metrics.d14_cash.cashCapRefusalsSession, 1);
assert.equal(metrics.d16_support.firstResponseMs.p50, 100);
assert.equal(metrics.d16_support.repeatRetention.windowCustomers, 1);
for (const value of pii) assert.equal(JSON.stringify(metrics).includes(value), false, `PII sentinel leaked: ${value}`);
assert.throws(() => parseArgs(['--from=']), /Unknown|non-empty/);
assert.throws(() => parseArgs(['--from', '', '--to', '1000']), /non-empty/);
assert.throws(() => parseArgs(['--from', '0', '--to', String(91 * 86_400_000)]), /90-day/);

const metricsNow = 10_000_000;
const r2Orders = [
  { id: 100, customer_id: 10, driver_id: null, service: 'ride', status: 'searching', created_at: metricsNow - 3_600_000, scheduled_for: metricsNow + 2 * 3_600_000, assigned_at: null },
  { id: 101, customer_id: 10, driver_id: null, service: 'shop', status: 'searching', created_at: metricsNow - 20 * 60_000, scheduled_for: null, job_alerted_at: null, assigned_at: null },
  { id: 102, customer_id: 10, driver_id: null, service: 'ride', status: 'searching', created_at: metricsNow - 20 * 60_000, scheduled_for: null, job_alerted_at: null, assigned_at: null },
  { id: 103, customer_id: 10, driver_id: 77, service: 'ride', status: 'assigned', created_at: metricsNow - 3_600_000, scheduled_for: metricsNow + 2 * 3_600_000, assigned_at: metricsNow + 95 * 60_000 },
  { id: 104, customer_id: 10, driver_id: null, service: 'ride', status: 'completed', created_at: metricsNow - 3_600_000, scheduled_for: null, assigned_at: null },
];
const r4Messages = [
  { thread_id: 1, from_staff: 0, created_at: metricsNow - 9_900 }, { thread_id: 1, from_staff: 0, created_at: metricsNow - 9_800 },
  { thread_id: 1, from_staff: 1, created_at: metricsNow - 9_650 }, { thread_id: 1, from_staff: 1, created_at: metricsNow - 9_500 },
  { thread_id: 2, from_staff: 0, created_at: metricsNow - 9_000 }, { thread_id: 2, from_staff: 1, created_at: metricsNow - 8_850 },
];
const metricsDb = {
  backend: 'sqlite',
  async one(sql, name) { return sql.includes('sqlite_master') ? { name } : undefined; },
  async all(sql) {
    if (sql.includes('FROM orders WHERE created_at')) return r2Orders;
    if (sql.includes('LEFT JOIN shop_orders')) return [
      { id: 100, service: 'ride', created_at: metricsNow - 3_600_000, scheduled_for: metricsNow + 2 * 3_600_000, job_alerted_at: null, dispatch_at: null },
      { id: 101, service: 'shop', created_at: metricsNow - 20 * 60_000, scheduled_for: null, job_alerted_at: null, dispatch_at: metricsNow - 2 * 60_000 },
      { id: 102, service: 'ride', created_at: metricsNow - 20 * 60_000, scheduled_for: null, job_alerted_at: null, dispatch_at: null },
    ];
    if (sql.includes('SELECT DISTINCT r.order_id')) return [{ order_id: 104 }];
    if (sql.includes('FROM order_releases')) return [{ count: 1 }];
    if (sql.includes('COUNT(DISTINCT driver_id)')) return [{ count: 0 }];
    if (sql.includes('FROM support_messages')) return r4Messages;
    return [];
  },
};
const r2 = await collectPilotMetrics(metricsDb, { from: metricsNow - 2 * 3_600_000, to: metricsNow + 1, now: metricsNow });
assert.equal(r2.d11_dispatch.stuckSearchingOver10m, 1);
assert.equal(r2.d11_dispatch.byService.ride.timeToAcceptMs.p50, 300_000);
assert.equal(r2.d11_dispatch.byService.ride.everAssigned, 2);
assert.equal(r2.d16_support.firstResponseMs.samples, 2);
assert.equal(r2.d16_support.firstResponseMs.p50, 150);
assert.equal(r2.d16_support.firstResponseMs.p95, 250);

const pgQueries = [];
const pg = { backend: 'postgres', async one(sql) { pgQueries.push(sql); return { table_name: 'orders' }; }, async all() { return []; } };
await collectPilotMetrics(pg, { from, to, now });
assert.ok(pgQueries.every(sql => !sql.includes("table_schema = 'public'")));
assert.ok(pgQueries.some(sql => sql.includes('table_schema = current_schema()')));

// Ticket #44: unobserved / empty tables & denominators across D11-D16 must report null (never false 0% or 100%).
{
  const emptyDb = { backend: 'sqlite', async one() { return undefined; }, async all() { return []; } };
  const empty = await collectPilotMetrics(emptyDb, { from, to, now });
  assert.equal(empty.d11_dispatch.byService.ride.acceptRatePct, null);
  assert.equal(empty.d11_dispatch.byService.ride.timeToAcceptMs.p50, null);
  assert.equal(empty.d11_dispatch.byService.ride.timeToAcceptMs.p95, null);
  assert.equal(empty.d11_dispatch.expiredCount, null);
  assert.equal(empty.d11_dispatch.customerCancels, null);
  assert.equal(empty.d11_dispatch.customerCancelRatePct, null);
  assert.equal(empty.d11_dispatch.driverReleases, null);
  assert.equal(empty.d11_dispatch.driverReleaseRatePct, null);
  assert.equal(empty.d11_dispatch.captainSnapshot.onlineNow, null);
  assert.equal(empty.d11_dispatch.captainSnapshot.ratio, null);
  assert.equal(empty.d12_routing.quotesAvailable, false);
  assert.equal(empty.d12_routing.arrivalDistanceMeters.min, null);
  assert.equal(empty.d12_routing.arrivalDistanceMeters.avg, null);
  assert.equal(empty.d12_routing.arrivalDistanceMeters.max, null);
  assert.equal(empty.d12_routing.arrivalDistanceMeters.within300mPct, null);
  assert.equal(empty.d12_routing.mapReadyMs.p50, null);
  assert.equal(empty.d12_routing.mapReadyMs.p95, null);
  assert.equal(empty.d13_merchant.available, false);
  assert.equal(empty.d13_merchant.acceptRatePct, null);
  assert.equal(empty.d13_merchant.prepAccuracy.onTimePct, null);
  assert.equal(empty.d13_merchant.prepAccuracy.meanDeltaMs, null);
  assert.equal(empty.d13_merchant.refundedAgorot, null);
  assert.equal(empty.d13_merchant.faultOverdueCount, null);
  assert.equal(empty.d14_cash.remittancesPending, null);
  assert.equal(empty.d14_cash.remittancesDisputed, null);
  assert.equal(empty.d14_cash.oldestPendingRemittanceAt, null);
  assert.equal(empty.d14_cash.proofLockedOrders, null);
  assert.equal(empty.d14_cash.proofFailedEvents, null);
  assert.equal(empty.d14_cash.proofResets, null);
  assert.equal(empty.d14_cash.ridesEndedWithoutCode, null);
  assert.equal(empty.d15_network.pushOutboxAvailable, false);
  assert.equal(empty.d15_network.pushDeliveryRatePct, null);
  assert.equal(empty.d15_network.locationSilenceNotices, null);
  assert.equal(empty.d16_support.firstResponseMs.p50, null);
  assert.equal(empty.d16_support.firstResponseMs.p95, null);
  assert.equal(empty.d16_support.openUnansweredThreads, null);
  assert.equal(empty.d16_support.oldestWaitingSince, null);
  assert.equal(empty.d16_support.disputeMeanResolveMs, null);
  assert.equal(empty.d16_support.safetyOpenOver15m, null);
  assert.equal(empty.d16_support.repeatRetention.repeatD7Pct, null);
  assert.equal(empty.d16_support.repeatRetention.repeatD30Pct, null);
}

// Ticket #44: synthetic timeline replay — dedupe late/duplicate/out-of-window events & enforce freshness bounds.
{
  const seenLocationSql = [];
  const seenSecurityBounds = [];
  const replayFrom = Date.UTC(2026, 0, 15, 22, 30); // 2026-01-16 00:30 Asia/Hebron (UTC+2)
  const replayTo = Date.UTC(2026, 6, 15, 21, 30);   // 2026-07-16 00:30 Asia/Hebron (UTC+3)
  const replayNow = replayFrom + 3_600_000;
  const replayOrders = [
    { id: 501, customer_id: 90, driver_id: 30, service: 'ride', status: 'cancelled', created_at: replayFrom + 1_000, assigned_at: replayFrom + 2_000 },
  ];
  const replayEvents = [
    // Duplicate cancel for cohort order 501 + out-of-window cancel for order 499
    { order_id: 501, action: 'ORDER_CANCELLED_BY_CUSTOMER', detail: '{}', created_at: replayFrom + 5_000 },
    { order_id: 501, action: 'ORDER_CANCELLED_BY_CUSTOMER', detail: '{}', created_at: replayFrom + 6_000 },
    { order_id: 499, action: 'ORDER_CANCELLED_BY_CUSTOMER', detail: '{}', created_at: replayFrom + 7_000 },
    // Duplicate expired event
    { order_id: 501, action: 'ORDER_EXPIRED', detail: '{}', created_at: replayFrom + 8_000 },
    { order_id: 501, action: 'ORDER_EXPIRED', detail: '{}', created_at: replayFrom + 9_000 },
    // Duplicate driver release at exact same timestamp
    { order_id: 501, action: 'ORDER_RELEASED_BY_DRIVER', detail: '{}', created_at: replayFrom + 4_000 },
    { order_id: 501, action: 'ORDER_RELEASED_BY_DRIVER', detail: '{}', created_at: replayFrom + 4_000 },
    // Earliest arrival was 450m; later duplicate 50m must NOT improve within300mPct
    { order_id: 501, action: 'RIDE_ARRIVED', detail: JSON.stringify({ distanceMeters: 450 }), created_at: replayFrom + 10_000 },
    { order_id: 501, action: 'RIDE_ARRIVED', detail: JSON.stringify({ distanceMeters: 50 }), created_at: replayFrom + 11_000 },
    // Duplicate no-code event
    { order_id: 501, action: 'RIDE_ENDED_WITHOUT_CODE', detail: '{}', created_at: replayFrom + 12_000 },
    { order_id: 501, action: 'RIDE_ENDED_WITHOUT_CODE', detail: '{}', created_at: replayFrom + 13_000 },
  ];
  const replayDb = {
    backend: 'sqlite',
    async one(sql, name) { return sql.includes('sqlite_master') ? { name } : undefined; },
    async all(sql, ...params) {
      if (sql.includes('FROM orders WHERE created_at')) return replayOrders;
      if (sql.includes("status = 'searching'")) return [{ id: 502, service: 'ride', created_at: 0, scheduled_for: null, job_alerted_at: null, dispatch_at: null }];
      if (sql.includes('FROM security_events')) { seenSecurityBounds.push(params[1]); return replayEvents; }
      if (sql.includes('FROM driver_locations')) { seenLocationSql.push(sql); return [{ count: 0 }]; }
      if (sql.includes('FROM order_disputes')) return [{ status: 'resolved', created_at: replayFrom + 100, resolved_at: replayNow + 60_000 }];
      if (sql.includes('FROM push_outbox')) return [
        { kind: 'receipt', status: 'delivered', occurred_at: replayFrom + 100, delivered_at: replayFrom + 200 },
        { kind: 'receipt', status: 'delivered', occurred_at: replayFrom + 100, delivered_at: replayNow + 60_000 }, // future-dated
        { kind: 'receipt', status: 'delivered', occurred_at: replayFrom + 200, delivered_at: replayFrom + 100 },  // negative latency
      ];
      return [];
    },
  };
  const replay = await collectPilotMetrics(replayDb, { from: replayFrom, to: replayTo, now: replayNow });
  assert.equal(replay.window.timeZone, 'Asia/Hebron');
  assert.equal(replay.window.fromDate, '2026-01-16');
  assert.equal(replay.window.toDate, '2026-07-16');
  assert.deepEqual(seenSecurityBounds, [replayNow]);
  assert.equal(replay.d16_support.disputeMeanResolveMs, null);
  assert.equal(replay.d11_dispatch.stuckSearchingOver10m, 0);
  assert.equal(replay.d11_dispatch.customerCancels, 1);
  assert.equal(replay.d11_dispatch.customerCancelRatePct, 100);
  assert.equal(replay.d11_dispatch.expiredCount, 1);
  assert.equal(replay.d11_dispatch.driverReleases, 1);
  assert.equal(replay.d11_dispatch.captainSnapshot.ratio, null);
  assert.ok(seenLocationSql.some(sql => sql.includes('updated_at <= ?')));
  assert.equal(replay.d12_routing.arrivalDistanceMeters.samples, 1);
  assert.equal(replay.d12_routing.arrivalDistanceMeters.min, 450);
  assert.equal(replay.d12_routing.arrivalDistanceMeters.within300mPct, 0);
  assert.equal(replay.d14_cash.ridesEndedWithoutCode, 1);
  assert.equal(replay.d15_network.pushDeliveryRatePct, 33.33);
}

// Small end-to-end slice against the real HTTP server and a loopback OSRM. The broader aggregate assertions above stay
// independent of migrations, while this verifies route pricing, counters, diagnostics, authz, validation, and the CLI path.
const osrm = createServer((req, res) => {
  const points = decodeURIComponent(new URL(req.url, 'http://loopback').pathname.split('/').at(-1)).split(';').map(value => value.split(',').map(Number));
  const [start, end] = [points[0], points.at(-1)];
  const waypoints = req.url.includes('34.78') ? [{ distance: 1 }, { distance: 5000 }] : [{ distance: 1 }, { distance: 1 }];
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 12_000, duration: 600, geometry: { coordinates: [start, end] }, legs: [] }], waypoints }));
});
await new Promise(resolve => osrm.listen(0, '127.0.0.1', resolve));
const integrationDir = mkdtempSync(join(tmpdir(), 'wind-pilot-'));
const savedEnv = { DB_PATH: process.env.DB_PATH, OSRM_URL: process.env.OSRM_URL, WIND_ENABLED_SERVICES: process.env.WIND_ENABLED_SERVICES };
let stop = async () => {};
try {
  process.env.DB_PATH = join(integrationDir, 'pilot.db');
  process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}/`;
  process.env.WIND_ENABLED_SERVICES = 'ride,parcel,freight';
  const app = await import('../server/main.ts');
  stop = app.shutdown;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const call = apiCaller(() => `http://127.0.0.1:${app.server.address().port}/api`);
  await call('/auth/register', { body: { phone: '0599887001', name: 'Pilot Admin', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599887002', name: 'SecretCustomerName', password: 'secret1' } });
  await app.promote('0599887001');
  const admin = await call('/auth/login', { body: { phone: '0599887001', password: 'secret1' } });
  await call('/admin/pilot-metrics', { expect: 401 });
  await call('/admin/pilot-metrics?from=&to=1000', { token: customer.token, expect: 403 });
  await call('/admin/pilot-metrics?from=&to=1000', { token: admin.token, expect: 400 });
  const tulkarm = { latitude: 32.3116, longitude: 35.0279 }, nablus = { latitude: 32.2211, longitude: 35.2544 };
  const dayAt = Date.UTC(2026, 10, 28, 10);
  const road = (await call('/admin/roads', { token: admin.token, body: { name: 'Pilot slow point', cities: ['tulkarm', 'nablus'], point: { latitude: 32.26635, longitude: 35.14115 } } })).find(item => item.name === 'Pilot slow point');
  await call(`/roads/${road.id}/report`, { token: admin.token, body: { status: 'slow' } });
  const before = await call('/price', { token: customer.token, body: { scheduledFor: dayAt, service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus } });
  app.db.prepare("INSERT INTO settings (key, value) VALUES ('perMinute', 1) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  const after = await call('/price', { token: customer.token, body: { scheduledFor: dayAt, service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus } });
  assert.equal(after.pricingMinutes, 10); assert.equal(after.minutes, 25); assert.equal(after.delayMinutes, 15); assert.equal(after.parts.reduce((sum, part) => sum + part.amount, 0), after.price); assert.equal(after.price - before.price, 15);
  readPriceQuote(after);
  assert.throws(() => readPriceQuote({ ...after, pricingMinutes: NaN }), /invalid_response/);
  const tariff = { ...defaultSettings, perMinute: 1 };
  const parity = (quote, input) => assert.equal(quote.price, smartPrice(tariff, { ...input, km: quote.km, minutes: quote.pricingMinutes ?? quote.minutes, delayMinutes: quote.delayMinutes, at: quote.at }));
  parity(after, { service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', shared: false });
  const sharedAfter = await call('/price', { token: customer.token, body: { scheduledFor: dayAt, service: 'ride', option: '1', shared: true, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus } });
  parity(sharedAfter, { service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', shared: true });
  const freightAfter = await call('/price', { token: customer.token, body: { scheduledFor: dayAt, service: 'freight', option: 'medium', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus } });
  parity(freightAfter, { service: 'freight', option: 'medium', pickupCity: 'tulkarm', dropoffCity: 'nablus' });
  const route = await call('/route?from=32.3116,35.0279&to=32.2211,35.2544', { token: customer.token });
  assert.equal(route.minutes, 25); assert.equal('rawMinutes' in route, false);
  await call(`/admin/roads/${road.id}/remove`, { token: admin.token, body: {} });
  const unpositionedRoad = (await call('/admin/roads', { token: admin.token, body: { name: 'Pilot unpositioned slow point', cities: ['tulkarm', 'nablus'] } })).find(item => item.name === 'Pilot unpositioned slow point');
  await call(`/roads/${unpositionedRoad.id}/report`, { token: admin.token, body: { status: 'slow' } });
  const unpositioned = await call('/price', { token: customer.token, body: { scheduledFor: dayAt, service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus' } });
  assert.equal(unpositioned.pricingMinutes, undefined); assert.equal(unpositioned.delayMinutes, 15);
  parity(unpositioned, { service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', shared: false });
  const mapOkId = randomUUID();
  const diagResp = await call('/runtime/diagnostics', { token: customer.token, body: { schemaVersion: 1, batchId: randomUUID(), events: [
    { id: mapOkId, category: 'map_ready', at: Date.now(), durationMs: 420, provider: 'maplibre', outcome: 'ok' },
    { id: mapOkId, category: 'map_ready', at: Date.now(), durationMs: 420, provider: 'maplibre', outcome: 'ok' },
    { id: randomUUID(), category: 'map_ready', at: Date.now(), durationMs: 9999, provider: 'maplibre', outcome: 'error' },
    { id: randomUUID(), category: 'map_failed', at: Date.now(), durationMs: 9999, provider: 'maplibre', outcome: 'error' },
  ] } });
  assert.equal(diagResp.accepted, 4); assert.equal(diagResp.counted, 3);
  const runtime = await call('/admin/runtime', { token: admin.token });
  assert.equal(runtime.diagnostics.byCategory.map_ready.total, 2); assert.equal(runtime.diagnostics.duplicatesDropped, 1); assert.equal(runtime.diagnostics.mapReadyMs.count, 1); assert.equal(runtime.diagnostics.mapReadyMs.p50, 420);
  const counters = (await call('/admin/routing', { token: admin.token })).counters;
  assert.ok(counters.routeRequests >= 2 && counters.osrmOk >= 1 && counters.cacheHits >= 1);
  const liveMetrics = await call('/admin/pilot-metrics', { token: admin.token });
  assert.equal(liveMetrics.schemaVersion, 1);
  assert.ok(liveMetrics.d12_routing.routingCounters.routeRequests >= 2);
  assert.equal(JSON.stringify(liveMetrics).includes('SecretCustomerName'), false);
  assert.equal(JSON.stringify(liveMetrics).includes('0599887002'), false);
  const beforeOutside = counters.outsideGraph ?? 0, beforeOk = counters.osrmOk;
  await call('/route?from=31.9,35.2&to=32.08,34.78', { token: customer.token, expect: 503 });
  const outsideCounters = (await call('/admin/routing', { token: admin.token })).counters;
  assert.equal(outsideCounters.outsideGraph, beforeOutside + 1);
  assert.equal(outsideCounters.osrmOk, beforeOk);
  const driver = await call('/auth/register', { body: { phone: '0599887003', name: 'Pilot Driver', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  await saveAdminSettings(call, admin.token, { driverCashCap: 1 });
  const rideQuote = await call('/price', { token: customer.token, body: { service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus } });
  const rideOrder = await call('/orders', { token: customer.token, body: { service: 'ride', option: '1', pricing: 'smart', contact: '0599887002', pickupNote: 'Pilot pickup', dropoffNote: 'Pilot dropoff', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: tulkarm, dropoffPoint: nablus, quotedPrice: rideQuote.price } });
  const driverSession = await call('/auth/login', { body: { phone: '0599887003', password: 'secret1' } });
  const assignable = await call(`/admin/orders/${rideOrder.id}/assignable-drivers`, { token: admin.token });
  assert.deepEqual(assignable.find(item => item.id === driver.user.id), { id: driver.user.id, name: 'Pilot Driver', phone: '0599887003', vehicle: 'car', plate: null, eligible: false, reason: 'cash_cap_exceeded', advisory: true });
  assert.equal((await call('/admin/pilot-metrics', { token: admin.token })).d14_cash.cashCapRefusalsSession, 0);
  await call(`/jobs/${rideOrder.id}/accept`, { token: driverSession.token, body: {}, expect: 409 });
  assert.equal((await call('/admin/pilot-metrics', { token: admin.token })).d14_cash.cashCapRefusalsSession, 1);
  const cli = execFileSync(process.execPath, ['scripts/pilot-metrics.mjs', '--db', process.env.DB_PATH, '--from', String(Date.now() - 86_400_000), '--to', String(Date.now() + 1_000), '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(cli).schemaVersion, 1);
} finally {
  await stop();
  await new Promise(resolve => osrm.close(resolve));
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  rmSync(integrationDir, { recursive: true, force: true });
}
console.log('Pilot metrics collector, strict CLI validation, PII redaction, live snapshots, ETA calibration, and isolated-schema probing passed');
