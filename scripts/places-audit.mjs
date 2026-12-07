// Repeatable West Bank place-index & locality completeness audit CLI.
// Measures field presence, provenance, same-name branch proximity pairs, and STLMT-separated locality gaps
// against server/data/places-ps.json.gz, server/data/places-wb-curated.json, and reports/west-bank-locality-checklist.csv.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { crowKm, foldPlace, servedCity } from '../src/model.ts';
import { publicWebsite } from '../server/domain/public-url.ts';

/** Minimal RFC-4180 CSV parser for the quoted locality checklist; records malformed line numbers instead of dropping silently. */
export function parseCsv(text) {
  const rawRows = [];
  let row = [], cell = '', inQuotes = false, rowStartLine = 1, line = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rawRows.push({ line: rowStartLine, cells: row }); row = []; cell = ''; line++; rowStartLine = line; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rawRows.push({ line: rowStartLine, cells: row }); }
  if (!rawRows.length) return { rows: [], malformed: [] };
  const header = rawRows[0].cells;
  const rows = [], malformed = [];
  for (const entry of rawRows.slice(1)) {
    if (entry.cells.length !== header.length) { malformed.push(entry.line); continue; }
    rows.push(Object.fromEntries(header.map((h, i) => [h, entry.cells[i]])));
  }
  return { rows, malformed };
}

export function auditPlaces({
  archivePath = new URL('../server/data/places-ps.json.gz', import.meta.url),
  curatedPath = new URL('../server/data/places-wb-curated.json', import.meta.url),
  checklistPath = new URL('../reports/west-bank-locality-checklist.csv', import.meta.url),
} = {}) {
  const gzBytes = readFileSync(archivePath);
  const archiveSha256 = createHash('sha256').update(gzBytes).digest('hex');
  const raw = JSON.parse(gunzipSync(gzBytes).toString('utf8'));
  const curated = existsSync(curatedPath) ? JSON.parse(readFileSync(curatedPath, 'utf8')) : [];

  const activeRows = [];
  let withPhone = 0, withWebsite = 0, withHours = 0, withPhoneOrWebsite = 0, withAliases = 0, withOsmId = 0, bilingual = 0;
  for (const row of raw.places ?? []) {
    const [ar = '', en = '', lat, lng, kind, , phone = '', website = '', hours = '', , aliases = '', osmId = ''] = row;
    const cityId = servedCity({ latitude: lat, longitude: lng });
    if (!cityId) continue;
    const validSite = website ? publicWebsite(website) : '';
    if (phone) withPhone++;
    if (validSite) withWebsite++;
    if (hours) withHours++;
    if (phone || validSite) withPhoneOrWebsite++;
    if (aliases) withAliases++;
    if (osmId) withOsmId++;
    if (ar && en) bilingual++;
    activeRows.push({ name: foldPlace(ar || en), kind, latitude: lat, longitude: lng, cityId });
  }

  // Same-name POI proximity pairs: <= 100 m (node/building duplicates) vs 100-1500 m (distinct same-name branches).
  const byName = new Map();
  for (const row of activeRows) {
    if (row.kind === 'town' || row.kind === 'area' || !row.name) continue;
    const list = byName.get(row.name);
    if (list) list.push(row); else byName.set(row.name, [row]);
  }
  let sameNameUnder100m = 0, sameName100To1500m = 0;
  for (const list of byName.values()) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const km = crowKm(list[i], list[j]);
        if (km <= 0.1) sameNameUnder100m++;
        else if (km <= 1.5) sameName100To1500m++;
      }
    }
  }

  let checklist = null;
  if (existsSync(checklistPath)) {
    const { rows: csvRows, malformed } = parseCsv(readFileSync(checklistPath, 'utf8'));
    const byGov = {};
    let total = 0, stlmt = 0, nonStlmt = 0;
    let missingLocAll = 0, missingLocNonStlmt = 0, missingPoiAll = 0, missingPoiNonStlmt = 0;
    for (const r of csvRows) {
      total++;
      const isStlmt = r.geonames_feature_code === 'STLMT';
      if (isStlmt) stlmt++; else nonStlmt++;
      const missLoc = r.locality_distance_band === 'missing_>1_km';
      const missPoi = r.poi_distance_band === 'missing_>2_km';
      if (missLoc) { missingLocAll++; if (!isStlmt) missingLocNonStlmt++; }
      if (missPoi) { missingPoiAll++; if (!isStlmt) missingPoiNonStlmt++; }
      const g = byGov[r.governorate_pcode] ??= {
        governorate: r.governorate,
        total: 0,
        nonStlmt: 0,
        stlmt: 0,
        missingLocalityNonStlmt: 0,
        missingLocalityStlmt: 0,
        missingPoiNonStlmt: 0,
      };
      g.total++;
      if (isStlmt) { g.stlmt++; if (missLoc) g.missingLocalityStlmt++; }
      else { g.nonStlmt++; if (missLoc) g.missingLocalityNonStlmt++; if (missPoi) g.missingPoiNonStlmt++; }
    }
    checklist = {
      total, nonStlmt, stlmt, malformedRows: malformed,
      missingLocalityAll: missingLocAll,
      missingLocalityNonStlmt: missingLocNonStlmt,
      missingPoiAll: missingPoiAll,
      missingPoiNonStlmt: missingPoiNonStlmt,
      byGovernorate: Object.fromEntries(Object.entries(byGov).sort(([a], [b]) => a.localeCompare(b))),
    };
  }

  return {
    archive: {
      built: raw.built ?? null,
      sha256: archiveSha256,
      hasManifest: Boolean(raw.manifest),
      manifest: raw.manifest ?? null,
      rawPlaces: (raw.places ?? []).length,
      rawStreets: (raw.streets ?? []).length,
      curatedAnchors: curated.length,
    },
    activeWestBank: {
      loadedPlaces: activeRows.length,
      bilingual,
      withPhone,
      withWebsite,
      withHours,
      withPhoneOrWebsite,
      withAliases,
      withOsmId,
      sameNameUnder100m,
      sameName100To1500m,
    },
    checklist,
  };
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === self) {
  const report = auditPlaces();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const { archive, activeWestBank: wb, checklist } = report;
    console.log(`Wind places audit (built=${archive.built}, sha256=${archive.sha256.slice(0, 12)}, manifest=${archive.hasManifest})`);
    console.log(`  raw=${archive.rawPlaces} places, ${archive.rawStreets} streets, curated=${archive.curatedAnchors}`);
    console.log(`  active WB=${wb.loadedPlaces}: bilingual=${wb.bilingual}, phone=${wb.withPhone}, site=${wb.withWebsite}, hours=${wb.withHours}, phone|site=${wb.withPhoneOrWebsite}, osmId=${wb.withOsmId}`);
    console.log(`  same-name POI pairs: <=100m=${wb.sameNameUnder100m}, 100m-1.5km=${wb.sameName100To1500m}`);
    if (checklist) {
      console.log(`  checklist=${checklist.total} (${checklist.nonStlmt} non-STLMT + ${checklist.stlmt} STLMT, malformed=${checklist.malformedRows.length}): missing locality >1km=${checklist.missingLocalityNonStlmt} non-STLMT (${checklist.missingLocalityAll} total), missing POI >2km=${checklist.missingPoiNonStlmt} non-STLMT (${checklist.missingPoiAll} total)`);
      if (checklist.malformedRows.length) {
        console.error(`Malformed CSV rows at lines: ${checklist.malformedRows.join(', ')}`);
        process.exitCode = 1;
      }
    }
  }
}
