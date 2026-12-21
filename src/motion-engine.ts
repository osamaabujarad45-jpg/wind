// Phases 42 & 45: Motion Engine v2 — 2D constant-velocity Kalman smoother (Joseph-form covariance),
// 4s dead-reckoning clamp, Schmitt-trigger stop-lock (2.5 / 3.8 m/s), exact O(n!*n) multi-stop optimizer,
// and symmetric split-conformal ETA intervals. Pure, deterministic, zero external dependencies.
import { crowKm, type Point } from './model.ts';

const METERS_PER_DEG_LAT = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const STOP_LOCK_ENTER_MPS = 2.5;
export const STOP_LOCK_EXIT_MPS = 3.8;
export const DEAD_RECKONING_MAX_MS = 4_000;
const LONG_GAP_RESET_MS = 30_000;
const MAX_PLAUSIBLE_SPEED_MPS = 55; // ~198 km/h outlier fence
const PROCESS_ACCEL_VAR = 1.6; // (m/s^2)^2 typical urban acceleration variance
const MIN_ACCURACY_METERS = 5;
const MAX_ACCURACY_METERS = 5_000;
const MIN_COS_LAT = 0.1;

export type GpsSample = {
  latitude: number;
  longitude: number;
  timestampMs: number;
  accuracyMeters?: number;
  headingDeg?: number | null;
};

type AxisState = {
  pos: number;
  vel: number;
  p00: number;
  p01: number;
  p11: number;
};

export type MotionState = {
  origin: Point;
  cosLat: number;
  timestampMs: number;
  x: AxisState;
  y: AxisState;
  point: Point;
  speedMps: number;
  headingDeg: number | null;
  stopped: boolean;
  rejectedOutliers: number;
};

function validLatLng(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

function clampAccuracy(raw: number | undefined): number {
  const val = typeof raw === 'number' && Number.isFinite(raw) ? raw : 12;
  return Math.min(MAX_ACCURACY_METERS, Math.max(MIN_ACCURACY_METERS, val));
}

function toLocalMeters(origin: Point, cosLat: number, pt: Point): { x: number; y: number } {
  return {
    x: (pt.longitude - origin.longitude) * METERS_PER_DEG_LAT * cosLat,
    y: (pt.latitude - origin.latitude) * METERS_PER_DEG_LAT,
  };
}

function fromLocalMeters(origin: Point, cosLat: number, x: number, y: number): Point {
  return {
    latitude: origin.latitude + y / METERS_PER_DEG_LAT,
    longitude: origin.longitude + x / (METERS_PER_DEG_LAT * cosLat),
  };
}

function normalizeHeading(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

function headingFromVelocity(vx: number, vy: number): number {
  // Compass bearing: 0 = North (+y), 90 = East (+x).
  return normalizeHeading(Math.atan2(vx, vy) * RAD_TO_DEG);
}

/** 1D constant-velocity Kalman step using Joseph-form covariance update P+ = (I-KH)P(I-KH)^T + KRK^T. */
function kalmanStepAxis(axis: AxisState, z: number, dtSec: number, measVar: number): AxisState {
  const posPred = axis.pos + axis.vel * dtSec;
  const velPred = axis.vel;
  const dt2 = dtSec * dtSec;
  const dt3 = dt2 * dtSec;
  const dt4 = dt2 * dt2;
  const q00 = 0.25 * dt4 * PROCESS_ACCEL_VAR;
  const q01 = 0.5 * dt3 * PROCESS_ACCEL_VAR;
  const q11 = dt2 * PROCESS_ACCEL_VAR;

  const p00 = axis.p00 + 2 * dtSec * axis.p01 + dt2 * axis.p11 + q00;
  const p01 = axis.p01 + dtSec * axis.p11 + q01;
  const p11 = axis.p11 + q11;

  const innovation = z - posPred;
  const s = p00 + measVar;
  const k0 = p00 / s;
  const k1 = p01 / s;

  // Joseph-form update for H = [1, 0]: guarantees symmetric positive-definite covariance under ill-conditioning.
  const a = 1 - k0;
  const nextP00 = Math.max(1e-6, a * a * p00 + k0 * k0 * measVar);
  const nextP01 = a * (p01 - k1 * p00) + k0 * k1 * measVar;
  const nextP11 = Math.max(1e-6, k1 * k1 * p00 - 2 * k1 * p01 + p11 + k1 * k1 * measVar);

  return {
    pos: posPred + k0 * innovation,
    vel: velPred + k1 * innovation,
    p00: nextP00,
    p01: nextP01,
    p11: nextP11,
  };
}

/** Initialize Motion Engine v2 state from the first valid GPS fix. */
export function createMotionState(sample: GpsSample): MotionState {
  if (!validLatLng(sample.latitude, sample.longitude) || !Number.isFinite(sample.timestampMs)) {
    throw new Error('invalid_gps_sample');
  }
  const acc = clampAccuracy(sample.accuracyMeters);
  const posVar = acc * acc;
  const origin: Point = { latitude: sample.latitude, longitude: sample.longitude };
  const cosLat = Math.max(MIN_COS_LAT, Math.cos(sample.latitude * DEG_TO_RAD));
  const headingDeg = typeof sample.headingDeg === 'number' && Number.isFinite(sample.headingDeg)
    ? normalizeHeading(sample.headingDeg) : null;
  const initAxis: AxisState = { pos: 0, vel: 0, p00: posVar, p01: 0, p11: 25 };
  return {
    origin,
    cosLat,
    timestampMs: sample.timestampMs,
    x: { ...initAxis },
    y: { ...initAxis },
    point: origin,
    speedMps: 0,
    headingDeg,
    stopped: true,
    rejectedOutliers: 0,
  };
}

/** Ingest the next GPS fix with outlier rejection, 2D Kalman smoothing, and Schmitt-trigger stop-lock. */
export function stepMotion(state: MotionState, sample: GpsSample): MotionState {
  if (!validLatLng(sample.latitude, sample.longitude) || !Number.isFinite(sample.timestampMs)) {
    return state;
  }
  const dtMs = sample.timestampMs - state.timestampMs;
  if (dtMs <= 0) return state;

  // Long outage: re-anchor cleanly instead of stretching covariance across minutes.
  if (dtMs > LONG_GAP_RESET_MS) {
    const reset = createMotionState(sample);
    return {
      ...reset,
      headingDeg: reset.headingDeg ?? state.headingDeg,
      rejectedOutliers: state.rejectedOutliers,
    };
  }

  const dtSec = dtMs / 1000;
  const acc = clampAccuracy(sample.accuracyMeters);
  const local = toLocalMeters(state.origin, state.cosLat, sample);
  const jumpMeters = Math.hypot(local.x - state.x.pos, local.y - state.y.pos);
  const impliedSpeed = jumpMeters / dtSec;

  // Reject GPS spike/teleport outliers (e.g. urban canyon jump or stale cell-tower fix).
  if (impliedSpeed > MAX_PLAUSIBLE_SPEED_MPS && jumpMeters > Math.max(60, acc * 2)) {
    return { ...state, rejectedOutliers: state.rejectedOutliers + 1 };
  }

  const measVar = acc * acc;
  const nextX = kalmanStepAxis(state.x, local.x, dtSec, measVar);
  const nextY = kalmanStepAxis(state.y, local.y, dtSec, measVar);
  const speedMps = Math.hypot(nextX.vel, nextY.vel);

  // Schmitt-trigger hysteresis prevents parked-car heading spin and micro-drift at checkpoints.
  const stopped = state.stopped
    ? speedMps < STOP_LOCK_EXIT_MPS
    : speedMps < STOP_LOCK_ENTER_MPS;

  const nextHeading = stopped
    ? state.headingDeg
    : headingFromVelocity(nextX.vel, nextY.vel);

  return {
    ...state,
    timestampMs: sample.timestampMs,
    x: nextX,
    y: nextY,
    point: fromLocalMeters(state.origin, state.cosLat, nextX.pos, nextY.pos),
    speedMps,
    headingDeg: nextHeading,
    stopped,
  };
}

/** Dead-reckon position forward up to DEAD_RECKONING_MAX_MS (4 s) when moving; hold still when stop-locked or non-finite time. */
export function predictMotion(state: MotionState, atMs: number): { point: Point; extrapolatedMs: number; clamped: boolean } {
  if (!Number.isFinite(atMs)) {
    return { point: state.point, extrapolatedMs: 0, clamped: false };
  }
  const rawDt = Math.max(0, atMs - state.timestampMs);
  if (state.stopped || rawDt === 0) {
    return { point: state.point, extrapolatedMs: 0, clamped: false };
  }
  const clamped = rawDt > DEAD_RECKONING_MAX_MS;
  const effMs = Math.min(rawDt, DEAD_RECKONING_MAX_MS);
  const dtSec = effMs / 1000;
  return {
    point: fromLocalMeters(state.origin, state.cosLat, state.x.pos + state.x.vel * dtSec, state.y.pos + state.y.vel * dtSec),
    extrapolatedMs: effMs,
    clamped,
  };
}

export type StopWaypoint = { id: string; point: Point };
export type StopOptimizationResult = {
  ordered: StopWaypoint[];
  totalKm: number;
  originalKm: number;
  savedKm: number;
};

/** Exact O(n!*n) multi-stop route optimizer for 1..6 intermediate stops (2-3 stop rides & pooled parcel drops). */
export function optimizeStopOrder(
  origin: Point,
  stops: readonly StopWaypoint[],
  destination?: Point | null,
  costKm: (a: Point, b: Point) => number = crowKm,
): StopOptimizationResult {
  if (stops.length > 6) throw new Error('stop_optimizer_limit_exceeded');
  if (!stops.length) {
    const base = destination ? costKm(origin, destination) : 0;
    return { ordered: [], totalKm: base, originalKm: base, savedKm: 0 };
  }
  const pathCost = (seq: readonly StopWaypoint[]) => {
    let total = costKm(origin, seq[0]!.point);
    for (let i = 1; i < seq.length; i++) total += costKm(seq[i - 1]!.point, seq[i]!.point);
    if (destination) total += costKm(seq[seq.length - 1]!.point, destination);
    return total;
  };
  const originalKm = pathCost(stops);
  let bestKm = originalKm;
  let bestSeq = [...stops];
  const arr = [...stops];

  const permute = (k: number) => {
    if (k === arr.length) {
      const c = pathCost(arr);
      if (c < bestKm - 1e-9) {
        bestKm = c;
        bestSeq = [...arr];
      }
      return;
    }
    for (let i = k; i < arr.length; i++) {
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
      permute(k + 1);
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
    }
  };
  permute(0);

  return {
    ordered: bestSeq,
    totalKm: Math.round(bestKm * 1000) / 1000,
    originalKm: Math.round(originalKm * 1000) / 1000,
    savedKm: Math.max(0, Math.round((originalKm - bestKm) * 1000) / 1000),
  };
}

/** Phase 45: Symmetric split-conformal finite-sample calibrated ETA interval guaranteeing >= (1 - alpha) coverage. */
export function conformalEtaBand(
  predictedSeconds: number,
  calibrationResidualsSeconds: readonly number[],
  alpha = 0.1,
): { minSeconds: number; maxSeconds: number; radiusSeconds: number; calibrated: boolean } {
  const base = Math.max(60, Math.round(Number.isFinite(predictedSeconds) ? predictedSeconds : 60));
  const cleanAlpha = Math.min(0.5, Math.max(0.01, Number.isFinite(alpha) ? alpha : 0.1));
  const residuals = calibrationResidualsSeconds
    .filter(v => Number.isFinite(v))
    .map(v => Math.abs(v))
    .sort((a, b) => a - b);

  if (residuals.length < 5) {
    // Fallback symmetric conservative band (+/- 20%, min 120s) until enough calibration samples accumulate.
    const radius = Math.max(120, Math.round(base * 0.2));
    return { minSeconds: Math.max(60, base - radius), maxSeconds: base + radius, radiusSeconds: radius, calibrated: false };
  }

  const n = residuals.length;
  const idx = Math.min(n - 1, Math.max(0, Math.ceil((n + 1) * (1 - cleanAlpha)) - 1));
  const radiusSeconds = Math.ceil(residuals[idx]!);
  return {
    minSeconds: Math.max(60, base - radiusSeconds),
    maxSeconds: base + radiusSeconds,
    radiusSeconds,
    calibrated: true,
  };
}
