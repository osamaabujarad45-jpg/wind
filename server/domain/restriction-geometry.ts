export type Position = [number, number];
export type LineString = Position[];

const EARTH_RADIUS_M = 6_371_008.8;
const METRES_PER_DEGREE = Math.PI / 180 * EARTH_RADIUS_M;
const EPSILON = 1e-12;

// Orientation values below this fraction of |ab|·|ac| are floating-point noise and count as
// collinear. Relative, so a 10 cm road segment is judged like a 10 km one.
const RELATIVE_EPSILON = 1e-12;

/** Sign-bearing orientation of c against a→b; exactly 0 when c is collinear within rounding noise. */
function orientation(a: Position, b: Position, c: Position): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], acx = c[0] - a[0], acy = c[1] - a[1];
  const value = abx * acy - aby * acx;
  const scale = (Math.abs(abx) + Math.abs(aby)) * (Math.abs(acx) + Math.abs(acy));
  return Math.abs(value) <= RELATIVE_EPSILON * scale ? 0 : value;
}

function onSegment(a: Position, b: Position, p: Position): boolean {
  return p[0] >= Math.min(a[0], b[0]) - EPSILON && p[0] <= Math.max(a[0], b[0]) + EPSILON &&
    p[1] >= Math.min(a[1], b[1]) - EPSILON && p[1] <= Math.max(a[1], b[1]) + EPSILON;
}

/** Planar segment intersection, including endpoint contact and collinear overlap. */
export function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  const opposite = (first: number, second: number) => (first > 0 && second < 0) || (first < 0 && second > 0);
  if (opposite(abC, abD) && opposite(cdA, cdB)) return true;
  return (abC === 0 && onSegment(a, b, c)) || (abD === 0 && onSegment(a, b, d)) ||
    (cdA === 0 && onSegment(c, d, a)) || (cdB === 0 && onSegment(c, d, b));
}

export function linesIntersect(first: LineString, second: LineString): boolean {
  for (let i = 1; i < first.length; i++) for (let j = 1; j < second.length; j++)
    if (segmentsIntersect(first[i - 1]!, first[i]!, second[j - 1]!, second[j]!)) return true;
  return false;
}

function squaredDistance(a: Position, b: Position): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function pointSegmentDistanceSquared(point: Position, start: Position, end: Position): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= EPSILON * EPSILON) return squaredDistance(point, start);
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
  return squaredDistance(point, [start[0] + t * dx, start[1] + t * dy]);
}

function segmentDistanceSquared(a: Position, b: Position, c: Position, d: Position): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistanceSquared(a, c, d), pointSegmentDistanceSquared(b, c, d),
    pointSegmentDistanceSquared(c, a, b), pointSegmentDistanceSquared(d, a, b));
}

function project(point: Position, cosLatitude: number): Position {
  return [point[0] * cosLatitude * METRES_PER_DEGREE, point[1] * METRES_PER_DEGREE];
}

type Vector = [number, number, number];

function toVector(point: Position): Vector {
  const longitude = point[0] * Math.PI / 180;
  const latitude = point[1] * Math.PI / 180;
  return [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
}

function fromVector(vector: Vector): Position {
  return [Math.atan2(vector[1], vector[0]) * 180 / Math.PI, Math.atan2(vector[2], Math.hypot(vector[0], vector[1])) * 180 / Math.PI];
}

/**
 * Adds points along each segment's great circle, at most `maxMetres` apart. PostGIS geography
 * measures distance to the geodesic between vertices, which bows up to ~100 m away from the
 * straight lon/lat chord on a 150 km segment; short pieces follow the geodesic to within centimetres.
 */
export function densifyGreatCircle(line: LineString, maxMetres = 2_000, maxPoints = 20_000): LineString {
  if (line.length === 0) return [];
  const out: LineString = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const a = toVector(line[i - 1]!);
    const b = toVector(line[i]!);
    const angle = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    const steps = Math.ceil(angle * EARTH_RADIUS_M / maxMetres);
    // A malformed line (far-apart jumps) must fail, not allocate millions of points.
    if (out.length + steps > maxPoints) throw new Error('LineString too long to densify');
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const wa = Math.sin((1 - t) * angle) / Math.sin(angle);
      const wb = Math.sin(t * angle) / Math.sin(angle);
      out.push(fromVector([wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]]));
    }
    out.push(line[i]!);
  }
  return out;
}

/**
 * Returns whether two LineStrings come within `metres` of each other, measured like PostGIS
 * geography: both lines are first densified along great circles, then each pair of short segments
 * is measured in a flat projection centred on that pair's own latitude. The sphere differs from the
 * WGS84 spheroid by up to ~0.6% here, so callers that must keep everything `ST_DWithin` keeps pass
 * a small margin.
 */
export function linesWithinDistance(first: LineString, second: LineString, metres = 200): boolean {
  if (first.length < 2 || second.length < 2) return false;
  return denseLinesWithinDistance(densifyGreatCircle(first), densifyGreatCircle(second), metres);
}

/** `linesWithinDistance` for lines already passed through `densifyGreatCircle`, so a route is split once per quote. */
export function denseLinesWithinDistance(first: LineString, second: LineString, metres = 200): boolean {
  if (metres < 0 || first.length < 2 || second.length < 2) return false;
  const limitSquared = metres * metres;
  for (let i = 1; i < first.length; i++) {
    for (let j = 1; j < second.length; j++) {
      const a = first[i - 1]!, b = first[i]!, c = second[j - 1]!, d = second[j]!;
      const cosLatitude = Math.cos((a[1] + b[1] + c[1] + d[1]) / 4 * Math.PI / 180);
      if (segmentDistanceSquared(project(a, cosLatitude), project(b, cosLatitude), project(c, cosLatitude), project(d, cosLatitude)) <= limitSquared)
        return true;
    }
  }
  return false;
}

/** Fraction along a planar LineString of its closest point to `point`. */
export function lineLocateFraction(line: LineString, point: Position): number {
  if (line.length < 2) throw new Error('LineString needs at least two positions');
  let totalLength = 0;
  for (let i = 1; i < line.length; i++) totalLength += Math.sqrt(squaredDistance(line[i - 1]!, line[i]!));
  if (totalLength <= EPSILON) return 0;
  let travelled = 0;
  let bestDistance = Infinity;
  let bestAlong = 0;
  for (let i = 1; i < line.length; i++) {
    const start = line[i - 1]!;
    const end = line[i]!;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const segmentLength = Math.sqrt(dx * dx + dy * dy);
    const projection = segmentLength <= EPSILON ? 0 :
      Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (segmentLength * segmentLength)));
    const closest: Position = [start[0] + projection * dx, start[1] + projection * dy];
    const distance = squaredDistance(point, closest);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong = travelled + projection * segmentLength;
    }
    travelled += segmentLength;
  }
  return bestAlong / totalLength;
}

/** PostGIS-compatible direction test using the restriction line's locate fractions. */
export function forwardMatch(restriction: LineString, routeStart: Position, routeEnd: Position): boolean {
  return lineLocateFraction(restriction, routeStart) <= lineLocateFraction(restriction, routeEnd);
}

/** A finite longitude/latitude pair inside the valid WGS84 ranges. */
export function isPosition(point: unknown): point is Position {
  return Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
}

export function isValidLineString(value: unknown): value is { type: 'LineString'; coordinates: LineString } {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'LineString') return false;
  const coordinates = (value as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return false;
  return coordinates.every(isPosition);
}

export function parseLineString(value: unknown): LineString {
  if (!isValidLineString(value)) throw new Error('invalid LineString geometry');
  return value.coordinates.map(point => [Number(point[0]), Number(point[1])]);
}
