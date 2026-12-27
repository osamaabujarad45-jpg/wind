// Phase 43: Manual Corridor Reliability Board.
// Pure, deterministic aggregation over West Bank intercity corridors.
import { CLOSED_MINUTES, SLOW_MINUTES, type CityId } from './model.ts';

export type CorridorRoadCheckpoint = {
  id: number;
  name: string;
  cities: readonly CityId[];
  status: 'open' | 'slow' | 'closed' | null;
  reportedAt: number | null;
  agreeing: number;
};

type CorridorState = 'open' | 'slow' | 'delayed' | 'closed';
type CorridorConfidence = 'baseline' | 'medium' | 'high';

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

/** Baseline confidence means that an apparently open corridor has no complete fresh report. */
export const isCorridorUnknown = (corridor: Pick<CorridorReliability, 'state' | 'confidence'>): boolean =>
  corridor.state === 'open' && corridor.confidence === 'baseline';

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
    let hasUnreportedCheckpoint = false;

    for (const cp of matching) {
      if (cp.reportedAt == null || cp.status == null) hasUnreportedCheckpoint = true;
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
    // Keep state='open' for old clients, while baseline marks no fresh report, including mixed open/unreported checkpoints.
    const confidence: CorridorConfidence = state === 'open' && hasUnreportedCheckpoint || maxAgreeing < 1
      ? 'baseline'
      : maxAgreeing >= 3 ? 'high' : 'medium';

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
