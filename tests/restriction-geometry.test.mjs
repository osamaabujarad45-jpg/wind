import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { densifyGreatCircle, forwardMatch, lineLocateFraction, linesIntersect, linesWithinDistance, segmentsIntersect } from '../server/domain/restriction-geometry.ts';
import { buildCrossings } from '../server/domain/quotes.ts';
import { expectedCrossingIds, fallbackRoute, restrictionFixtures, restrictionRoute, sqliteFixtureDb } from './restriction-fixtures.mjs';

assert.equal(segmentsIntersect([0, 0], [1, 1], [0, 1], [1, 0]), true);
assert.equal(segmentsIntersect([0, 0], [1, 0], [1, 0], [2, 0]), true, 'endpoint touch intersects');
assert.equal(segmentsIntersect([0, 0], [2, 0], [1, 0], [1, 1]), true, 'T-touch intersects');
assert.equal(segmentsIntersect([0, 0], [2, 0], [1, 0], [3, 0]), true, 'collinear overlap intersects');
assert.equal(segmentsIntersect([0, 0], [1, 0], [2, 0], [3, 0]), false, 'collinear but disjoint');
assert.equal(segmentsIntersect([0, 0], [1, 0], [0, 1], [1, 1]), false);
// Tiny but real segments (~10 cm): the collinear tolerance scales with segment size.
assert.equal(segmentsIntersect([35, 32], [35.000001, 32], [35.0000005, 31.9999995], [35.0000005, 32.0000005]), true, '10 cm crossing');
assert.equal(segmentsIntersect([35, 32], [35.000001, 32], [35.0000005, 32.0000001], [35.0000005, 32.0000005]), false, '10 cm near miss');
assert.equal(segmentsIntersect([35, 32], [35.000001, 32], [35.0000005, 32], [35.0000005, 32.0000005]), true, '10 cm T-touch');
assert.equal(segmentsIntersect([35.1, 32.1], [35.3, 32.4], [35.2, 32.25], [35.4, 32.55]), true, 'collinear overlap at real coordinates');
// The head measures to the geodesic: a 79 km east-west route bows ~61 m north of its chord.
assert.equal(linesWithinDistance([[34.85, 32], [35.6, 32]], [[35.225, 32.0018526], [35.225, 32.0018626]], 205), true, 'east-west geodesic bow');
assert.equal(linesIntersect([[0, 0], [1, 0]], [[0, 1], [1, 1]]), false);
assert.equal(linesWithinDistance([[35, 32]], [[35, 32.001]], 200), false, 'degenerate lines are rejected');
assert.equal(linesWithinDistance([[35, 32], [35.01, 32]], [[35, 32.00108], [35.01, 32.00108]], 200), true);
assert.equal(linesWithinDistance([[35, 32], [35.01, 32]], [[35, 32.004], [35.01, 32.004]], 200), false);
// A true 200 m north-south gap (WGS84) reads ~200.6 m on the sphere; the SQLite margin keeps it.
assert.equal(linesWithinDistance([[35, 32], [35.01, 32]], [[35, 32.001804], [35.01, 32.001804]], 205), true);
// Each segment pair is measured at its own latitude: a long north-south route must not stretch
// the east-west gap to a restriction near its northern end.
const longRoute = [[35.2, 31.3], [35.2, 31.4], [35.2, 31.5], [35.2, 32.6]];
const eastOf = metres => metres / (Math.cos(32.55 * Math.PI / 180) * Math.PI / 180 * 6_371_008.8);
assert.equal(linesWithinDistance(longRoute, [[35.2 + eastOf(199), 32.5], [35.2 + eastOf(199), 32.6]], 200), true);
assert.equal(linesWithinDistance(longRoute, [[35.2 + eastOf(201), 32.5], [35.2 + eastOf(201), 32.6]], 200), false);
assert.equal(lineLocateFraction([[0, 0], [10, 0]], [2, 1]), 0.2);
assert.equal(forwardMatch([[0, 0], [10, 0]], [2, 1], [8, 1]), true);
assert.equal(forwardMatch([[0, 0], [10, 0]], [8, 1], [2, 1]), false);
assert.equal(forwardMatch([[0, 0], [10, 0]], [5, 1], [5, -1]), true, 'a tie counts as forward, like PostGIS <=');

function checkCrossings(crossings, label) {
  assert.deepEqual(crossings.map(crossing => crossing.restrictionId), expectedCrossingIds, label);
  const byId = id => crossings.find(crossing => crossing.restrictionId === id);
  assert.equal(byId('crossing')?.direction, 'crossed', label);
  assert.equal(byId('forward')?.direction, 'crossed', label);
  assert.equal(byId('backward')?.direction, 'crossed', label);
  assert.equal(byId('near-miss')?.direction, 'unknown', label);
  assert.equal(byId('near-190')?.direction, 'unknown', label);
  assert.equal(byId('far-miss'), undefined, label);
  assert.equal(byId('far-210'), undefined, label);
  assert.equal(byId('superseded')?.status, 'open', label);
  assert.equal(byId('other-service')?.status, 'restricted', label);
  assert.equal(byId('vehicle-scoped')?.applicability, 'unknown', label);
  assert.equal(byId('expired-latest')?.status, 'closed', label);
}

checkCrossings(await buildCrossings(sqliteFixtureDb(), 'parcel', restrictionRoute, { pickup: null, dropoff: null }), 'fake db');

// The real SQL against a real SQLite table with the production column types.
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`CREATE TABLE road_restrictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, restriction_key TEXT NOT NULL, version INTEGER NOT NULL, state TEXT NOT NULL,
  services TEXT NOT NULL, vehicle_classes TEXT NOT NULL, geometry TEXT NOT NULL, direction TEXT NOT NULL,
  valid_from INTEGER NOT NULL, valid_until INTEGER NOT NULL, confirmed_prohibition INTEGER NOT NULL, UNIQUE(restriction_key, version))`);
const insert = sqlite.prepare('INSERT INTO road_restrictions (restriction_key, version, state, services, vehicle_classes, geometry, direction, valid_from, valid_until, confirmed_prohibition) VALUES (?,?,?,?,?,?,?,?,?,?)');
for (const f of restrictionFixtures)
  insert.run(f.restriction_key, f.version, f.state, f.services, f.vehicle_classes, f.geometry, f.direction, f.valid_from, f.valid_until, f.confirmed_prohibition);
const realDb = { backend: 'sqlite', async all(sql, ...params) { return sqlite.prepare(sql).all(...params); } };
checkCrossings(await buildCrossings(realDb, 'parcel', restrictionRoute, { pickup: null, dropoff: null }), 'real sqlite');
// Distance follows the geodesic on a long fallback segment, as PostGIS geography does.
const bow = await buildCrossings(realDb, 'parcel', fallbackRoute, { pickup: null, dropoff: null });
assert.deepEqual(bow.map(crossing => [crossing.restrictionId, crossing.direction]), [['geodesic-bow', 'unknown']]);
const dense = densifyGreatCircle(fallbackRoute);
assert.ok(dense.length >= 80, 'a 160 km segment is split into pieces of at most 2 km');
assert.deepEqual(dense[0], fallbackRoute[0]);
assert.deepEqual(dense.at(-1), fallbackRoute[1]);
assert.equal(densifyGreatCircle(restrictionRoute).length, 2, 'a segment under 2 km is left as it is');

const failed = [{ restrictionId: 'query_failed', direction: 'unknown', applicability: 'unknown', status: 'unknown', confirmedProhibition: false }];
for (const [label, patch] of [['bad geometry', { geometry: '{bad json' }], ['bad services', { services: 'nope' }],
  ['services not an array', { services: '"parcel"' }], ['bad vehicle classes', { vehicle_classes: '{' }],
  ['short geometry', { geometry: JSON.stringify({ type: 'LineString', coordinates: [[35, 32]] }) }]]) {
  const crossings = await buildCrossings(sqliteFixtureDb([{ ...restrictionFixtures[0], ...patch }]), 'parcel', restrictionRoute, { pickup: null, dropoff: null });
  assert.deepEqual(crossings, failed, label);
}
assert.deepEqual(await buildCrossings(sqliteFixtureDb(), 'parcel', [[35, 32], [Number.NaN, 32]], { pickup: null, dropoff: null }), failed, 'invalid route');
assert.deepEqual(await buildCrossings(sqliteFixtureDb(), 'parcel', [[35, 32], [35, 95]], { pickup: null, dropoff: null }), failed, 'latitude out of range');
assert.deepEqual(await buildCrossings(sqliteFixtureDb([{ ...restrictionFixtures[0], geometry: JSON.stringify({ type: 'LineString', coordinates: [[35, 32], [200, 32]] }) }]), 'parcel', restrictionRoute, { pickup: null, dropoff: null }), failed, 'restriction longitude out of range');
assert.throws(() => densifyGreatCircle([[0, 0], [179, 0], [0, 0], [179, 0]]), /too long/, 'far-apart jumps fail instead of allocating millions of points');
assert.deepEqual(await buildCrossings(sqliteFixtureDb(), 'parcel', [[0, 0], [179, 0], [0, 0], [179, 0]], { pickup: null, dropoff: null }), failed, 'an absurd route fails closed');
console.log('restriction geometry tests passed');
