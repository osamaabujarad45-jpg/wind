// Phase 49: Return-Corridor Deadhead Matching — ranks open intercity jobs aligned with a captain's
// return leg (`headingCity`) so captains fill empty return trips with bounded detour overhead.
// Pure, deterministic, zero external dependencies.
import { city, crowKm, type CityId, type Point } from './model.ts';

export type DeadheadCaptain = {
  origin: Point;
  headingCity: CityId;
};

export type DeadheadCandidateJob = {
  id: number;
  pickupCity: CityId;
  dropoffCity: CityId;
  pickupPoint?: Point | null;
  dropoffPoint?: Point | null;
  netDriverMinor: number; // integer agorot captain earns after commission
};

export type DeadheadOptions = {
  maxDetourRatio?: number; // default 0.35 (at most +35% extra distance over direct home trip)
  maxExtraKm?: number; // default 18 km absolute cap
};

export type DeadheadMatch = {
  jobId: number;
  directHomeKm: number;
  chainedKm: number;
  extraKm: number;
  detourRatio: number;
  netDriverMinor: number;
  agorotPerExtraKm: number;
  alignmentScore: number; // 0..100 (100 = zero detour straight along return corridor)
};

const DEFAULT_MAX_DETOUR_RATIO = 0.35;
const DEFAULT_MAX_EXTRA_KM = 18;
const MIN_INTERCITY_HOME_KM = 2;

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Filter and rank open jobs that fit a captain's empty return corridor toward `headingCity`.
 * Rejects jobs heading away from home or exceeding detour ratio / absolute extra-km bounds.
 */
export function rankReturnCorridorJobs(
  captain: DeadheadCaptain,
  jobs: readonly DeadheadCandidateJob[],
  options: DeadheadOptions = {},
): DeadheadMatch[] {
  const rawDetour = typeof options.maxDetourRatio === 'number' && Number.isFinite(options.maxDetourRatio) ? options.maxDetourRatio : DEFAULT_MAX_DETOUR_RATIO;
  const rawExtra = typeof options.maxExtraKm === 'number' && Number.isFinite(options.maxExtraKm) ? options.maxExtraKm : DEFAULT_MAX_EXTRA_KM;
  const maxDetourRatio = Math.max(0.05, Math.min(1, rawDetour));
  const maxExtraKm = Math.max(1, Math.min(100, rawExtra));
  const home = city(captain.headingCity);
  if (!Number.isFinite(captain.origin.latitude) || !Number.isFinite(captain.origin.longitude)) return [];
  const directHomeKm = crowKm(captain.origin, home);
  if (directHomeKm < MIN_INTERCITY_HOME_KM) return [];

  const matches: DeadheadMatch[] = [];
  for (const job of jobs) {
    if (!Number.isSafeInteger(job.netDriverMinor) || job.netDriverMinor <= 0) continue;
    const pickup = job.pickupPoint ?? city(job.pickupCity);
    const dropoff = job.dropoffPoint ?? city(job.dropoffCity);
    if (!Number.isFinite(pickup.latitude) || !Number.isFinite(pickup.longitude)
      || !Number.isFinite(dropoff.latitude) || !Number.isFinite(dropoff.longitude)) continue;

    // Must make forward progress toward headingCity (unless dropoff is already inside headingCity).
    const pickupToHome = crowKm(pickup, home);
    const dropoffToHome = crowKm(dropoff, home);
    if (job.dropoffCity !== captain.headingCity && dropoffToHome >= pickupToHome - 0.5) continue;

    const chainedKm = crowKm(captain.origin, pickup) + crowKm(pickup, dropoff) + dropoffToHome;
    const extraKm = Math.max(0, chainedKm - directHomeKm);
    const detourRatio = extraKm / directHomeKm;
    if (detourRatio > maxDetourRatio || extraKm > maxExtraKm) continue;

    const alignmentScore = Math.max(0, Math.min(100, Math.round((1 - detourRatio / maxDetourRatio) * 100)));
    const agorotPerExtraKm = Math.round(job.netDriverMinor / Math.max(1, extraKm));

    matches.push({
      jobId: job.id,
      directHomeKm: round3(directHomeKm),
      chainedKm: round3(chainedKm),
      extraKm: round3(extraKm),
      detourRatio: round3(detourRatio),
      netDriverMinor: Math.round(job.netDriverMinor),
      agorotPerExtraKm,
      alignmentScore,
    });
  }

  return matches.sort((a, b) =>
    b.alignmentScore - a.alignmentScore
    || b.agorotPerExtraKm - a.agorotPerExtraKm
    || a.extraKm - b.extraKm
    || a.jobId - b.jobId,
  );
}
