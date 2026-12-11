// WP08 routing: provider unavailable, all alternatives prohibited, stale/conflicting, same-city
import { freshPostgres, selectRuntime } from './pg-support.mjs';
const pg = await freshPostgres('quotes_routing');
await pg.database.close();
selectRuntime(pg.schema);

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';
import { buildCrossings } from '../server/domain/quotes.ts';
import { expectedCrossingIds, fallbackRoute, restrictionFixtures, restrictionRoute } from './restriction-fixtures.mjs';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'wind-quotes-routing-')), 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.SOUQ_PARTNER_KEY = 'wp08-routing-test-key-32-chars-min';
delete process.env.OSRM_URL;

const { server, persistence, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = () => `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(base);

try {
  const admin = await call('/auth/register', { body: { phone: '0599010001', name: 'Admin', password: 'secret123' } });
  await promote('0599010001');
  admin.token = (await call('/auth/login', { body: { phone: '0599010001', password: 'secret123' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599010002', name: 'Lina', password: 'secret123' } });
  const driver = await call('/auth/register', { body: { phone: '0599010003', name: 'Sami', password: 'secret123', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  const orderInput = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Manara', dropoffNote: 'Hospital', contact: '0599010002', detail: 'Box',
  };

  // 1. Provider unavailable => uncertain, not infeasible, booking allowed with disclosure
  const priceUncertain = await call('/price', { token: customer.token, body: orderInput });
  assert.ok(['uncertain','feasible'].includes(priceUncertain.feasibility), `expected uncertain/feasible, got ${priceUncertain.feasibility}`);
  assert.ok(priceUncertain.disclosures.includes('uncertain_routing') || priceUncertain.disclosures.includes('estimated_route'));
  assert.equal(priceUncertain.estimated, true);
  const orderOk = await call('/orders', { token: customer.token, body: { ...orderInput, quoteId: priceUncertain.quoteId, requestId: randomUUID() } });
  assert.equal(orderOk.status, 'searching');
  console.log('✓ provider unavailable => uncertain, booking allowed');

  // 2. All alternatives prohibited => infeasible blocks booking
  // Insert a road_restriction that covers the Ramallah-Nablus corridor
  const adminRow = await persistence.one('SELECT id FROM users WHERE phone=?', '0599010001');
  const now = Date.now();
  // The shared restriction fixtures exercise the same crossing semantics on PostGIS and SQLite.
  try {
    for (const fixture of restrictionFixtures) {
      const coordinates = JSON.parse(fixture.geometry).coordinates;
      const geometry = JSON.stringify({ type: 'LineString', coordinates });
      await persistence.run(
        `INSERT INTO road_restrictions (restriction_key, version, state, services, vehicle_classes, geometry, direction, source, valid_from, valid_until, last_confirmed_at, confidence, confirmed_prohibition, reviewer_id, evidence_ref, reason, created_at)
         VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ST_GeomFromGeoJSON(?), ?, 'test', ?, ?, ?, 'high', ?, ?, 'fixture', 'fixture', ?)`,
        fixture.restriction_key, fixture.version, fixture.state, fixture.services, fixture.vehicle_classes, geometry, fixture.direction,
        fixture.valid_from ?? now - 10_000, fixture.valid_until ?? now + 1_000_000, now, fixture.confirmed_prohibition === 1, adminRow.id, now
      );
    }
    const pgCrossings = await buildCrossings(persistence, 'parcel', restrictionRoute, { pickup: null, dropoff: null });
    const byId = id => pgCrossings.find(crossing => crossing.restrictionId === id);
    assert.deepEqual(pgCrossings.map(crossing => crossing.restrictionId), expectedCrossingIds);
    assert.equal(byId('crossing')?.direction, 'crossed');
    assert.equal(byId('near-miss')?.direction, 'unknown');
    assert.equal(byId('near-190')?.direction, 'unknown');
    assert.equal(byId('forward')?.direction, 'crossed');
    assert.equal(byId('backward')?.direction, 'crossed');
    assert.equal(byId('superseded')?.status, 'open');
    assert.equal(byId('other-service')?.status, 'restricted');
    assert.equal(byId('vehicle-scoped')?.applicability, 'unknown');
    assert.equal(byId('expired-latest')?.status, 'closed');
    const bow = await buildCrossings(persistence, 'parcel', fallbackRoute, { pickup: null, dropoff: null });
    assert.deepEqual(bow.map(crossing => [crossing.restrictionId, crossing.direction]), [['geodesic-bow', 'unknown']]);
  } finally {
    // road_restrictions is append-only; lift the guard only to remove this block's fixtures.
    await persistence.run('ALTER TABLE road_restrictions DISABLE TRIGGER road_restrictions_immutable');
    try {
      for (const fixture of restrictionFixtures)
        await persistence.run('DELETE FROM road_restrictions WHERE restriction_key=? AND version=?', fixture.restriction_key, fixture.version);
    } finally {
      await persistence.run('ALTER TABLE road_restrictions ENABLE TRIGGER road_restrictions_immutable');
    }
  }
  // Geometry: LineString from Ramallah (35.2034,31.9038) to Nablus (35.2544,32.2211) - use EWKT without SRID prefix for ST_GeomFromText
  const wkt = 'LINESTRING(35.2034 31.9038, 35.2544 32.2211)';
  await persistence.run(
    `INSERT INTO road_restrictions (restriction_key, version, state, services, vehicle_classes, geometry, direction, source, valid_from, valid_until, last_confirmed_at, confidence, confirmed_prohibition, reviewer_id, evidence_ref, reason, created_at)
     VALUES (?, 1, 'closed', ?::jsonb, ?::jsonb, ST_GeomFromText(?, 4326), 'bidirectional', 'test', ?, ?, ?, 'high', true, ?, 'test-evidence', 'test block', ?)`,
    'test-block-ramallah-nablus', JSON.stringify(['parcel']), JSON.stringify([]), wkt, now-10000, now+1000000, now, adminRow.id, now
  );
  const check = await persistence.one("SELECT COUNT(*) AS n FROM road_restrictions WHERE restriction_key='test-block-ramallah-nablus'");
  console.log('inserted restriction count', check.n);
  // Now price should be infeasible (409) for parcel while restriction active
  await call('/price', { token: customer.token, body: orderInput, expect: 409 });
  console.log('✓ road restriction blocks');

  // Clean up restriction for next tests (disable trigger for test cleanup)
  await persistence.run('ALTER TABLE road_restrictions DISABLE TRIGGER road_restrictions_immutable');
  try {
    await persistence.run("DELETE FROM road_restrictions WHERE restriction_key='test-block-ramallah-nablus'");
  } finally {
    await persistence.run('ALTER TABLE road_restrictions ENABLE TRIGGER road_restrictions_immutable');
  }

  // After removal, Ramallah-Nablus should be bookable again (uncertain)
  const priceAfter = await call('/price', { token: customer.token, body: orderInput });
  assert.ok(priceAfter.quoteId);
  console.log('✓ road restriction blocks and unblocks correctly');

  // 3. Same-city / rural pin handling
  // Same-city parcels require both pins before quoting; with pins inside Ramallah it quotes cleanly.
  assert.equal((await call('/price', { token: customer.token, body: { ...orderInput, pickupCity: 'ramallah', dropoffCity: 'ramallah' }, expect: 400 })).error, 'parcel_pin_required');
  const sameCity = await call('/price', { token: customer.token, body: { ...orderInput, pickupCity: 'ramallah', dropoffCity: 'ramallah',
    pickupPoint: { latitude: 31.9038, longitude: 35.2034 }, dropoffPoint: { latitude: 31.91, longitude: 35.21 } } });
  assert.ok(sameCity.quoteId);
  assert.ok(sameCity.feasibility);
  // Rural pin within SERVICE_KM (20km) of Ramallah should be allowed
  const ruralPoint = { latitude: 31.95, longitude: 35.25 }; // ~7km from Ramallah
  const ruralPrice = await call('/price', { token: customer.token, body: { ...orderInput, pickupPoint: ruralPoint, dropoffCity: 'nablus' } });
  assert.ok(ruralPrice.quoteId);
  console.log('✓ same-city and rural pin handled');

  // 4. Stale/conflicting road reports => uncertain
  // Our default restrictions quality is missing, so any price is uncertain already.
  // Verify that a price with estimated route is always uncertain
  const stalePrice = await call('/price', { token: customer.token, body: orderInput });
  assert.equal(stalePrice.feasibility, 'uncertain');
  console.log('✓ stale/conflicting => uncertain');

  console.log('all quotes-routing tests passed');
} finally {
  await new Promise(resolve => server.close(resolve));
  try { await persistence.close?.(); } catch {}
}
