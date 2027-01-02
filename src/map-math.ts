import type { Point } from './model.ts';

const rad = (d: number) => d * Math.PI / 180;

export const MERCATOR_LATITUDE_LIMIT = 85.05112878;
/** GeoJSON and native map overlays use longitude first. Keep this boundary distinct from a Point. */
export type LngLatTuple = readonly [number, number];

export function toLngLat(point: Point): [number, number] {
  return [point.longitude, point.latitude];
}

export function fromLngLat(tuple: LngLatTuple): Point {
  return { longitude: tuple[0], latitude: tuple[1] };
}
/**
 * Study §7.5: metres per pixel for 512-pixel Web Mercator tiles.
 * Density 1 means CSS/map pixels. Pass the display density only for physical pixels.
 */
export function metersPerPixelAtCoordinate(latitude: number, zoom: number, density = 1): number {
  if (![latitude, zoom, density].every(Number.isFinite) || density <= 0) throw new RangeError('invalid_map_resolution');
  const clamped = Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, latitude));
  const resolution = Math.cos(rad(clamped)) * 2 * Math.PI * 6_378_137 / (2 ** zoom * 512 * density);
  if (!Number.isFinite(resolution) || resolution <= 0) throw new RangeError('invalid_map_resolution');
  return resolution;
}

export type OverviewFrame = { key: string; driver: Point };
export function overviewFrame(previous: OverviewFrame | null, key: string, driver: Point, stop: Point): OverviewFrame {
  if (!previous || previous.key !== key) return { key, driver };
  const origin = previous.driver;
  const scale = Math.cos(stop.latitude * Math.PI / 180);
  const dx = (origin.longitude - stop.longitude) * scale;
  const dy = origin.latitude - stop.latitude;
  const x = (driver.longitude - stop.longitude) * scale;
  const y = driver.latitude - stop.latitude;
  // Both renderers fitted these bounds, including the minimum width of a north-south route.
  const [[west, south], [east, north]] = fitBounds([origin, stop]);
  const inside = driver.longitude >= west && driver.longitude <= east && driver.latitude >= south && driver.latitude <= north;
  const muchCloser = Math.hypot(dx, dy) > 0.001 && Math.hypot(x, y) < Math.hypot(dx, dy) / 2;
  return inside && !muchCloser ? previous : { key, driver };
}

/** Compass bearing in degrees (0 = north) from a to b; used when a device reports no heading. */
export function bearing(a: Point, b: Point): number {
  const y = Math.sin(rad(b.longitude - a.longitude)) * Math.cos(rad(b.latitude));
  const x = Math.cos(rad(a.latitude)) * Math.sin(rad(b.latitude)) -
    Math.sin(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.cos(rad(b.longitude - a.longitude));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Linear step between two fixes; t is clamped so a late frame never overshoots. */
export function ease(a: Point, b: Point, t: number): Point {
  const k = Math.min(1, Math.max(0, t));
  return { latitude: a.latitude + (b.latitude - a.latitude) * k, longitude: a.longitude + (b.longitude - a.longitude) * k };
}

/**
 * How long the driver marker glides to a new fix: the time since the previous one, so it is still moving when the
 * next fix lands (continuous, no stop-and-go; the standard live-tracking technique). After a gap, a short catch-up.
 */
export const glideMs = (gap: number) => gap > 0 && gap <= 6_000 ? Math.max(600, gap) : 1_200;

/** Heading from a to b (degrees) at t in 0..1, turning the short way round. */
export function turn(a: number, b: number, t: number): number {
  const d = ((b - a) % 360 + 540) % 360 - 180;
  return (a + d * Math.min(1, Math.max(0, t)) + 360) % 360;
}

/** A jump too far to be one drive between fixes (driver change, long outage): snap, never glide across the city. */
export const farJump = (a: Point, b: Point) => Math.abs(a.latitude - b.latitude) + Math.abs(a.longitude - b.longitude) > 0.018;

export type Pose = Point & { rotation: number };
/**
 * Live marker motion: each fix starts a glide from where the marker is drawn now (never dropped mid-glide, never
 * restarted from the last fix), over glideMs of the gap since the previous fix, turning the short way in 500 ms.
 * still (reduced motion): it lands on the fix at once.
 */
export function glider(start: Pose) {
  let now = start, from = start, to = start, at = 0, span = 0;
  return {
    fix(fix: Point & { heading?: number | null }, t: number, still = false) {
      span = still || farJump(now, { latitude: fix.latitude, longitude: fix.longitude }) ? 0 : glideMs(at ? t - at : 0);
      from = now; to = { latitude: fix.latitude, longitude: fix.longitude, rotation: fix.heading ?? now.rotation }; at = t;
    },
    frame(t: number) {
      const e = t - at;
      now = { ...ease(from, to, span ? e / span : 1), rotation: span ? turn(from.rotation, to.rotation, e / 500) : to.rotation };
      return { now, done: e >= (span ? Math.max(span, 500) : 0) };
    },
  };
}

type Insets = { top?: number; bottom?: number; left?: number; right?: number };
type MapSize = { width: number; height: number };

/** Shared by native and Google web. Never cache a fit that has no drawable area. */
export function routePadding(size: MapSize, insets: Insets = {}, margin = 44) {
  const top = Math.max(0, insets.top ?? 0), bottom = Math.max(0, insets.bottom ?? 0);
  const left = Math.max(0, insets.left ?? 0), right = Math.max(0, insets.right ?? 0);
  const width = size.width - left - right, height = size.height - top - bottom;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 40 || height < 40) return null;
  const extra = (room: number) => Math.max(0, Math.min(margin, Math.floor((room - 80) / 2)));
  const x = extra(width), y = extra(height);
  return { top: top + y, bottom: bottom + y, left: left + x, right: right + x };
}

export function nativeRouteFrame(points: Point[]) {
  const bounds = fitBounds(points);
  const [[west, south], [east, north]] = bounds;
  return { bounds, region: {
    latitude: (south + north) / 2, longitude: (west + east) / 2,
    latitudeDelta: Math.max((north - south) * 1.6, 0.02), longitudeDelta: Math.max((east - west) * 1.6, 0.02),
  } };
}

// Shift the camera opposite the desired screen displacement of the car. The map widens the shorter span to fill its shape.
export function nativeFollowRegion(driver: Point, size: MapSize, insets: Insets = {}) {
  const { top = 0, bottom = 0, left = 0, right = 0 } = insets;
  const delta = 0.012, wide = size.width / (size.height * Math.cos(driver.latitude * Math.PI / 180));
  return {
    latitude: driver.latitude + Math.max(delta, delta / wide) * (top - bottom) / (2 * size.height),
    longitude: driver.longitude + Math.max(delta, delta * wide) * (right - left) / (2 * size.width),
    latitudeDelta: delta, longitudeDelta: delta,
  };
}

/** A pin map's own frame inside its full-screen box: offset so its centre (where the pin is drawn and the centre the map
 * reports) is the centre of what the top bar and panel leave visible. Renderers without camera padding use it (Apple, Google). */
export function pinFrame(insets?: Insets | null) {
  const top = insets?.top ?? 0, bottom = insets?.bottom ?? 0, left = insets?.left ?? 0, right = insets?.right ?? 0;
  return { position: 'absolute' as const, top: Math.max(0, top - bottom), bottom: Math.max(0, bottom - top), left: Math.max(0, left - right), right: Math.max(0, right - left) };
}

/** [[west, south], [east, north]] around the points, never smaller than ~1 km so one point still frames a street. */
export function fitBounds(points: Point[]): [[number, number], [number, number]] {
  const lats = points.map(p => p.latitude), lngs = points.map(p => p.longitude);
  let [w, e, s, n] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
  const pad = 0.005;
  if (e - w < 2 * pad) { const m = (w + e) / 2; w = m - pad; e = m + pad; }
  if (n - s < 2 * pad) { const m = (s + n) / 2; s = m - pad; n = m + pad; }
  return [[w, s], [e, n]];
}

/** Keep the actual stops and every bend of the visible road in frame, including after the trip changes phase. */
export function routeFramePoints({ pickup, dropoff, driver, focus, road, approach }: {
  pickup: Point; dropoff: Point; driver?: Point | null; focus?: 'pickup' | 'dropoff';
  road?: LngLatTuple[] | null; approach?: LngLatTuple[] | null;
}): Point[] {
  const stops = focus === 'pickup' ? [pickup] : focus === 'dropoff' ? [dropoff] : [pickup, dropoff];
  const line = driver ? approach : road;
  return [
    ...(driver ? [driver, ...stops] : [pickup, dropoff]),
    ...(line ?? []).map(([longitude, latitude]) => ({ latitude, longitude })),
  ];
}

/** Map labels by UI language. Arabic uses name:ar, else a name with an Arabic letter and no Hebrew letter, else blank. English uses name:en -> name:latin -> non-Hebrew name. */
const charRange = (a: number, n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(a + i));
const HEBREW_LETTERS = charRange(0x5d0, 27);
const ARABIC_LETTERS = [...charRange(0x621, 26), ...charRange(0x641, 10)];
const hasLetter = (letters: readonly string[]) => ['any', ...letters.map(l => ['>=', ['index-of', l, ['var', 'n']], 0])];
/** Return the first raw OSM name value. OSM commonly stores multilingual values as `a;b`. */
const trimTrailingSpace = (value: unknown) => ['case', ['>', ['length', value], 0],
  ['case', ['==', ['slice', value, ['-', ['length', value], 1]], ' '], ['slice', value, 0, ['-', ['length', value], 1]], value], value];
export const firstSemicolonPart = (expr: unknown) => ['let', 's', ['to-string', expr],
  ['let', 'i', ['index-of', ';', ['var', 's']], ['let', 'part', ['case', ['>=', ['var', 'i'], 0], ['slice', ['var', 's'], 0, ['var', 'i']], ['var', 's']], trimTrailingSpace(['var', 'part'])]]];
const localName = ['let', 'n', firstSemicolonPart(['get', 'name']),
  ['case', hasLetter(HEBREW_LETTERS), '', ['var', 'n']]];
const arabicName = ['let', 'n', firstSemicolonPart(['get', 'name']),
  ['case', hasLetter(HEBREW_LETTERS), '', hasLetter(ARABIC_LETTERS), ['var', 'n'], '']];
export const labelField = (language: 'ar' | 'en') => language === 'ar'
  ? ['case', ['!=', ['get', 'name:ar'], null], firstSemicolonPart(['get', 'name:ar']), arabicName]
  : ['case',
    ['!=', ['get', 'name:en'], null], firstSemicolonPart(['get', 'name:en']),
    ['!=', ['get', 'name:latin'], null], firstSemicolonPart(['get', 'name:latin']),
    localName];

/** "Less than N minutes" wording for a short estimate: N from the upper bound (3, 5 or 10), else null. Missing, negative or non-finite input gets no bucket. */
export const etaBucket = (hiMinutes: number | null | undefined): 3 | 5 | 10 | null =>
  hiMinutes == null || !Number.isFinite(hiMinutes) || hiMinutes < 0 ? null : hiMinutes < 3 ? 3 : hiMinutes < 5 ? 5 : hiMinutes < 10 ? 10 : null;

/** Arrival, not a range: at most a minute away and no checkpoint delay. The header chip, map label and EtaLine all read this rule. */
export const arrivingNow = (loMinutes: number, slow: boolean) => loMinutes <= 1 && !slow;

/** ETA shown as a range: checkpoints and closures make a single road-time number lie. */
export const etaRange = (minutes: number): [number, number] => [minutes, Math.round(minutes * 1.3) + 2];

/** Road distance left, as trackers show it: one decimal close by, whole km further out. */
export const kmLabel = (km: number) => Math.round(km * 10) < 100 ? (Math.round(km * 10) / 10).toFixed(1) : String(Math.round(km));

/** The approach route to show: the fresh one, else the one kept for the same stop; nothing while the last fetch failed. */
export const shownApproach = <R>(fetched: R | undefined, failed: boolean, kept: { stop: string; route: R } | undefined, stop: string) =>
  failed ? undefined : fetched ?? (kept?.stop === stop ? kept.route : undefined);

/** Accept a private approach only while its driver fix and optional ETA are current.
 *  Pass the original ETA envelope through to `deadlineFn` so WeakMap response-clock anchors remain intact. */
export function validPrivateApproach<
  E extends { validity: { expiresAt: number }; serverTime: number },
  R extends { eta?: E },
>(
  candidate: R | undefined,
  fixAgeMs: number,
  now: number,
  deadlineFn: (expiresAt: number, clock: E, now: number) => number,
  maxFixAgeMs = 30_000,
): R | undefined {
  if (!candidate || !Number.isFinite(fixAgeMs) || fixAgeMs < 0 || fixAgeMs >= maxFixAgeMs) return undefined;
  const eta = candidate.eta;
  if (!eta) return candidate;
  if (!Number.isFinite(eta.validity.expiresAt) || eta.validity.expiresAt <= 0 || !Number.isFinite(eta.serverTime)) return undefined;
  return deadlineFn(eta.validity.expiresAt, eta, now) > 0 ? candidate : undefined;
}

/** /api/route query for two points; coordinates rounded to ~110 m so a moving driver refetches only every ~110 m. */
export const roadPath = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }, grid = 3, heading?: number | null) =>
  `/route?from=${a.latitude.toFixed(grid)},${a.longitude.toFixed(grid)}&to=${b.latitude.toFixed(5)},${b.longitude.toFixed(5)}${
    heading == null ? '' : `&heading=${Math.round(heading / 15) * 15 % 360}`}`; // heading lets the route start the way the car faces

/** True when `p` lies within `metres` of the polyline `line` ([lng, lat][]); local flat-earth metres, fine below ~100 km. */
export function nearLine(p: Point, line: readonly LngLatTuple[], metres: number): boolean {
  const kx = 111_320 * Math.cos(rad(p.latitude)), ky = 110_540;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - p.longitude) * kx, ay = (line[i - 1][1] - p.latitude) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky;
    const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    if (Math.hypot(ax + t * dx, ay + t * dy) <= metres) return true;
  }
  return line.length === 1 && Math.hypot((line[0][0] - p.longitude) * kx, (line[0][1] - p.latitude) * ky) <= metres;
}

/**
 * True when the polyline drives back over itself: a point comes within `within` m of an earlier one after more than
 * `loop` m of travel. Forced detours through a via point that snaps onto a dead-end road do this (out and back).
 */
export function backtracks(line: readonly LngLatTuple[], loop = 300, within = 25): boolean {
  if (line.length < 3) return false;
  const kx = 111_320 * Math.cos(rad(line[0][1])), ky = 110_540;
  const p = line.map(([x, y]) => [x * kx, y * ky]), travelled = [0];
  for (let i = 1; i < p.length; i++) travelled.push(travelled[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  // ponytail: O(n²) over full geometry (~1.5k points, ~10 candidates, cached); a grid index if routes get much longer
  for (let i = 0; i < p.length; i++)
    for (let k = i + 1; k < p.length; k++)
      if (travelled[k] - travelled[i] > loop && Math.hypot(p[k][0] - p[i][0], p[k][1] - p[i][1]) < within) return true;
  return false;
}

/** Project `p` onto `line` ([lng, lat][]) when within `metres`; further off, keep the raw fix so wrong turns show. */
export function onRoad(p: Point, line?: readonly LngLatTuple[] | null, metres = 40): Point {
  if (!line?.length) return { latitude: p.latitude, longitude: p.longitude };
  const kx = 111_320 * Math.cos(rad(p.latitude)), ky = 110_540;
  if (line.length === 1) {
    return Math.hypot((line[0][0] - p.longitude) * kx, (line[0][1] - p.latitude) * ky) <= metres
      ? { latitude: line[0][1], longitude: line[0][0] } : { latitude: p.latitude, longitude: p.longitude };
  }
  let best = Infinity, longitude = p.longitude, latitude = p.latitude;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - p.longitude) * kx, ay = (line[i - 1][1] - p.latitude) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky;
    const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) { best = d; longitude = line[i - 1][0] + t * (line[i][0] - line[i - 1][0]); latitude = line[i - 1][1] + t * (line[i][1] - line[i - 1][1]); }
  }
  return best <= metres ? { latitude, longitude } : { latitude: p.latitude, longitude: p.longitude };
}

/** Trim behind the closest point on the road. A distant GPS fix is a marker, never a road vertex. */
export function fromDriver(line: readonly LngLatTuple[], p: Point): [number, number][] {
  if (line.length < 2) return line.map(([longitude, latitude]): [number, number] => [longitude, latitude]);
  const kx = 111_320 * Math.cos(rad(p.latitude)), ky = 110_540;
  let best = Infinity, next = 1, startLng = p.longitude, startLat = p.latitude;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - p.longitude) * kx, ay = (line[i - 1][1] - p.latitude) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky;
    const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) {
      best = d; next = t === 0 ? i - 1 : i;
      startLng = line[i - 1][0] + t * (line[i][0] - line[i - 1][0]);
      startLat = line[i - 1][1] + t * (line[i][1] - line[i - 1][1]);
    } // before a segment's start: keep that vertex, it is ahead
  }
  const head: [number, number] = [startLng, startLat];
  const rest = line.slice(next);
  // Drop the duplicate only while two points remain: at the last vertex the line must still be a LineString.
  return rest.length > 1 && rest[0][0] === head[0] && rest[0][1] === head[1]
    ? rest.map(([longitude, latitude]): [number, number] => [longitude, latitude])
    : [head, ...rest.map(([longitude, latitude]): [number, number] => [longitude, latitude])];
}
