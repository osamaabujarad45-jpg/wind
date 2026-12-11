import assert from 'node:assert/strict';
import { forwardMatch, lineLocateFraction, linesIntersect, linesWithinDistance, segmentsIntersect } from '../server/domain/restriction-geometry.ts';
import { buildCrossings } from '../server/domain/quotes.ts';
import { restrictionFixtures, restrictionRoute, sqliteFixtureDb } from './restriction-fixtures.mjs';

assert.equal(segmentsIntersect([0, 0], [1, 1], [0, 1], [1, 0]), true);
assert.equal(segmentsIntersect([0, 0], [1, 0], [1, 0], [2, 0]), true);
assert.equal(segmentsIntersect([0, 0], [1, 0], [0, 1], [1, 1]), false);
assert.equal(linesIntersect([[0, 0], [1, 0]], [[0, 1], [1, 1]]), false);
assert.equal(linesWithinDistance([[35, 32]], [[35, 32.001]], 200), false, 'degenerate lines are rejected');
assert.equal(linesWithinDistance([[35, 32], [35.01, 32]], [[35, 32.00108], [35.01, 32.00108]], 200), true);
assert.equal(linesWithinDistance([[35, 32], [35.01, 32]], [[35, 32.004], [35.01, 32.004]], 200), false);
assert.equal(lineLocateFraction([[0, 0], [10, 0]], [2, 1]), 0.2);
assert.equal(forwardMatch([[0, 0], [10, 0]], [2, 1], [8, 1]), true);
assert.equal(forwardMatch([[0, 0], [10, 0]], [8, 1], [2, 1]), false);

const crossings = await buildCrossings(sqliteFixtureDb(), 'parcel', restrictionRoute, { pickup: null, dropoff: null });
assert.deepEqual(crossings.map(crossing => crossing.restrictionId), ['backward', 'crossing', 'expired-latest', 'forward', 'near-miss', 'superseded', 'vehicle-scoped']);
assert.equal(crossings.find(crossing => crossing.restrictionId === 'crossing')?.direction, 'crossed');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'forward')?.direction, 'crossed');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'backward')?.direction, 'crossed');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'near-miss')?.direction, 'unknown');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'far-miss'), undefined);
assert.equal(crossings.find(crossing => crossing.restrictionId === 'superseded')?.status, 'open');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'vehicle-scoped')?.applicability, 'unknown');
assert.equal(crossings.find(crossing => crossing.restrictionId === 'expired-latest')?.status, 'closed');

const bad = await buildCrossings(sqliteFixtureDb([{ ...restrictionFixtures[0], geometry: '{bad json' }]), 'parcel', restrictionRoute, { pickup: null, dropoff: null });
assert.deepEqual(bad, [{ restrictionId: 'query_failed', direction: 'unknown', applicability: 'unknown', status: 'unknown', confirmedProhibition: false }]);
console.log('restriction geometry tests passed');
