// Ticket #19: checkpoint-aware route, ETA, fare, quote expiry, and community report consistency.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOSED_MINUTES, defaultSettings, distanceKm, SLOW_MINUTES, smartPrice } from '../src/model.ts';
import { FRESH_MS } from '../src/road-consensus.ts';
import { sqliteQuoteGuard } from '../server/db/sqlite-schema.ts';
import { itineraryHash } from '../server/domain/quotes.ts';
import { apiCaller } from './support/api.mjs';

let mode = 'ok';
let onNextRoute;

const routeOf = (distance, duration, coordinates) => ({
  distance, duration, geometry: { type: 'LineString', coordinates },
});

function buildRoutes(pts, url) {
  const [a, b] = [pts[0], pts.at(-1)];
  if (mode === 'slow-vs-closed') {
    return [
      routeOf(20_000, 1800, [a, [35.22, 32.02], b]), // open, crosses slow checkpoint (1800 + 900 = 2700s)
      routeOf(21_000, 2100, [a, [35.30, 32.02], b]), // shorter than 2700s, but crosses closed checkpoint
    ];
  }
  if (mode === 'closed-alt') {
    const primary = routeOf(20_000, 1800, [a, [35.23, 32.0], b]);
    const detour = routeOf(24_000, 2400, [a, [35.32, 32.05], b]);
    return url.searchParams.get('alternatives') ? [primary, detour] : [primary];
  }
  if (mode === 'closed-stuck') {
    return [routeOf(20_000, 1800, [a, [35.23, 32.0], b])];
  }
  return [routeOf(20_000, 1800, [a, [35.23, 32.0], b])];
}

const osrm = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const hook = onNextRoute;
  onNextRoute = undefined;
  if (hook) await hook();
  if (mode === 'down') return res.destroy();
  const url = new URL(req.url, 'http://127.0.0.1');
  const pts = decodeURIComponent(url.pathname.split('/').pop()).split(';').map(p => p.split(',').map(Number));
  const routes = buildRoutes(pts, url);
  res.end(JSON.stringify({ code: 'Ok', routes, waypoints: pts.map(() => ({ distance: 5 })) }));
});

let dir;
let osrmListening = false;
let shutdown;
let db;
let persistence;
let promote;
let call;

async function rewriteQuote(sql, ...params) {
  await persistence.run('DROP TRIGGER quotes_immutable');
  await persistence.run('DROP TRIGGER quotes_consumed_once');
  try {
    await persistence.run(sql, ...params);
  } finally {
    for (const trigger of sqliteQuoteGuard.split(/;\s*(?=CREATE TRIGGER)/)) await persistence.run(trigger);
  }
}

function setPerMinute(value) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('perMinute', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value);
}

try {
  dir = mkdtempSync(join(tmpdir(), 'wind-cp-quote-'));
  await new Promise(resolve => osrm.listen(0, '127.0.0.1', resolve));
  osrmListening = true;
  process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}/`;
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.WIND_ENABLED_SERVICES = 'ride,parcel';
  process.env.WIND_SQLITE_QUOTES = '1';
  process.env.WIND_SEARCHING_LIMIT = '100';

  const app = await import('../server/main.ts');
  const { server } = app;
  ({ db, persistence, promote, shutdown } = app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = () => `http://127.0.0.1:${server.address().port}/api`;
  call = apiCaller(base);

  const admin = await call('/auth/register', { body: { phone: '0599600001', name: 'Cp Admin', password: 'secret123' } });
  await promote('0599600001');
  admin.token = (await call('/auth/login', { body: { phone: '0599600001', password: 'secret123' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599600002', name: 'Cp Rider', password: 'secret123' } });
  const driver = await call('/auth/register', { body: { phone: '0599600003', name: 'Cp Driver', password: 'secret123', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  // Tomorrow at 12:00 UTC is always 14:00 or 15:00 in Asia/Hebron (daytime, within the 30m..7d schedule window).
  const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
  const dayAt = Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 12, 0, 0);
  const ramallah = { latitude: 31.9038, longitude: 35.2034 };
  const nablus = { latitude: 32.2211, longitude: 35.2544 };
  const rideBase = {
    service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false,
    pickupPoint: ramallah, dropoffPoint: nablus, pickupNote: 'Al-Manara', dropoffNote: 'University',
    contact: '0599600002', scheduledFor: dayAt,
  };

  // 1. Add checkpoint on the primary Ramallah-Nablus route.
  const snapRoad = (await call('/admin/roads', {
    token: admin.token,
    body: { name: 'Snap Cp', cities: ['ramallah', 'nablus'], point: { latitude: 32.0, longitude: 35.23 } },
  })).find(r => r.name === 'Snap Cp');

  // Snapshot tear guard: checkpoint changes to 'slow' while OSRM is in flight.
  onNextRoute = () => {
    db.prepare(`INSERT INTO checkpoint_reports (checkpoint_id, reporter_id, status, note, created_at, level, direction, source, reporter_role, weight_bp)
      VALUES (?, ?, 'slow', 'mid-flight', ?, 'heavy', 'both', 'app', 'driver', 14000)`).run(snapRoad.id, driver.user.id, Date.now());
  };
  const beforeFlip = await call('/price', { token: customer.token, body: rideBase });
  assert.deepEqual([beforeFlip.minutes, beforeFlip.slow, beforeFlip.delayMinutes, beforeFlip.estimated], [30, [], 0, false],
    'single road snapshot keeps ETA, slow list, and delayMinutes consistent during mid-flight report');
  assert.equal(beforeFlip.profileVersion, 'driving');
  assert.equal(beforeFlip.disclosures.includes('estimated_route'), false);

  // Next quote sees the fresh slow checkpoint consistently across /route and /price.
  const slowRoute = await call(`/route?from=${ramallah.latitude},${ramallah.longitude}&to=${nablus.latitude},${nablus.longitude}`, { token: customer.token });
  const slowQuoteZero = await call('/price', { token: customer.token, body: rideBase });
  assert.deepEqual([slowRoute.minutes, slowQuoteZero.minutes, slowQuoteZero.pricingMinutes, slowQuoteZero.delayMinutes], [45, 45, 30, SLOW_MINUTES]);
  assert.deepEqual(slowQuoteZero.slow, ['Snap Cp']);
  assert.equal(slowQuoteZero.etaBand.minSeconds, 45 * 60);

  // With perMinute > 0, slow delay is charged ONCE (no double-count between minutes and delayMinutes).
  const baselineWithPerMin = { ...rideBase, pickupPoint: { latitude: 31.904, longitude: 35.2034 } };
  setPerMinute(1);
  const slowQuotePaid = await call('/price', { token: customer.token, body: baselineWithPerMin });
  assert.equal(slowQuotePaid.minutes, 45);
  assert.equal(slowQuotePaid.pricingMinutes, 30);
  assert.equal(slowQuotePaid.delayMinutes, SLOW_MINUTES);
  const expectedPaid = smartPrice({ ...defaultSettings, perMinute: 1 }, {
    service: 'ride', option: '1', pickupCity: 'ramallah', dropoffCity: 'nablus',
    km: slowQuotePaid.km, minutes: slowQuotePaid.pricingMinutes, delayMinutes: slowQuotePaid.delayMinutes, at: slowQuotePaid.at, shared: false,
  });
  assert.equal(slowQuotePaid.price, expectedPaid);
  const drivingExtra = Math.max(0, slowQuotePaid.pricingMinutes - slowQuotePaid.km * 1.2);
  assert.equal(slowQuotePaid.price - slowQuoteZero.price, Math.round(drivingExtra + SLOW_MINUTES), 'perMinute=1 adds driving excess + SLOW_MINUTES once');
  assert.equal(slowQuotePaid.parts.reduce((sum, part) => sum + part.amount, 0), slowQuotePaid.price);
  setPerMinute(0);

  // 2. Stale report (> FRESH_MS, < REPORT_WINDOW_MS) never inflates ETA, triggers detours, or changes fare.
  db.prepare('UPDATE checkpoint_reports SET created_at = ? WHERE checkpoint_id = ?').run(Date.now() - FRESH_MS - 60_000, snapRoad.id);
  const staleList = await call('/roads', { token: customer.token });
  assert.equal(staleList.find(r => r.id === snapRoad.id).confidence, 'stale');
  const afterStaleRoute = await call(`/route?from=${ramallah.latitude},${ramallah.longitude}&to=${nablus.latitude},${nablus.longitude}`, { token: customer.token });
  const afterStaleQuote = await call('/price', { token: customer.token, body: rideBase });
  assert.deepEqual([afterStaleRoute.minutes, afterStaleRoute.avoids, afterStaleRoute.through], [30, [], []]);
  assert.deepEqual([afterStaleQuote.minutes, afterStaleQuote.slow, afterStaleQuote.closed, afterStaleQuote.delayMinutes, afterStaleQuote.price],
    [30, [], [], 0, beforeFlip.price]);

  // 3. Reverse mid-flight tear: fresh slow report goes stale while OSRM runs -> still consistent snapshot.
  db.prepare('UPDATE checkpoint_reports SET created_at = ? WHERE checkpoint_id = ?').run(Date.now(), snapRoad.id);
  const revTrip = { ...rideBase, pickupPoint: { latitude: 31.9045, longitude: 35.2034 } };
  onNextRoute = () => {
    db.prepare('UPDATE checkpoint_reports SET created_at = ? WHERE checkpoint_id = ?').run(Date.now() - FRESH_MS - 60_000, snapRoad.id);
  };
  const revQuote = await call('/price', { token: customer.token, body: revTrip });
  assert.deepEqual([revQuote.minutes, revQuote.pricingMinutes, revQuote.slow, revQuote.delayMinutes], [45, 30, ['Snap Cp'], SLOW_MINUTES]);

  // 4. Never trade an open slow route for a faster alternative that crosses a closed checkpoint.
  const openSlow = (await call('/admin/roads', {
    token: admin.token,
    body: { name: 'Open Slow Cp', cities: ['ramallah', 'nablus'], point: { latitude: 32.02, longitude: 35.22 } },
  })).find(r => r.name === 'Open Slow Cp');
  const altClosed = (await call('/admin/roads', {
    token: admin.token,
    body: { name: 'Alt Closed Cp', cities: ['ramallah', 'nablus'], point: { latitude: 32.02, longitude: 35.30 } },
  })).find(r => r.name === 'Alt Closed Cp');
  await call(`/roads/${openSlow.id}/report`, { token: driver.token, body: { status: 'slow' } });
  await call(`/roads/${altClosed.id}/report`, { token: admin.token, body: { status: 'closed' } });
  mode = 'slow-vs-closed';
  const guardFrom = { latitude: 31.91, longitude: 35.21 };
  const guardTo = { latitude: 32.21, longitude: 35.26 };
  const guardRoute = await call(`/route?from=${guardFrom.latitude},${guardFrom.longitude}&to=${guardTo.latitude},${guardTo.longitude}`, { token: customer.token });
  const guardQuote = await call('/price', { token: customer.token, body: { ...rideBase, pickupPoint: guardFrom, dropoffPoint: guardTo } });
  assert.deepEqual([guardRoute.km, guardRoute.minutes, guardRoute.through], [20, 45, []], 'open slow route beats alternative through closed checkpoint');
  assert.deepEqual([guardQuote.km, guardQuote.minutes, guardQuote.slow, guardQuote.closed, guardQuote.delayMinutes],
    [20, 45, ['Open Slow Cp'], [], SLOW_MINUTES]);
  await call(`/admin/roads/${openSlow.id}/remove`, { token: admin.token, body: {} });
  await call(`/admin/roads/${altClosed.id}/remove`, { token: admin.token, body: {} });

  // 5. Closed checkpoint: detour avoids penalty; trapped route flags closed + CLOSED_MINUTES.
  db.prepare('DELETE FROM checkpoint_reports WHERE checkpoint_id = ?').run(snapRoad.id);
  await call(`/roads/${snapRoad.id}/report`, { token: admin.token, body: { status: 'closed' } });
  mode = 'closed-alt';
  const detourTrip = { ...rideBase, pickupPoint: { latitude: 31.905, longitude: 35.2034 } };
  const detourQuote = await call('/price', { token: customer.token, body: detourTrip });
  assert.deepEqual([detourQuote.km, detourQuote.minutes, detourQuote.avoids, detourQuote.closed, detourQuote.delayMinutes],
    [24, 40, ['Snap Cp'], [], 0], 'detour pays actual detour km/minutes without fake waiting penalty');
  mode = 'closed-stuck';
  const stuckTrip = { ...rideBase, pickupPoint: { latitude: 31.906, longitude: 35.2034 } };
  const stuckRoute = await call(`/route?from=${stuckTrip.pickupPoint.latitude},${stuckTrip.pickupPoint.longitude}&to=${nablus.latitude},${nablus.longitude}`, { token: customer.token });
  const stuckQuote = await call('/price', { token: customer.token, body: stuckTrip });
  assert.deepEqual([stuckRoute.avoids, stuckRoute.through, stuckRoute.minutes], [[], ['Snap Cp'], 30]);
  assert.deepEqual([stuckQuote.avoids, stuckQuote.closed, stuckQuote.delayMinutes, stuckQuote.minutes], [[], ['Snap Cp'], CLOSED_MINUTES, 30]);

  // 6. Fallback estimate separation when OSRM is unavailable.
  mode = 'down';
  const fallbackTrip = { ...rideBase, pickupPoint: { latitude: 31.907, longitude: 35.2034 } };
  const fallbackQuote = await call('/price', { token: customer.token, body: fallbackTrip });
  assert.equal(fallbackQuote.estimated, true);
  assert.equal(fallbackQuote.profileVersion, null);
  assert.equal(fallbackQuote.line, null);
  assert.equal(fallbackQuote.disclosures.includes('estimated_route'), true);
  assert.equal(fallbackQuote.km, distanceKm(fallbackTrip.pickupPoint, fallbackTrip.dropoffPoint));
  assert.equal(fallbackQuote.minutes, Math.round(fallbackQuote.km * 1.2));

  // 7. Quote expiry, itinerary hash binding, and recalculation after road change.
  mode = 'closed-alt';
  const expectedHash = itineraryHash({ ...detourTrip, detail: '', pickupContact: null, recipientName: '', recipientPhone: null });
  assert.equal(detourQuote.itineraryHash, expectedHash);
  await rewriteQuote('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 1, detourQuote.quoteId);
  assert.equal((await call('/orders', {
    token: customer.token,
    body: { ...detourTrip, quoteId: detourQuote.quoteId, requestId: randomUUID() },
    expect: 409,
  })).error, 'quote_expired');

  // Reopen the checkpoint -> recalculate -> fresh quote drops detour and books cleanly at new fare.
  db.prepare('UPDATE checkpoint_reports SET created_at = created_at - ? WHERE checkpoint_id = ?').run(11 * 60_000, snapRoad.id);
  await call(`/roads/${snapRoad.id}/report`, { token: admin.token, body: { status: 'open' } });
  const freshQuote = await call('/price', { token: customer.token, body: detourTrip });
  assert.notEqual(freshQuote.quoteId, detourQuote.quoteId);
  assert.deepEqual([freshQuote.km, freshQuote.avoids, freshQuote.closed, freshQuote.delayMinutes], [20, [], [], 0]);
  assert.ok(freshQuote.price < detourQuote.price, 'direct reopened quote is cheaper than detour quote');
  assert.equal((await call('/orders', {
    token: customer.token,
    body: { ...detourTrip, dropoffNote: 'Moved note', quoteId: freshQuote.quoteId, requestId: randomUUID() },
    expect: 409,
  })).error, 'itinerary_changed');
  const booked = await call('/orders', {
    token: customer.token,
    body: { ...detourTrip, quoteId: freshQuote.quoteId, requestId: randomUUID() },
  });
  assert.equal(booked.price, freshQuote.price);
  await call(`/orders/${booked.id}/cancel`, { token: customer.token, body: {} });

  // 8. Community report submission + confirmation + corridor board work with zero external bots.
  const communityRoad = (await call('/admin/roads', {
    token: admin.token,
    body: { name: 'Community Cp', cities: ['tulkarm', 'nablus'], point: { latitude: 32.266, longitude: 35.141 } },
  })).find(r => r.name === 'Community Cp');
  const reported = (await call(`/roads/${communityRoad.id}/report`, {
    token: customer.token,
    body: { status: 'slow', level: 'light', direction: 'inbound', note: 'short queue' },
  })).find(r => r.id === communityRoad.id);
  const confirmed = (await call(`/roads/${communityRoad.id}/confirm`, {
    token: driver.token,
    body: { reportId: reported.reportId, still: true },
  })).find(r => r.id === communityRoad.id);
  assert.deepEqual([confirmed.status, confirmed.agreeing, confirmed.confidence, confirmed.level, confirmed.direction],
    ['slow', 2, 'fresh', 'light', 'inbound']);
  assert.equal(JSON.stringify(confirmed).includes('Cp Rider'), false);
  const corridors = await call('/corridors/reliability?from=tulkarm&to=nablus');
  assert.equal(corridors.corridors[0].state, 'slow');
  assert.equal(corridors.corridors[0].delayMinutes, SLOW_MINUTES);

  console.log('checkpoint-route-quote: ok');
} finally {
  if (shutdown) try { await shutdown(); } catch {}
  if (osrmListening) try { await new Promise(resolve => osrm.close(resolve)); } catch {}
  if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
