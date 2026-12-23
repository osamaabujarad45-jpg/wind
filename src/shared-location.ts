// GEO-03: a place people already have, read to one point. Pasted coordinates, shared map links and Plus Codes (Open
// Location Code) become a point for the pin to show; the customer still confirms it on the map. Pure: no network. A short
// map link (maps.app.goo.gl, goo.gl/maps) only reports that it needs resolving; the server follows it (place-link.ts)
// through the same parser, so both sides agree on what a point is. Shared by the app and the API server.
import { latinDigits, servedCity, type Point } from './model.ts';
import { citySeat, withoutCountry } from './short-code-reference-names.ts';
import cityCompetitors from './short-code-city-competitors.generated.ts';

export type SharedLocationError = 'out_of_range' | 'outside_area' | 'short_plus_code' | 'bad_plus_code' | 'bad_link';
export type SharedLocation =
  | { point: Point; source: 'coordinates' | 'map_link' | 'plus_code' }
  | { shortLink: string }
  | { error: SharedLocationError };

// Open Location Code, from the public spec: 20 digits, five pairs (latitude, longitude) at these resolutions in degrees,
// then a 5-row by 4-column grid for each character after the tenth.
const ALPHABET = '23456789CFGHJMPQRVWX';
const PAIR_RESOLUTION = [20, 1, 0.05, 0.0025, 0.000125];
const GRID_ROWS = 5, GRID_COLUMNS = 4;
const DIGITS = /^[23456789CFGHJMPQRVWX]+$/;

// Google's own hosts, then the two short-link hosts. google.<cc> covers google.ps, google.co.il, google.com.ps and so on,
// except the free-registration domains: google.tk and friends are not Google's, and anyone can register them.
const FREE_TLDS = new Set(['tk', 'ml', 'ga', 'cf', 'gq']);
const GOOGLE_HOST = /^(?:www\.)?google\.(com|(?:com?\.)?([a-z]{2}))$/;
const googleHost = (host: string) => { const m = GOOGLE_HOST.exec(host); return !!m && !FREE_TLDS.has(m[2] ?? 'com'); };
export const isAllowedMapHost = (host: string) => host === 'maps.app.goo.gl' || host === 'goo.gl' || host === 'maps.google.com' || googleHost(host);
const isShortHost = (host: string) => host === 'maps.app.goo.gl' || host === 'goo.gl';
// A link the app reads: https, no credentials or port, an allowlisted host, and a Maps path (short links always qualify).
export function isPlainMapUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !isAllowedMapHost(url.hostname)) return false;
  return isShortHost(url.hostname) || url.hostname === 'maps.google.com' || /^\/maps(\/|$)/.test(url.pathname);
}

const NUMBER = '[+-]?\\d{1,3}\\.\\d+';
const PAIR_TEXT = new RegExp(`^(${NUMBER})(?:\\s*[,،]\\s*|\\s+)(${NUMBER})$`);
const DECIMAL = new RegExp(`^${NUMBER}$`);
const PAIR_PARAM = new RegExp(`^(${NUMBER})\\s*[,،]\\s*(${NUMBER})(?:\\s*\\([^()]*\\))?$`); // "31.9,35.2(Label)"
const AT_POINT = /@(-?\d+\.\d+),(-?\d+\.\d+)/;
const URL_SHAPED = /^(?:https?:\/\/|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/)/i;

// Arabic-Indic and Persian digits and the Arabic decimal mark become ASCII; direction marks pasted with a location are dropped.
const clean = (text: string) => latinDigits(text).replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF0B]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/٫/g, '.').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

// Served area: the one bound the app and the server share (servedCity, 20 km from a city centre).
function checked(latitude: number, longitude: number, source: 'coordinates' | 'map_link' | 'plus_code'): SharedLocation {
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return { error: 'out_of_range' };
  const point = { latitude, longitude };
  return servedCity(point) ? { point, source } : { error: 'outside_area' };
}

type Code = { digits: string; sep: number; short: boolean };
// The code's significant digits, where its separator sits and whether it is short. Null when the text is not a Plus Code.
// Padded full codes (84000000+) end at the separator. After the separator a code has no characters or at least two.
function readCode(raw: string): Code | null {
  const code = raw.toUpperCase();
  const sep = code.indexOf('+');
  if (sep < 0 || code.indexOf('+', sep + 1) >= 0) return null;
  const head = code.slice(0, sep), tail = code.slice(sep + 1);
  if (sep === 2 && !tail) return null; // "HP+" names a shop, not a cell
  const real = head.replace(/0+$/, ''); // trailing zeros are padding
  if ((real && !DIGITS.test(real)) || (tail && !DIGITS.test(tail)) || tail.length === 1) return null;
  if (sep === 8) {
    const padded = real.length < 8;
    const valid = padded ? real.length >= 2 && real.length % 2 === 0 && tail === '' : true;
    return valid ? { digits: real + tail, sep, short: false } : null;
  }
  // A short code keeps two, four or six characters before the separator; shortening can leave none after it.
  const valid = [0, 2, 4, 6].includes(sep) && real.length === sep && real.length + tail.length >= 2;
  return valid ? { digits: real + tail, sep, short: true } : null;
}

const valueOf = (ch: string) => ch === '0' ? 0 : ALPHABET.indexOf(ch);

// The cell a code names. Digits 11 to 15 refine it on the grid (the spec stops at 15 significant digits); a padded code's missing pairs are zero.
function cellArea(digits: string) {
  const pairs = digits.slice(0, 10).padEnd(10, '0');
  let latitudeLo = -90, longitudeLo = -180;
  for (let i = 0; i < 5; i++) {
    latitudeLo += valueOf(pairs[2 * i]!) * PAIR_RESOLUTION[i]!;
    longitudeLo += valueOf(pairs[2 * i + 1]!) * PAIR_RESOLUTION[i]!;
  }
  let latitudeSize = PAIR_RESOLUTION[Math.min(digits.length, 10) / 2 - 1]!, longitudeSize = latitudeSize;
  for (const ch of digits.slice(10, 15)) {
    const index = ALPHABET.indexOf(ch);
    latitudeSize /= GRID_ROWS; longitudeSize /= GRID_COLUMNS;
    latitudeLo += Math.floor(index / GRID_COLUMNS) * latitudeSize;
    longitudeLo += (index % GRID_COLUMNS) * longitudeSize;
  }
  return { latitudeLo, longitudeLo, latitudeHi: latitudeLo + latitudeSize, longitudeHi: longitudeLo + longitudeSize };
}
type Area = ReturnType<typeof cellArea>;
const centre = (area: Area): Point => ({ latitude: (area.latitudeLo + area.latitudeHi) / 2, longitude: (area.longitudeLo + area.longitudeHi) / 2 });

/** The bounds of a full Plus Code's cell, or null if the text is not a full code on the earth. */
export function plusCodeArea(code: string): Area | null {
  const parsed = readCode(code);
  if (!parsed || parsed.short) return null;
  const area = cellArea(parsed.digits);
  return area.latitudeHi <= 90 && area.longitudeHi <= 180 ? area : null;
}

/** The centre of a full Plus Code's cell, e.g. 849VCWC8+R9 is the Googleplex, Mountain View. */
export function decodePlusCode(code: string): Point | null {
  const area = plusCodeArea(code);
  return area ? centre(area) : null;
}

// Five pairs of ten characters: the code for a point, before the separator is put in.
function pairCode(point: Point): string {
  const latitude = Math.min(Math.max(point.latitude, -90), 90);
  const longitude = ((point.longitude + 180) % 360 + 360) % 360;
  const latitudeUnits = Math.min(Math.floor((latitude + 90) * 8000 + 1e-6), 1439999);
  const longitudeUnits = Math.min(Math.floor(longitude * 8000 + 1e-6), 2879999);
  let out = '';
  for (const divisor of [160000, 8000, 400, 20, 1])
    out += ALPHABET[Math.floor(latitudeUnits / divisor) % 20] + ALPHABET[Math.floor(longitudeUnits / divisor) % 20];
  return out;
}

/** The full Plus Code (ten characters, eight before the separator) for a point; a point is encoded to its cell, not its centre. */
export function encodePlusCode(point: Point): string {
  const pairs = pairCode(point);
  return `${pairs.slice(0, 8)}+${pairs.slice(8)}`;
}

/**
 * A short code (CWC8+R9) read against a reference point: the reference supplies the leading characters and the nearest
 * cell wins. Short codes need a town, so the caller passes its centre. The spec's recoverNearest, in place.
 */
export function recoverPlusCode(code: string, reference: Point): Point | null {
  const parsed = readCode(code);
  if (!parsed) return null;
  if (!parsed.short) return decodePlusCode(code); // a full code needs no reference
  const supplied = 8 - parsed.sep; // characters taken from the reference
  const resolution = Math.pow(20, 2 - supplied / 2);
  const area = cellArea(pairCode(reference).slice(0, supplied) + parsed.digits);
  // The centre can land a whole cell away from the reference; move it onto the nearer cell, unless that leaves the earth.
  const nearest = (value: number, at: number, limit: number) => {
    const gap = value - at;
    if (gap > resolution / 2 && value - resolution >= -limit) return value - resolution;
    if (gap < -resolution / 2 && value + resolution <= limit) return value + resolution;
    return value;
  };
  const found = centre(area);
  const latitude = nearest(found.latitude, reference.latitude, 90), longitude = nearest(found.longitude, reference.longitude, 180);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

// Codes with a named locality must recover against that locality, not an apparent city substring.
/** Every catalogued place the label may name; empty when it names none. */
type NamedReference = (label: string) => readonly Point[];
function plusCodeRead(head: string, rest: string, lookup?: NamedReference): SharedLocation | null {
  const parsed = readCode(head);
  if (!parsed) return null;
  // A label can accompany a code, not a second location. Keep valid single-code captions,
  // but don't choose the first pin from two distinct location-shaped values.
  if (rest && privatePaste(clean(rest))) return { error: 'bad_link' };
  if (!parsed.short) {
    const point = decodePlusCode(head);
    return point ? checked(point.latitude, point.longitude, 'plus_code') : { error: 'bad_plus_code' };
  }
  if (parsed.sep === 0) return null;
  if (head.length === parsed.sep + 1) return { error: 'short_plus_code' };
  const label = withoutCountry(rest), seat = citySeat(label);
  // A canonical city name may also be a distant village in the public catalogue (generated competitor list), and a
  // village name may be shared. Take a point only when every place the label may name recovers the same cell: a code
  // with four digits before "+" (1 degree) usually does, one with two (about 5 km) does not.
  const references = seat ? [seat, ...(cityCompetitors[seat.id] ?? [])] : lookup?.(label) ?? [];
  const reference = references[0];
  if (!reference) return { error: 'short_plus_code' };
  if (!servedCity(reference)) return { error: 'outside_area' };
  const point = recoverPlusCode(head, reference);
  if (!point) return { error: 'bad_plus_code' };
  if (references.some(other => {
    const candidate = recoverPlusCode(head, other);
    return !candidate || Math.abs(candidate.latitude - point.latitude) > 1e-7 || Math.abs(candidate.longitude - point.longitude) > 1e-7;
  })) return { error: 'short_plus_code' };
  // A compact code near the repeated-cell boundary is sensitive to even small shifts in
  // reference centroid. Ask for a full code rather than choosing a cell with unstable context.
  if (parsed.sep === 2) {
    const code = encodePlusCode(point);
    for (const [lat, lng] of [[-.001,0],[.001,0],[0,-.001],[0,.001]]) {
      const neighbor = recoverPlusCode(head, { latitude: reference.latitude + lat, longitude: reference.longitude + lng });
      if (!neighbor || encodePlusCode(neighbor) !== code) return { error: 'short_plus_code' };
    }
  }
  return checked(point.latitude, point.longitude, 'plus_code');
}

export const needsLocalityReference = (value: SharedLocation | 'pending' | null) => !!value && typeof value === 'object' && 'error' in value && value.error === 'short_plus_code';
let localReference: Promise<NamedReference> | undefined;
const loadLocalReference = () => localReference ??= import('./short-code-locality-resolver.ts').then(mod => mod.namedLocalityReference).catch(error => { localReference = undefined; throw error; });
/** Lazy on-device data only; all ordinary names, full codes, and map URLs use the synchronous path. */
export async function resolveLocalitySearch(text: string): Promise<SharedLocation | 'pending' | null> {
  const initial=sharedSearchInput(text);
  if(!needsLocalityReference(initial))return initial;
  try { return sharedSearchInput(text, await loadLocalReference()); }
  catch { return initial; }
}

// Only the documented coordinate fields identify a target; zoom, center, origin and waypoints are not pins.
// These extra formats are local-only. They MUST NOT be added to the server's short-link fetch allowlist.
const badLink = (): SharedLocation => ({ error: 'bad_link' });
function oneParam(url: URL, key: string) {
  const values = url.searchParams.getAll(key);
  return values.length === 1 ? clean(values[0]!) : '';
}
function pointParam(url: URL, key: string): SharedLocation {
  const match = PAIR_PARAM.exec(oneParam(url, key));
  return match ? checked(Number(match[1]), Number(match[2]), 'map_link') : badLink();
}
function localPin(url: URL): SharedLocation | null {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (url.hostname === 'maps.apple.com') {
    if (/^\/place\/?$/.test(url.pathname)) return pointParam(url, 'coordinate');
    if (/^\/directions\/?$/.test(url.pathname)) return pointParam(url, 'destination');
    return badLink();
  }
  if (url.hostname === 'www.openstreetmap.org' || url.hostname === 'openstreetmap.org') {
    const lat = oneParam(url, 'mlat'), lon = oneParam(url, 'mlon');
    return url.pathname === '/' && DECIMAL.test(lat) && DECIMAL.test(lon)
      ? checked(Number(lat), Number(lon), 'map_link') : badLink();
  }
  return null;
}

function mapLinkRead(url: URL): SharedLocation | null {
  if (isShortHost(url.hostname)) {
    // The resolver accepts at most 300 characters. Never resolve a truncated URL.
    if (url.href.length > 300) return badLink();
    return url.pathname.length >= 7 ? { shortLink: url.href } : null;
  }
  if (/^\/maps\/dir(\/|$)/.test(url.pathname)) return pointParam(url, 'destination');
  // Google Maps may place the camera far away from the searched point. An invalid explicit target
  // must not silently fall through to a different camera point, even if that point is served.
  for (const key of ['query', 'q', 'll']) {
    if (url.searchParams.has(key)) return pointParam(url, key);
  }
  const pair = AT_POINT.exec(url.pathname);
  return pair ? checked(Number(pair[1]), Number(pair[2]), 'map_link') : badLink();
}

// A messaging app may wrap a coordinate, URL or Plus Code in a caption. Do not pull a point
// out of arbitrary prose: detect these before truncating ordinary names, then refuse ambiguous input.
const SHARED_LINK = /https?:\/\/|\bgeo:|(?:^|[^a-z0-9.-])(?:(?:www\.)?google\.[a-z.]+\/maps|maps\.(?:apple\.com|google\.com|app\.goo\.gl)\/|goo\.gl\/maps\/|(?:www\.)?openstreetmap\.org\/)/i;
const SHARED_PAIR = /[+-]?\d{1,3}\.\d+(?:\s*[,،]\s*|\s+)[+-]?\d{1,3}\.\d+/;
// Keep code-shaped but unsupported/incomplete tokens private too: e.g. +W7, RP+W or RP++W7.
// A lone plus, A+ School, C++, HP+ and 24+7 are ordinary input, not Plus Code shapes.
const S = '[023456789CFGHJMPQRVWX]', LETTER = '(?=\\d*[a-z])';
const CODE_PART = `${LETTER}${S}{2,8}\\+[a-z0-9]|${LETTER}${S}{3,8}\\+`;
const OLC_SHAPED = new RegExp(`(?:^|[^a-z0-9+])(?:${S}{2}\\++[a-z0-9]{2,3}|${S}{3,8}\\++[a-z0-9]{2,8}|${CODE_PART}|\\+${S}{2,8})(?=$|[^a-z0-9+])`, 'i');
// A code glued to its town or spaced around the plus: "CWC8+R9Ramallah", "24+W7Beita", "RP + W7 Beita".
// Letters alone around a plus are also shop names ("HP+Printer"), so a two- or three-character start needs a digit.
const LOOSE_CODE = new RegExp(`(?:^|[^a-z0-9+])(${S}{2,8})\\s*\\+\\s*(${S}{2})`, 'gi');
const looseCode = (text: string) => [...text.matchAll(LOOSE_CODE)].some(([, head = '', tail = '']) => head.length > 3 || /\d/.test(head + tail));
const TYPING_CODE = new RegExp(`^(?:${CODE_PART})$`, 'i');
const privatePaste = (text: string) => SHARED_LINK.test(text) || SHARED_PAIR.test(text) || OLC_SHAPED.test(text) || looseCode(text)
  || (text.match(/[a-z0-9]+\+[a-z0-9]*/gi) ?? []).some(token => readCode(token) !== null);

// Keep URL pastes intact for local parsing, but preserve the 100-character ordinary place search limit.
// One extra character lets the parser refuse an overlength paste instead of accepting a truncated pin.
export const LINK_INPUT_LIMIT = 2048;
export function placeInputValue(text: string) {
  return text.length <= 100 || privatePaste(clean(text)) ? text : text.slice(0, 100);
}

// Never send a private pin, partial coordinate, or unreadable URL to typeahead or public contributions.
export function sharedSearchInput(text: string, lookup?: NamedReference): SharedLocation | 'pending' | null {
  const t = clean(text);
  if (t.length > LINK_INPUT_LIMIT) return badLink();
  // A Plus Code still being typed: neither an error yet nor a name to search. Eight characters and "+" is a whole code.
  if (TYPING_CODE.test(t) && readCode(t)?.short !== false) return 'pending';
  const shared = parseSharedLocation(t, lookup);
  if (shared) return shared;
  if (privatePaste(t)) return badLink();
  return /^[+-]?\d{1,3}\.\d*(?:\s*[,،\s]\s*[+-]?\d{0,3}(?:\.\d*)?)?$/.test(t) ? 'pending' : null;
}

/**
 * What a pasted or typed place means. Null means ordinary search text (or a code still being typed).
 * An error means the text is clearly a location but cannot be used: say why, and never book it.
 */
export function parseSharedLocation(text: string, lookup?: NamedReference): SharedLocation | null {
  const t = clean(text);
  if (!t) return null;
  const pair = PAIR_TEXT.exec(t);
  if (pair) return checked(Number(pair[1]), Number(pair[2]), 'coordinates');
  if (/^https?:\/\//i.test(t) || URL_SHAPED.test(t)) {
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return null; } // still being typed
    return isPlainMapUrl(url) ? mapLinkRead(url) : localPin(url);
  }
  const head = t.split(/[\s,،]+/, 1)[0] ?? '';
  return head.includes('+') ? plusCodeRead(head, t.slice(head.length).trim(), lookup) : null;
}

const SHARE_ANY_URL = /https?:\/\/[^\s<>()[\]"']+|(?:[\w-]+\.)+[a-z]{2,}\/[^\s<>()[\]"']*/gi;

/**
 * REA 07 (G-U-52): text shared into Wind from another app (e.g. WhatsApp or Google Maps).
 * Accepts a direct coordinate pair, map link or Plus Code, or a short caption wrapping a single
 * unambiguous map URL (e.g. "Dropped pin\nhttps://maps.app.goo.gl/..."). Never guesses from prose
 * or multiple URLs (scheme-qualified, scheme-less, or wrapped in punctuation): unparseable text always yields `{ error: 'bad_link' }`.
 */
export function parseIncomingShareText(raw: string, lookup?: NamedReference): SharedLocation {
  const t = clean(raw);
  if (!t || t.length > LINK_INPUT_LIMIT) return badLink();
  const urls = (t.match(SHARE_ANY_URL) ?? []).map(u => u.replace(/[.,;:!?)\]"'>]+$/, ''));
  if (urls.length > 1) return badLink();
  const direct = parseSharedLocation(t, lookup);
  // A map app may share the code and its own short link together: both name one place, and the server reads the link.
  const link = direct && 'error' in direct && urls.length === 1 ? parseSharedLocation(urls[0]!) : null;
  if (link && 'shortLink' in link) return link;
  if (direct) return direct;
  if (urls.length === 1) {
    const parsed = parseSharedLocation(urls[0]!, lookup);
    if (parsed) return parsed;
  }
  return badLink();
}

/** Builds the Expo Router `/book` path for an Android incoming `text/plain` share. */
export function incomingShareBookPath(raw: string, seq = Date.now()): string {
  return shareBookPath(parseIncomingShareText(raw), seq);
}
/** The native share bridge waits only when a named compact code needs the local reference data. */
export async function resolveIncomingShareText(raw: string): Promise<SharedLocation> {
  let parsed = parseIncomingShareText(raw);
  if (needsLocalityReference(parsed)) {
    try { parsed = parseIncomingShareText(raw, await loadLocalReference()); } catch { /* fail closed */ }
  }
  return parsed;
}
export async function incomingShareBookPathResolved(raw: string, seq = Date.now()): Promise<string> {
  return shareBookPath(await resolveIncomingShareText(raw), seq);
}
function shareBookPath(parsed: SharedLocation, seq: number): string {
  const tag = `sharedSeq=${encodeURIComponent(String(seq))}`;
  if ('point' in parsed) {
    return `/book?sharedLat=${encodeURIComponent(String(parsed.point.latitude))}&sharedLng=${encodeURIComponent(String(parsed.point.longitude))}&${tag}`;
  }
  if ('shortLink' in parsed) {
    return `/book?sharedLink=${encodeURIComponent(parsed.shortLink)}&${tag}`;
  }
  return `/book?sharedError=${encodeURIComponent(parsed.error)}&${tag}`;
}
