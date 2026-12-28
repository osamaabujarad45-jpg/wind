// Wave 4 Step 3 (Phase 43): Corridor Reliability Board.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCorridorBoard,
  isCorridorUnknown,
  WEST_BANK_CORRIDORS,
} from '../src/corridor-reliability.ts';
import { registerCorridorBoardRoutes, usualRoads } from '../server/domain/corridor-board.ts';
import { apiCaller } from './support/api.mjs';

// 1. Corridor reliability aggregation: open, slow, delayed (>=2 slow), and closed states + confidence.
const now = Date.now();
const board = buildCorridorBoard([
  { id: 1, name: 'Huwwara', cities: ['nablus'], status: 'slow', reportedAt: now - 60_000, agreeing: 3 },
  { id: 2, name: 'Zaatra', cities: ['nablus', 'ramallah'], status: 'slow', reportedAt: now - 30_000, agreeing: 2 },
  { id: 3, name: 'Container', cities: ['bethlehem', 'hebron'], status: 'closed', reportedAt: now - 10_000, agreeing: 4 },
]);
assert.equal(board.length, WEST_BANK_CORRIDORS.length);
const ramNab = board.find(c => c.key === 'ramallah:nablus');
assert.equal(ramNab.state, 'slow'); // only the checkpoint naming both ends is safe without geometry
assert.equal(ramNab.delayMinutes, 15);
assert.equal(ramNab.confidence, 'medium'); // Huwwara names one end and no longer affects this corridor
assert.equal(ramNab.lastConfirmedAt, now - 30_000);

// Two slow checkpoints on the same road make it delayed: one names both ends, the other lies on the road.
const delayed = buildCorridorBoard([
  { id: 1, name: 'Huwwara', cities: ['nablus'], point: { latitude: 32.178, longitude: 35.2735 }, status: 'slow', reportedAt: now - 60_000, agreeing: 3 },
  { id: 2, name: 'Zaatra', cities: ['nablus', 'ramallah'], status: 'slow', reportedAt: now - 30_000, agreeing: 2 },
], [['ramallah', 'nablus']], new Map([['ramallah:nablus', [[35.2, 31.9], [35.2735, 32.178], [35.2544, 32.2211]]]]))[0];
assert.equal(delayed.state, 'delayed');
assert.equal(delayed.delayMinutes, 30);
assert.equal(delayed.confidence, 'high');

for (const status of ['slow', 'closed']) {
  const report = { id: 1, name: 'A', cities: ['ramallah', 'nablus'], reportedAt: now, status, agreeing: 1 };
  const other = { ...report, id: 2, name: 'B', status: 'open', agreeing: 9 };
  const mixed = buildCorridorBoard([report, other])[0];
  assert.equal(mixed.state, status);
  assert.equal(mixed.confidence, 'medium', 'a popular open checkpoint cannot strengthen a disruption');
  if (status === 'closed') assert.equal(buildCorridorBoard([report, { ...other, status: 'slow' }])[0].confidence, 'medium');
}

{
  let handler;
  const pending = [];
  const board = registerCorridorBoardRoutes((_, __, fn) => { handler = fn; }, {
    readRoads: () => new Promise(resolve => pending.push(resolve)),
    clientIp: () => 'local', limit: async () => {}, fail: assert.fail,
  });
  const read = () => handler({ query: new URLSearchParams(), req: {} });
  const before = read(); await Promise.resolve();
  board.invalidate();
  const after = read(); await Promise.resolve();
  assert.equal(pending.length, 2, 'a new generation starts its own read');
  pending[0]([]); await before;
  const shared = read(); await Promise.resolve();
  assert.equal(pending.length, 2, 'the prior completion must not clear the new flight');
  pending[1]([{ id: 1, name: 'A', cities: ['ramallah', 'nablus'], reportedAt: now, status: 'closed', agreeing: 1 }]);
  for (const result of await Promise.all([after, shared, read()])) assert.equal(result.corridors[0].state, 'closed');
}

const bthHeb = board.find(c => c.key === 'bethlehem:hebron');
assert.equal(bthHeb.state, 'closed');
assert.equal(bthHeb.delayMinutes, 30);
assert.equal(bthHeb.closedCheckpoints, 1);

const ramJer = board.find(c => c.key === 'ramallah:jericho');
assert.equal(ramJer.state, 'open'); // a one-town checkpoint is not evidence for an unrelated corridor
assert.equal(isCorridorUnknown(ramJer), true);

// Positioned reports use the usual road geometry. A town-only gate can affect several roads at a
// shared town centre, while a gate beside a different road cannot affect the corridor.
const geometry = new Map([
  ['ramallah:nablus', [[35.2, 31.9], [35.25, 32.2]]],
  ['ramallah:jerusalem', [[35.2, 31.9], [35.2275, 31.8623]]],
  ['ramallah:tulkarm', [[35.2, 31.9], [35.12, 32.31]]],
]);
const qalandiya = { id: 10, name: 'Qalandiya', cities: ['ramallah', 'jerusalem'], point: { latitude: 31.8623, longitude: 35.2275 }, status: 'closed', reportedAt: now, agreeing: 3 };
const positioned = buildCorridorBoard([qalandiya], [['ramallah', 'nablus'], ['ramallah', 'jerusalem']], geometry);
assert.equal(positioned[0].state, 'open');
assert.equal(positioned[0].confidence, 'baseline');
assert.equal(positioned[1].state, 'closed');
assert.deepEqual(positioned[1].affectedCheckpoints, ['Qalandiya']);
const townCentre = buildCorridorBoard([{ ...qalandiya, name: 'Ramallah centre', cities: ['ramallah'], point: { latitude: 31.9, longitude: 35.2 } }],
  [['ramallah', 'nablus'], ['ramallah', 'tulkarm']], geometry);
assert.deepEqual(townCentre.map(c => c.state), ['closed', 'closed']);
const offRoad = buildCorridorBoard([{ ...qalandiya, point: { latitude: 31.95, longitude: 35.3 }, cities: ['ramallah'] }], [['ramallah', 'nablus']], geometry)[0];
assert.equal(offRoad.state, 'open');
const noPoint = buildCorridorBoard([{ ...qalandiya, point: null }], [['ramallah', 'jerusalem']], geometry)[0];
assert.equal(noPoint.state, 'closed');

// As the pilot stores it: Qalandia names Ramallah and Al-Bireh only, so the road decides.
const pilot = buildCorridorBoard([{ ...qalandiya, cities: ['ramallah', 'bireh'] }], [['ramallah', 'nablus'], ['ramallah', 'jerusalem']], geometry);
assert.deepEqual(pilot.map(c => c.state), ['open', 'closed']);
assert.equal(isCorridorUnknown(pilot[0]), true, 'Nablus is untouched by a closure on the Jerusalem road');
const beside = buildCorridorBoard([{ ...qalandiya, point: { latitude: 31.95, longitude: 35.3 } }], [['ramallah', 'jerusalem']], geometry)[0];
assert.equal(beside.state, 'closed', 'a closure that names both ends counts even when its pin is off the usual road');

// The usual roads load one at a time, survive an outage and never repeat work.
{
  let clock = 0, asked = 0, busy = 0, most = 0, down = true, changes = 0;
  const find = async (from, to) => {
    asked++; most = Math.max(most, ++busy);
    await new Promise(resolve => setImmediate(resolve));
    busy--;
    if (down) throw Object.assign(new Error('down'), { status: 503 });
    if (from === 'nablus' && to === 'tubas') throw Object.assign(new Error('no road'), { status: 404 });
    return [[35, 31], [35, 32]];
  };
  const roads = usualRoads(find, () => { changes++; }, () => clock);
  await Promise.all(Array.from({ length: 50 }, () => roads.refresh()));
  assert.equal(asked, 1, 'a router that is down gets one call, however many people ask');
  clock = 59_999; await roads.refresh();
  assert.equal(asked, 1, 'and none again within the minute');
  assert.equal(changes, 0);
  down = false; clock = 60_000; asked = 0;
  await Promise.all(Array.from({ length: 50 }, () => roads.refresh()));
  assert.equal(asked, WEST_BANK_CORRIDORS.length, 'one call per road once it is back');
  assert.equal(most, 1, 'never two at a time');
  assert.equal(roads.lines.size, WEST_BANK_CORRIDORS.length - 1, 'one road without an answer does not stop the others');
  assert.equal(changes, 1);
  clock = 120_000; asked = 0; await roads.refresh();
  assert.equal(asked, 1, 'only the missing road is asked again');
  down = true; clock += 6 * 3_600_000; await roads.refresh();
  assert.equal(roads.lines.size, WEST_BANK_CORRIDORS.length - 1, 'an outage keeps the lines it had');
}

// A road that answered late does not postpone the six-hour refresh of the others.
{
  let clock = 0, late = true, asked = [];
  const roads = usualRoads(async (from, to) => {
    asked.push(`${from}:${to}`);
    if (late && asked.length === WEST_BANK_CORRIDORS.length) throw null; // whatever a router call throws is only a miss
    return [[35, 31], [35, 32]];
  }, () => {}, () => clock);
  await roads.refresh();
  assert.equal(roads.lines.size, WEST_BANK_CORRIDORS.length - 1);
  late = false; clock = 5 * 3_600_000; asked = [];
  await roads.refresh();
  assert.equal(asked.length, 1);
  clock = 6 * 3_600_000; asked = [];
  await roads.refresh();
  assert.equal(asked.length, WEST_BANK_CORRIDORS.length - 1, 'the roads loaded first are six hours old');
  clock = 11 * 3_600_000; asked = [];
  await roads.refresh();
  assert.equal(asked.length, 1, 'and the late one follows on its own time');
}

// A reader never waits for the router, and sees the closure as soon as the roads are in.
{
  let handler, answer;
  const board = registerCorridorBoardRoutes((_method, _path, handle) => { handler = handle; }, {
    readRoads: async () => [{ ...qalandiya, cities: ['ramallah', 'bireh'] }],
    usualRoad: () => new Promise(resolve => { answer = () => resolve(geometry.get('ramallah:jerusalem')); }),
    radius: () => 200, fail: (status, code) => { throw new Error(`${status} ${code}`); }, clientIp: () => 'test', limit: async () => {},
  });
  const read = async () => (await handler({ query: new URLSearchParams('from=ramallah&to=jerusalem'), req: {} })).corridors[0];
  assert.equal(isCorridorUnknown(await read()), true, 'answers while the router is still working, and claims nothing');
  let done = false;
  const loading = board.loadRoads().then(() => { done = true; });
  while (!done) { answer(); await new Promise(resolve => setImmediate(resolve)); }
  await loading;
  assert.equal((await read()).state, 'closed', 'the kept answer is dropped once the roads are in');
}

const noReport = buildCorridorBoard([], [['ramallah', 'nablus']])[0];
assert.equal(noReport.state, 'open', 'wire state stays compatible with old clients');
assert.equal(noReport.confidence, 'baseline');
assert.equal(isCorridorUnknown(noReport), true, 'no fresh report is unknown, never open');
const mixed = buildCorridorBoard([
  { id: 4, name: 'Reported open', cities: ['ramallah', 'nablus'], status: 'open', reportedAt: now, agreeing: 1 },
  { id: 5, name: 'No report', cities: ['ramallah', 'nablus'], status: null, reportedAt: null, agreeing: 0 },
], [['ramallah', 'nablus']])[0];
assert.equal(mixed.state, 'open', 'mixed corridor keeps the compatible wire state');
assert.equal(isCorridorUnknown(mixed), true, 'one unreported checkpoint prevents an open claim');

const confirmed = buildCorridorBoard([
  { id: 6, name: 'Confirmed closed', cities: ['nablus', 'ramallah'], status: 'closed', reportedAt: now, agreeing: 4 },
  { id: 7, name: 'No report', cities: ['nablus', 'ramallah'], status: null, reportedAt: null, agreeing: 0 },
], [['ramallah', 'nablus']])[0];
assert.equal(confirmed.state, 'closed');
assert.equal(confirmed.confidence, 'high', 'a silent checkpoint takes nothing from a confirmed closure');
assert.equal(isCorridorUnknown(confirmed), false);

// 2. Live SQLite API test: public 200, filter by from/to, invalid city 400, live admin checkpoint + driver report reflected.
const dir = mkdtempSync(join(tmpdir(), 'wind-corridor-'));
process.env.DB_PATH = join(dir, 'corridor.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { server, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async path => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`);
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

try {
  // Public unauthenticated 200 returns full West Bank corridor board.
  const pub = await raw('/corridors/reliability');
  assert.equal(pub.status, 200);
  assert.equal(pub.data.corridors.length, WEST_BANK_CORRIDORS.length);

  // Invalid city rejected with 400.
  assert.equal((await raw('/corridors/reliability?from=atlantis')).status, 400);

  // Seed admin checkpoint + driver report and verify live board reflects 'closed' with 30m delay.
  await call('/auth/register', { body: { phone: '0599991100', name: 'Road Admin', email: 'rd0@example.test', password: 'Password_123', consent: true } });
  await promote('0599991100');
  const admin = await call('/auth/login', { body: { identifier: '0599991100', password: 'Password_123' } });
  const driverPending = await call('/auth/register', { body: { phone: '0599991101', name: 'Road Driver', email: 'rd1@example.test', password: 'Password_123', consent: true, role: 'driver', vehicle: 'van' } });
  await call(`/admin/users/${driverPending.user.id}/approve`, { token: admin.token, body: {} });
  const driver = await call('/auth/login', { body: { identifier: '0599991101', password: 'Password_123' } });

  const list = await call('/admin/roads', { token: admin.token, body: { name: 'Qalandiya Test Gate', cities: ['ramallah', 'jerusalem'] } });
  const cp = Array.isArray(list) ? list.find(item => item.name === 'Qalandiya Test Gate') : list;
  await call(`/roads/${cp.id}/report`, { token: driver.token, body: { status: 'closed', note: 'Gate closed' } });

  const filtered = await raw('/corridors/reliability?from=ramallah&to=jerusalem');
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.corridors.length, 1);
  assert.equal(filtered.data.corridors[0].state, 'closed');
  assert.equal(filtered.data.corridors[0].delayMinutes, 30);
  assert.ok(filtered.data.corridors[0].affectedCheckpoints.includes('Qalandiya Test Gate'));
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('corridor-reliability-w4: ok');
