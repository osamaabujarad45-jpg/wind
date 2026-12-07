// Pure helpers for sorting and filtering crowd-reported checkpoints without mutating cached API arrays.
import { cities, type CityId, type Road } from './model.ts';

const statusRank = (status: Road['status']): number =>
  status === 'closed' ? 0 : status === 'slow' ? 1 : status === 'open' ? 2 : 3;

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
