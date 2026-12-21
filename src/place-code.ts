// Phase 23 (L1): Wind Place Codes — Palestine-first <=4m grid code with GF(32) checksum.
// Format: WD-<CITY3>-<XXXX>-<XXXC> (e.g. WD-RAM-7K4M-9P2X).
// Pure, offline-safe, deterministic, zero external dependencies.
import { servedCity, type CityId, type Point } from './model.ts';

// Bounding box covering Palestine + Jordan/Levant corridor (~444 km x 190 km).
const LAT_MIN = 29.4;
const LAT_MAX = 33.4;
const LNG_MIN = 34.1;
const LNG_MAX = 36.1;

// 17 bits latitude (~3.39 m cell) + 16 bits longitude (~2.88 m cell at 32N) => <=2.23 m center error (< 4 m).
const LAT_BITS = 17;
const LNG_BITS = 16;
const LAT_STEPS = 1 << LAT_BITS; // 131,072
const LNG_STEPS = 1 << LNG_BITS; // 65,536
export const PLACE_CODE_PRECISION_METERS = 4;

// Standard Crockford Base32 alphabet (omits I, L, O, U to eliminate visual & vocal confusion).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHAR_TO_VAL = new Map<string, number>([...ALPHABET].map((ch, idx) => [ch, idx]));

const CITY_TO_PREFIX: Readonly<Record<CityId, string>> = {
  ramallah: 'RAM',
  bireh: 'BIR',
  nablus: 'NAB',
  hebron: 'HEB',
  bethlehem: 'BTH',
  jenin: 'JEN',
  tulkarm: 'TLK',
  qalqilya: 'QLQ',
  jericho: 'JER',
  salfit: 'SLF',
  tubas: 'TBS',
  jerusalem: 'JRS',
  gaza: 'GZA',
  deir_albalah: 'DBL',
  khan_younis: 'KYN',
  rafah: 'RFH',
};

const PREFIX_TO_CITY: Readonly<Record<string, CityId>> = Object.fromEntries(
  Object.entries(CITY_TO_PREFIX).map(([id, prefix]) => [prefix, id as CityId]),
) as Record<string, CityId>;

/** Multiply by x in GF(2^5) modulo irreducible polynomial x^5 + x^2 + 1 (0x25). */
function gf32MulX(v: number): number {
  const shifted = v << 1;
  return (shifted & 0x20) ? (shifted ^ 0x25) & 0x1f : shifted & 0x1f;
}

/** GF(32) polynomial checksum over city prefix + 7 payload symbols (detects 100% single-char & adjacent transposition errors). */
function gf32Checksum(prefix: string, payload: string): string {
  let acc = 0;
  for (const ch of prefix) {
    acc = gf32MulX(acc) ^ (ch.charCodeAt(0) & 0x1f);
  }
  for (const ch of payload) {
    const val = CHAR_TO_VAL.get(ch);
    if (val === undefined) throw new Error('invalid_place_code_symbol');
    acc = gf32MulX(acc) ^ val;
  }
  // One final shift by alpha gives the last payload symbol weight alpha (vs weight 1 on check),
  // so swapping the last payload symbol with the check symbol changes the syndrome by (alpha ^ 1)(a ^ b) != 0.
  return ALPHABET[gf32MulX(acc)]!;
}

/** Normalize user input: uppercase, trim, fold Crockford lookalikes (I/L->1, O->0) in payload/check, re-hyphenate. */
export function normalizePlaceCode(raw: string): string {
  const clean = String(raw ?? '').trim().toUpperCase().replace(/[\s_]+/g, '-');
  const bare = clean.replace(/-/g, '');
  if (!bare.startsWith('WD') || bare.length !== 13) return clean;
  const prefix = bare.slice(2, 5);
  const body = bare.slice(5, 13).replace(/[IL]/g, '1').replace(/O/g, '0');
  return `WD-${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

/** Encode a valid point inside the Wind Levant bounding box into a <=4m Wind Place Code. */
export function encodePlaceCode(point: Point, cityId?: CityId): string {
  const { latitude, longitude } = point;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('invalid_point');
  if (latitude < LAT_MIN || latitude >= LAT_MAX || longitude < LNG_MIN || longitude >= LNG_MAX) {
    throw new Error('point_outside_place_code_bounds');
  }
  const latIdx = Math.min(LAT_STEPS - 1, Math.max(0, Math.floor(((latitude - LAT_MIN) / (LAT_MAX - LAT_MIN)) * LAT_STEPS)));
  const lngIdx = Math.min(LNG_STEPS - 1, Math.max(0, Math.floor(((longitude - LNG_MIN) / (LNG_MAX - LNG_MIN)) * LNG_STEPS)));
  // Pack 33 bits into BigInt (2 high reserved version bits = 00): total 35 bits -> 7 Base32 symbols.
  let packed = (BigInt(latIdx) << BigInt(LNG_BITS)) | BigInt(lngIdx);
  const chars: string[] = new Array(7);
  for (let i = 6; i >= 0; i--) {
    chars[i] = ALPHABET[Number(packed & 31n)]!;
    packed >>= 5n;
  }
  const payload = chars.join('');
  const resolvedCity = cityId ?? servedCity(point);
  const prefix = resolvedCity ? CITY_TO_PREFIX[resolvedCity] : 'PAL';
  const check = gf32Checksum(prefix, payload);
  return `WD-${prefix}-${payload.slice(0, 4)}-${payload.slice(4, 7)}${check}`;
}

export type DecodedPlaceCode = {
  code: string;
  cityId: CityId | null;
  point: Point;
  precisionMeters: number;
};

/** Decode and checksum-verify a Wind Place Code. Returns null on any format or GF(32) checksum failure. */
export function decodePlaceCode(raw: string): DecodedPlaceCode | null {
  const code = normalizePlaceCode(raw);
  const match = /^WD-([A-Z]{3})-([0-9A-HJKMNP-TV-Z]{4})-([0-9A-HJKMNP-TV-Z]{3})([0-9A-HJKMNP-TV-Z])$/.exec(code);
  if (!match) return null;
  const [, prefix, part1, part2, check] = match;
  if (prefix !== 'PAL' && !PREFIX_TO_CITY[prefix]) return null;
  const payload = `${part1}${part2}`;
  if (gf32Checksum(prefix, payload) !== check) return null;
  let packed = 0n;
  for (const ch of payload) {
    const val = CHAR_TO_VAL.get(ch);
    if (val === undefined) return null;
    packed = (packed << 5n) | BigInt(val);
  }
  // Top 2 version bits must be 0 for v1 codes.
  if ((packed >> 33n) !== 0n) return null;
  const lngIdx = Number(packed & BigInt(LNG_STEPS - 1));
  const latIdx = Number((packed >> BigInt(LNG_BITS)) & BigInt(LAT_STEPS - 1));
  const latitude = LAT_MIN + ((latIdx + 0.5) / LAT_STEPS) * (LAT_MAX - LAT_MIN);
  const longitude = LNG_MIN + ((lngIdx + 0.5) / LNG_STEPS) * (LNG_MAX - LNG_MIN);
  const point: Point = {
    latitude: Math.round(latitude * 1_000_000) / 1_000_000,
    longitude: Math.round(longitude * 1_000_000) / 1_000_000,
  };
  return {
    code,
    cityId: PREFIX_TO_CITY[prefix] ?? servedCity(point),
    point,
    precisionMeters: PLACE_CODE_PRECISION_METERS,
  };
}

/** True when `raw` decodes cleanly and passes GF(32) checksum validation. */
export const isValidPlaceCode = (raw: string): boolean => decodePlaceCode(raw) !== null;
