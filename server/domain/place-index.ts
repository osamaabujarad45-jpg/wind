// Instant place suggestions and "what is under this pin", answered from memory out of an OpenStreetMap extract
// (server/data/places-ps.json.gz, built by scripts/build-places-index.mjs). No upstream call, so the app can search per
// keystroke, which public Nominatim forbids. /api/places/search (Nominatim) remains the wider, slower fallback.
// ponytail: a linear scan of about 27k rows per keystroke takes a few ms; add a token index if the corpus grows tenfold.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { city, crowKm, nearestCity, servedCity, withinCityRange, type Point } from '../../src/model.ts';
import { approvedPlaceSuggestions, contributionDetail } from './place-contributions.ts';
import { publicWebsite } from './public-url.ts';

type Register = (method: string, path: string, handler: (ctx: { user: { id: number }; query: URLSearchParams }) => Promise<unknown>) => unknown;
type Guards = {
  fail: (status: number, code: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
  all?: (sql: string, ...params: any[]) => Promise<Record<string, any>[]>;
};
export type PlaceKind = 'town' | 'area' | 'health' | 'education' | 'worship' | 'food' | 'bank' | 'fuel' | 'transit' | 'shop' | 'junction' | 'poi' | 'street';
export type SuggestHit = { name: string; detail: string; latitude: number; longitude: number; kind: PlaceKind; phone?: string; website?: string; hours?: string; category?: string };
export type PinLabel = { name: string; detail: string; phone?: string; website?: string; hours?: string; category?: string };
type Lang = 'ar' | 'en';
// A place, or a street at the sample closest to the query's `near`.
type Row = { ar: string; en: string; latitude: number; longitude: number; kind: PlaceKind; rank: number; phone: string; website: string; hours: string; category: string; tokens: string[]; folded: string; keys: string[]; squashed: string[]; samples?: number[] };
type PlaceTuple = [string, string, number, number, PlaceKind, number, string?, string?, string?, string?];

const DIACRITICS = /[ً-ٰٟـ​-‏‪-‮⁦-⁩]/g;
/** Arabic keyboards vary hamza, alef and ta-marbuta; digits may be Arabic-Indic. */
export const foldPlace = (text: string) => text.toLowerCase().replace(DIACRITICS, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
// "ال" is optional when people type: مستشفى finds المستشفى and the reverse.
const stripAl = (token: string) => token.startsWith('ال') && token.length > 3 ? token.slice(2) : token;
// OSM often glues the Latin article on ("Albireh", "Elbireh"): index the bare word too, so "bireh" finds the city.
// Five letters at least after the article, so "alpha", "almond" and "aleppo" do not grow fake words ("pha", "mond").
const stripLatinAl = (token: string) => /^(al|el)[a-z]{5,}$/.test(token) ? token.slice(2) : token;
const tokensOf = (text: string) => foldPlace(text).split(' ').filter(Boolean).flatMap(token => {
  const bare = stripLatinAl(stripAl(token));
  return bare === token ? [token] : [token, bare];
});
const ARTICLES = new Set(['al', 'el', 'ال']);
/** One spelling for a whole name: "al bireh", "Al-Bireh", "Albireh" and "bireh" are the same place name. */
const nameKey = (name: string) => stripLatinAl(stripAl(name.replace(/ /g, '')));

const BUCKET = 0.01; // about a kilometre
const bucketKey = (lat: number, lng: number) => `${Math.floor(lat / BUCKET)}:${Math.floor(lng / BUCKET)}`;
type StreetSample = Point & { row: Row };
type Index = { rows: Row[]; pois: Map<string, Row[]>; areas: Map<string, Row[]>; streets: Map<string, StreetSample[]> };
let loaded: Index | null = null;
function index(): Index {
  if (loaded) return loaded;
  const raw = JSON.parse(gunzipSync(readFileSync(new URL('../data/places-ps.json.gz', import.meta.url))).toString('utf8')) as
    { places: PlaceTuple[]; streets: [string, string][]; points: number[] };
  const pois = new Map<string, Row[]>(), areas = new Map<string, Row[]>(), streets = new Map<string, StreetSample[]>();
  const put = <T,>(map: Map<string, T[]>, key: string, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  const describe = (ar: string, en: string) => {
    const names = [foldPlace(ar), foldPlace(en)].filter(Boolean);
    // Computed once here, not per keystroke: the scorer compares whole names without spaces, with and without the article.
    return { tokens: [...new Set([...tokensOf(ar), ...tokensOf(en)])], folded: `${foldPlace(ar)} | ${foldPlace(en)}`,
      keys: names.map(nameKey), squashed: names.map(name => name.replace(/ /g, '')) };
  };
  const rows: Row[] = raw.places.map(([ar, en, latitude, longitude, kind, rank, phone = '', website = '', hours = '', category = '']) => {
    // OpenStreetMap websites meet the rule a customer's suggestion meets (public-url.ts): an e-mail, a user name or an IP address
    // before the path, or anything else that is not a plain public address, is not offered. Parsing also rejects broken links;
    // a valid link is never discarded just because the old 90-character build happened to end there.
    const row: Row = { ar, en, latitude, longitude, kind, rank, phone, website: publicWebsite(website), hours, category, ...describe(ar, en) };
    put(kind === 'town' || kind === 'area' ? areas : pois, bucketKey(latitude, longitude), row);
    return row;
  });
  const streetRows: Row[] = raw.streets.map(([ar, en]) => ({ ar, en, latitude: 0, longitude: 0, kind: 'street', rank: 3, phone: '', website: '', hours: '', category: '', samples: [], ...describe(ar, en) }));
  for (let i = 0; i < raw.points.length; i += 3) {
    const row = streetRows[raw.points[i]!]!, latitude = raw.points[i + 1]!, longitude = raw.points[i + 2]!;
    row.samples!.push(latitude, longitude);
    put(streets, bucketKey(latitude, longitude), { row, latitude, longitude });
  }
  for (const row of streetRows) if (row.samples!.length) rows.push(row);
  return loaded = { rows, pois, areas, streets };
}

const nearby = <T extends Point>(map: Map<string, T[]>, point: Point, reach: number) => {
  const out: T[] = [], lat = Math.floor(point.latitude / BUCKET), lng = Math.floor(point.longitude / BUCKET);
  for (let a = lat - reach; a <= lat + reach; a++) for (let b = lng - reach; b <= lng + reach; b++) out.push(...(map.get(`${a}:${b}`) ?? []));
  return out;
};
const closest = <T extends Point>(list: T[], point: Point) => list.reduce<{ item: T; km: number } | null>((best, item) => {
  const km = crowKm(point, item);
  return !best || km < best.km ? { item, km } : best;
}, null);
const label = (row: Pick<Row, 'ar' | 'en'>, lang: Lang) => (lang === 'ar' ? row.ar || row.en : row.en || row.ar);

/** The neighbourhood or village around a point and the served town, for the second line of a result. */
function areaLine(point: Point, lang: Lang, except: string) {
  const served = servedCity(point);
  const area = served ? closest(nearby(index().areas, point, 3).filter(row => servedCity(row) === served), point) : null;
  const town = served ? city(served)[lang] : '';
  const parts = [area && area.km < 3 ? label(area.item, lang) : '', town].filter(part => part && part !== except);
  return [...new Set(parts)].join(lang === 'ar' ? '، ' : ', ');
}

const streetPoint = (row: Row, near: Point | null): Point => {
  const samples = row.samples!;
  let best = 0, bestKm = Infinity;
  if (near) for (let i = 0; i < samples.length; i += 2) {
    const km = crowKm(near, { latitude: samples[i]!, longitude: samples[i + 1]! });
    if (km < bestKm) { bestKm = km; best = i; }
  } else best = samples.length >> 2 << 1;
  return { latitude: samples[best]!, longitude: samples[best + 1]! };
};

export function suggestPlaces(query: string, lang: Lang, near: Point | null, limit = 8): SuggestHit[] {
  const whole = foldPlace(query), terms = whole.split(' ').filter(Boolean).map(stripAl), wholeKey = nameKey(whole), typed = whole.replace(/ /g, '');
  if (!terms.length) return [];
  // A lone article is optional ("el bireh" finds "Albireh"), unless it is all that was typed.
  const words = terms.filter(term => !ARTICLES.has(term)), required = words.length ? words : terms;
  const scored: { row: Row; point: Point; score: number }[] = [];
  for (const row of index().rows) {
    let exactWord = 0, ok = true;
    for (const term of required) {
      let hit = false;
      // An article on its own ("al", "el", "ال") is not a word that tells places apart: it never earns the exact-word bonus.
      for (const token of row.tokens) if (token.startsWith(term)) { hit = true; if (token === term && !ARTICLES.has(term)) exactWord++; break; }
      if (!hit) { ok = false; break; }
    }
    if (!ok) continue;
    const point = row.samples ? streetPoint(row, near) : row;
    const km = near ? crowKm(near, point) : 0;
    // Closeness decides most ties: the Manara you mean is the one in your town. A town itself may be far away.
    const distance = row.kind === 'town' ? Math.min(km, 40) * 0.2 : Math.min(km, 60) * 0.8;
    // Whole name: the same place name in any spelling (60). Name so far: what was typed, as typed, starts the name with or
    // without its article (30), so "alb" and "البي" keep the city while the word is still being typed.
    const prefix = row.squashed.some(name => name.startsWith(typed)) || row.keys.some(key => key.startsWith(typed));
    const score = (row.keys.includes(wholeKey) ? 60 : prefix ? 30 : 0) + exactWord * 6 - row.rank * 5 - distance;
    scored.push({ row, point, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>(), hits: SuggestHit[] = [];
  for (const { row, point } of scored) {
    if (!servedCity(point)) continue;
    // A town mapped twice (a node and an outline) is one result; two shops of one chain in two places are two.
    const name = label(row, lang), key = row.kind === 'town' ? `town:${name}` : `${name}:${point.latitude.toFixed(2)}:${point.longitude.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ name, detail: areaLine(point, lang, name), latitude: point.latitude, longitude: point.longitude, kind: row.kind,
      ...(row.phone ? { phone: row.phone } : {}), ...(row.website ? { website: row.website } : {}),
      ...(row.hours ? { hours: row.hours } : {}), ...(row.category ? { category: row.category } : {}) });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** What to call a pin: the place under it, else the street, else the neighbourhood, always ending in the served town. */
export function pinLabel(point: Point, lang: Lang): PinLabel {
  const served = servedCity(point);
  if (!served) return { name: '', detail: '' };
  const data = index();
  // Overlapping town bounds do not make a neighbouring town's POI, street or contacts the label for this pin.
  const poi = closest(nearby(data.pois, point, 1).filter(row => servedCity(row) === served), point);
  const street = closest(nearby(data.streets, point, 1).filter(row => servedCity(row) === served), point);
  const area = closest(nearby(data.areas, point, 3).filter(row => servedCity(row) === served), point);
  const selected = poi && poi.km < 0.04 ? poi.item
    : street && street.km < 0.12 ? street.item.row
    : poi && poi.km < 0.1 ? poi.item
    : area && area.km < 2.5 ? area.item : null;
  const name = selected ? label(selected, lang) : city(served)[lang];
  return { name, detail: areaLine(point, lang, name),
    ...(selected?.phone ? { phone: selected.phone } : {}), ...(selected?.website ? { website: selected.website } : {}),
    ...(selected?.hours ? { hours: selected.hours } : {}), ...(selected?.category ? { category: selected.category } : {}) };
}

/** A street name from the router, in the app's language when OSM has both: the driver's banner speaks one language. */
let streetNames: Map<string, Row> | null = null;
export function streetName(name: string, lang: Lang) {
  streetNames ??= new Map(index().rows.filter(row => row.kind === 'street').flatMap(row => [[row.ar, row], [row.en, row]] as [string, Row][]).filter(([key]) => key));
  const row = streetNames.get(name);
  return row ? label(row, lang) : name;
}

/** The neighbourhood or village around a point, and nothing more exact: what a driver may know before taking a job. */
export function areaName(point: Point, lang: Lang) {
  const area = closest(nearby(index().areas, point, 3), point);
  const town = nearestCity(point);
  return area && area.km < 2.5 ? label(area.item, lang) : withinCityRange(town, point) ? city(town)[lang] : '';
}

/** Small, local-only discovery list for the home map. It never calls a geocoder and never changes a booking pin. */
export function nearbyPlaces(point: Point, lang: Lang, limit = 6): SuggestHit[] {
  const served = servedCity(point);
  if (!served) return [];
  const candidates = nearby(index().pois, point, 3)
    .filter(row => servedCity(row) === served)
    .map(row => ({ row, km: crowKm(point, row) }))
    .filter(item => item.km <= 3)
    .sort((a, b) => a.km - b.km || a.row.rank - b.row.rank);
  const seen = new Set<string>(), categories = new Set<string>(), hits: SuggestHit[] = [];
  for (const { row } of candidates) {
    const name = label(row, lang), key = `${foldPlace(name)}:${row.latitude.toFixed(3)}:${row.longitude.toFixed(3)}`;
    if (!name || seen.has(key)) continue;
    // Keep the first few rows useful by avoiding a wall of identical shop or fuel results.
    if (row.category && categories.has(row.category) && categories.size < 3) continue;
    seen.add(key);
    if (row.category) categories.add(row.category);
    hits.push({ name, detail: areaLine(row, lang, name), latitude: row.latitude, longitude: row.longitude, kind: row.kind,
      ...(row.phone ? { phone: row.phone } : {}), ...(row.website ? { website: row.website } : {}),
      ...(row.hours ? { hours: row.hours } : {}), ...(row.category ? { category: row.category } : {}) });
    if (hits.length >= limit) break;
  }
  return hits;
}

export function registerPlaceIndexRoutes(route: Register, guards: Guards): void {
  const point = (text: string | null) => {
    const [latitude, longitude] = (text ?? '').split(',').map(Number);
    return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude!) <= 90 && Math.abs(longitude!) <= 180
      ? { latitude: latitude!, longitude: longitude! } : null;
  };
  const language = (query: URLSearchParams): Lang => query.get('lang') === 'en' ? 'en' : 'ar';
  route('GET', '/api/places/suggest', async ({ user, query }) => {
    const q = (query.get('q') ?? '').trim();
    if (!q || q.length > 100) return guards.fail(400, 'invalid_input');
    if (foldPlace(q).length < 2) return { hits: [] }; // one letter matches nearly everything and helps nobody
    await guards.limit(`${guards.limitKey(user.id)}:suggest`, 600, 10 * 60_000);
    const near = point(query.get('near'));
    // Collect enough canonical candidates to merge the approved runtime overlay before the public eight-result cap.
    const hits = suggestPlaces(q, language(query), near, 64);
    if (guards.all) {
      const added = (await approvedPlaceSuggestions({ all: guards.all })).filter(row => {
        if (!servedCity({ latitude: row.latitude, longitude: row.longitude })) return false;
        const text = foldPlace(`${row.nameAr} ${row.nameEn}`);
        return text.includes(foldPlace(q));
      }).map(row => ({ ...contributionDetail(row, language(query)), kind: 'poi' as const }));
      // The same place already mapped in OSM (same name, a few hundred metres) is not shown twice; a namesake in another town is.
      const seen = hits.map(hit => ({ name: foldPlace(hit.name), point: hit }));
      const fresh: typeof added = [];
      for (const hit of added.sort((a, b) => near ? crowKm(near, a) - crowKm(near, b) : a.name.localeCompare(b.name))) {
        const name = foldPlace(hit.name);
        if (!seen.some(item => item.name === name && crowKm(item.point, hit) < 0.3)) { seen.push({ name, point: hit }); fresh.push(hit); }
      }
      // Up to three approved places always make the eight shown, after the five best canonical matches.
      return { hits: [...hits.slice(0, 5), ...fresh.slice(0, 3), ...hits.slice(5)].slice(0, 8) };
    }
    return { hits: hits.slice(0, 8) };
  });
  route('GET', '/api/places/nearby', async ({ user, query }) => {
    const at = point(query.get('near')) ?? guards.fail(400, 'invalid_location');
    await guards.limit(`${guards.limitKey(user.id)}:nearby`, 120, 10 * 60_000);
    const lang = language(query), hits = nearbyPlaces(at, lang), served = servedCity(at);
    if (!served || !guards.all) return { hits };
    const approved = (await approvedPlaceSuggestions({ all: guards.all }, served))
      .filter(row => crowKm(at, row) <= 3)
      .sort((a, b) => crowKm(at, a) - crowKm(at, b))
      .map(row => ({ ...contributionDetail(row, lang), kind: 'poi' as const }));
    const fresh: typeof approved = [];
    for (const hit of approved) {
      if (!hits.some(item => foldPlace(item.name) === foldPlace(hit.name) && crowKm(item, hit) < 0.3)
        && !fresh.some(item => foldPlace(item.name) === foldPlace(hit.name) && crowKm(item, hit) < 0.3)) fresh.push(hit);
    }
    // Two approved places always have a chance to appear; canonical OSM rows still lead and duplicates never take a slot.
    return { hits: [...hits.slice(0, 4), ...fresh.slice(0, 2), ...hits.slice(4)].slice(0, 6) };
  });
  route('GET', '/api/places/reverse', async ({ user, query }) => {
    const at = point(query.get('at')) ?? guards.fail(400, 'invalid_location');
    await guards.limit(`${guards.limitKey(user.id)}:reverse`, 300, 10 * 60_000);
    const base = pinLabel(at, language(query));
    if (guards.all) {
      // Only a place the pin is practically on (40 m) names it, and then without the OSM neighbour's category or contacts;
      // the booked point stays where the pin is, never moved to the suggestion's coordinates.
      const nearest = (await approvedPlaceSuggestions({ all: guards.all })).filter(row => servedCity(row) === servedCity(at)).map(row => ({ row, km: crowKm(at, row) }))
        .filter(item => item.km < 0.04).sort((a, b) => a.km - b.km)[0];
      // A mapped OSM place nearer to the pin keeps its name: the suggestion wins only when it is at least as close.
      const osm = closest(nearby(index().pois, at, 1).filter(row => servedCity(row) === servedCity(at)), at);
      if (nearest && (!osm || nearest.km <= osm.km)) {
        const { category: _category, phone: _phone, website: _website, hours: _hours, ...plain } = base;
        return { ...plain, ...contributionDetail(nearest.row, language(query)), latitude: at.latitude, longitude: at.longitude };
      }
    }
    return { ...base, latitude: at.latitude, longitude: at.longitude };
  });
}
