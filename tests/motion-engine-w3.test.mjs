// Phases 42 & 45: Motion Engine v2 — 2D Kalman smoothing, outlier rejection, 4s dead-reckoning clamp,
// Schmitt-trigger stop-lock (2.5 / 3.8 m/s), exact O(n!*n) multi-stop optimizer, and split-conformal ETA bands.
import assert from 'node:assert/strict';
import { crowKm } from '../src/model.ts';
import {
  conformalEtaBand,
  createMotionState,
  DEAD_RECKONING_MAX_MS,
  optimizeStopOrder,
  predictMotion,
  stepMotion,
  STOP_LOCK_ENTER_MPS,
  STOP_LOCK_EXIT_MPS,
} from '../src/motion-engine.ts';

// 1. Constant-velocity Kalman smoothing tracks steady northward motion (~10 m/s = 36 km/h) cleanly despite +/-8m noise.
const t0 = 1_700_000_000_000;
const baseLat = 31.9038;
const baseLng = 35.2034;
const degPerMeter = 1 / 111_320;
let state = createMotionState({ latitude: baseLat, longitude: baseLng, timestampMs: t0, accuracyMeters: 10, headingDeg: 0 });
assert.equal(state.stopped, true);

const noisePattern = [6, -7, 5, -6, 4, -5, 7, -4, 5, -6];
for (let i = 1; i <= 10; i++) {
  const trueNorthMeters = i * 10; // 10 m/s northward
  const noiseEast = noisePattern[i - 1];
  state = stepMotion(state, {
    latitude: baseLat + trueNorthMeters * degPerMeter,
    longitude: baseLng + noiseEast * degPerMeter,
    timestampMs: t0 + i * 1000,
    accuracyMeters: 10,
  });
}
assert.equal(state.stopped, false, 'moving at 10 m/s exits Schmitt stop-lock (> 3.8 m/s)');
assert.ok(state.speedMps > 6 && state.speedMps < 14, `estimated speed ${state.speedMps} m/s tracks ~10 m/s`);
assert.ok(state.headingDeg !== null && (state.headingDeg < 25 || state.headingDeg > 335), `northbound heading ${state.headingDeg}`);
assert.ok(Math.abs(state.x.pos) < 5, 'lateral east-west jitter is smoothed below raw noise');

// 2. GPS teleport outlier is rejected without corrupting filtered position or velocity.
const beforeOutlier = state;
const afterOutlier = stepMotion(state, {
  latitude: baseLat + 0.05, // ~5.5 km jump in 1 second!
  longitude: baseLng + 0.05,
  timestampMs: state.timestampMs + 1000,
  accuracyMeters: 30,
});
assert.equal(afterOutlier.rejectedOutliers, beforeOutlier.rejectedOutliers + 1);
assert.equal(afterOutlier.point.latitude, beforeOutlier.point.latitude);
assert.equal(afterOutlier.speedMps, beforeOutlier.speedMps);

// 3. 4s dead-reckoning clamp extrapolates smoothly up to 4000ms and strictly clamps beyond 4000ms.
const p2s = predictMotion(state, state.timestampMs + 2000);
assert.equal(p2s.clamped, false);
assert.equal(p2s.extrapolatedMs, 2000);
assert.ok(p2s.point.latitude > state.point.latitude, 'moving vehicle extrapolates northward');

const p10s = predictMotion(state, state.timestampMs + 10_000);
assert.equal(p10s.clamped, true);
assert.equal(p10s.extrapolatedMs, DEAD_RECKONING_MAX_MS);
const p4s = predictMotion(state, state.timestampMs + DEAD_RECKONING_MAX_MS);
assert.equal(p10s.point.latitude, p4s.point.latitude, '10s extrapolation clamps identically to 4s cap');

// 4. Schmitt-trigger stop-lock: stationary fixes drop speed below 2.5 m/s, lock heading, and freeze dead-reckoning.
for (let i = 1; i <= 12; i++) {
  state = stepMotion(state, {
    latitude: state.point.latitude,
    longitude: state.point.longitude,
    timestampMs: state.timestampMs + 1000,
    accuracyMeters: 8,
  });
}
assert.ok(STOP_LOCK_ENTER_MPS < STOP_LOCK_EXIT_MPS);
assert.equal(state.stopped, true, 'vehicle enters stop-lock after stopping');
const lockedHeading = state.headingDeg;
// Feed noisy +/-5m GPS jitter while parked: stop-lock keeps stopped=true and heading bit-identical.
for (let i = 1; i <= 5; i++) {
  state = stepMotion(state, {
    latitude: state.point.latitude + (i % 2 === 0 ? 4 : -4) * degPerMeter,
    longitude: state.point.longitude + (i % 2 === 0 ? -4 : 4) * degPerMeter,
    timestampMs: state.timestampMs + 1000,
    accuracyMeters: 8,
  });
}
assert.equal(state.stopped, true, 'noisy parked jitter does not break stop-lock (< 3.8 m/s exit)');
assert.equal(state.headingDeg, lockedHeading, 'heading remains locked while stationary');
const stationaryPred = predictMotion(state, state.timestampMs + 3000);
assert.equal(stationaryPred.extrapolatedMs, 0);
assert.equal(stationaryPred.point.latitude, state.point.latitude);

// 5. Exact O(n!*n) multi-stop optimizer finds shortest order across West Bank stops.
const ramallah = { latitude: 31.9038, longitude: 35.2034 };
const bireh = { latitude: 31.9114, longitude: 35.2178 };
const nablus = { latitude: 32.2211, longitude: 35.2544 };
const jenin = { latitude: 32.4607, longitude: 35.3027 };
const badOrder = [
  { id: 'jenin', point: jenin },
  { id: 'bireh', point: bireh },
  { id: 'nablus', point: nablus },
];
const opt = optimizeStopOrder(ramallah, badOrder);
assert.deepEqual(opt.ordered.map(s => s.id), ['bireh', 'nablus', 'jenin']);
assert.ok(opt.savedKm > 30, `saved ${opt.savedKm} km by ordering south-to-north`);
assert.ok(opt.totalKm < opt.originalKm);
assert.throws(() => optimizeStopOrder(ramallah, Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, point: ramallah }))), /stop_optimizer_limit_exceeded/);

// 6. Split-conformal ETA calibration: symmetric finite-sample quantile vs uncalibrated fallback.
const fallback = conformalEtaBand(600, [30, 45, 60]);
assert.equal(fallback.calibrated, false);
assert.equal(fallback.minSeconds, 480);
assert.equal(fallback.maxSeconds, 720);

const residuals = [15, 22, 30, 40, 55, 65, 80, 95, 110, 180]; // n=10, alpha=0.1 -> ceil(11*0.9)-1 = 9 -> 180s
const cal = conformalEtaBand(900, residuals, 0.1);
assert.equal(cal.calibrated, true);
assert.equal(cal.radiusSeconds, 180);
assert.equal(cal.maxSeconds, 1080);
assert.equal(cal.minSeconds, 720); // symmetric: covers -150s and +150s residuals alike
assert.ok(crowKm(ramallah, nablus) > 0);

// 7. Extreme numerical stability: huge accuracy (1e200), NaN/Infinity atMs, polar cosLat parity, Joseph PSD covariance.
const hugeAcc = createMotionState({ latitude: baseLat, longitude: baseLng, timestampMs: t0, accuracyMeters: 1e200 });
const afterHuge = stepMotion(hugeAcc, { latitude: baseLat + 0.0001, longitude: baseLng + 0.0001, timestampMs: t0 + 1000, accuracyMeters: 1e200 });
assert.ok(Number.isFinite(afterHuge.point.latitude) && Number.isFinite(afterHuge.point.longitude), 'extreme accuracy never overflows to NaN');
assert.ok(afterHuge.x.p00 * afterHuge.x.p11 - afterHuge.x.p01 * afterHuge.x.p01 >= 0, 'Joseph covariance stays positive semidefinite');
assert.deepEqual(predictMotion(afterHuge, Number.NaN), { point: afterHuge.point, extrapolatedMs: 0, clamped: false });
assert.deepEqual(predictMotion(afterHuge, Number.POSITIVE_INFINITY), { point: afterHuge.point, extrapolatedMs: 0, clamped: false });
assert.throws(() => createMotionState({ latitude: 95, longitude: 35, timestampMs: t0 }), /invalid_gps_sample/);
const polar = createMotionState({ latitude: 89.5, longitude: 35, timestampMs: t0 });
assert.equal(polar.cosLat, 0.1, 'stored cosLat uses consistent 0.1 floor');

console.log('motion-engine-w3: ok');
