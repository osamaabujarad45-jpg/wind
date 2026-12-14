// Offline research helper. No network or writes, and not a release/test runner.
// Usage: node reports/west-bank-gap-probe.mjs <PS.txt> <alternateNamesV2-PS.txt>
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseCsv } from '../server/domain/locality-crosswalk.ts';
import { placeNameKeys, suggestPlaces } from '../server/domain/place-index.ts';
import { crowKm, servedCity } from '../src/model.ts';

const [geoPath, alternatesPath] = process.argv.slice(2);
if (!geoPath || !alternatesPath) throw new Error('Supply the matching read-only GeoNames snapshots; see triage report.');
const recovery = new Set(['283579', '282387', '283119', '7890747', '7891144', '7893006']);
const locality = ['town', 'area'];
const text = path => readFileSync(path, 'utf8');
const here = path => new URL(path, import.meta.url);
const { rows, malformed } = parseCsv(text(here('./west-bank-locality-checklist.csv')));
if (malformed.length) throw new Error('Malformed checklist: ' + malformed);
const reference = new Map(text(geoPath).split(/\r?\n/).map(row => row.split('\t')).map(cols => [cols[0], cols]));
const alternates = new Map();
for (const row of text(alternatesPath).split(/\r?\n/)) {
  const [, id, lang, name, , , , historic] = row.split('\t');
  if (historic === '1' || !['ar', 'en'].includes(lang) || !name) continue;
  const list = alternates.get(id) ?? { ar: [], en: [] };
  list[lang].push(name);
  alternates.set(id, list);
}
const archive = JSON.parse(gunzipSync(readFileSync(here('../server/data/places-ps.json.gz'))));
const curated = JSON.parse(text(here('../server/data/places-wb-curated.json')));
const rawRows = archive.places.map(([ar, en, latitude, longitude, kind, , , , , , alias = '', id]) => ({
  ar, en, latitude, longitude, kind, id: id ? 'osm:' + id : null, aliases: alias.split('|'), source: 'osm',
}));
const curatedRows = curated.map(({ ar, en, lat: latitude, lng: longitude, kind, aliases = [] }) => ({
  ar, en, latitude, longitude, kind, id: null, aliases, source: 'curated',
}));
const localityRows = [...rawRows, ...curatedRows].filter(h => locality.includes(h.kind));
const prepared = localityRows.map(h => ({ ...h, keys: new Set([h.ar, h.en, ...h.aliases].flatMap(placeNameKeys)) }));
const display = (h, d) => [h.id, h.ar, h.en, h.kind, h.latitude, h.longitude, Math.round(d * 1000), servedCity(h), h.source];
const output = [];
for (const r of rows) {
  const id = r.geonames_id, query = r.locality_label;
  if (r.geonames_feature_code === 'STLMT' || recovery.has(id)) continue;
  const results = suggestPlaces(query, 'en', null, 5);
  if (results.some(h => locality.includes(h.kind))) continue;
  const cols = reference.get(id);
  if (!cols || cols[1] !== query) throw new Error('GeoNames snapshot does not match ' + id);
  const point = { latitude: Number(cols[4]), longitude: Number(cols[5]) };
  const alt = alternates.get(id) ?? { ar: [], en: [] };
  const keys = new Set([query, cols[2], ...alt.ar, ...alt.en].flatMap(placeNameKeys));
  const scans = prepared.map(h => ({ h, d: crowKm(h, point) })).sort((a, b) => a.d - b.d);
  const nameHits = scans.filter(x => [...keys].some(k => x.h.keys.has(k)));
  const arProbes = [...new Set(alt.ar)].flatMap(q => suggestPlaces(q, 'ar', null, 5).filter(h => locality.includes(h.kind))
    .map(h => [q, h.placeKey, h.name, h.kind, Math.round(crowKm(h, point) * 1000)]));
  output.push({
    id, query, governorate: r.governorate, band: r.locality_distance_band, ar: [...new Set(alt.ar)],
    status: results.length ? 'POI-only' : 'No hit',
    prior: results[0] ? [results[0].placeKey, results[0].name, results[0].kind] : null,
    served: servedCity(point),
    nearest: scans.slice(0, 3).map(x => display(x.h, x.d)),
    nameMatchCount: nameHits.length, nameMatches: nameHits.slice(0, 3).map(x => display(x.h, x.d)),
    arProbes,
  });
}
if (output.length !== 55) throw new Error('Expected exact 55 remaining gaps; got ' + output.length);
console.log(JSON.stringify({ surveyed: { raw: rawRows.length, curated: curatedRows.length, rawAndCuratedLocalityRows: prepared.length }, output }));
