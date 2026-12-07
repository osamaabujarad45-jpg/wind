import { isCity, isOpen, isServiceCity, isServiceStop, servedCity, type CityId, type Order, type Places, type Point, type SavedPlace, type ShopDeliveryAddress } from './model.ts';
import { lastShopAddress } from './personal-services.ts';

export const HOME_PLACES_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SAVED_PLACES = 12;
const MAX_RECENT_PLACES = 3;
const MAX_NOTE_LENGTH = 200;
const FUTURE_SKEW_MS = 5 * 60_000;

export const homePlacesCacheKey = (accountId: number) => `wind.homePlaces.v1.${accountId}`;

export type CachedRecentPlace = { orderId: number; city: CityId; note: string; point: Point | null };
export type HomePlacesSnapshot = {
  schemaVersion: 1;
  accountId: number;
  savedAt: number;
  saved: SavedPlace[];
  recent: CachedRecentPlace[];
  shopDelivery: ShopDeliveryAddress | null;
};

export type HomePlacesStorage = {
  exclusive: <T>(run: () => Promise<T>, lock?: string) => Promise<T>;
  get: (key: string, required?: boolean) => Promise<string | null>;
  set: (key: string, value: string | null, required?: boolean) => Promise<void>;
};

const validPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function validPoint(point: unknown): point is Point {
  if (!point || typeof point !== 'object' || Array.isArray(point)) return false;
  const { latitude, longitude } = point as Record<string, unknown>;
  return typeof latitude === 'number' && typeof longitude === 'number'
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90
    && longitude >= -180 && longitude <= 180;
}

function cleanNote(note: unknown): string | null {
  if (typeof note !== 'string') return null;
  const trimmed = note.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_NOTE_LENGTH ? trimmed : null;
}

function sanitizeSavedPlace(raw: unknown): SavedPlace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const place = raw as Record<string, unknown>;
  if (!validPositiveInt(place.id)) return null;
  if (place.label !== 'home' && place.label !== 'work' && place.label !== 'other') return null;
  if (!isCity(place.city)) return null;
  const note = cleanNote(place.note);
  if (!note) return null;
  let point: Point | undefined;
  if (place.point !== undefined && place.point !== null) {
    if (!validPoint(place.point)) return null;
    point = { latitude: place.point.latitude, longitude: place.point.longitude };
  }
  if (!isServiceStop(place.city, point ?? null)) return null;
  if (place.pinSaved !== undefined && typeof place.pinSaved !== 'boolean') return null;
  return {
    id: place.id,
    label: place.label,
    city: place.city,
    note,
    ...(point ? { point } : {}),
    ...(place.pinSaved !== undefined ? { pinSaved: place.pinSaved } : {}),
  };
}

function sanitizeRecentPlace(raw: unknown): CachedRecentPlace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const place = raw as Record<string, unknown>;
  if (!validPositiveInt(place.orderId)) return null;
  if (!isCity(place.city)) return null;
  const note = cleanNote(place.note);
  if (!note) return null;
  let point: Point | null = null;
  if (place.point !== undefined && place.point !== null) {
    if (!validPoint(place.point)) return null;
    point = { latitude: place.point.latitude, longitude: place.point.longitude };
  }
  if (!isServiceStop(place.city, point)) return null;
  return { orderId: place.orderId, city: place.city, note, point };
}

function sanitizeShopDelivery(raw: unknown): ShopDeliveryAddress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const address = raw as Record<string, unknown>;
  if (!validPositiveInt(address.id)) return null;
  if (!isServiceCity(address.city)) return null;
  const note = cleanNote(address.note);
  if (!note) return null;
  if (!validPoint(address.point)) return null;
  const point = { latitude: address.point.latitude, longitude: address.point.longitude };
  if (servedCity(point) !== address.city) return null;
  return { id: address.id, city: address.city, note, point };
}

/** Build a per-account home places snapshot from live places and order history. */
export function buildHomePlacesCache(
  accountId: number,
  places: Places | undefined,
  orders: readonly Order[],
  now = Date.now(),
): HomePlacesSnapshot {
  const saved: SavedPlace[] = [];
  for (const item of places?.saved ?? []) {
    const clean = sanitizeSavedPlace(item);
    if (!clean) continue;
    saved.push(clean);
    if (saved.length >= MAX_SAVED_PLACES) break;
  }
  const seen = new Set(saved.map(place => JSON.stringify([place.city, place.note])));

  const recent: CachedRecentPlace[] = [];
  for (const order of orders) {
    if (isOpen(order) || order.status === 'cancelled') continue;
    if (!validPositiveInt(order.id) || !isCity(order.dropoffCity)) continue;
    const note = cleanNote(order.dropoffNote);
    if (!note) continue;
    let point: Point | null = null;
    if (order.dropoffPoint !== undefined && order.dropoffPoint !== null) {
      if (!validPoint(order.dropoffPoint)) continue;
      point = { latitude: order.dropoffPoint.latitude, longitude: order.dropoffPoint.longitude };
    }
    if (!isServiceStop(order.dropoffCity, point)) continue;
    const dedupeKey = JSON.stringify([order.dropoffCity, note]);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    recent.push({ orderId: order.id, city: order.dropoffCity, note, point });
    if (recent.length >= MAX_RECENT_PLACES) break;
  }

  let shopDelivery: ShopDeliveryAddress | null = null;
  if (places?.shopDelivery === undefined) {
    const fallback = lastShopAddress(orders);
    shopDelivery = fallback ? sanitizeShopDelivery(fallback) : null;
  } else if (places.shopDelivery !== null) {
    shopDelivery = sanitizeShopDelivery(places.shopDelivery);
  }

  return {
    schemaVersion: 1,
    accountId,
    savedAt: Number.isFinite(now) ? now : Date.now(),
    saved,
    recent,
    shopDelivery,
  };
}

/** Parse and strictly validate a persisted home places snapshot, failing closed on any mismatch or expiry. */
export function readHomePlacesCache(
  raw: string | null | undefined,
  accountId: number,
  now = Date.now(),
): HomePlacesSnapshot | null {
  if (!validPositiveInt(accountId) || typeof raw !== 'string' || !raw.trim() || !Number.isFinite(now)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || obj.accountId !== accountId) return null;
  if (typeof obj.savedAt !== 'number' || !Number.isFinite(obj.savedAt)) return null;
  if (now - obj.savedAt > HOME_PLACES_CACHE_MAX_AGE_MS || obj.savedAt > now + FUTURE_SKEW_MS) return null;
  if (!Array.isArray(obj.saved) || obj.saved.length > MAX_SAVED_PLACES) return null;
  if (!Array.isArray(obj.recent) || obj.recent.length > MAX_RECENT_PLACES) return null;

  const saved: SavedPlace[] = [];
  for (const item of obj.saved) {
    const clean = sanitizeSavedPlace(item);
    if (!clean) return null;
    saved.push(clean);
  }

  const recent: CachedRecentPlace[] = [];
  for (const item of obj.recent) {
    const clean = sanitizeRecentPlace(item);
    if (!clean) return null;
    recent.push(clean);
  }

  let shopDelivery: ShopDeliveryAddress | null = null;
  if (obj.shopDelivery !== null) {
    if (obj.shopDelivery === undefined) return null;
    shopDelivery = sanitizeShopDelivery(obj.shopDelivery);
    if (!shopDelivery) return null;
  }

  return {
    schemaVersion: 1,
    accountId,
    savedAt: obj.savedAt,
    saved,
    recent,
    shopDelivery,
  };
}

async function resolveStorage(store?: HomePlacesStorage): Promise<HomePlacesStorage> {
  if (store) return store;
  const mod = await import('./storage.ts');
  return mod.storage;
}

/** Load the signed-in account's persisted home places snapshot, or null when missing/expired/invalid. */
export async function loadHomePlacesCache(
  accountId: number,
  store?: HomePlacesStorage,
  now = Date.now(),
): Promise<HomePlacesSnapshot | null> {
  if (!validPositiveInt(accountId)) return null;
  const io = await resolveStorage(store);
  const key = homePlacesCacheKey(accountId);
  return io.exclusive(async () => {
    const raw = await io.get(key).catch(() => null);
    return readHomePlacesCache(raw, accountId, now);
  }, key).catch(() => null);
}

/** Persist a validated home places snapshot strictly under the owning account's key. */
export async function saveHomePlacesCache(
  accountId: number,
  snapshot: HomePlacesSnapshot,
  store?: HomePlacesStorage,
): Promise<void> {
  if (!validPositiveInt(accountId)) return;
  const valid = readHomePlacesCache(JSON.stringify(snapshot), accountId, snapshot?.savedAt);
  if (!valid) return;
  const io = await resolveStorage(store);
  const key = homePlacesCacheKey(accountId);
  await io.exclusive(() => io.set(key, JSON.stringify(valid)), key).catch(() => undefined);
}

/** Delete an account's persisted home places snapshot on sign-out or session revocation. */
export async function clearHomePlacesCache(
  accountId: number,
  store?: HomePlacesStorage,
): Promise<void> {
  if (!validPositiveInt(accountId)) return;
  const io = await resolveStorage(store);
  const key = homePlacesCacheKey(accountId);
  await io.exclusive(() => io.set(key, null), key).catch(() => undefined);
}
