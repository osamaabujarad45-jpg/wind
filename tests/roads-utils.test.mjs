import assert from 'node:assert/strict';
import test from 'node:test';
import { filterRoadsByCity, roadCityIds, sortRoadsByUrgency } from '../src/roads-utils.ts';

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
