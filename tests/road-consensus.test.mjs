import assert from 'node:assert/strict';
import test from 'node:test';
import { COOLDOWN_MS, FRESH_MS, HALF_LIFE_MS, REPORT_WINDOW_MS, summarizeRoadReports } from '../src/road-consensus.ts';

const now = 10_000_000;
const report = (id, status, createdAt, extra = {}) => ({ id, reporterId: id, status, createdAt, note: '', ...extra });

test('consensus applies role weighting, expiry, freshness and restrictive conflict resolution', () => {
  const result = summarizeRoadReports([
    report(1, 'open', now - 1_000, { reporterRole: 'admin' }),
    report(2, 'closed', now - 1_000, { reporterRole: 'admin' }),
  ], [], now);
  assert.equal(result.status, 'closed');
  assert.equal(result.uncertain, true);
  assert.equal(summarizeRoadReports([report(1, 'open', now - REPORT_WINDOW_MS - 1)], [], now).status, null);
  assert.equal(summarizeRoadReports([report(1, 'open', now - FRESH_MS)], [], now).confidence, 'fresh');
  assert.equal(summarizeRoadReports([report(1, 'open', now - FRESH_MS - 1)], [], now).confidence, 'stale');
});

test('confirmations change support and freshness without exposing reporter identity', () => {
  const result = summarizeRoadReports([report(1, 'slow', now - 50 * 60_000, { reporterRole: 'driver', level: 'heavy', direction: 'inbound' })],
    [{ reportId: 1, userId: 22, still: true, createdAt: now - 1_000 }], now, 22);
  assert.deepEqual({ status: result.status, level: result.level, direction: result.direction, confidence: result.confidence, agreeing: result.agreeing },
    { status: 'slow', level: 'heavy', direction: 'inbound', confidence: 'fresh', agreeing: 2 });
  assert.equal(result.youConfirmed, true);
  assert.equal(JSON.stringify(result).includes('reporterId'), false);
  const changed = summarizeRoadReports([report(1, 'open', now - 1_000)], [{ reportId: 1, userId: 22, still: false, createdAt: now - 1_000 }], now);
  assert.equal(changed.uncertain, true);
});

test('viewer cooldown is independent of the two-hour report window', () => {
  const result = summarizeRoadReports([report(7, 'open', now - 1_000, { reporterId: 9 })], [], now, 9);
  assert.equal(result.youReported, true);
  assert.equal(result.reportAgainAt, now - 1_000 + COOLDOWN_MS);
});

test('fresh restrictive reports escalate safely', () => {
  const conflict = summarizeRoadReports([
    report(10, 'open', now - 2_000, { reporterRole: 'admin', reporterId: 10 }),
    report(11, 'closed', now - 1_000, { reporterRole: 'driver', reporterId: 11 }),
  ], [], now);
  assert.equal(conflict.status, 'closed');
  assert.equal(conflict.uncertain, true);

  const adminClosure = summarizeRoadReports([
    report(12, 'slow', now - 3_000, { reporterRole: 'driver', reporterId: 12 }),
    report(13, 'slow', now - 2_000, { reporterRole: 'driver', reporterId: 13 }),
    report(14, 'closed', now - 1_000, { reporterRole: 'admin', reporterId: 14 }),
  ], [], now);
  assert.equal(adminClosure.status, 'closed');
  assert.equal(adminClosure.agreeing, 1);
  assert.equal(adminClosure.uncertain, false);
});

test('latest report from one reporter supersedes their older report', () => {
  const result = summarizeRoadReports([
    report(15, 'closed', now - 15 * 60_000, { reporterRole: 'driver', reporterId: 15 }),
    report(16, 'open', now - 1_000, { reporterRole: 'driver', reporterId: 15 }),
  ], [], now, 15);
  assert.equal(result.status, 'open');
  assert.equal(result.agreeing, 1);
  assert.equal(result.uncertain, false);
});

test('a stale closure decays so a fresh reopening wins cleanly', () => {
  const result = summarizeRoadReports([
    report(17, 'closed', now - 60 * 60_000, { reporterRole: 'admin', reporterId: 17 }),
    report(18, 'open', now - 1_000, { reporterRole: 'driver', reporterId: 18 }),
  ], [], now);
  assert.equal(result.status, 'open');
  assert.equal(result.uncertain, false);
});

test('a strictly newer driver reopening overrides an admin closure but stays unconfirmed', () => {
  const result = summarizeRoadReports([
    report(19, 'closed', now - 2_000, { reporterRole: 'admin', reporterId: 19 }),
    report(20, 'open', now - 1_000, { reporterRole: 'driver', reporterId: 20 }),
  ], [], now);
  assert.equal(result.status, 'open');
  assert.equal(result.uncertain, true);
});

test('a lone customer cannot reopen a fresh driver closure', () => {
  const result = summarizeRoadReports([
    report(21, 'closed', now - 2_000, { reporterRole: 'driver', reporterId: 21 }),
    report(22, 'open', now - 1_000, { reporterRole: 'customer', reporterId: 22 }),
  ], [], now);
  assert.equal(result.status, 'closed');
  assert.equal(result.uncertain, false);
});

test('a lone customer closure escalates a fresh driver opening', () => {
  const result = summarizeRoadReports([
    report(23, 'open', now - 2_000, { reporterRole: 'driver', reporterId: 23 }),
    report(24, 'closed', now - 1_000, { reporterRole: 'customer', reporterId: 24 }),
  ], [], now);
  assert.equal(result.status, 'closed');
  assert.equal(result.uncertain, true);
});

test('a confirmation is not counted after that user posts a newer report', () => {
  const result = summarizeRoadReports([
    report(1, 'open', now - 2_000, { reporterId: 1, reporterRole: 'admin' }),
    report(2, 'closed', now - 1_000, { reporterId: 22, reporterRole: 'customer' }),
  ], [{ reportId: 1, userId: 22, still: true, createdAt: now - 1_500 }], now);
  assert.equal(result.status, 'closed');
  assert.equal(result.agreeing, 1);
});

test('an opening one way never hides a closure the other way', () => {
  const minutes = 60_000;
  for (const age of [5, 20, 45, 100]) {
    const result = summarizeRoadReports([
      report(30, 'closed', now - age * minutes, { reporterRole: 'driver', direction: 'inbound' }),
      report(31, 'open', now - minutes, { reporterRole: 'driver', direction: 'outbound' }),
    ], [], now);
    assert.deepEqual([result.status, result.direction, result.uncertain], ['closed', 'inbound', false], `closure ${age} minutes old`);
  }
});

test('one captain can report each way without losing the first report', () => {
  const result = summarizeRoadReports([
    report(32, 'closed', now - 20 * 60_000, { reporterRole: 'driver', reporterId: 32, direction: 'outbound' }),
    report(33, 'open', now - 1_000, { reporterRole: 'driver', reporterId: 32, direction: 'inbound' }),
  ], [], now, 32);
  assert.deepEqual([result.status, result.direction, result.youReported], ['closed', 'outbound', true]);
  assert.equal(result.reportAgainAt, now - 1_000 + COOLDOWN_MS, 'the wait still counts from the newest report');
});

test('a partial reopening narrows a two-way closure to the remaining side', () => {
  const result = summarizeRoadReports([
    report(36, 'closed', now - 60_000),
    report(37, 'open', now, { reporterRole: 'driver', direction: 'outbound' }),
  ], [], now);
  assert.deepEqual([result.status, result.direction, result.reportId], ['closed', 'inbound', 36]);
});

test('matching one-way reports do not share votes, notes or confirmations', () => {
  const result = summarizeRoadReports([
    report(38, 'slow', now - 60_000, { direction: 'inbound', note: 'queue', level: 'heavy' }),
    report(39, 'slow', now, { direction: 'outbound', level: 'light' }),
  ], [{ reportId: 38, userId: 40, still: true, createdAt: now }], now, 40);
  assert.deepEqual([result.direction, result.agreeing, result.note, result.level, result.youConfirmed], ['outbound', 1, '', 'light', false]);
});

test('a newer opening of both ways still clears a one-way closure', () => {
  const result = summarizeRoadReports([
    report(34, 'closed', now - 60 * 60_000, { reporterRole: 'driver', direction: 'inbound' }),
    report(35, 'open', now - 1_000, { reporterRole: 'driver' }),
  ], [], now);
  assert.deepEqual([result.status, result.direction, result.uncertain], ['open', 'both', false]);
});
