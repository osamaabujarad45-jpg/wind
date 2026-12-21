// Wave 4 Step 4 (Phase 49): Palestine Compounding Moats —
// Return-Corridor Deadhead Matcher & University Servees Commuter Pass Engine.
import assert from 'node:assert/strict';
import { city } from '../src/model.ts';
import { rankReturnCorridorJobs } from '../src/deadhead-match.ts';
import {
  quoteServeesPass,
  redeemServeesRide,
  SERVEES_CASH_CEILING_MINOR,
  SERVEES_PASS_TIERS,
  UNIVERSITY_CORRIDORS,
} from '../src/servees-pass.ts';

// 1. Return-Corridor Deadhead Matcher: captain in Nablus heading home to Ramallah.
const nablus = city('nablus');
const matches = rankReturnCorridorJobs(
  { origin: nablus, headingCity: 'ramallah' },
  [
    // Direct return leg: Nablus -> Ramallah (0 km detour -> alignment 100).
    { id: 101, pickupCity: 'nablus', dropoffCity: 'ramallah', netDriverMinor: 2100 },
    // Along-the-way corridor drop: Nablus -> Salfit (closer to Ramallah, modest detour).
    { id: 102, pickupCity: 'nablus', dropoffCity: 'salfit', netDriverMinor: 1700 },
    // Wrong direction: Nablus -> Jenin (moves further north, away from Ramallah -> rejected).
    { id: 103, pickupCity: 'nablus', dropoffCity: 'jenin', netDriverMinor: 3000 },
    // Excessive detour: Nablus -> Hebron (far past Ramallah -> rejected).
    { id: 104, pickupCity: 'nablus', dropoffCity: 'hebron', netDriverMinor: 4000 },
    // Zero-earning, fractional, or unsafe-integer netDriverMinor jobs -> rejected.
    { id: 105, pickupCity: 'nablus', dropoffCity: 'ramallah', netDriverMinor: 0 },
    { id: 106, pickupCity: 'nablus', dropoffCity: 'ramallah', netDriverMinor: 1234.5 },
    { id: 107, pickupCity: 'nablus', dropoffCity: 'ramallah', netDriverMinor: Number.MAX_SAFE_INTEGER + 2 },
  ],
);

assert.equal(matches[0].jobId, 101, 'direct Nablus->Ramallah return leg ranks #1');
assert.equal(matches[0].alignmentScore, 100);
assert.equal(matches[0].extraKm, 0);
assert.ok(!matches.some(m => m.jobId === 103), 'wrong-direction Nablus->Jenin is excluded');
assert.ok(!matches.some(m => m.jobId === 104), 'overshoot Nablus->Hebron exceeding detour cap is excluded');
assert.ok(!matches.some(m => m.jobId === 105 || m.jobId === 106 || m.jobId === 107), 'non-positive, fractional, or unsafe netDriverMinor jobs are excluded');

// NaN options fall back to safe defaults rather than admitting overshoot jobs or emitting NaN alignmentScore.
const withNaNOpts = rankReturnCorridorJobs(
  { origin: nablus, headingCity: 'ramallah' },
  [
    { id: 101, pickupCity: 'nablus', dropoffCity: 'ramallah', netDriverMinor: 2100 },
    { id: 104, pickupCity: 'nablus', dropoffCity: 'hebron', netDriverMinor: 4000 },
  ],
  { maxDetourRatio: Number.NaN, maxExtraKm: Number.NaN },
);
assert.deepEqual(withNaNOpts.map(m => m.jobId), [101]);
assert.equal(Number.isFinite(withNaNOpts[0].alignmentScore), true);

// Captain already in headingCity (< 2 km from home) gets empty deadhead list.
assert.deepEqual(
  rankReturnCorridorJobs({ origin: city('ramallah'), headingCity: 'ramallah' }, [{ id: 201, pickupCity: 'ramallah', dropoffCity: 'nablus', netDriverMinor: 2000 }]),
  [],
);

// 2. University Servees Commuter Passes: integer-agorot pricing & <= 500 ILS cash ceiling across all 5 universities x 3 tiers.
for (const corridor of UNIVERSITY_CORRIDORS) {
  let prevPerRide = Infinity;
  for (const tier of SERVEES_PASS_TIERS) {
    const q = quoteServeesPass(corridor.id, tier);
    assert.equal(Number.isSafeInteger(q.bundleMinor), true);
    assert.equal(Number.isSafeInteger(q.savingsMinor), true);
    assert.equal(q.bundleMinor + q.savingsMinor, q.retailTotalMinor);
    assert.ok(q.bundleMinor < q.retailTotalMinor, `${corridor.id} tier ${tier} offers real bundle discount`);
    assert.ok(q.bundleMinor <= SERVEES_CASH_CEILING_MINOR, `${corridor.id} tier ${tier} stays <= 500 ILS cash ceiling`);
    assert.equal(q.withinCashCeiling, true);
    assert.ok(q.effectivePerRideMinor <= prevPerRide, 'larger bundle has lower or equal per-ride price');
    prevPerRide = q.effectivePerRideMinor;
  }
}

// 3. Commuter pass redemption state machine: normal decrement -> exhausted, wrong corridor, expired, inactive.
const t0 = Date.UTC(2026, 11, 21, 7, 30, 0);
const pass = {
  id: 'pass-bz-1',
  corridorId: 'birzeit_ramallah',
  totalRides: 10,
  remainingRides: 2,
  expiresAtMs: t0 + 86_400_000,
  status: 'active',
};
assert.deepEqual(redeemServeesRide(pass, 'najah_nablus', t0), { ok: false, reason: 'wrong_corridor' });
assert.deepEqual(redeemServeesRide(pass, 'birzeit_ramallah', t0 + 86_400_000), { ok: false, reason: 'expired' });
assert.deepEqual(redeemServeesRide({ ...pass, expiresAtMs: Number.NaN }, 'birzeit_ramallah', t0), { ok: false, reason: 'expired' });
assert.deepEqual(redeemServeesRide({ ...pass, expiresAtMs: Number.POSITIVE_INFINITY }, 'birzeit_ramallah', t0), { ok: false, reason: 'expired' });

const r1 = redeemServeesRide(pass, 'birzeit_ramallah', t0);
assert.equal(r1.ok, true);
assert.equal(r1.nextPass.remainingRides, 1);
assert.equal(r1.nextPass.status, 'active');

const r2 = redeemServeesRide(r1.nextPass, 'birzeit_ramallah', t0 + 3600_000);
assert.equal(r2.ok, true);
assert.equal(r2.nextPass.remainingRides, 0);
assert.equal(r2.nextPass.status, 'exhausted');

assert.deepEqual(redeemServeesRide(r2.nextPass, 'birzeit_ramallah', t0 + 7200_000), { ok: false, reason: 'inactive' });

console.log('palestine-moats-w4: ok');
