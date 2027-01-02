// Builds server/data/places-ps.json.gz, the place index behind /api/places/suggest and /api/places/reverse, from an
// OpenStreetMap extract. Rerun when OSM has improved enough to matter (data © OpenStreetMap contributors, ODbL):
//   curl -L -o ip.pbf https://download.geofabrik.de/asia/israel-and-palestine-latest.osm.pbf
//   npm i --no-save osm-pbf-parser && node scripts/build-places-index.mjs ip.pbf
// Keeps what is inside the outlines below and has an Arabic or Latin name; Hebrew-only names are dropped, while
// multilingual rows (such as East Jerusalem) retain their clean name:ar / name:en / alt_name tags.
import { createHash } from 'node:crypto';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicWebsite } from '../server/domain/public-url.ts'; // the rule a customer's suggested website meets (Node 24 runs .ts)

const ARABIC = /[؀-ۿ]/, LATIN = /[A-Za-z]/, HEBREW = /[֐-׿]/, HAS_LETTER = /\p{L}/u;
// Direction marks and vowel signs come from copied text; OSM also has places named only with their kind.
const clean = v => typeof v === 'string' ? v.replace(/[​-‏‪-‮⁦-⁩﻿ً-ٰٟ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) : '';
const RAW_CATEGORY_SKIP = new Set(['yes', 'no', 'true', 'false']);
const LAWFUL_CROSSING = /معبر\s+الكرام[ةه]|جسر\s+الملك\s+حسين|allenby\s+bridge|king\s+hussein\s+bridge|karama\s+crossing/i;
const CHECKPOINT_NOISE = /حاجز|ممغنط|معبر|\b(?:checkpoint|check\s*point|blocker|border[\s_-]?control|cross[\s_-]?border)\b/i;

export const detail = (tags, field) => {
  const safe = value => clean(value).replace(/[<>\"]/g, '');
  if (field === 'phone') {
    const value = tags.phone ?? tags['contact:phone'];
    if (!value) return '';
    return safe(value.replace(/^\s*(?:tel:|https?:\/\/)/i, '').replace(/[^+0-9()\s./;-]/g, '').replace(/;\s*/g, ' · '));
  }
  if (field === 'website') {
    // Parsed and checked whole (up to 240 characters), never cut at 90: an e-mail, an IP address or a cut link is left out.
    return publicWebsite(tags.website ?? tags['contact:website']);
  }
  if (field === 'hours') {
    // Kept whole up to 120 characters (the suggestion form's limit) or left out: a rule cut at 90 can show a wrong time.
    const value = typeof tags.opening_hours === 'string' ? tags.opening_hours.replace(/\s+/g, ' ').trim() : '';
    return value.length <= 120 ? value.replace(/[<>"]/g, '') : '';
  }
  const candidates = [tags.amenity, tags.shop, tags.tourism, tags.office, tags.leisure, tags.craft, tags.historic, tags.healthcare, tags.building];
  for (const raw of candidates) {
    const value = safe(raw).toLowerCase();
    if (value && !RAW_CATEGORY_SKIP.has(value)) return value;
  }
  if (tags.highway === 'bus_stop' || tags.public_transport === 'station') return 'bus_station';
  return '';
};

const GENERIC = new Set(['مسجد', 'جامع', 'بقالة', 'مدرسة', 'صيدلية', 'مني ماركت', 'ميني ماركت', 'سوبر ماركت', 'مخبز', 'مطعم', 'كافيه', 'مقهى', 'محل', 'روضة', 'بنك', 'عيادة', 'مقبرة', 'mosque', 'school', 'shop', 'market', 'pharmacy', 'restaurant', 'cafe']);
const validPart = value => value.length >= 2 && HAS_LETTER.test(value) && !HEBREW.test(value) && !GENERIC.has(value.toLowerCase());
const splitAlias = value => clean(value).split(/[;|]/).map(s => s.trim()).filter(validPart);

export function names(tags) {
  // Extract name:ar and name:en BEFORE inspecting tags.name so Hebrew default names in East Jerusalem never drop AR/EN rows.
  const rawAr = clean(tags['name:ar']);
  const rawEn = clean(tags['name:en']);
  const rawName = clean(tags.name);
  const safeName = HEBREW.test(rawName) ? '' : rawName;
  const arCandidate = validPart(rawAr) ? rawAr : (ARABIC.test(safeName) && validPart(safeName) ? safeName : '');
  const enCandidate = validPart(rawEn) ? rawEn : (LATIN.test(safeName) && validPart(safeName) ? safeName : '');

  const aliasList = [];
  const seen = new Set([arCandidate.toLowerCase(), enCandidate.toLowerCase()].filter(Boolean));
  for (const key of ['alt_name', 'alt_name:ar', 'alt_name:en', 'short_name', 'short_name:ar', 'short_name:en', 'loc_name', 'loc_name:ar', 'loc_name:en']) {
    if (!tags[key]) continue;
    for (const part of splitAlias(tags[key])) {
      const lower = part.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      aliasList.push(part);
    }
  }
  const ar = arCandidate || aliasList.find(a => ARABIC.test(a)) || '';
  const en = enCandidate || aliasList.find(a => LATIN.test(a)) || '';
  if (!ar && !en) return null;
  const combined = `${ar} ${en}`;
  if (CHECKPOINT_NOISE.test(combined) && !LAWFUL_CROSSING.test(combined)) return null;
  const aliases = aliasList.filter(a => a !== ar && a !== en).slice(0, 6).join('|').replace(/[<>"]/g, '');
  return { ar, en, aliases };
}

// Coarse West Bank (with East Jerusalem) and Gaza outlines, a little outside the 1949 line: a served circle also covers
// towns across it, and those are not place suggestions yet. OSM's own Palestine relation only holds Areas A and B.
const OUTLINES = [
  [[35.19,32.54],[35.26,32.56],[35.39,32.53],[35.57,32.40],[35.58,32.20],[35.57,32.00],[35.55,31.85],[35.50,31.75],[35.46,31.50],[35.40,31.35],[35.22,31.34],[35.10,31.35],[34.95,31.33],[34.87,31.39],[34.87,31.47],[34.93,31.55],[34.93,31.62],[35.00,31.70],[35.02,31.74],[35.20,31.74],[35.21,31.80],[35.10,31.83],[34.98,31.85],[35.00,31.90],[35.00,31.97],[34.98,32.05],[34.96,32.12],[34.96,32.19],[35.00,32.26],[35.00,32.32],[35.04,32.39],[35.08,32.46],[35.13,32.50]],
  [[34.19,31.30],[34.26,31.21],[34.40,31.35],[34.56,31.54],[34.50,31.61],[34.47,31.60]],
];
const inside = (lat, lng) => OUTLINES.some(ring => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
});
// Search rank (lower first) and the short kind the app shows an icon for. Unlisted amenities are ordinary POIs.
const PLACE = { city: 0, town: 0, village: 1, suburb: 1, neighbourhood: 2, quarter: 2, hamlet: 2, locality: 3, isolated_dwelling: 4, square: 2 };
const MAJOR = new Set(['hospital', 'university', 'college', 'bus_station', 'marketplace', 'townhall', 'courthouse', 'police', 'fuel', 'clinic', 'school', 'mosque', 'place_of_worship', 'bank', 'pharmacy']);
const EXCLUDED_BARRIERS = new Set(['border_control', 'checkpoint', 'sally_port']);

export function classify(tags) {
  if (tags.military || EXCLUDED_BARRIERS.has(tags.barrier)) return null; // positioned by the Roads screen, never offered as a destination
  if (tags.junction === 'roundabout' || tags.place === 'square') return { rank: 2, kind: 'junction' };
  if (tags.highway === 'bus_stop' || tags.public_transport === 'station') return { rank: 2, kind: 'transit' };
  if (tags.place && PLACE[tags.place] !== undefined) return { rank: PLACE[tags.place], kind: tags.place === 'city' || tags.place === 'town' || tags.place === 'village' ? 'town' : 'area' };
  if (tags.amenity) {
    const kind = { hospital: 'health', clinic: 'health', doctors: 'health', pharmacy: 'health', dentist: 'health', university: 'education', college: 'education', school: 'education', kindergarten: 'education',
      mosque: 'worship', place_of_worship: 'worship', restaurant: 'food', cafe: 'food', fast_food: 'food', bank: 'bank', atm: 'bank', fuel: 'fuel', bus_station: 'transit', taxi: 'transit' }[tags.amenity] ?? 'poi';
    return { rank: MAJOR.has(tags.amenity) ? 2 : 3, kind };
  }
  if (tags.shop) return { rank: tags.shop === 'mall' || tags.shop === 'supermarket' ? 2 : 3, kind: 'shop' };
  if (tags.junction || tags.highway === 'traffic_signals') return { rank: 2, kind: 'junction' };
  if (tags.healthcare) return { rank: 2, kind: 'health' };
  if (tags.tourism || tags.historic) return { rank: 3, kind: 'poi' };
  if (tags.office || tags.leisure || tags.craft) return { rank: 3, kind: 'poi' };
  if (tags.building && tags.building !== 'yes' && tags.building !== 'house') return { rank: 3, kind: 'poi' };
  if (tags.landuse === 'industrial' || tags.landuse === 'commercial') return { rank: 3, kind: 'poi' }; // named sites, not neighbourhoods
  return null;
}

const strCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Deterministic sort + tight dedupe: preserves distinct same-name branches (> ~110 m apart) and exact OSM IDs. */
export function dedupePlaces(pois) {
  const sorted = [...pois].sort((a, b) =>
    (a[5] - b[5])
    || strCmp(a[0] || '', b[0] || '')
    || strCmp(a[1] || '', b[1] || '')
    || (a[2] - b[2])
    || (a[3] - b[3])
    || strCmp(a[11] || '', b[11] || ''));
  const seen = new Set();
  const seenOsm = new Set();
  return sorted.filter(p => {
    const osmId = p[11] || '';
    if (osmId) {
      if (seenOsm.has(osmId)) return false;
      seenOsm.add(osmId);
    }
    const precision = p[4] === 'town' || p[4] === 'area' ? 2 : 3; // ~1.1 km for towns/areas, ~110 m for building+node POI duplicates
    const key = `${p[4] === 'town' || p[4] === 'area' ? 'area' : 'poi'}:${(p[0] || p[1]).toLowerCase()}:${p[2].toFixed(precision)},${p[3].toFixed(precision)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Deterministic build date: explicit override or the pinned input PBF's mtime (never wall-clock Date.now). */
export function resolveBuiltDate(file, envBuilt = process.env.WIND_PLACES_BUILT) {
  if (envBuilt && /^\d{4}-\d{2}-\d{2}$/.test(envBuilt.trim())) return envBuilt.trim();
  return statSync(file).mtime.toISOString().slice(0, 10);
}

/** Deterministic archive payload with ODbL provenance manifest (backward-compatible with 10/11-field readers). */
export function buildArchivePayload({ places, streets, points, built, sourceFile = '', sourceSha256 = '' }) {
  return {
    built,
    manifest: {
      schemaVersion: 2,
      built,
      sourceFile: sourceFile ? basename(sourceFile) : '',
      sourceSha256,
      licence: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
      counts: { places: places.length, streets: streets.length, streetSamples: Math.floor(points.length / 3) },
    },
    places,
    streets,
    points,
  };
}

/** Maximum degree step (~55 m) between street reverse-geocode samples, well inside pinLabel's 120 m street match radius. */
export const STREET_SAMPLE_STEP = 0.0005;

/** Emits street polyline samples spaced at most `step` degrees apart, interpolating long straight OSM segments. */
export function sampleStreetLine(line, step = STREET_SAMPLE_STEP) {
  const samples = [];
  if (!Array.isArray(line) || !line.length) return samples;
  const push = (lat, lng) => { samples.push(+lat.toFixed(5), +lng.toFixed(5)); };
  let last = line[0];
  push(last[0], last[1]);
  for (let i = 1; i < line.length; i++) {
    const next = line[i];
    const span = Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]);
    if (span < step) continue;
    const chunks = Math.max(1, Math.ceil(span / step));
    for (let k = 1; k <= chunks; k++) {
      push(last[0] + (next[0] - last[0]) * (k / chunks), last[1] + (next[1] - last[1]) * (k / chunks));
    }
    last = next;
  }
  const end = line[line.length - 1];
  if (Math.abs(end[0] - last[0]) + Math.abs(end[1] - last[1]) > 1e-6) push(end[0], end[1]);
  return samples;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === self) {
  const require = createRequire(import.meta.url);
  const parser = require('osm-pbf-parser');
  const file = process.argv[2];
  if (!file) throw new Error('usage: build-places-index.mjs <extract.osm.pbf>');

  const sourceSha256 = await new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', chunk => hash.update(chunk)).on('end', () => resolveHash(hash.digest('hex'))).on('error', reject);
  });

  const coords = new Map(); // node id -> [lat, lng], only inside the served area
  const pois = [], roads = [];
  const add = (tags, lat, lng, osmId = '') => {
    const n = names(tags), c = n && classify(tags);
    if (n && c) {
      const tuple = [n.ar, n.en, +lat.toFixed(5), +lng.toFixed(5), c.kind, c.rank,
        detail(tags, 'phone'), detail(tags, 'website'), detail(tags, 'hours'), detail(tags, 'category')];
      if (n.aliases || osmId) tuple.push(n.aliases || '');
      if (osmId) tuple.push(osmId);
      pois.push(tuple);
    }
  };
  await new Promise((resolveDone, reject) => {
    createReadStream(file).pipe(parser()).pipe(new Writable({ objectMode: true, write(items, _, next) {
      for (const item of items) {
        if (item.type === 'node') {
          if (!inside(item.lat, item.lon)) continue;
          coords.set(item.id, [item.lat, item.lon]);
          if (Object.keys(item.tags).length) add(item.tags, item.lat, item.lon, `n${item.id}`);
        } else if (item.type === 'way') {
          const line = item.refs.map(id => coords.get(id)).filter(Boolean);
          if (!line.length) continue;
          const [lat, lng] = line[line.length >> 1];
          // Named roundabouts and public_transport stations on highway ways are landmarks/POIs, not street lines.
          if (item.tags.junction === 'roundabout' || item.tags.public_transport === 'station') {
            add(item.tags, lat, lng, `w${item.id}`);
          } else if (item.tags.highway) {
            if (item.tags.military || EXCLUDED_BARRIERS.has(item.tags.barrier)) continue;
            const n = names(item.tags);
            if (!n) continue;
            roads.push({ ar: n.ar, en: n.en, samples: sampleStreetLine(line) });
          } else add(item.tags, lat, lng, `w${item.id}`);
        }
      }
      next();
    } })).on('finish', resolveDone).on('error', reject);
  });

  const places = dedupePlaces(pois);
  roads.sort((a, b) => strCmp(a.ar || a.en, b.ar || b.en) || (a.samples[0] - b.samples[0]) || (a.samples[1] - b.samples[1]));
  const streetIndex = new Map(), streets = [], points = [];
  for (const road of roads) {
    const key = road.ar || road.en;
    let i = streetIndex.get(key);
    if (i === undefined) { i = streets.length; streetIndex.set(key, i); streets.push([road.ar, road.en]); }
    for (let k = 0; k < road.samples.length; k += 2) points.push(i, road.samples[k], road.samples[k + 1]);
  }
  const built = resolveBuiltDate(file);
  const payload = buildArchivePayload({ places, streets, points, built, sourceFile: file, sourceSha256 });
  const out = gzipSync(JSON.stringify(payload), { level: 9 });
  writeFileSync(new URL('../server/data/places-ps.json.gz', import.meta.url), out);
  console.log(`${places.length} places, ${streets.length} streets, ${points.length / 3} street samples, ${(out.length / 1e6).toFixed(2)} MB (sha256=${sourceSha256.slice(0, 12)})`);
}
