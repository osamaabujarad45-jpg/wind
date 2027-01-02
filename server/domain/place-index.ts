// Instant place suggestions and "what is under this pin", answered from memory out of an OpenStreetMap extract
// (server/data/places-ps.json.gz, built by scripts/build-places-index.mjs) merged with the curated West Bank gazetteer
// overlay (server/data/places-wb-curated.json). No upstream call, so the app can search per keystroke, which public
// Nominatim forbids. /api/places/search (Nominatim) remains the wider, slower fallback.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { latLngQuery } from './google-routing.ts';
import { city, crowKm, foldPlace, nearestCity, servedCity, serviceCities, withinCityRange, type CityId, type Point } from '../../src/model.ts';
import { approvedPlaceSuggestions, contributionDetail } from './place-contributions.ts';
import { applyPlaceWithdrawals, placeWithdrawalKey, withdrawalMatches, type PlaceWithdrawal } from './place-withdrawals.ts';
import { publicWebsite } from './public-url.ts';

// The app dedupes wider search results with the same rule (src/trip-search.tsx), so it lives in src/model.ts.
export { foldPlace };

type Register = (method: string, path: string, handler: (ctx: { user: { id: number }; query: URLSearchParams }) => Promise<unknown>) => unknown;
type Guards = {
  fail: (status: number, code: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
  all?: (sql: string, ...params: any[]) => Promise<Record<string, any>[]>;
  withdrawals?: () => Promise<PlaceWithdrawal[]>;
};
export type PlaceKind = 'town' | 'area' | 'health' | 'education' | 'worship' | 'food' | 'bank' | 'fuel' | 'transit' | 'shop' | 'junction' | 'poi' | 'street';
export type PlaceSource = 'osm' | 'curated' | 'wind_verified';
export type PlaceContactStatus = 'source_only' | 'verified_public';
export type SuggestHit = {
  name: string; detail: string; latitude: number; longitude: number; kind: PlaceKind;
  phone?: string; website?: string; hours?: string; category?: string;
  placeKey?: string; source?: PlaceSource; contactStatus?: PlaceContactStatus; dataBuilt?: string;
};
export type PinLabel = {
  name: string; detail: string;
  phone?: string; website?: string; hours?: string; category?: string;
  placeKey?: string; source?: PlaceSource; contactStatus?: PlaceContactStatus; dataBuilt?: string;
};
type Lang = 'ar' | 'en';
// A place, or a street at the sample closest to the query's `near`.
// Literal tokens occupy indices [0, literalCount) of `tokens`; expanded transliteration/synonym/compound tokens follow.
type Row = {
  ar: string; en: string; aliases: string[]; latitude: number; longitude: number; kind: PlaceKind; rank: number;
  phone: string; website: string; hours: string; category: string; served: CityId;
  osmId?: string; source: 'osm' | 'curated'; dataBuilt?: string;
  tokens: string[]; literalCount: number; areaTokens: string[];
  keys: string[]; latinKeys: string[]; squashed: string[]; latinSquashed: string[];
  samples?: number[];
  governorate?: Governorate;
};
type PlaceTuple = [string, string, number, number, PlaceKind, number, string?, string?, string?, string?, string?, string?];
type CuratedPlace = { ar: string; en: string; aliases?: string[]; lat: number; lng: number; kind: PlaceKind; rank: number; category?: string; phone?: string; website?: string; hours?: string };

// "ال" is optional when people type: مستشفى finds المستشفى and the reverse.
const stripAl = (token: string) => token.length > 3 && token.startsWith('ال') ? token.slice(2) : token;
// OSM often glues the Latin article on ("Albireh", "Elbireh"): index the bare word too, so "bireh" finds the city.
// Five letters at least after the article, so "alpha", "almond" and "aleppo" do not grow fake words ("pha", "mond").
const ASCII_ALPHA = /^[a-z]+$/;
const stripLatinAl = (token: string) => token.length >= 7 && (token.startsWith('al') || token.startsWith('el')) && ASCII_ALPHA.test(token) ? token.slice(2) : token;
// Definite article in Arabic (`al`/`el`/`ال`) plus sun-letter assimilated Latin articles (`ar`/`as`/`ash`/`at`/`ad`/`adh`/`an`/`az`),
// which are only treated as articles when the immediately following word begins with that sun letter (so "as is" or "at clinic" stay intact).
const ARTICLES = new Set(['al', 'el', 'ال']);
const SUN_ARTICLES: Record<string, string> = {
  ar: 'r', as: 's', ash: 'sh', at: 't', ath: 'th', ad: 'd', adh: 'dh', an: 'n', az: 'z',
};
const isAssimilatedArticle = (term: string, next: string | undefined): boolean => {
  const sun = SUN_ARTICLES[term];
  return !!sun && !!next && next.length >= 2 && next.startsWith(sun);
};
const stripOptionalArticles = (terms: readonly string[]): string[] => {
  const kept = terms.filter((term, idx) => !ARTICLES.has(term) && !isAssimilatedArticle(term, terms[idx + 1]));
  return kept.length ? kept : [...terms];
};
const ROUNDABOUT_SYNS = ['دوار', 'ميدان', 'ساحه'] as const;
const ROUNDABOUT_SET = new Set<string>(ROUNDABOUT_SYNS);
const HOSPITAL_SYNS = ['مستشفي', 'مشفي'] as const;
const HOSPITAL_SET = new Set<string>(HOSPITAL_SYNS);
// Short or irregular Palestinian Latin toponym prefixes/spellings that vary across GeoNames, OCHA, and OSM.
const LATIN_TOPONYM_CANON: Record<string, string> = {
  khirbat: 'khirbat', khirbet: 'khirbat', khirbit: 'khirbat', kh: 'khirbat',
  kafr: 'kafr', kufr: 'kafr', kfar: 'kafr', kfr: 'kafr',
  bayt: 'beit', beit: 'beit', bet: 'beit',
  dayr: 'deir', deir: 'deir', der: 'deir',
  ayn: 'ein', ein: 'ein', ain: 'ein',
  umm: 'umm', um: 'umm',
  abu: 'abu', abo: 'abu',
  wadi: 'wadi', wad: 'wadi',
  tall: 'tal', tel: 'tal', tal: 'tal',
  janin: 'jenin', jenin: 'jenin',
  jabal: 'jabal', jebel: 'jabal',
};
const ASCII_WORD_4 = /^[a-z]{4,}$/;
const LATIN_FOLD_RE = /ou|oo|au|aw|ee|ie|ei|ai|ay|uw|eh|ah|e$|dh|th|ph|q|o|e|(?<=[a-z])y/g;
const LATIN_FOLD_MAP: Record<string, string> = {
  ou: 'u', oo: 'u', au: 'u', aw: 'u', ee: 'i', ie: 'i', ei: 'i', ai: 'i', ay: 'i', uw: 'w',
  eh: 'a', ah: 'a', dh: 'd', th: 't', ph: 'f', q: 'k', o: 'u', e: 'i', y: 'i',
};
const DOUBLE_ALPHA = /([a-z])\1+|shsh/g;
const EPENTHETIC_RM = /([a-z]{4,}r)[ia]m$/;
const CONSTRUCT_AT = /([a-z]{3,})[ai]t$/;

/** Levantine Latin transliteration equivalence: ou/oo/au/aw/o↔u, ee/ie/ei/ai/ay↔i, eh/ah/-e↔a, -at/-et/-it construct endings, q↔k, kh↔h/k, dh↔d/z, collapsed doubles. */
let latinFoldCache: Map<string, string[]> | null = null;
function foldLatinVariants(word: string): string[] {
  if (word.length < 2 || word.charCodeAt(0) > 122) return [];
  const canon = LATIN_TOPONYM_CANON[word];
  if (word.length < 4 || !ASCII_WORD_4.test(word)) return canon && canon !== word ? [canon] : [];
  const cached = latinFoldCache?.get(word);
  if (cached) return cached;
  const collapse = (s: string) => s.replace(DOUBLE_ALPHA, m => m === 'shsh' ? 'sh' : m[0]!);
  const foldWith = (w: string) => collapse(w.replace(LATIN_FOLD_RE, (m, off, str) =>
    m === 'e' && off === str.length - 1 ? 'a' : LATIN_FOLD_MAP[m]!));
  const base = foldWith(word);
  const hasKh = base.includes('kh');
  const hForm = hasKh ? collapse(base.replace(/kh/g, 'h')) : base;
  const out: string[] = [];
  const add = (v: string) => { if (v && v !== word && v.length >= 2 && !out.includes(v)) out.push(v); };
  if (canon) add(canon);
  add(hForm);
  if (hasKh) add(collapse(base.replace(/kh/g, 'k')));
  // Arabic ظ / ذ is transliterated as either `dh` or `z` across OSM and GeoNames (e.g. Deir Nidham ↔ Dayr Nizam, Dhahr ↔ Zahr).
  if (word.includes('dh')) add(foldWith(word.replace(/dh/g, 'z')));
  add(hForm.replace(EPENTHETIC_RM, '$1m'));
  const construct = hForm.replace(CONSTRUCT_AT, '$1it');
  if (construct !== hForm) add(construct);
  latinFoldCache?.set(word, out);
  return out;
}

/** One spelling for a whole name: "al bireh", "Al-Bireh", "Albireh", "Az Zawiyah" and "bireh" fold consistently. */
const nameKey = (name: string) => {
  const parts = name.split(' ').filter(Boolean);
  const withoutLeading = parts.length > 1 && (ARTICLES.has(parts[0]!) || isAssimilatedArticle(parts[0]!, parts[1]))
    ? parts.slice(1) : parts;
  return stripLatinAl(stripAl(withoutLeading.join('')));
};

/** Canonical folded name key plus Levantine transliteration variants for deterministic locality crosswalk matching. */
export function placeNameKeys(text: string): string[] {
  const folded = foldPlace(text);
  if (!folded) return [];
  const key = nameKey(folded);
  const out = [key];
  for (const v of foldLatinVariants(key)) if (!out.includes(v)) out.push(v);
  return out;
}

// Military/barrier checkpoints are managed by the Roads screen, never offered as destinations.
// Lawful civilian international crossing (Al-Karama / King Hussein Bridge) stays searchable.
const LAWFUL_CROSSING = /معبر\s+الكرام[ةه]|جسر\s+الملك\s+حسين|allenby\s+bridge|king\s+hussein\s+bridge|karama\s+crossing/i;
const CHECKPOINT_NOISE = /حاجز|ممغنط|معبر|\b(?:checkpoint|check\s*point|blocker|border[\s_-]?control|cross[\s_-]?border)\b/i;
function isCheckpointNoise(ar: string, en: string, category: string): boolean {
  if (category === 'checkpoint' || category === 'border_control') return true;
  if (!((ar && CHECKPOINT_NOISE.test(ar)) || (en && CHECKPOINT_NOISE.test(en)))) return false;
  return !(LAWFUL_CROSSING.test(ar) || LAWFUL_CROSSING.test(en));
}

const HAS_LETTER = /\p{L}/u;
const validFolded = (folded: string) => folded.length >= 2 && HAS_LETTER.test(folded);

// Generic words excluded when checking whether a curated overlay entry matches an existing nearby OSM row.
const GENERIC_MERGE_WORDS = new Set([
  'مستشفي', 'مشفي', 'حكومي', 'التخصصي', 'تخصصي', 'مجمع', 'مركز', 'طبي', 'جامعه', 'كليه', 'دوار', 'ميدان', 'ساحه',
  'مخيم', 'محطه', 'كراج', 'موقف', 'باصات', 'تكسيات', 'مركزي', 'بلديه', 'مسجد', 'كنيسه', 'شارع', 'القديم', 'الجديد',
  'حديقه', 'باب', 'سينما', 'معلومات', 'مكتب',
  'hospital', 'governmental', 'government', 'specialized', 'medical', 'complex', 'center', 'centre', 'university',
  'college', 'square', 'roundabout', 'rotary', 'camp', 'refugee', 'rc', 'bus', 'taxi', 'station', 'central',
  'mosque', 'church', 'cinema', 'garden', 'park', 'gate', 'bab', 'information', 'office', 'al', 'el', 'the', 'of', 'for',
]);
for (const c of serviceCities) {
  for (const rawName of [c.ar, c.en]) {
    for (const part of foldPlace(rawName).split(' ')) {
      if (part) {
        GENERIC_MERGE_WORDS.add(part);
        GENERIC_MERGE_WORDS.add(stripLatinAl(stripAl(part)));
      }
    }
  }
}

// Only allow an OSM 'poi' row to merge into a specialized curated kind when its category is empty or compatible.
const POI_MERGE_ALLOWED_CATEGORIES: Partial<Record<PlaceKind, ReadonlySet<string>>> = {
  worship: new Set(['mosque', 'church', 'place_of_worship', 'shrine']),
  junction: new Set(['square', 'roundabout', 'junction', 'monument', 'memorial', 'clock']),
  transit: new Set(['bus_station', 'bus_stop', 'station', 'taxi', 'public_transport', 'border_control']),
  health: new Set(['hospital', 'clinic', 'doctors', 'pharmacy', 'healthcare']),
  education: new Set(['university', 'college', 'school', 'campus']),
};

// Generic/placeholder OSM display names upgraded when a curated entry matches the same place.
const UPGRADEABLE_AR = new Set(['مستشفي', 'وسط البلد', 'المقاصد', 'محطه باصات', 'موقف باصات', 'موقف تكسيات', 'الحدود الفلسطينيه']);
const UPGRADEABLE_EN = new Set(['clock tower', 'albireh', 'ar ram', 'al eizariya', 'bedia', 'shuweikha', 'beit sahur', 'deheisheh refugee camp', 'government jenin hospital', 'dr darwish government hospital', 'service station']);

// Reviewed bilingual aliases keyed strictly by canonical OSM place identity (`osm:${osmId}`).
// Attaches search variants onto existing rows without moving coordinates, changing kind, or adding unverified localities.
const REVIEWED_PLACE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'osm:n333123598': ['إسكاكة'],           // إسكاكا / Iskaka (town, Salfit)
  'osm:n2269185342': ['Bidya', 'Biddya'], // بديا / Bidya (town, Salfit)
  'osm:n257449054': ['مردا'],             // مردة / Marda (town, Salfit)
  'osm:n332789626': ['بروقين'],           // إبروقين / Bruqin (town, Salfit)
  // Tulkarm Municipality identifies دوار السلام as دوار إياد جلاد: https://mtulkarm.com/content/news/490.html
  // English search spellings, not a claim about signage. foldPlace also accepts اياد.
  'osm:w248303797': ['دوار إياد جلاد', 'Iyad Jallad Roundabout', 'Peace Roundabout'],
  // Local spellings, matched by Arabic identity and district. See reports/map-search-2026-12-12.md.
  'osm:n332786533': ['Zabda', 'Zabdah'], // زبدة
  'osm:w265587474': ['Tiinnik', 'تيعنك'], // تعنك
  'osm:n431784599': ['At Tarm', 'At Tarem'], // الطرم
  'osm:n332784993': ['Birqin'], // برقين
  'osm:n332785860': ['Misliya', 'Misliyah'], // مسلية
  'osm:n431787354': ['Anza', 'Anzah'], // عنزة
  'osm:n8257548825': ['Zahr al Abd'], // ظهر العبد
  'osm:n332962120': ['Dhannaba', 'Dhannabah'], // ذنابة
  'osm:n334218985': ['Yasid', 'Yaseed'], // ياصيد
  'osm:n432112066': ['Nisf Jubeil', 'Nisf Jubayl'], // نصف جبيل
  'osm:n431940001': ['Asira al Qibliya', 'Asirah al Qibliyah'], // عصيرة القبلية
  'osm:n3514582257': ['An Nabi Ilyas', 'An Nabi Elyas'], // النبي الياس
  'osm:n257449554': ['Haris'], // حارس
  'osm:n432356295': ['Kifl Haris', 'كفل حارس'], // كفل حارث
  'osm:w612000771': ['Shabtin'], // شبتين
  'osm:w331073797': ['Dura al Qar'], // دورا القرع
  'osm:n333120139': ['Ibwayn', 'Ibwein'], // عبوين
  'osm:n8239864763': ['An Nabi Samuil', 'An Nabi Samuel'], // النبي صموئيل
  'osm:n4234615273': ['Umm Salmuna', 'Umm Salamuna'], // ام سلمونة
  'osm:n4240592837': ['Al Masara', 'Al Masarah'], // المعصرة
  'osm:n5832910787': ['Beit ar Rush at Tahta', 'Bayt ar Rush at Tahta'], // بيت الروش التحتا
  // PCBS locality IDs corroborate the GeoNames/OCHA roster's Arabic identity and governorate (2026-12-14).
  'osm:n3535939784': ['Aslah', 'Isla'], // عسلة, Qalqilya 201115 (not Umm Asla in Bethlehem)
  'osm:n5616270718': ['Innab al Kabir'], // عناب الكبير, Hebron 503295 (not Innab as Saghir)
  'osm:n5832945685': ['Dayr al Asal at Tahta'], // دير العسل التحتا, Hebron 502925 (not Al Fauqa)
  'osm:n8356330264': ['Hatta'], // حتا, Hebron 502550
  'osm:n8356754411': ['As Surrah'], // الصرة, Hebron 502950 (not Sarra in Nablus)
  'osm:n8261054235': ['Zahr al Malih'], // ظهر المالح, Jenin 010115 (not Khirbat al Malih)
};

// CEC locality codes identify the governorate, not Wind's nearest service city. These are
// search spellings from batch 2, never new places, pickup pins or alternative service zones.
type Governorate = Record<Lang, string>;
const hebron: Governorate = { ar: 'محافظة الخليل', en: 'Hebron Governorate' };
const jenin: Governorate = { ar: 'محافظة جنين', en: 'Jenin Governorate' };
const LOCALITY_PREVIEWS: Readonly<Record<string, { aliases: string[]; governorate: Governorate; qualifiers?: string[]; label?: Partial<Record<Lang, string>> }>> = {
  // 401985: https://www.elections.ps/Portals/0/dalel2023.pdf#page=33
  n432262247: { aliases: ['Kharayib Umm al Lahm'], governorate: { ar: 'محافظة القدس', en: 'Jerusalem Governorate' } },
  // 301520: https://www.elections.ps/Portals/0/dalel2025.pdf#page=28
  n333120212: { aliases: ['Jiljiliya'], qualifiers: ['البيرة'],
    governorate: { ar: 'محافظة رام الله والبيرة', en: 'Ramallah and Al-Bireh Governorate' } },
  // 502435 (not Bethlehem 452455) and 503126 (not Umm ad Daraj 503105):
  // https://www.elections.ps/Portals/0/dalel2025.pdf#page=40
  n4240608097: { aliases: ['Khirbat ad Dayr', 'Khirbet ad Deir'], governorate: hebron },
  n5455425186: { aliases: ['Khashm ad Daraj'], governorate: hebron },
  // PCBS Jenin 010400 (CEC 2023 corroborated). The archive English label "Wadi" is generic, so a
  // reviewed bilingual label applies only to the gated preview (2026-12-15); the archive label stays.
  n8261457551: { label: { ar: 'وادي دعوق', en: "Wadi Du'uq" }, aliases: ["Wadi Du'uq", 'Wadi Duuq', "Wadi Du'oq", 'Wadi Duoq', 'Wadi'], governorate: jenin },
};

const pushUnique = (arr: string[], val: string) => { if (val && !arr.includes(val)) arr.push(val); };

function describeFolded(foldedList: string[]) {
  const tokens: string[] = [];
  const extra: string[] = [];
  const keys: string[] = [];
  const latinKeys: string[] = [];
  const squashed: string[] = [];
  const latinSquashed: string[] = [];
  for (let i = 0; i < foldedList.length; i++) {
    const f = foldedList[i]!;
    if (!f) continue;
    const parts = f.split(' ');
    for (let j = 0; j < parts.length; j++) {
      const token = parts[j]!;
      if (!token) continue;
      pushUnique(tokens, token);
      const bare = stripLatinAl(stripAl(token));
      if (bare !== token) pushUnique(tokens, bare);
      if (ROUNDABOUT_SET.has(bare)) for (let s = 0; s < ROUNDABOUT_SYNS.length; s++) pushUnique(extra, ROUNDABOUT_SYNS[s]!);
      if (HOSPITAL_SET.has(bare)) for (let s = 0; s < HOSPITAL_SYNS.length; s++) pushUnique(extra, HOSPITAL_SYNS[s]!);
      if (token.length >= 2 && token.charCodeAt(0) <= 122) {
        const vs = foldLatinVariants(token);
        for (let k = 0; k < vs.length; k++) pushUnique(extra, vs[k]!);
        if (bare !== token && bare.length >= 2) {
          const bvs = foldLatinVariants(bare);
          for (let k = 0; k < bvs.length; k++) pushUnique(extra, bvs[k]!);
        }
      }
    }
    const multi = parts.length > 1;
    const sq = multi ? parts.join('') : f;
    const k = nameKey(sq);
    pushUnique(squashed, sq);
    pushUnique(keys, k);
    if (multi) {
      if (sq.length >= 4) pushUnique(extra, sq);
      if (k.length >= 4) pushUnique(extra, k);
    }
    if (sq.length >= 4 && sq.charCodeAt(0) <= 122) {
      const vs = foldLatinVariants(sq);
      for (let m = 0; m < vs.length; m++) {
        pushUnique(latinSquashed, vs[m]!);
        if (multi && vs[m]!.length >= 4) pushUnique(extra, vs[m]!);
      }
      if (k === sq) {
        for (let m = 0; m < vs.length; m++) pushUnique(latinKeys, vs[m]!);
      } else if (k.length >= 4) {
        const kvs = foldLatinVariants(k);
        for (let m = 0; m < kvs.length; m++) {
          pushUnique(latinKeys, kvs[m]!);
          if (multi && kvs[m]!.length >= 4) pushUnique(extra, kvs[m]!);
        }
      }
    }
  }
  const literalCount = tokens.length;
  for (let i = 0; i < extra.length; i++) pushUnique(tokens, extra[i]!);
  return { tokens, literalCount, keys, latinKeys, squashed, latinSquashed };
}

const CITY_EXTRA_ALIASES: Partial<Record<CityId, readonly string[]>> = {
  hebron: ['al khalil', 'khalil'],
  jericho: ['ariha', 'areeha'],
  jerusalem: ['al quds', 'quds'],
  bethlehem: ['beitlahm', 'baytlahm'],
  tulkarm: ['tulkarem', 'tulkerm'],
  bireh: ['albireh', 'elbireh'],
};
const CITY_TOKENS = new Map<CityId, string[]>();
const ALL_AREA_PREFIXES = new Set<string>();
for (const c of serviceCities) {
  const desc = describeFolded([c.ar, c.en, ...(CITY_EXTRA_ALIASES[c.id] ?? [])].map(foldPlace).filter(Boolean));
  CITY_TOKENS.set(c.id, desc.tokens);
  for (const t of desc.tokens) {
    if (t.length >= 2) ALL_AREA_PREFIXES.add(t.slice(0, 2));
    if (t.length >= 3) ALL_AREA_PREFIXES.add(t.slice(0, 3));
  }
}

const BUCKET = 0.01; // about a kilometre
const bucketKey = (lat: number, lng: number) => Math.floor(lat / BUCKET) * 100_000 + Math.floor(lng / BUCKET);
type StreetSample = Point & { row: Row };
type Index = { built: string; rows: Row[]; pois: Map<number, Row[]>; areas: Map<number, Row[]>; streets: Map<number, StreetSample[]>; byPrefix: Map<string, Row[]>; previews: Map<Row, Row> };
let loaded: Index | null = null;

function index(): Index {
  if (loaded) return loaded;
  latinFoldCache = new Map();
  try {
  const raw = JSON.parse(gunzipSync(readFileSync(new URL('../data/places-ps.json.gz', import.meta.url))).toString('utf8')) as
    { built?: string; manifest?: { built?: string }; places: PlaceTuple[]; streets: [string, string][]; points: number[] };
  const built = raw.manifest?.built ?? raw.built ?? '';
  const curated = JSON.parse(readFileSync(new URL('../data/places-wb-curated.json', import.meta.url), 'utf8')) as CuratedPlace[];
  const pois = new Map<number, Row[]>(), areas = new Map<number, Row[]>(), streets = new Map<number, StreetSample[]>();
  const putNum = <T,>(map: Map<number, T[]>, key: number, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  const putStr = <T,>(map: Map<string, T[]>, key: string, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };

  const rows: Row[] = [];
  for (let i = 0; i < raw.places.length; i++) {
    const [rawAr, rawEn, latitude, longitude, kind, rank, phone = '', website = '', hours = '', rawCategory = '', rawAliases = '', osmId = ''] = raw.places[i]!;
    const served = servedCity({ latitude, longitude });
    if (!served) continue; // skip inactive Gaza rows and out-of-area entries from the active West Bank scan index
    const category = rawCategory === 'yes' ? '' : rawCategory;
    if (isCheckpointNoise(rawAr, rawEn, category)) continue;
    const fAr = rawAr ? foldPlace(rawAr) : '', fEn = rawEn ? foldPlace(rawEn) : '';
    const ar = validFolded(fAr) ? rawAr : '';
    const en = validFolded(fEn) ? rawEn : '';
    if (!ar && !en) continue;
    const foldedList: string[] = [];
    if (ar) foldedList.push(fAr);
    if (en) foldedList.push(fEn);
    const aliases: string[] = [];
    if (rawAliases) {
      for (const part of rawAliases.split('|')) {
        const trimmed = part.trim();
        const fp = trimmed ? foldPlace(trimmed) : '';
        if (validFolded(fp)) { aliases.push(trimmed); foldedList.push(fp); }
      }
    }
    const reviewedAliases = osmId ? REVIEWED_PLACE_ALIASES[`osm:${osmId}`] : undefined;
    if (reviewedAliases) {
      for (const alias of reviewedAliases) {
        const trimmed = alias.trim();
        const fp = trimmed ? foldPlace(trimmed) : '';
        if (validFolded(fp) && !aliases.includes(trimmed)) { aliases.push(trimmed); foldedList.push(fp); }
      }
    }
    // OpenStreetMap websites meet the rule a customer's suggestion meets (public-url.ts): an e-mail, a user name or an IP address
    // before the path, or anything else that is not a plain public address, is not offered. Parsing also rejects broken links;
    // a valid link is never discarded just because the old 90-character build happened to end there.
    const row: Row = {
      ar, en, aliases, latitude, longitude, kind, rank, phone, website: website ? publicWebsite(website) : '', hours, category, served,
      ...(osmId ? { osmId } : {}), source: 'osm', ...(built ? { dataBuilt: built } : {}),
      areaTokens: CITY_TOKENS.get(served) ?? [],
      ...describeFolded(foldedList),
    };
    putNum(kind === 'town' || kind === 'area' ? areas : pois, bucketKey(latitude, longitude), row);
    rows.push(row);
  }

  // Merge curated West Bank anchors: enrich matching OSM rows within 250 m without discarding OSM contacts/hours, or append cleanly.
  const nearbyRows = (pt: Point) => {
    const out: Row[] = [], lat = Math.floor(pt.latitude / BUCKET), lng = Math.floor(pt.longitude / BUCKET);
    for (let a = lat - 1; a <= lat + 1; a++) for (let b = lng - 1; b <= lng + 1; b++) {
      const k = a * 100_000 + b;
      const p = pois.get(k); if (p) out.push(...p);
      const r = areas.get(k); if (r) out.push(...r);
    }
    return out;
  };
  const compatibleKind = (existing: Row, cur: PlaceKind) => {
    if (existing.kind === cur) return true;
    if (existing.kind === 'town') return cur === 'town' || cur === 'area';
    if (cur === 'town') return existing.kind === 'area';
    if (existing.kind === 'area') return cur === 'junction' || cur === 'area';
    if (existing.kind === 'poi') {
      const allowed = POI_MERGE_ALLOWED_CATEGORIES[cur];
      if (!allowed) return false;
      return !existing.category || allowed.has(existing.category);
    }
    return false;
  };
  const DISTINCT_SUBFEATURE = /\b(?:garden|park|gate|bab|hostel|information|cinema|parking|office)\b|حديقه|باب|معلومات|مكتب|كراج|موقف/;

  const enrichedRows = new Set<Row>();
  for (const cur of curated) {
    const point = { latitude: cur.lat, longitude: cur.lng };
    const served = servedCity(point);
    if (!served) continue;
    const primaryFolded = [cur.ar, cur.en].map(foldPlace).filter(Boolean);
    const aliasFolded = (cur.aliases ?? []).map(foldPlace).filter(Boolean);
    const primaryDesc = describeFolded(primaryFolded);
    const allDesc = describeFolded([...primaryFolded, ...aliasFolded]);
    const curKeys = new Set([...allDesc.keys, ...allDesc.latinKeys]);
    const curPrimaryFolded4 = primaryFolded.filter(s => s.length >= 4);
    const curSigTokens = new Set(primaryDesc.tokens.slice(0, primaryDesc.literalCount).filter(t => t.length >= 3 && !GENERIC_MERGE_WORDS.has(t)));
    const curIsSubfeature = primaryFolded.some(f => DISTINCT_SUBFEATURE.test(f));

    let bestMatch: { row: Row; score: number; km: number } | null = null;
    for (const candidate of nearbyRows(point)) {
      if (enrichedRows.has(candidate) || !compatibleKind(candidate, cur.kind)) continue;
      const km = crowKm(point, candidate);
      if (km > 0.25) continue;
      const candFolded = [candidate.ar, candidate.en].map(foldPlace).filter(s => s.length >= 4);
      const candIsSubfeature = candFolded.some(f => DISTINCT_SUBFEATURE.test(f));
      if (candIsSubfeature && !curIsSubfeature) continue;
      let matchScore = 0;
      if (candidate.keys.some(k => curKeys.has(k)) || candidate.latinKeys.some(k => curKeys.has(k))) matchScore = 3;
      else if (candFolded.some(cf => curPrimaryFolded4.some(kf => cf === kf || (candidate.kind === cur.kind && (cf.includes(kf) || kf.includes(cf)))))) matchScore = 2;
      else if (candidate.kind === cur.kind && curSigTokens.size > 0 && candidate.tokens.slice(0, candidate.literalCount).some(t => curSigTokens.has(t))) matchScore = 1;
      if (matchScore > 0) {
        if (candidate.kind === cur.kind) matchScore += 0.5;
        if (!bestMatch || matchScore > bestMatch.score || (matchScore === bestMatch.score && km < bestMatch.km)) {
          bestMatch = { row: candidate, score: matchScore, km };
        }
      }
    }

    if (bestMatch) {
      const existing = bestMatch.row;
      enrichedRows.add(existing);
      const prevAr = existing.ar, prevEn = existing.en;
      if (!existing.ar || UPGRADEABLE_AR.has(foldPlace(existing.ar))) existing.ar = cur.ar;
      if (!existing.en || UPGRADEABLE_EN.has(foldPlace(existing.en))) existing.en = cur.en;
      const mergedAliases = new Set<string>([...existing.aliases, ...(cur.aliases ?? []), cur.ar, cur.en, prevAr, prevEn].filter(Boolean));
      mergedAliases.delete(existing.ar);
      mergedAliases.delete(existing.en);
      existing.aliases = [...mergedAliases];
      existing.rank = Math.min(existing.rank, cur.rank);
      if (existing.kind === 'poi' && cur.kind !== 'poi') existing.kind = cur.kind;
      if (!existing.category && cur.category) existing.category = cur.category;
      if (!existing.phone && cur.phone) existing.phone = cur.phone;
      if (!existing.website && cur.website) existing.website = publicWebsite(cur.website);
      if (!existing.hours && cur.hours) existing.hours = cur.hours;
      Object.assign(existing, describeFolded([existing.ar, existing.en, ...existing.aliases].map(foldPlace).filter(Boolean)));
    } else {
      const aliases = (cur.aliases ?? []).filter(Boolean);
      const row: Row = {
        ar: cur.ar, en: cur.en, aliases, latitude: cur.lat, longitude: cur.lng, kind: cur.kind, rank: cur.rank,
        phone: cur.phone ?? '', website: cur.website ? publicWebsite(cur.website) : '', hours: cur.hours ?? '', category: cur.category ?? '', served,
        source: 'curated',
        areaTokens: CITY_TOKENS.get(served) ?? [],
        ...allDesc,
      };
      enrichedRows.add(row);
      putNum(cur.kind === 'town' || cur.kind === 'area' ? areas : pois, bucketKey(cur.lat, cur.lng), row);
      rows.push(row);
    }
  }

  const streetRows: (Row | null)[] = raw.streets.map(([rawAr, rawEn]) => {
    if (isCheckpointNoise(rawAr, rawEn, '')) return null;
    const fAr = rawAr ? foldPlace(rawAr) : '', fEn = rawEn ? foldPlace(rawEn) : '';
    const ar = validFolded(fAr) ? rawAr : '';
    const en = validFolded(fEn) ? rawEn : '';
    if (!ar && !en) return null;
    const foldedList: string[] = [];
    if (ar) foldedList.push(fAr);
    if (en) foldedList.push(fEn);
    return {
      ar, en, aliases: [], latitude: 0, longitude: 0, kind: 'street' as const, rank: 3,
      phone: '', website: '', hours: '', category: '', served: 'ramallah' as CityId,
      source: 'osm' as const, ...(built ? { dataBuilt: built } : {}),
      areaTokens: [], samples: [], ...describeFolded(foldedList),
    };
  });
  const streetCities = new Map<Row, Set<CityId>>();
  for (let i = 0; i < raw.points.length; i += 3) {
    const row = streetRows[raw.points[i]!];
    if (!row) continue;
    const latitude = raw.points[i + 1]!, longitude = raw.points[i + 2]!;
    const served = servedCity({ latitude, longitude });
    if (!served) continue;
    row.samples!.push(latitude, longitude);
    let set = streetCities.get(row);
    if (!set) { set = new Set(); streetCities.set(row, set); }
    set.add(served);
    putNum(streets, bucketKey(latitude, longitude), { row, latitude, longitude });
  }
  for (const row of streetRows) {
    if (!row || !row.samples!.length) continue;
    const sc = streetCities.get(row)!;
    row.served = sc.values().next().value!;
    if (sc.size === 1) {
      row.areaTokens = CITY_TOKENS.get(row.served) ?? [];
    } else {
      const areaToks = new Set<string>();
      for (const cid of sc) for (const t of CITY_TOKENS.get(cid) ?? []) areaToks.add(t);
      row.areaTokens = [...areaToks];
    }
    rows.push(row);
  }

  // Lightweight 2-char and 3-char prefix inverted index over primary tokens/keys/squashed for < 1 ms warm suggestPlaces().
  const byPrefix = new Map<string, Row[]>();
  const prefixMark = new Map<string, number>();
  const addPrefixes = (row: Row, mark: number, list: string[]) => {
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if (s.length >= 2) {
        const p2 = s.slice(0, 2);
        if (prefixMark.get(p2) !== mark) { prefixMark.set(p2, mark); putStr(byPrefix, p2, row); }
        if (s.length >= 3) {
          const p3 = s.slice(0, 3);
          if (prefixMark.get(p3) !== mark) { prefixMark.set(p3, mark); putStr(byPrefix, p3, row); }
        }
      }
    }
  };
  // Only clone the four eligible, already merged rows. Never add their new tokens to
  // byPrefix, curated matching, reverse lookup or the service-city qualifier index.
  const previews = new Map<Row, Row>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const preview = row.osmId && LOCALITY_PREVIEWS[row.osmId];
    if (preview && (row.kind === 'town' || row.kind === 'area')) {
      const aliases = [...new Set([...row.aliases, ...preview.aliases])];
      const { governorate } = preview;
      // A reviewed label names the place in the preview only; the archive/default label never changes.
      const ar = preview.label?.ar ?? row.ar, en = preview.label?.en ?? row.en;
      const areaTokens = describeFolded([governorate.ar, governorate.en, ...(preview.qualifiers ?? [])].map(foldPlace)).tokens;
      previews.set(row, { ...row, ar, en, aliases, governorate, areaTokens,
        ...describeFolded([ar, en, ...aliases].map(foldPlace).filter(Boolean)) });
    }
    addPrefixes(row, i, row.tokens);
    if (row.squashed.length) addPrefixes(row, i, row.squashed);
  }

  return loaded = { built, rows, pois, areas, streets, byPrefix, previews };
  } finally {
    latinFoldCache = null;
  }
}

const nearby = <T extends Point>(map: Map<number, T[]>, point: Point, reach: number) => {
  const out: T[] = [], lat = Math.floor(point.latitude / BUCKET), lng = Math.floor(point.longitude / BUCKET);
  for (let a = lat - reach; a <= lat + reach; a++) for (let b = lng - reach; b <= lng + reach; b++) {
    const list = map.get(a * 100_000 + b);
    if (list) for (let i = 0; i < list.length; i++) out.push(list[i]!);
  }
  return out;
};
const closest = <T extends Point>(list: T[], point: Point) => list.reduce<{ item: T; km: number } | null>((best, item) => {
  const km = crowKm(point, item);
  return !best || km < best.km ? { item, km } : best;
}, null);
const ARABIC_SCRIPT = /[\u0600-\u06FF]/;
const label = (row: Pick<Row, 'ar' | 'en'>, lang: Lang) => (lang === 'ar' ? row.ar || row.en : row.en || row.ar);

function rowMeta(row: Row, point: Point): Pick<SuggestHit, 'placeKey' | 'source' | 'contactStatus' | 'dataBuilt'> {
  const hasContact = !!(row.phone || row.website || row.hours);
  return {
    placeKey: placeWithdrawalKey({ osmId: row.osmId, kind: row.kind, ar: row.ar, en: row.en, latitude: point.latitude, longitude: point.longitude }),
    source: row.source,
    ...(hasContact ? { contactStatus: 'source_only' as const } : {}),
    ...(row.dataBuilt ? { dataBuilt: row.dataBuilt } : {}),
  };
}

function rowRecordWithdrawn(row: Row, point: Point, withdrawals: readonly PlaceWithdrawal[]): boolean {
  if (!withdrawals.length) return false;
  const placeKey = placeWithdrawalKey({ osmId: row.osmId, kind: row.kind, ar: row.ar, en: row.en, latitude: point.latitude, longitude: point.longitude });
  return withdrawals.some(w => w.scope === 'record' && withdrawalMatches(w, {
    placeKey, name: row.ar || row.en, altNames: [row.ar, row.en, ...row.aliases].filter(Boolean),
    latitude: point.latitude, longitude: point.longitude,
  }));
}

type CompoundQuery = {
  typed: string;
  wholeKey: string;
  typedLatin: readonly string[];
  wholeKeyLatin: readonly string[];
};

function termVariants(term: string): string[] {
  const stripped = stripLatinAl(term);
  return [...new Set([
    term,
    ...(stripped !== term ? [stripped] : []),
    ...foldLatinVariants(term),
    ...(stripped !== term ? foldLatinVariants(stripped) : []),
  ])];
}

const hasPrefixVariant = (list: readonly string[], variants: readonly string[]) =>
  list.some(item => variants.some(v => item.startsWith(v)));

function matchesCompoundDesc(
  desc: Pick<Row, 'squashed' | 'keys' | 'latinSquashed' | 'latinKeys'>,
  query: CompoundQuery,
): boolean {
  if (desc.squashed.some(s => s.startsWith(query.typed)) || desc.keys.some(k => k.startsWith(query.wholeKey))) return true;
  if (query.typedLatin.length && (hasPrefixVariant(desc.squashed, query.typedLatin) || hasPrefixVariant(desc.latinSquashed, query.typedLatin))) return true;
  return query.wholeKeyLatin.length > 0 && (hasPrefixVariant(desc.keys, query.wholeKeyLatin) || hasPrefixVariant(desc.latinKeys, query.wholeKeyLatin));
}

function matchSuggestionTerms(required: readonly string[], nameTokens: readonly string[], areaTokens: readonly string[]): boolean {
  let primaryMatched = 0;
  for (const term of required) {
    const variants = termVariants(term);
    if (hasPrefixVariant(nameTokens, variants)) { primaryMatched++; continue; }
    if (!hasPrefixVariant(areaTokens, variants)) return false;
  }
  return primaryMatched > 0;
}

function suggestionMatchesQuery(row: { nameAr: string; nameEn: string; city: CityId }, query: string): boolean {
  const whole = foldPlace(query);
  const terms = whole.split(' ').filter(Boolean).map(stripAl);
  if (!terms.length) return false;
  const required = stripOptionalArticles(terms);
  const nameDesc = describeFolded([row.nameAr, row.nameEn].map(foldPlace).filter(Boolean));
  if (matchSuggestionTerms(required, nameDesc.tokens, CITY_TOKENS.get(row.city) ?? [])) return true;
  const typed = whole.replace(/ /g, '');
  if (required.length <= 1 || typed.length < 3) return false;
  const wholeKey = nameKey(whole);
  return matchesCompoundDesc(nameDesc, { typed, wholeKey, typedLatin: foldLatinVariants(typed), wholeKeyLatin: foldLatinVariants(wholeKey) });
}

const isAreaVisible = (row: Row, served: CityId, lang: Lang, withdrawals: readonly PlaceWithdrawal[]) =>
  servedCity(row) === served && (lang !== 'ar' || ARABIC_SCRIPT.test(row.ar)) && !rowRecordWithdrawn(row, row, withdrawals);

/** The neighbourhood or village around a point and the served town, for the second line of a result. */
function areaLine(point: Point, lang: Lang, except: string, withdrawals: readonly PlaceWithdrawal[] = []) {
  const served = servedCity(point);
  if (!served) return '';
  const area = closest(nearby(index().areas, point, 3).filter(row => isAreaVisible(row, served, lang, withdrawals)), point);
  const parts = [area && area.km < 3 ? label(area.item, lang) : '', city(served)[lang]].filter(part => part && part !== except);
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

const prefixOf = (s: string) => s.length >= 3 ? s.slice(0, 3) : s.slice(0, 2);

// Keep the original tie order when present. A new alias or governorate may have
// no legacy prefix match; score each missing replacement exactly once as well.
function* previewCandidates(candidates: Iterable<Row>, previews: ReadonlyMap<Row, Row>) {
  const remaining = new Map(previews);
  for (const row of candidates) {
    const replacement = remaining.get(row);
    if (replacement) remaining.delete(row);
    yield replacement ?? row;
  }
  yield* remaining.values();
}

// Build-time public reference extract only; never serve per-user pasted codes through the place index.
export function shortCodeLocalityReferences() {
  const data = index();
  return data.rows.flatMap(row => {
    if ((row.kind !== 'town' && row.kind !== 'area') || !row.osmId || row.source !== 'osm') return [];
    const preview = data.previews.get(row);
    // Use named reference identities and explicitly reviewed aliases, never the approximate
    // search/fuzzy merge tokens or contact fields. The existing nearest-city tag is not an admin boundary.
    const labels = [...new Set([row.ar, row.en, preview?.ar ?? '', preview?.en ?? '',
      ...(REVIEWED_PLACE_ALIASES[`osm:${row.osmId}`] ?? []),
      ...(LOCALITY_PREVIEWS[row.osmId]?.aliases ?? []).filter(label => foldPlace(label) !== 'wadi')].filter(Boolean))];
    if (!labels.length) return [];
    return [{ id: `osm:${row.osmId}`, latitude: row.latitude, longitude: row.longitude, labels,
      city: row.served, governorate: preview?.governorate ?? null }];
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function suggestPlaces(query: string, lang: Lang, near: Point | null, limit = 8, withdrawals: readonly PlaceWithdrawal[] = []): SuggestHit[] {
  return searchPlaces(query, lang, near, limit, withdrawals, false);
}

type EmittedPlace = { key: string; latinKey: string; kind: PlaceKind; point: Point; served: CityId };
const isLoc = (kind: PlaceKind) => kind === 'town' || kind === 'area';
const sameEmittedName = (a: EmittedPlace, b: EmittedPlace) =>
  a.served === b.served && (a.key === b.key || a.latinKey === b.latinKey);
const sameLocalityStreet = (e: EmittedPlace, locality: EmittedPlace) =>
  e.kind === 'street' && sameEmittedName(e, locality) && crowKm(e.point, locality.point) < 3.5;

function duplicateIndexPlace(old: EmittedPlace, next: EmittedPlace): boolean {
  if (!sameEmittedName(old, next)) return false;
  const localityOverNonLocality = isLoc(next.kind) && !isLoc(old.kind);
  const poiOverLocality = !isLoc(next.kind) && isLoc(old.kind) && next.kind !== 'street';
  const separateKinds = localityOverNonLocality || poiOverLocality;
  if (separateKinds) return false;
  const local = isLoc(next.kind) || isLoc(old.kind) || (next.kind === 'street' && old.kind === 'street');
  return crowKm(old.point, next.point) < (local ? 3.5 : 0.15);
}

function searchPlaces(query: string, lang: Lang, near: Point | null, limit: number, withdrawals: readonly PlaceWithdrawal[], localityPreview: boolean): SuggestHit[] {
  const whole = foldPlace(query), terms = whole.split(' ').filter(Boolean).map(stripAl), wholeKey = nameKey(whole), typed = whole.replace(/ /g, '');
  if (!terms.length) return [];
  // A lone article is optional ("el bireh" finds "Albireh", "az zawiyah" finds "Zawiyah"), unless it is all that was typed.
  const required = stripOptionalArticles(terms);
  const data = index();

  const termInfo = required.map(term => {
    const variants = termVariants(term);
    const prefixes = [...new Set(variants.filter(v => v.length >= 2).map(prefixOf))];
    const mayBeArea = prefixes.some(p => ALL_AREA_PREFIXES.has(p));
    return { term, variants, prefixes, mayBeArea };
  });
  const typedLatin = foldLatinVariants(typed);
  const wholeKeyLatin = foldLatinVariants(wholeKey);

  // Retrieve candidate rows using the prefix inverted index.
  const collectPrefixes = (prefixes: string[]) => {
    if (prefixes.length === 1) return data.byPrefix.get(prefixes[0]!) ?? [];
    const set = new Set<Row>();
    for (const p of prefixes) {
      const list = data.byPrefix.get(p);
      if (list) for (let i = 0; i < list.length; i++) set.add(list[i]!);
    }
    return [...set];
  };

  let candidates: Iterable<Row>;
  const primaryOnly = termInfo.filter(ti => !ti.mayBeArea && ti.prefixes.length > 0);
  const compoundPrefixes = required.length > 1 && typed.length >= 3
    ? [...new Set([prefixOf(typed), prefixOf(wholeKey), ...typedLatin.map(prefixOf), ...wholeKeyLatin.map(prefixOf)].filter(p => p.length >= 2))]
    : [];
  if (primaryOnly.length > 0) {
    let smallest: Row[] | null = null;
    for (const ti of primaryOnly) {
      const list = collectPrefixes(ti.prefixes);
      if (!smallest || list.length < smallest.length) smallest = list;
    }
    if (compoundPrefixes.length > 0) {
      const set = new Set<Row>(smallest ?? []);
      for (const p of compoundPrefixes) {
        const list = data.byPrefix.get(p);
        if (list) for (let i = 0; i < list.length; i++) set.add(list[i]!);
      }
      candidates = set;
    } else {
      candidates = smallest ?? [];
    }
  } else if (termInfo.some(ti => ti.prefixes.length === 0)) {
    // City term paired with a 1-character primary term (e.g. "Nablus h"): byPrefix omits areaTokens, so scan all West Bank rows.
    candidates = data.rows;
  } else {
    const allPrefixes = [...new Set([...termInfo.flatMap(ti => ti.prefixes), ...compoundPrefixes])];
    candidates = allPrefixes.length ? collectPrefixes(allPrefixes) : data.rows;
  }

  const scored: { row: Row; point: Point; score: number }[] = [];
  for (const row of localityPreview ? previewCandidates(candidates, data.previews) : candidates) {
    let exactLiteral = 0, exactFolded = 0, primaryMatched = 0, areaMatched = 0, exactArea = 0, ok = true;
    for (let tIdx = 0; tIdx < termInfo.length; tIdx++) {
      const ti = termInfo[tIdx]!;
      let hitPrimary = false, litExact = false, foldExact = false;
      for (let i = 0; i < row.tokens.length; i++) {
        const token = row.tokens[i]!;
        for (let j = 0; j < ti.variants.length; j++) {
          const v = ti.variants[j]!;
          if (token.startsWith(v)) {
            hitPrimary = true;
            if (token === v && !ARTICLES.has(ti.term)) {
              foldExact = true;
              if (v === ti.term && i < row.literalCount) litExact = true;
            }
            if (litExact) break;
          }
        }
        if (litExact) break;
      }
      if (hitPrimary) {
        primaryMatched++;
        if (litExact) exactLiteral++;
        else if (foldExact) exactFolded++;
        continue;
      }
      let hitArea = false, areaExact = false;
      for (let i = 0; i < row.areaTokens.length; i++) {
        const token = row.areaTokens[i]!;
        for (let j = 0; j < ti.variants.length; j++) {
          const v = ti.variants[j]!;
          if (token.startsWith(v)) {
            hitArea = true;
            if (token === v && !ARTICLES.has(ti.term)) areaExact = true;
            break;
          }
        }
        if (areaExact) break;
      }
      if (hitArea) {
        areaMatched++;
        if (areaExact) exactArea++;
      } else {
        ok = false;
        break;
      }
    }

    let compoundMatch = false;
    if (!ok || primaryMatched === 0) {
      // Space-insensitive compound match: "Bir Zeit" finds "Birzeit" and "Al Bireh" finds "Albireh".
      if (required.length > 1 && typed.length >= 3) {
        compoundMatch = matchesCompoundDesc(row, { typed, wholeKey, typedLatin, wholeKeyLatin });
      }
      if (!compoundMatch) continue;
    }

    const point = row.samples ? streetPoint(row, near) : row;
    const km = near ? crowKm(near, point) : 0;
    // Closeness decides most ties: the Manara you mean is the one in your town. A town itself may be far away.
    const distance = row.kind === 'town' ? Math.min(km, 40) * 0.2 : Math.min(km, 60) * 0.8;
    // Whole name: the same place name in any spelling (60 literal / 52 Latin-folded). Name so far: what was typed, as typed,
    // starts the name with or without its article (30 literal / 24 Latin-folded), so "alb" and "البي" keep the city while typing.
    const exactWhole = row.keys.includes(wholeKey);
    const exactLatinWhole = !exactWhole && wholeKeyLatin.length > 0 && (row.keys.some(k => wholeKeyLatin.includes(k)) || row.latinKeys.some(k => wholeKeyLatin.includes(k)));
    const literalPrefix = !exactWhole && (row.squashed.some(name => name.startsWith(typed)) || row.keys.some(key => key.startsWith(typed)));
    const latinPrefix = !exactWhole && !exactLatinWhole && !literalPrefix && (
      (typedLatin.length > 0 && (row.squashed.some(name => typedLatin.some(v => name.startsWith(v))) || row.latinSquashed.some(name => typedLatin.some(v => name.startsWith(v)))))
      || (wholeKeyLatin.length > 0 && (row.keys.some(key => wholeKeyLatin.some(v => key.startsWith(v))) || row.latinKeys.some(key => wholeKeyLatin.some(v => key.startsWith(v)))))
    );
    const wholeBonus = exactWhole ? 60 : exactLatinWhole ? 52 : literalPrefix ? 30 : latinPrefix ? 24 : 0;
    const arabicBonus = lang === 'ar' && ARABIC_SCRIPT.test(row.ar) ? 6 : 0;
    const score = wholeBonus + arabicBonus + exactLiteral * 7 + exactFolded * 4 + primaryMatched * 2 + areaMatched * 1.5 + exactArea * 2 - row.rank * 5 - distance;
    scored.push({ row, point, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const emitted: EmittedPlace[] = [];
  const hits: SuggestHit[] = [];
  let emittedStreets = 0;
  for (const { row, point } of scored) {
    if (hits.length >= limit) {
      if (!emittedStreets) break;
      if (!isLoc(row.kind)) continue;
    }
    const served = servedCity(point);
    if (!served) continue;
    // Dedupe cleanly by folded nameKey + proximity: 3.5 km for town/area pairs, town/area-vs-street, and split segments
    // of the same street inside the same town; 150 m for POIs (keeping distinct same-name branches visible).
    const name = label(row, lang);
    const fk = nameKey(foldPlace(name));
    const lk = foldLatinVariants(fk)[0] ?? fk;
    const entry = { key: fk, latinKey: lk, kind: row.kind, point, served };
    if (emitted.some(e => duplicateIndexPlace(e, entry))) continue;
    const supersedesStreet = isLoc(row.kind) && emittedStreets > 0 && emitted.some(e => sameLocalityStreet(e, entry));
    if (hits.length >= limit && !supersedesStreet) continue;
    const altNames = [row.ar, row.en, ...row.aliases].filter(Boolean);
    const rawHit: SuggestHit = { name, detail: row.governorate?.[lang] ?? areaLine(point, lang, name, withdrawals), latitude: point.latitude, longitude: point.longitude, kind: row.kind,
      ...(row.phone ? { phone: row.phone } : {}), ...(row.website ? { website: row.website } : {}),
      ...(row.hours ? { hours: row.hours } : {}), ...(row.category ? { category: row.category } : {}),
      ...rowMeta(row, point) };
    const hit = withdrawals.length ? applyPlaceWithdrawals(rawHit, withdrawals, altNames) : rawHit;
    if (!hit) continue;
    if (supersedesStreet) {
      let replaced = false;
      for (let i = 0; i < emitted.length; i++) {
        if (!sameLocalityStreet(emitted[i]!, entry)) continue;
        if (!replaced) {
          emitted[i] = entry;
          hits[i] = hit;
          replaced = true;
        } else {
          emitted.splice(i, 1);
          hits.splice(i, 1);
          i--;
        }
        emittedStreets--;
      }
      if (hits.length >= limit && !emittedStreets) break;
      continue;
    }
    emitted.push(entry);
    hits.push(hit);
    if (row.kind === 'street') emittedStreets++;
    if (hits.length >= limit && !emittedStreets) break;
  }
  return hits;
}

/** What to call a pin: the place under it, else the street, else the neighbourhood, always ending in the served town. */
export function pinLabel(point: Point, lang: Lang, withdrawals: readonly PlaceWithdrawal[] = []): PinLabel {
  const served = servedCity(point);
  if (!served) return { name: '', detail: '' };
  const data = index();
  // Overlapping town bounds do not make a neighbouring town's POI, street or contacts the label for this pin.
  // In Arabic mode, skip Latin-only OSM rows so a dropped pin never flashes a raw English tag over an Arabic area/town.
  const usableForLang = (row: Row) => lang !== 'ar' || ARABIC_SCRIPT.test(row.ar);
  const poi = closest(nearby(data.pois, point, 1).filter(row => servedCity(row) === served && usableForLang(row) && !rowRecordWithdrawn(row, row, withdrawals)), point);
  const street = closest(nearby(data.streets, point, 1).filter(row => servedCity(row) === served && usableForLang(row.row) && !rowRecordWithdrawn(row.row, row, withdrawals)), point);
  const area = closest(nearby(data.areas, point, 3).filter(row => servedCity(row) === served && usableForLang(row) && !rowRecordWithdrawn(row, row, withdrawals)), point);
  const selected = poi && poi.km < 0.04 ? poi.item
    : street && street.km < 0.12 ? street.item.row
    : poi && poi.km < 0.1 ? poi.item
    : area && area.km < 2.5 ? area.item : null;
  const selectedPoint = selected ? (selected.samples ? point : selected) : point;
  const name = selected ? label(selected, lang) : city(served)[lang];
  const rawHit: PinLabel & Point = {
    name, detail: areaLine(point, lang, name, withdrawals), latitude: selectedPoint.latitude, longitude: selectedPoint.longitude,
    ...(selected?.phone ? { phone: selected.phone } : {}), ...(selected?.website ? { website: selected.website } : {}),
    ...(selected?.hours ? { hours: selected.hours } : {}), ...(selected?.category ? { category: selected.category } : {}),
    ...(selected ? rowMeta(selected, selectedPoint) : {}),
  };
  const altNames = selected ? [selected.ar, selected.en, ...selected.aliases].filter(Boolean) : undefined;
  const filtered = selected && withdrawals.length ? applyPlaceWithdrawals(rawHit, withdrawals, altNames) : rawHit;
  if (!filtered) return { name: city(served)[lang], detail: areaLine(point, lang, city(served)[lang], withdrawals) };
  const { latitude: _lat, longitude: _lng, ...pin } = filtered;
  return pin;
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
  return area && area.km < 2.5 ? label(area.item, lang) : (withinCityRange(town, point) || servedCity(point) === town) ? city(town)[lang] : '';
}

/** Small, local-only discovery list for the home map. It never calls a geocoder and never changes a booking pin. */
export function nearbyPlaces(point: Point, lang: Lang, limit = 6, withdrawals: readonly PlaceWithdrawal[] = []): SuggestHit[] {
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
    const rawHit: SuggestHit = { name, detail: areaLine(row, lang, name, withdrawals), latitude: row.latitude, longitude: row.longitude, kind: row.kind,
      ...(row.phone ? { phone: row.phone } : {}), ...(row.website ? { website: row.website } : {}),
      ...(row.hours ? { hours: row.hours } : {}), ...(row.category ? { category: row.category } : {}),
      ...rowMeta(row, row) };
    const hit = withdrawals.length ? applyPlaceWithdrawals(rawHit, withdrawals, [row.ar, row.en, ...row.aliases].filter(Boolean)) : rawHit;
    if (!hit) continue;
    // Keep the first few rows useful by avoiding a wall of identical shop or fuel results.
    if (row.category && categories.has(row.category) && categories.size < 3) continue;
    seen.add(key);
    if (row.category) categories.add(row.category);
    hits.push(hit);
    if (hits.length >= limit) break;
  }
  return hits;
}

function decorateContribution(row: Awaited<ReturnType<typeof approvedPlaceSuggestions>>[number], lang: Lang): SuggestHit {
  const base = contributionDetail(row, lang);
  const hasContact = !!(base.phone || base.website || base.hours);
  return {
    ...base,
    kind: 'poi' as const,
    placeKey: placeWithdrawalKey({ kind: 'poi', ar: row.nameAr, en: row.nameEn, latitude: row.latitude, longitude: row.longitude }),
    source: 'wind_verified',
    ...(hasContact ? { contactStatus: 'verified_public' as const } : {}),
  };
}

async function nearestApprovedOverlay(
  all: NonNullable<Guards['all']>,
  params: { at: Point; served: CityId; lang: Lang; withdrawals: readonly PlaceWithdrawal[] },
): Promise<SuggestHit | null> {
  const { at, served, lang, withdrawals } = params;
  const nearest = (await approvedPlaceSuggestions({ all }))
    .filter(row => servedCity(row) === served)
    .map(row => ({ hit: applyPlaceWithdrawals(decorateContribution(row, lang), withdrawals, [row.nameAr, row.nameEn]), km: crowKm(at, row) }))
    .filter((item): item is { hit: SuggestHit; km: number } => item.hit !== null && item.km < 0.04)
    .sort((a, b) => a.km - b.km)[0];
  if (!nearest) return null;
  const osm = closest(nearby(index().pois, at, 1).filter(row => servedCity(row) === served
    && (lang !== 'ar' || ARABIC_SCRIPT.test(row.ar)) && !rowRecordWithdrawn(row, row, withdrawals)), at);
  return !osm || nearest.km <= osm.km ? nearest.hit : null;
}

function mergeApprovedSearchHits(hits: SuggestHit[], approved: SuggestHit[], near: Point | null): SuggestHit[] {
  const asSite = (hit: SuggestHit) => ({ name: foldPlace(hit.name), point: hit, served: servedCity(hit) });
  const seen = hits.map(asSite);
  const sameSite = (a: ReturnType<typeof asSite>, b: ReturnType<typeof asSite>) =>
    a.name === b.name && a.served === b.served && crowKm(a.point, b.point) < 0.3;
  const fresh: SuggestHit[] = [];
  for (const hit of approved.sort((a, b) => near ? crowKm(near, a) - crowKm(near, b) : a.name.localeCompare(b.name))) {
    const site = asSite(hit);
    if (seen.some(item => sameSite(item, site))) continue;
    seen.push(site);
    fresh.push(hit);
  }
  // Reserve up to three visible results for approved contributions.
  return [...hits.slice(0, 5), ...fresh.slice(0, 3), ...hits.slice(5)].slice(0, 8);
}

export function registerPlaceIndexRoutes(route: Register, guards: Guards): void {
  const language = (query: URLSearchParams): Lang => query.get('lang') === 'en' ? 'en' : 'ar';
  const loadWithdrawals = async () => guards.withdrawals ? await guards.withdrawals() : [];
  route('GET', '/api/places/suggest', async ({ user, query }) => {
    const q = (query.get('q') ?? '').trim();
    if (!q || q.length > 100) return guards.fail(400, 'invalid_input');
    if (foldPlace(q).length < 2) return { hits: [] }; // one letter matches nearly everything and helps nobody
    await guards.limit(`${guards.limitKey(user.id)}:suggest`, 600, 10 * 60_000);
    const near = latLngQuery(query.get('near'));
    const lang = language(query);
    const activeW = await loadWithdrawals();
    // Collect enough canonical candidates to merge the approved runtime overlay and apply withdrawals before the public eight-result cap.
    // Only a single explicit opt-in, never a build header or an ambiguous repeated flag.
    const preview = query.getAll('localityPreview');
    const hits = searchPlaces(q, lang, near, 64, activeW, preview.length === 1 && preview[0] === '1');
    if (guards.all) {
      const added = (await approvedPlaceSuggestions({ all: guards.all })).filter(row => {
        if (!servedCity({ latitude: row.latitude, longitude: row.longitude })) return false;
        return suggestionMatchesQuery(row, q);
      }).map(row => applyPlaceWithdrawals(decorateContribution(row, lang), activeW, [row.nameAr, row.nameEn]))
        .filter((hit): hit is SuggestHit => hit !== null);
      return { hits: mergeApprovedSearchHits(hits, added, near) };
    }
    return { hits: hits.slice(0, 8) };
  });
  route('GET', '/api/places/nearby', async ({ user, query }) => {
    const at = latLngQuery(query.get('near')) ?? guards.fail(400, 'invalid_location');
    await guards.limit(`${guards.limitKey(user.id)}:nearby`, 120, 10 * 60_000);
    const lang = language(query), served = servedCity(at);
    if (!served) return { hits: [] };
    const activeW = await loadWithdrawals();
    const hits = nearbyPlaces(at, lang, 6, activeW);
    if (!guards.all) return { hits };
    const approved = (await approvedPlaceSuggestions({ all: guards.all }, served))
      .filter(row => crowKm(at, row) <= 3)
      .sort((a, b) => crowKm(at, a) - crowKm(at, b))
      .map(row => applyPlaceWithdrawals(decorateContribution(row, lang), activeW, [row.nameAr, row.nameEn]))
      .filter((hit): hit is SuggestHit => hit !== null);
    const fresh: SuggestHit[] = [];
    for (const hit of approved) {
      if (!hits.some(item => foldPlace(item.name) === foldPlace(hit.name) && crowKm(item, hit) < 0.3)
        && !fresh.some(item => foldPlace(item.name) === foldPlace(hit.name) && crowKm(item, hit) < 0.3)) fresh.push(hit);
    }
    // Two approved places always have a chance to appear; canonical OSM rows still lead and duplicates never take a slot.
    return { hits: [...hits.slice(0, 4), ...fresh.slice(0, 2), ...hits.slice(4)].slice(0, 6) };
  });
  route('GET', '/api/places/reverse', async ({ user, query }) => {
    const at = latLngQuery(query.get('at')) ?? guards.fail(400, 'invalid_location');
    await guards.limit(`${guards.limitKey(user.id)}:reverse`, 300, 10 * 60_000);
    const lang = language(query);
    const activeW = await loadWithdrawals();
    const base = pinLabel(at, lang, activeW);
    const served = servedCity(at);
    // Only a place the pin is practically on (40 m) names it, without the OSM neighbour's category or contacts;
    // the booked point stays where the pin is, never moved to the suggestion's coordinates.
    const overlay = served && guards.all
      ? await nearestApprovedOverlay(guards.all, { at, served, lang, withdrawals: activeW }) : null;
    if (overlay) {
      const { category: _category, phone: _phone, website: _website, hours: _hours, contactStatus: _cs, dataBuilt: _db, ...plain } = base;
      const { kind: _kind, ...hitRest } = overlay;
      return { ...plain, ...hitRest, latitude: at.latitude, longitude: at.longitude };
    }
    return { ...base, latitude: at.latitude, longitude: at.longitude };
  });
}
