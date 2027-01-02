// Map search: real places from OpenStreetMap (the data the map draws) through Nominatim. Measured 31 Oct 2026 on 19
// West Bank places in Arabic and English: OSM 18 within 1.5 km, Azure Maps 8, Amazon Location 4. The app searches on an
// explicit tap, never per keystroke (OSMF usage policy). Palestine only (`countrycodes=ps`: same 18/19, and no Israeli
// towns that fall inside a served circle); answers are cached and the whole server sends at most one
// upstream request a second. Only places inside the served area come back, so every hit can become a pin; with `near`
// (the booking's pin or town) the closest come first, so the Manara roundabout in Ramallah beats the one in Hebron.
// ponytail: public Nominatim suits a small pilot; point GEOCODER_URL at a self-hosted Nominatim when traffic grows.
import { city, crowKm, foldPlace, servedCity, type Point } from '../../src/model.ts';
import { withdrawalMatches, type PlaceWithdrawal } from './place-withdrawals.ts';

type Register = (method: string, path: string, handler: (ctx: { user: { id: number }; query: URLSearchParams }) => Promise<unknown>) => unknown;
type Guards = {
  fail: (status: number, code: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
  withdrawals?: () => Promise<PlaceWithdrawal[]>;
};
export type PlaceHit = { name: string; detail: string; latitude: number; longitude: number };
type ProviderHit = PlaceHit & { placeKey?: string; altNames?: string[] };
type Row = { lat?: unknown; lon?: unknown; name?: unknown; display_name?: unknown; address?: Record<string, unknown>;
  osm_type?: unknown; osm_id?: unknown; namedetails?: Record<string, unknown> };

const DAY = 86_400_000;
const MERGE_DEDUPE_KM = 0.12; // drop smart-autocomplete duplicates within 120 m with the same folded name
const inRange = (v: number, max: number) => Number.isFinite(v) && v >= -max && v <= max;
// OSM names the same kind of square دوار, ميدان or ساحة (Ramallah's Manara is ميدان المنارة, Hebron's is دوار المنارة).
const SQUARE = /^(?:دوار|ميدان|ساحة)\s+/;

/** Merges secondary served-area hits (e.g. ministry smart-autocomplete) into Nominatim results, dropping folded-name duplicates within 120 m. */
export function mergeSearchHits<T extends PlaceHit>(base: T[], extra: T[]): T[] {
  const merged = [...base];
  for (const hit of extra) {
    if (!inRange(hit.latitude, 90) || !inRange(hit.longitude, 180) || !servedCity(hit)) continue;
    const folded = foldPlace(hit.name);
    if (!folded) continue;
    const duplicate = merged.some(existing => foldPlace(existing.name) === folded && crowKm(existing, hit) <= MERGE_DEDUPE_KM);
    if (!duplicate) merged.push(hit);
  }
  return merged;
}

// The detail line is up to two of street/neighbourhood/village, then always our served town. OSM's `city`/`county` are
// skipped: for Ramallah streets they name an Israeli settlement regional council and an Oslo area, not an address.
function providerIdentity(row: Row): Pick<ProviderHit, 'placeKey' | 'altNames'> {
  const osmId = String(row.osm_id ?? '');
  const osmType = row.osm_type === 'node' ? 'n' : row.osm_type === 'way' ? 'w' : '';
  const placeKey = osmType && /^\d+$/.test(osmId) ? `osm:${osmType}${osmId}` : undefined;
  const altNames = Object.values(row.namedetails ?? {}).filter((value): value is string => typeof value === 'string');
  return { placeKey, altNames };
}

function toHits(rows: Row[], lang: 'ar' | 'en'): ProviderHit[] {
  return rows.flatMap(r => {
    const latitude = Number(r?.lat), longitude = Number(r?.lon), served = servedCity({ latitude, longitude });
    const name = (typeof r?.name === 'string' && r.name.trim() ? r.name : typeof r?.display_name === 'string' ? r.display_name.split(',')[0] : '').trim().slice(0, 120);
    if (!name || !inRange(latitude, 90) || !inRange(longitude, 180) || !served) return [];
    const a = r.address ?? {};
    const area = [...new Set([a.road, a.neighbourhood ?? a.suburb ?? a.quarter, a.village ?? a.town ?? a.hamlet]
      .filter((v): v is string => typeof v === 'string' && !!v.trim() && v !== name).map(v => v.trim().slice(0, 60)))].slice(0, 2); // room for the town
    const town = city(served)[lang];
    return [{ name, detail: [...area, ...(area.includes(town) || town === name ? [] : [town])].join(lang === 'ar' ? '، ' : ', ').slice(0, 160),
      latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6, ...providerIdentity(r) }];
  });
}

function visibleHits(hits: ProviderHit[], withdrawals: PlaceWithdrawal[], near: Point | null): PlaceHit[] {
  const records = withdrawals.filter(withdrawal => withdrawal.scope === 'record');
  const visible = hits.filter(hit => !records.some(withdrawal => withdrawalMatches(withdrawal, hit)));
  if (near) visible.sort((a, b) => crowKm(near, a) - crowKm(near, b));
  return visible.slice(0, 8).map(({ name, detail, latitude, longitude }) => ({ name, detail, latitude, longitude }));
}

export function registerPlaceSearchRoutes(
  route: Register,
  guards: Guards,
  geocoderUrl = 'https://nominatim.openstreetmap.org',
  smartAutocomplete?: (q: string, lang: 'ar' | 'en') => Promise<PlaceHit[] | null>,
): void {
  const base = geocoderUrl.trim().replace(/\/+$/, '');
  const cache = new Map<string, { at: number; hits: ProviderHit[] }>(); // insertion order = age
  const inFlight = new Map<string, Promise<{ hits: ProviderHit[]; complete: boolean }>>(); // identical concurrent searches share one lookup
  let next = 0;
  const queueTooLong = () => Math.max(Date.now(), next) - Date.now() > 5000; // upstream is the bottleneck: say so now

  const lookup = async (q: string, lang: 'ar' | 'en'): Promise<ProviderHit[]> => {
    if (queueTooLong()) return guards.fail(503, 'search_unavailable');
    const now = Date.now(), at = Math.max(now, next);
    next = at + 1100;
    if (at > now) await new Promise(r => setTimeout(r, at - now));
    try {
      const res = await fetch(`${base}/search?${new URLSearchParams({ q, format: 'jsonv2', limit: '20', 'accept-language': lang,
        countrycodes: 'ps', viewbox: '34.2,32.6,35.6,31.2', bounded: '1', addressdetails: '1', namedetails: '1' })}`, { redirect: 'error', headers: { 'User-Agent': 'Wind/1.0 (delivery app; small pilot)' }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`geocoder ${res.status}`);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('geocoder reply is not a list'); // an error body must never be cached as "no places"
      return toHits(rows, lang);
    } catch { return guards.fail(503, 'search_unavailable'); }
  };

  // A square query also asks once for the bare name and keeps only the squares carrying it. Smart-autocomplete runs
  // in parallel on a best-effort basis and never fails the search. Incomplete replies are returned without caching.
  const search = async (q: string, lang: 'ar' | 'en') => {
    const autoPromise = smartAutocomplete ? smartAutocomplete(q, lang).catch(() => null) : Promise.resolve<PlaceHit[] | null>([]);
    const hits = await lookup(q, lang);
    const bare = SQUARE.test(q) ? q.replace(SQUARE, '') : '';
    let more: ProviderHit[] | null = [];
    if (bare.replace(/^ال/, '').length >= 3) { // "ساحة ال" must not fetch every square
      const seen = new Set(hits.map(h => `${h.latitude},${h.longitude}`));
      more = await lookup(bare, lang).catch(() => null);
      for (const h of more ?? [])
        if (SQUARE.test(h.name) && h.name.includes(bare) && !seen.has(`${h.latitude},${h.longitude}`)) hits.push(h);
    }
    const extra = await autoPromise;
    const merged = extra && extra.length ? mergeSearchHits(hits, extra) : hits;
    return { hits: merged, complete: more !== null && extra !== null };
  };

  route('GET', '/api/places/search', async ({ user, query }) => {
    const q = (query.get('q') ?? '').trim();
    if (q.length < 2 || q.length > 100) return guards.fail(400, 'invalid_input');
    const lang = query.get('lang') === 'en' ? 'en' : 'ar';
    const [lat, lng] = (query.get('near') ?? '').split(',').map(Number);
    const near: Point | null = inRange(lat, 90) && inRange(lng, 180) ? { latitude: lat, longitude: lng } : null;
    const publish = async (hits: ProviderHit[]) => ({
      hits: visibleHits(hits, await guards.withdrawals?.() ?? [], near),
    });
    const key = `${lang}:${q.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < DAY) return publish(cached.hits);
    if (queueTooLong()) return guards.fail(503, 'search_unavailable'); // before charging the user's allowance
    await guards.limit(guards.limitKey(user.id), 60, 10 * 60_000);
    const answered = cache.get(key); // another request may have filled it while the allowance was checked
    if (answered && Date.now() - answered.at < DAY) return publish(answered.hits);
    let pending = inFlight.get(key);
    if (!pending) {
      pending = search(q, lang).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const { hits, complete } = await pending;
    if (complete) {
      cache.delete(key);
      cache.set(key, { at: Date.now(), hits });
      if (cache.size > 2000) cache.delete(cache.keys().next().value!);
    }
    return publish(hits);
  });
}
