import type { Point } from '../../src/service-area.ts';
import { crowKm } from '../../src/service-area.ts';
import { WEST_BANK_BOX } from './postcode.ts';

/** GPS in this region is often forged: phones report the airports of Beirut or Amman with a good accuracy, for minutes or hours.
 * So a place is judged by where it is, by what a vehicle could have driven, and by what the next places say, never by accuracy alone. */
export type JudgedFix = { lat: number; lng: number; at: number; accuracy: number | null };
export type Job = { from: Point; to: Point };
export type Judgement = { outcome: 'ok' | 'bypass' | 'reject'; reason?: 'outside_area' | 'jump' };

const VEHICLE_MPS = 70; // ~250 km/h, beyond both fixes' error
const PRECISE_WINS_KM = 7; // a precise fix corrects a coarse one in the same town, not one in another country
const AGREEING = 3, AGREEING_GAP_MS = 60_000, AGREEING_ACCURACY = 100; // consecutive fixes that describe one real drive
const MOVED_KM = 0.3;
// About 15 km beyond the served towns: a detour stays inside, the forged airports of Amman (35.99 E) and Beirut (33.82 N) do not.
const MARGIN_LAT = 0.14, MARGIN_LNG = 0.16;

const point = (fix: JudgedFix): Point => ({ latitude: fix.lat, longitude: fix.lng });
const reachable = (from: JudgedFix, to: JudgedFix) => to.at > from.at
  && (crowKm(point(from), point(to)) * 1000 - (to.accuracy ?? 50) - (from.accuracy ?? 50)) / Math.max(1, (to.at - from.at) / 1000) <= VEHICLE_MPS;
export const nearServiceArea = (lat: number, lng: number) => lat >= WEST_BANK_BOX.minLat - MARGIN_LAT && lat <= WEST_BANK_BOX.maxLat + MARGIN_LAT
  && lng >= WEST_BANK_BOX.minLng - MARGIN_LNG && lng <= WEST_BANK_BOX.maxLng + MARGIN_LNG;

/** Kilometres from a place to the straight line of a job. */
function kmToJob(at: Point, { from, to }: Job) {
  const shrink = Math.cos(at.latitude * Math.PI / 180), x = (p: Point) => (p.longitude - at.longitude) * shrink, y = (p: Point) => p.latitude - at.latitude;
  const dx = x(to) - x(from), dy = y(to) - y(from), length = dx * dx + dy * dy;
  const along = length ? Math.min(1, Math.max(0, -(x(from) * dx + y(from) * dy) / length)) : 0;
  return Math.hypot(x(from) + along * dx, y(from) + along * dy) * 111.2;
}
const kmToWork = (fix: JudgedFix, jobs: Job[]) => Math.min(...jobs.map(job => kmToJob(point(fix), job)));

type Trail = { start: Point; last: JudgedFix; count: number; moved: boolean };
const follow = (trail: Trail | undefined, fix: JudgedFix): Trail => trail && fix.at - trail.last.at <= AGREEING_GAP_MS && reachable(trail.last, fix)
  ? { start: trail.start, last: fix, count: trail.count + 1, moved: trail.moved || crowKm(trail.start, point(fix)) > MOVED_KM }
  : { start: point(fix), last: fix, count: 1, moved: false };

/** Memory of one server process: after a restart it only takes a few more fixes to correct a false place. */
export function createLocationJudge() {
  const shown = new Map<number, Trail>(), refused = new Map<number, Trail>();
  const prune = (now: number) => {
    const cutoff = now - 30 * 60_000;
    for (const map of [shown, refused]) {
      for (const [driver, trail] of map) if (trail.last.at < cutoff) map.delete(driver);
      if (map.size > 128) {
        const old = [...map.entries()].sort((a, b) => a[1].last.at - b[1].last.at);
        for (const [driver] of old.slice(0, map.size - 128)) map.delete(driver);
      }
    }
  };
  return async (driver: number, fix: JudgedFix, stored: { good: JudgedFix; displayed: JudgedFix } | null, jobs: () => Promise<Job[]>): Promise<Judgement> => {
    prune(fix.at);
    if (!nearServiceArea(fix.lat, fix.lng)) return { outcome: 'reject', reason: 'outside_area' };
    const accept = (outcome: 'ok' | 'bypass'): Judgement => {
      refused.delete(driver);
      if (outcome === 'ok') shown.set(driver, follow(shown.get(driver), fix));
      return { outcome };
    };
    // A place stored before this rule existed may be one of the forged airports.
    if (!stored || !nearServiceArea(stored.good.lat, stored.good.lng)) return accept('ok');
    const { good, displayed } = stored;
    if (reachable(good, fix)) return accept('ok'); // the yardstick moves on; a long silence makes any real drive reachable
    if (fix.at <= good.at && fix.at <= displayed.at) return { outcome: 'reject' }; // late, not false
    if (reachable(displayed, fix)) return accept('bypass'); // next to the marker on screen: real movement, not a new outlier
    if ((fix.accuracy ?? 50) < (good.accuracy ?? 50) && crowKm(point(good), point(fix)) <= PRECISE_WINS_KM) return accept('bypass');
    // Two places that cannot both be true. One stray fix proves nothing. Once several agree, the true one is nearer the work,
    // or is driving while the other never moved. Otherwise the last good place stays, and its age says so.
    if ((fix.accuracy ?? 50) > AGREEING_ACCURACY) return { outcome: 'reject' };
    const trail = follow(refused.get(driver), fix), old = shown.get(driver);
    refused.set(driver, trail);
    if (trail.count < AGREEING) return { outcome: 'reject' };
    const work = await jobs();
    const nearer = work.length > 0 && kmToWork(fix, work) + 1 < kmToWork(good, work);
    if (!nearer && !(trail.moved && old && !old.moved)) return { outcome: 'reject', reason: 'jump' };
    shown.set(driver, trail); refused.delete(driver);
    return { outcome: 'ok' };
  };
}
