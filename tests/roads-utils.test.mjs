import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildCorridorBoard, isCorridorUnknown } from '../src/corridor-reliability.ts';
import { filterRoadsByCity, nearestRoad, roadCityIds, roadLook, sortRoadsByUrgency } from '../src/roads-utils.ts';
import { city } from '../src/model.ts';

const road = (overrides) => ({
  id: 1,
  name: 'Checkpoint',
  cities: ['ramallah'],
  point: null,
  status: null,
  note: '',
  reportedAt: null,
  agreeing: 0,
  ...overrides,
});

test('sortRoadsByUrgency orders closed > slow > open > unknown, freshest first, then id, without mutating input', () => {
  const input = Object.freeze([
    road({ id: 9, status: null, reportedAt: null }),
    road({ id: 2, status: null, reportedAt: null }),
    road({ id: 5, status: 'open', reportedAt: 1000 }),
    road({ id: 3, status: 'open', reportedAt: 2000 }),
    road({ id: 4, status: 'slow', reportedAt: 1000 }),
    road({ id: 6, status: 'slow', reportedAt: 3000 }),
    road({ id: 8, status: 'closed', reportedAt: 1000 }),
    road({ id: 7, status: 'closed', reportedAt: 1000 }),
    road({ id: 1, status: 'closed', reportedAt: 4000 }),
  ]);

  const sorted = sortRoadsByUrgency(input);
  assert.deepEqual(
    sorted.map(r => r.id),
    [1, 7, 8, 6, 4, 3, 5, 2, 9],
  );
  assert.notEqual(sorted, input);
  assert.deepEqual(input.map(r => r.id), [9, 2, 5, 3, 4, 6, 8, 7, 1]);
  assert.deepEqual(sortRoadsByUrgency([]), []);
});

test('filterRoadsByCity returns all roads on "all" and filters by corridor city otherwise', () => {
  const input = Object.freeze([
    road({ id: 1, cities: ['ramallah', 'nablus'] }),
    road({ id: 2, cities: ['hebron'] }),
    road({ id: 3, cities: ['nablus', 'jenin'] }),
  ]);

  const all = filterRoadsByCity(input, 'all');
  assert.deepEqual(all.map(r => r.id), [1, 2, 3]);
  assert.notEqual(all, input);

  assert.deepEqual(filterRoadsByCity(input, 'nablus').map(r => r.id), [1, 3]);
  assert.deepEqual(filterRoadsByCity(input, 'hebron').map(r => r.id), [2]);
  assert.deepEqual(filterRoadsByCity(input, 'jericho'), []);
});

test('roadCityIds deduplicates and orders cities by canonical cities order', () => {
  const input = [
    road({ id: 1, cities: ['jenin', 'nablus'] }),
    road({ id: 2, cities: ['hebron', 'ramallah'] }),
    road({ id: 3, cities: ['nablus', 'ramallah'] }),
  ];

  assert.deepEqual(roadCityIds(input), ['ramallah', 'nablus', 'hebron', 'jenin']);
  assert.deepEqual(roadCityIds([]), []);
});

test('roadLook maps every consensus state and never presents stale open as open', () => {
  assert.deepEqual(roadLook({ status: null }), { key: 'roadUnknown', tone: 'muted', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'open', confidence: 'fresh' }), { key: 'road_open', tone: 'olive', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'open', confidence: 'stale' }), { key: 'roadUnconfirmed', tone: 'muted', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'open', confidence: 'fresh', uncertain: true }), { key: 'roadUnconfirmed', tone: 'muted', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'slow', level: 'light', confidence: 'fresh' }), { key: 'road_light', tone: 'warn', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'slow', level: 'heavy', confidence: 'stale' }), { key: 'road_heavy', tone: 'muted', prefixUnconfirmed: true });
  assert.deepEqual(roadLook({ status: 'closed', confidence: 'fresh' }), { key: 'road_closed', tone: 'error', prefixUnconfirmed: false });
  assert.deepEqual(roadLook({ status: 'closed', uncertain: true }), { key: 'road_closed', tone: 'muted', prefixUnconfirmed: true });
});

test('stale open ranks with unknown and nearestRoad honors the two-kilometre bound', () => {
  const input = [road({ id: 1, status: 'open', confidence: 'stale' }), road({ id: 2, status: 'slow', confidence: 'stale' }), road({ id: 3, status: 'closed', confidence: 'stale' })];
  assert.deepEqual(sortRoadsByUrgency(input).map(r => r.id), [3, 2, 1]);
  const origin = city('ramallah');
  const close = { latitude: origin.latitude + 1.9 / 111, longitude: origin.longitude };
  const far = { latitude: origin.latitude + 2.1 / 111, longitude: origin.longitude };
  const pinned = road({ id: 4, point: origin });
  assert.equal(nearestRoad([pinned], close, 2)?.id, 4);
  assert.equal(nearestRoad([pinned], far, 2), null);
});

test('Roads keeps the privacy and accessibility source pins', () => {
  const source = readFileSync(new URL('../src/app/roads.tsx', import.meta.url), 'utf8');
  assert.equal((source.match(/reason=\{/g) ?? []).length, 4);
  assert.match(source, /pickupLocation\([^,]+, false\)/);
  assert.match(source, /look\.key !== 'roadUnconfirmed'/);
});

test('corridor board treats stale or uncertain open checkpoints as unknown while preserving closed', () => {
  const corridor = [['ramallah', 'nablus']];
  const base = { id: 1, name: 'Checkpoint', cities: ['ramallah', 'nablus'], reportedAt: Date.now(), agreeing: 1 };
  assert.equal(isCorridorUnknown(buildCorridorBoard([{ ...base, status: 'open', confidence: 'stale' }], corridor)[0]), true);
  assert.equal(isCorridorUnknown(buildCorridorBoard([{ ...base, status: 'open', confidence: 'fresh', uncertain: true }], corridor)[0]), true);
  const freshOpen = buildCorridorBoard([{ ...base, status: 'open', confidence: 'fresh' }], corridor)[0];
  assert.equal(freshOpen.state, 'open');
  assert.equal(isCorridorUnknown(freshOpen), false);
  assert.equal(buildCorridorBoard([{ ...base, status: 'closed', confidence: 'stale' }], corridor)[0].state, 'closed');
});
