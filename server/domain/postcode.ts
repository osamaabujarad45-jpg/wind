// Palestinian national postcode (MTDE) proxy and smart-autocomplete client.
// Public anonymous GET endpoints only; never calls write/admin/sync endpoints and never forwards user identity.
// Never logs coordinates.
import { city, crowKm, servedCity, type Point } from '../../src/model.ts';
import { cleanPostcodeLandmark, parsePostcode, postcodeDigits } from '../../src/postcode.ts';

type Register = (method: string, path: string, handler: (ctx: { user: { id: number }; query: URLSearchParams }) => Promise<unknown>) => unknown;
export type PostcodeGuards = {
  fail: (status: number, code: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
};

export type PostcodeReverseResult = { postcode: string | null; landmark: string; metres: number | null };
export type PostcodeLookupResult = { postcode: string; latitude: number; longitude: number; town: string };
export type SmartAutocompleteHit = { name: string; detail: string; latitude: number; longitude: number };

export const DEFAULT_POSTCODE_URL = 'https://postcode.palestine.ps/api/postalcode';
export const POSTCODE_MAX_METRES = 60;
const POSTCODE_BODY_CAP = 32 * 1024;
const POSTCODE_TIMEOUT_MS = 3_500;
const SMART_AUTOCOMPLETE_TIMEOUT_MS = 2_500;
const MAX_IN_FLIGHT = 4;
const MAX_CACHE_ENTRIES = 4_000;
const HIT_TTL_MS = 30 * 86_400_000;
const NULL_TTL_MS = 86_400_000;
const ERROR_TTL_MS = 60_000;
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 2 * 60_000;
const USER_AGENT = 'Wind/1.0 (delivery app; small pilot)';

// West Bank bounding box enclosing all served towns and border pockets.
export const WEST_BANK_BOX = { minLat: 31.2, maxLat: 32.7, minLng: 34.75, maxLng: 35.65 } as const;

const inRange = (v: number, max: number) => Number.isFinite(v) && v >= -max && v <= max;
export const inWestBankBox = (p: Point): boolean =>
  Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
  && p.latitude >= WEST_BANK_BOX.minLat && p.latitude <= WEST_BANK_BOX.maxLat
  && p.longitude >= WEST_BANK_BOX.minLng && p.longitude <= WEST_BANK_BOX.maxLng;

function validateBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new Error('invalid_postcode_url'); }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('postcode_url_must_be_https');
  }
  if (parsed.username || parsed.password || parsed.hash) throw new Error('invalid_postcode_url');
  return parsed.toString().replace(/\/+$/, '');
}

async function readBoundedJson(res: Response, maxBytes: number): Promise<unknown> {
  const contentLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try { await res.body?.cancel(); } catch { /* ignore cancel error */ }
    throw new Error('body_too_large');
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('body_too_large');
    return JSON.parse(text);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore cancel error */ }
        throw new Error('body_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = Buffer.concat(chunks.map(c => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  return JSON.parse(combined.toString('utf8'));
}

function parseLocationPair(raw: unknown): Point | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const latitude = Number(raw[0]), longitude = Number(raw[1]);
  if (!inRange(latitude, 90) || !inRange(longitude, 180)) return null;
  const point = { latitude, longitude };
  if (!inWestBankBox(point) || !servedCity(point)) return null;
  return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6 };
}

type CacheEntry<T> = { value: T; expiresAt: number; kind: 'hit' | 'null' | 'error' };

export type PostcodeServiceOptions = {
  baseUrl?: string;
  enabled?: () => boolean;
  timeoutMs?: number;
  autocompleteTimeoutMs?: number;
  maxInFlight?: number;
  bodyCapBytes?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
};

export type PostcodeService = {
  reverse: (point: Point, lang: 'ar' | 'en') => Promise<PostcodeReverseResult>;
  lookup: (code: string, lang: 'ar' | 'en') => Promise<PostcodeLookupResult | null>;
  smartAutocomplete: (query: string, lang: 'ar' | 'en') => Promise<SmartAutocompleteHit[] | null>;
};

const EMPTY_REVERSE: PostcodeReverseResult = { postcode: null, landmark: '', metres: null };

export function createPostcodeService(options: PostcodeServiceOptions = {}): PostcodeService {
  const base = validateBaseUrl(options.baseUrl ?? process.env.POSTCODE_URL ?? DEFAULT_POSTCODE_URL);
  const isEnabled = options.enabled ?? (() => process.env.WIND_POSTCODE !== 'off');
  const timeoutMs = options.timeoutMs ?? POSTCODE_TIMEOUT_MS;
  const autocompleteTimeoutMs = options.autocompleteTimeoutMs ?? SMART_AUTOCOMPLETE_TIMEOUT_MS;
  const maxInFlight = options.maxInFlight ?? MAX_IN_FLIGHT;
  const bodyCap = options.bodyCapBytes ?? POSTCODE_BODY_CAP;
  const now = options.now ?? Date.now;
  const doFetch = options.fetchImpl ?? fetch;

  const cache = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<unknown>>();
  let activeRequests = 0;
  let consecutiveFailures = 0;
  let breakerOpenUntil = 0;

  const cacheGet = <T>(key: string): CacheEntry<T> | undefined => {
    const entry = cache.get(key) as CacheEntry<T> | undefined;
    if (!entry) return undefined;
    if (now() >= entry.expiresAt) {
      cache.delete(key);
      return undefined;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  };

  const cacheSet = <T>(key: string, value: T, kind: 'hit' | 'null' | 'error') => {
    const ttl = kind === 'hit' ? HIT_TTL_MS : kind === 'null' ? NULL_TTL_MS : ERROR_TTL_MS;
    cache.delete(key);
    cache.set(key, { value, kind, expiresAt: now() + ttl });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  };

  const recordSuccess = () => {
    consecutiveFailures = 0;
    breakerOpenUntil = 0;
  };

  const recordFailure = () => {
    consecutiveFailures += 1;
    if (consecutiveFailures >= BREAKER_THRESHOLD) {
      breakerOpenUntil = now() + BREAKER_COOLDOWN_MS;
    }
  };

  const fetchJson = async (pathAndQuery: string, requestTimeoutMs: number): Promise<unknown> => {
    if (!isEnabled()) throw Object.assign(new Error('postcode_disabled'), { skipBreaker: true });
    if (now() < breakerOpenUntil) throw Object.assign(new Error('postcode_breaker_open'), { skipBreaker: true });
    if (activeRequests >= maxInFlight) throw Object.assign(new Error('postcode_busy'), { skipBreaker: true });

    activeRequests += 1;
    try {
      const res = await doFetch(`${base}${pathAndQuery}`, {
        method: 'GET',
        redirect: 'error',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (!res.ok) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error(`postcode_http_${res.status}`);
      }
      const json = await readBoundedJson(res, bodyCap);
      if (!json || typeof json !== 'object') throw new Error('postcode_invalid_json');
      recordSuccess();
      return json;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'skipBreaker' in error && error.skipBreaker)) {
        recordFailure();
      }
      throw error;
    } finally {
      activeRequests -= 1;
    }
  };

  const singleFlight = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const existing = inFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const pending = work().finally(() => {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    });
    inFlight.set(key, pending);
    return pending;
  };

  const reverse = async (point: Point, lang: 'ar' | 'en'): Promise<PostcodeReverseResult> => {
    if (!isEnabled()) return EMPTY_REVERSE;
    if (!inWestBankBox(point) || !servedCity(point)) return EMPTY_REVERSE;

    const latKey = point.latitude.toFixed(5);
    const lngKey = point.longitude.toFixed(5);
    const key = `rev:${latKey},${lngKey}:${lang}`;
    const cached = cacheGet<PostcodeReverseResult>(key);
    if (cached) return cached.value;

    return singleFlight(key, async () => {
      const again = cacheGet<PostcodeReverseResult>(key);
      if (again) return again.value;
      try {
        const postalPayload = await fetchJson(
          `/reverse-geocode/postal?${new URLSearchParams({ latitude: latKey, longitude: lngKey })}`,
          timeoutMs,
        ) as { data?: unknown; distance?: unknown };

        if (postalPayload.data == null) {
          cacheSet(key, EMPTY_REVERSE, 'null');
          return EMPTY_REVERSE;
        }
        if (typeof postalPayload.data !== 'object' || Array.isArray(postalPayload.data)) {
          cacheSet(key, EMPTY_REVERSE, 'error');
          return EMPTY_REVERSE;
        }
        const row = postalPayload.data as Record<string, unknown>;
        const rawPostal = typeof row.postal === 'string' ? row.postal.trim() : '';
        const postcode = /^\d{7}$/.test(rawPostal) ? `P${rawPostal}` : null;
        const building = parseLocationPair(row.location);
        if (!postcode || !building) {
          cacheSet(key, EMPTY_REVERSE, 'null');
          return EMPTY_REVERSE;
        }
        const computedMetres = crowKm(point, building) * 1000;
        const reportedMetres = typeof postalPayload.distance === 'number' && Number.isFinite(postalPayload.distance) && postalPayload.distance >= 0
          ? postalPayload.distance : null;
        if (computedMetres > POSTCODE_MAX_METRES || (reportedMetres !== null && reportedMetres > POSTCODE_MAX_METRES)) {
          cacheSet(key, EMPTY_REVERSE, 'null');
          return EMPTY_REVERSE;
        }
        const metres = Math.round(reportedMetres ?? computedMetres);

        // Best-effort landmark text from /reverse-geocode/place; failure keeps the valid postcode with empty landmark.
        let landmark = '';
        try {
          const placePayload = await fetchJson(
            `/reverse-geocode/place?${new URLSearchParams({ latitude: latKey, longitude: lngKey })}`,
            timeoutMs,
          ) as { data?: unknown };
          if (placePayload.data && typeof placePayload.data === 'object' && !Array.isArray(placePayload.data)) {
            const placeData = placePayload.data as Record<string, unknown>;
            const rawPlace = lang === 'en' ? placeData.en : placeData.ar;
            landmark = cleanPostcodeLandmark(rawPlace, {
              townAr: typeof row.localityAr === 'string' ? row.localityAr : undefined,
              townEn: typeof row.locality === 'string' ? row.locality : undefined,
              governorateAr: typeof row.governorateAr === 'string' ? row.governorateAr : undefined,
              governorateEn: typeof row.governorate === 'string' ? row.governorate : undefined,
            });
          }
        } catch {
          landmark = '';
        }

        const result: PostcodeReverseResult = { postcode, landmark, metres };
        cacheSet(key, result, 'hit');
        return result;
      } catch {
        cacheSet(key, EMPTY_REVERSE, 'error');
        return EMPTY_REVERSE;
      }
    });
  };

  const lookup = async (rawCode: string, lang: 'ar' | 'en'): Promise<PostcodeLookupResult | null> => {
    const code = parsePostcode(rawCode);
    const digits = postcodeDigits(code);
    if (!code || !digits) return null;
    if (!isEnabled()) throw Object.assign(new Error('postcode_unavailable'), { status: 503 });

    const key = `code:${code}:${lang}`;
    const cached = cacheGet<PostcodeLookupResult | null>(key);
    if (cached) {
      if (cached.kind === 'error') throw Object.assign(new Error('postcode_unavailable'), { status: 503 });
      return cached.value;
    }

    return singleFlight(key, async () => {
      const again = cacheGet<PostcodeLookupResult | null>(key);
      if (again) {
        if (again.kind === 'error') throw Object.assign(new Error('postcode_unavailable'), { status: 503 });
        return again.value;
      }
      try {
        const payload = await fetchJson(`/search?${new URLSearchParams({ key: digits })}`, timeoutMs) as { data?: unknown };
        const rows = Array.isArray(payload.data) ? payload.data : null;
        if (!rows) {
          cacheSet(key, null, 'error');
          throw Object.assign(new Error('postcode_unavailable'), { status: 503 });
        }
        // Upstream /search is fuzzy for unknown codes: accept only an exact 7-digit postal match inside the served West Bank area.
        for (const item of rows) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const row = item as Record<string, unknown>;
          const postal = typeof row.postal === 'string' ? row.postal.trim() : '';
          if (postal !== digits) continue;
          const point = parseLocationPair(row.location);
          if (!point) continue;
          const served = servedCity(point);
          if (!served) continue;
          const upstreamTown = lang === 'en'
            ? (typeof row.locality === 'string' && row.locality.trim() ? row.locality.trim() : '')
            : (typeof row.localityAr === 'string' && row.localityAr.trim() ? row.localityAr.trim() : '');
          const town = (upstreamTown || city(served)[lang]).slice(0, 80);
          const hit: PostcodeLookupResult = { postcode: code, latitude: point.latitude, longitude: point.longitude, town };
          cacheSet(key, hit, 'hit');
          return hit;
        }
        cacheSet(key, null, 'null');
        return null;
      } catch (error) {
        if (error && typeof error === 'object' && 'status' in error && error.status === 503) throw error;
        cacheSet(key, null, 'error');
        throw Object.assign(new Error('postcode_unavailable'), { status: 503 });
      }
    });
  };

  const smartAutocomplete = async (query: string, lang: 'ar' | 'en'): Promise<SmartAutocompleteHit[] | null> => {
    if (!isEnabled()) return null;
    const trimmed = query.trim();
    if (trimmed.length < 2 || trimmed.length > 100) return [];
    const key = `auto:${lang}:${trimmed.toLowerCase()}`;
    const cached = cacheGet<SmartAutocompleteHit[] | null>(key);
    if (cached) return cached.kind === 'error' ? null : cached.value;

    return singleFlight(key, async () => {
      const again = cacheGet<SmartAutocompleteHit[] | null>(key);
      if (again) return again.kind === 'error' ? null : again.value;
      try {
        const payload = await fetchJson(
          `/smart-autocomplete?${new URLSearchParams({ q: trimmed })}`,
          autocompleteTimeoutMs,
        ) as { data?: unknown };
        const rows = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : null;
        if (!rows) {
          cacheSet(key, null, 'error');
          return null;
        }
        const hits: SmartAutocompleteHit[] = [];
        for (const item of rows) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const row = item as Record<string, unknown>;
          if (row.type === 'postal' || row.latitude == null || row.longitude == null) continue;
          const latitude = Number(row.latitude), longitude = Number(row.longitude);
          if (!inRange(latitude, 90) || !inRange(longitude, 180)) continue;
          const point = { latitude, longitude };
          if (!inWestBankBox(point)) continue;
          const served = servedCity(point);
          if (!served) continue;
          const nameAr = typeof row.nameAr === 'string' ? row.nameAr.trim() : '';
          const nameEn = typeof row.nameEn === 'string' ? row.nameEn.trim() : '';
          const name = (lang === 'en' ? (nameEn || nameAr) : (nameAr || nameEn)).slice(0, 120);
          if (!name) continue;
          const locAr = typeof row.localityAr === 'string' ? row.localityAr.trim() : '';
          const locEn = typeof row.locality === 'string' ? row.locality.trim() : '';
          const loc = (lang === 'en' ? (locEn || locAr) : (locAr || locEn)).slice(0, 60);
          const town = city(served)[lang];
          const detailParts = [loc, town].filter((v, idx, arr) => !!v && v !== name && arr.indexOf(v) === idx);
          const detail = detailParts.join(lang === 'ar' ? '، ' : ', ').slice(0, 160);
          hits.push({
            name,
            detail,
            latitude: Math.round(latitude * 1e6) / 1e6,
            longitude: Math.round(longitude * 1e6) / 1e6,
          });
        }
        cacheSet(key, hits, hits.length ? 'hit' : 'null');
        return hits;
      } catch {
        cacheSet(key, null, 'error');
        return null;
      }
    });
  };

  return { reverse, lookup, smartAutocomplete };
}

export function registerPostcodeRoutes(
  route: Register,
  guards: PostcodeGuards,
  service: PostcodeService = createPostcodeService(),
): void {
  route('GET', '/api/places/postcode', async ({ user, query }) => {
    const rawAt = (query.get('at') ?? '').trim();
    const parts = rawAt.split(',');
    if (parts.length !== 2) return guards.fail(400, 'invalid_input');
    const latitude = Number(parts[0]), longitude = Number(parts[1]);
    if (!parts[0]!.trim() || !parts[1]!.trim() || !inRange(latitude, 90) || !inRange(longitude, 180)) {
      return guards.fail(400, 'invalid_input');
    }
    const lang = query.get('lang') === 'en' ? 'en' : 'ar';
    await guards.limit(guards.limitKey(user.id), 120, 10 * 60_000);
    return service.reverse({ latitude, longitude }, lang);
  });

  route('GET', '/api/places/by-postcode', async ({ user, query }) => {
    const code = parsePostcode(query.get('code'));
    if (!code) return guards.fail(400, 'invalid_input');
    const lang = query.get('lang') === 'en' ? 'en' : 'ar';
    await guards.limit(guards.limitKey(user.id), 60, 10 * 60_000);
    try {
      const hit = await service.lookup(code, lang);
      if (!hit) return guards.fail(404, 'not_found');
      return hit;
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 503) {
        return guards.fail(503, 'postcode_unavailable');
      }
      throw error;
    }
  });
}
