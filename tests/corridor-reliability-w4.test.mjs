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
assert.equal(ramNab.state, 'delayed'); // 2 slow checkpoints
assert.equal(ramNab.delayMinutes, 30); // 2 * 15 min
assert.equal(ramNab.confidence, 'high'); // max agreeing = 3
assert.equal(ramNab.lastConfirmedAt, now - 30_000);

const bthHeb = board.find(c => c.key === 'bethlehem:hebron');
assert.equal(bthHeb.state, 'closed');
assert.equal(bthHeb.delayMinutes, 30);
assert.equal(bthHeb.closedCheckpoints, 1);

const ramJer = board.find(c => c.key === 'ramallah:jericho');
assert.equal(ramJer.state, 'slow'); // Zaatra lists ramallah
assert.equal(ramJer.delayMinutes, 15);

const noReport = buildCorridorBoard([], [['ramallah', 'nablus']])[0];
assert.equal(noReport.state, 'open', 'wire state stays compatible with old clients');
assert.equal(noReport.confidence, 'baseline');
assert.equal(isCorridorUnknown(noReport), true, 'no fresh report is unknown, never open');
const mixed = buildCorridorBoard([
  { id: 4, name: 'Reported open', cities: ['ramallah'], status: 'open', reportedAt: now, agreeing: 1 },
  { id: 5, name: 'No report', cities: ['nablus'], status: null, reportedAt: null, agreeing: 0 },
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
