// Pure helpers for sorting and filtering crowd-reported checkpoints without mutating cached API arrays.
import { isCorridorUnknown, type CorridorReliability } from './corridor-reliability.ts';
import { cities, type CityId, type Road } from './model.ts';

const statusRank = (status: Road['status']): number =>
  status === 'closed' ? 0 : status === 'slow' ? 1 : status === 'open' ? 2 : 3;

const corridorRank = (state: CorridorReliability['state']): number =>
  state === 'closed' ? 0 : state === 'delayed' ? 1 : state === 'slow' ? 2 : 3;

const corridorUrgency = (corridor: CorridorReliability): number =>
  isCorridorUnknown(corridor) ? 4 : corridorRank(corridor.state);

/** Sort checkpoints by urgency (closed -> slow -> open -> unknown), then freshest report, then id. */
export function sortRoadsByUrgency(roads: readonly Road[]): Road[] {
  return [...roads].sort((a, b) =>
    statusRank(a.status) - statusRank(b.status)
    || (b.reportedAt ?? 0) - (a.reportedAt ?? 0)
    || a.id - b.id
  );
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
