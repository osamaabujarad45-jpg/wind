// What is at a point (GET /api/places/reverse), for the pin panels and Place details. Fallback labels are kept per ~11 m
// cell and language. Public place records are read again whenever a pin is revisited so moderation takes effect.
import { api } from './api';
import type { Point } from './model';
import type { EnrichedMapHit } from './place-detail';

export const REVERSE_CACHE = 64;
const cache = new Map<string, EnrichedMapHit>();

export const reverseKey = (point: Point, language: string) => `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)},${language}`;

/** The cached answer for this cell, refreshed as most recently used; undefined when there is none. */
export function cachedPlace(point: Point, language: string) {
  const key = reverseKey(point, language), hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); }
  return hit;
}

export function rememberPlace(point: Point, language: string, hit: EnrichedMapHit) {
  const key = reverseKey(point, language);
  cache.delete(key);
  cache.set(key, hit);
  while (cache.size > REVERSE_CACHE) cache.delete(cache.keys().next().value!);
}

export async function reversePlace(point: Point, language: string, signal?: AbortSignal): Promise<EnrichedMapHit> {
  const known = cachedPlace(point, language);
  if (known) return known;
  const hit = await api<EnrichedMapHit>(`/places/reverse?at=${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}&lang=${language}`, undefined, undefined, signal);
  if (!signal?.aborted && !hit.placeKey) rememberPlace(point, language, hit);
  return hit;
}

/** Test seam: forget every cached answer. */
export function clearPlaceCache() { cache.clear(); }
