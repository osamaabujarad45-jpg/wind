// Pure helpers for sorting and filtering crowd-reported checkpoints without mutating cached API arrays.
import { isCorridorUnknown, type CorridorReliability } from './corridor-reliability.ts';
import { cities, crowKm, type CityId, type Point, type Road } from './model.ts';

export type RoadLook = { key: 'roadUnknown' | 'road_open' | 'roadUnconfirmed' | 'road_light' | 'road_heavy' | 'road_slow' | 'road_closed'; tone: 'muted' | 'olive' | 'warn' | 'error'; prefixUnconfirmed: boolean };

export function roadLook(road: Pick<Road, 'status' | 'confidence' | 'uncertain' | 'level'>): RoadLook {
  const confidence = road.confidence ?? (road.status ? 'fresh' : 'none');
  const uncertain = !!road.uncertain;
  const isUnconfirmed = confidence === 'stale' || uncertain;
  if (!road.status || confidence === 'none') return { key: 'roadUnknown', tone: 'muted', prefixUnconfirmed: false };
  if (road.status === 'open') return isUnconfirmed
    ? { key: 'roadUnconfirmed', tone: 'muted', prefixUnconfirmed: false }
    : { key: 'road_open', tone: 'olive', prefixUnconfirmed: false };
  if (road.status === 'slow') return {
    key: road.level === 'light' ? 'road_light' : road.level === 'heavy' ? 'road_heavy' : 'road_slow',
    tone: isUnconfirmed ? 'muted' : 'warn', prefixUnconfirmed: isUnconfirmed,
  };
  return { key: 'road_closed', tone: isUnconfirmed ? 'muted' : 'error', prefixUnconfirmed: isUnconfirmed };
}

const statusRank = (status: Road['status']): number =>
  status === 'closed' ? 0 : status === 'slow' ? 1 : status === 'open' ? 2 : 3;

const roadRank = (road: Road): number => road.status === 'open' && (road.confidence === 'stale' || road.uncertain) ? 3 : statusRank(road.status);

const corridorRank = (state: CorridorReliability['state']): number =>
  state === 'closed' ? 0 : state === 'delayed' ? 1 : state === 'slow' ? 2 : 3;

const corridorUrgency = (corridor: CorridorReliability): number =>
  isCorridorUnknown(corridor) ? 4 : corridorRank(corridor.state);

/** Sort checkpoints by urgency (closed -> slow -> open -> unknown), then freshest report, then id. */
export function sortRoadsByUrgency(roads: readonly Road[]): Road[] {
  return [...roads].sort((a, b) =>
    roadRank(a) - roadRank(b)
    || (b.reportedAt ?? 0) - (a.reportedAt ?? 0)
    || a.id - b.id
  );
}

/** Return the closest pinned checkpoint within the requested straight-line distance. */
export function nearestRoad(roads: readonly Road[], point: Point, maxKm = 2): Road | null {
  let best: Road | null = null, distance = Infinity;
  for (const road of roads) {
    if (!road.point) continue;
    const km = crowKm(point, road.point);
    if (km <= maxKm && km < distance) { best = road; distance = km; }
  }
  return best;
}

/** Filter checkpoints by city corridor ('all' keeps every road in a fresh array). */
export function filterRoadsByCity(roads: readonly Road[], cityId: CityId | 'all'): Road[] {
  return cityId === 'all' ? [...roads] : roads.filter(road => road.cities.includes(cityId));
}

/** Distinct city IDs referenced by checkpoints, ordered by the canonical `cities` list. */
export function roadCityIds(roads: readonly Road[]): CityId[] {
  const present = new Set<CityId>();
  for (const road of roads) for (const id of road.cities) present.add(id);
  return cities.filter(item => present.has(item.id)).map(item => item.id);
}

/** Select and rank intercity corridors for the Roads board (disrupted first, city-filtered when a chip is active). */
export function selectVisibleCorridors(
  corridors: readonly CorridorReliability[],
  cityId: CityId | 'all',
  expanded: boolean,
): { visible: CorridorReliability[]; hasMore: boolean } {
  const filtered = cityId === 'all'
    ? [...corridors]
    : corridors.filter(item => item.from === cityId || item.to === cityId);
  const ranked = filtered.sort((a, b) =>
    corridorUrgency(a) - corridorUrgency(b)
    || b.delayMinutes - a.delayMinutes
    || a.key.localeCompare(b.key)
  );
  if (expanded || cityId !== 'all') return { visible: ranked, hasMore: false };
  const disrupted = ranked.filter(item => !isCorridorUnknown(item) && item.state !== 'open');
  const limit = disrupted.length > 0 ? Math.max(4, disrupted.length) : 4;
  return { visible: ranked.slice(0, limit), hasMore: ranked.length > limit };
}
