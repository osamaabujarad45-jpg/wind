// Phase 43: Manual Corridor Reliability Board & Honest Pooled ETA v2.
// Pure, deterministic aggregation over West Bank intercity corridors + conformal pooled ETA bands.
import { CLOSED_MINUTES, SLOW_MINUTES, type CityId } from './model.ts';
import { conformalEtaBand } from './motion-engine.ts';

export type CorridorRoadCheckpoint = {
  id: number;
  name: string;
  cities: readonly CityId[];
  status: 'open' | 'slow' | 'closed' | null;
  reportedAt: number | null;
  agreeing: number;
};

export type CorridorState = 'open' | 'slow' | 'delayed' | 'closed';
export type CorridorConfidence = 'baseline' | 'medium' | 'high';

export type CorridorReliability = {
  key: string;
  from: CityId;
  to: CityId;
  state: CorridorState;
  delayMinutes: number;
  slowCheckpoints: number;
  closedCheckpoints: number;
  confidence: CorridorConfidence;
  lastConfirmedAt: number | null;
  affectedCheckpoints: string[];
};

/** Primary West Bank intercity operational corridors tracked on the reliability board. */
export const WEST_BANK_CORRIDORS: readonly (readonly [CityId, CityId])[] = [
  ['ramallah', 'nablus'],
  ['ramallah', 'hebron'],
  ['ramallah', 'jericho'],
  ['ramallah', 'jerusalem'],
  ['ramallah', 'bethlehem'],
  ['ramallah', 'tulkarm'],
  ['ramallah', 'qalqilya'],
  ['ramallah', 'salfit'],
  ['nablus', 'jenin'],
  ['nablus', 'tulkarm'],
  ['nablus', 'qalqilya'],
  ['nablus', 'tubas'],
  ['bethlehem', 'hebron'],
];

const STOP_DWELL_SECONDS = 240; // 4 min realistic boarding/handover dwell per intermediate pooled stop

/** Build a deterministic corridor reliability summary from live road checkpoint reports. */
export function buildCorridorBoard(
  checkpoints: readonly CorridorRoadCheckpoint[],
  corridors: readonly (readonly [CityId, CityId])[] = WEST_BANK_CORRIDORS,
): CorridorReliability[] {
  return corridors.map(([from, to]) => {
    // A checkpoint affects a corridor when it lists at least one endpoint city (or both for strict pairs).
    const matching = checkpoints.filter(cp => cp.cities.includes(from) || cp.cities.includes(to));
    let slowCheckpoints = 0;
    let closedCheckpoints = 0;
    let maxAgreeing = 0;
    let lastConfirmedAt: number | null = null;
    const affectedCheckpoints: string[] = [];

    for (const cp of matching) {
      if (cp.reportedAt != null && (lastConfirmedAt == null || cp.reportedAt > lastConfirmedAt)) {
        lastConfirmedAt = cp.reportedAt;
      }
      if (cp.agreeing > maxAgreeing) maxAgreeing = cp.agreeing;
      if (cp.status === 'closed') {
        closedCheckpoints++;
        affectedCheckpoints.push(cp.name);
      } else if (cp.status === 'slow') {
        slowCheckpoints++;
        affectedCheckpoints.push(cp.name);
      }
    }

    const state: CorridorState = closedCheckpoints > 0
      ? 'closed'
      : slowCheckpoints >= 2
        ? 'delayed'
        : slowCheckpoints === 1
          ? 'slow'
          : 'open';

    const delayMinutes = closedCheckpoints * CLOSED_MINUTES + slowCheckpoints * SLOW_MINUTES;
    const confidence: CorridorConfidence = maxAgreeing >= 3 ? 'high' : maxAgreeing >= 1 ? 'medium' : 'baseline';

    return {
      key: `${from}:${to}`,
      from,
      to,
      state,
      delayMinutes,
      slowCheckpoints,
      closedCheckpoints,
      confidence,
      lastConfirmedAt,
      affectedCheckpoints,
    };
  });
}

export type PooledEtaInput = {
  directSeconds: number;
  extraStopsCount: number;
  detourSeconds: number;
  corridorDelayMinutes?: number;
  calibrationResidualsSeconds?: readonly number[];
  alpha?: number;
};

export type PooledEtaResult = {
  predictedSeconds: number;
  minSeconds: number;
  maxSeconds: number;
  dwellSeconds: number;
  detourSeconds: number;
  corridorDelaySeconds: number;
  calibrated: boolean;
};

/** Honest Pooled ETA v2: explicitly adds intermediate stop dwell, route detour, and checkpoint delay before conformal calibration. */
export function honestPooledEtaSeconds(input: PooledEtaInput): PooledEtaResult {
  const direct = Math.max(60, Math.round(Number.isFinite(input.directSeconds) ? input.directSeconds : 60));
  const stops = Math.max(0, Math.min(10, Math.trunc(Number.isFinite(input.extraStopsCount) ? input.extraStopsCount : 0)));
  const detour = Math.max(0, Math.round(Number.isFinite(input.detourSeconds) ? input.detourSeconds : 0));
  const delayMin = Math.max(0, Math.round(Number.isFinite(input.corridorDelayMinutes) ? Number(input.corridorDelayMinutes) : 0));

  const dwellSeconds = stops * STOP_DWELL_SECONDS;
  const corridorDelaySeconds = delayMin * 60;
  const predictedSeconds = direct + dwellSeconds + detour + corridorDelaySeconds;
  const band = conformalEtaBand(predictedSeconds, input.calibrationResidualsSeconds ?? [], input.alpha ?? 0.1);

  return {
    predictedSeconds,
    minSeconds: band.minSeconds,
    maxSeconds: band.maxSeconds,
    dwellSeconds,
    detourSeconds: detour,
    corridorDelaySeconds,
    calibrated: band.calibrated,
  };
}
