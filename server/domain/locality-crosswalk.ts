// West Bank 11-governorate locality crosswalk & live search recall evaluator (Phase 2 of WEST-BANK-MAP-COMPLETENESS-PLAN).
// Strictly separates GeoNames non-STLMT Palestinian localities from STLMT rows and classifies live suggestPlaces() hits
// into exact locality matches, locality candidates, POI-only hits, and unmatched gaps with per-governorate metrics and p50/p95 latency.
import { existsSync, readFileSync } from 'node:fs';
import { foldPlace } from '../../src/model.ts';
import { placeNameKeys, suggestPlaces, type SuggestHit } from './place-index.ts';

export type CsvParseResult = { rows: Record<string, string>[]; malformed: number[] };

/** Minimal RFC-4180 CSV parser for the quoted locality checklist; records 1-based malformed line numbers instead of dropping silently. */
export function parseCsv(text: string): CsvParseResult {
  const rawRows: { line: number; cells: string[] }[] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let rowStartLine = 1;
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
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
  const header = rawRows[0]!.cells;
  const rows: Record<string, string>[] = [];
  const malformed: number[] = [];
  for (const entry of rawRows.slice(1)) {
    if (entry.cells.length !== header.length) { malformed.push(entry.line); continue; }
    rows.push(Object.fromEntries(header.map((h, i) => [h, entry.cells[i] ?? ''])));
  }
  return { rows, malformed };
}

export type CrosswalkStatus = 'matched_exact' | 'matched_locality_candidate' | 'matched_poi_only' | 'unmatched';

export type CrosswalkEntry = {
  geonamesId: string;
  localityLabel: string;
  foldedLabel: string;
  governorate: string;
  governoratePcode: string;
  featureCode: string;
  baselineDistanceBand: string;
  status: CrosswalkStatus;
  topHitName: string | null;
  topHitKind: SuggestHit['kind'] | null;
  topHitPlaceKey: string | null;
  latencyMs: number;
};

export type GovernorateCrosswalkSummary = {
  governorate: string;
  total: number;
  nonStlmt: number;
  stlmt: number;
  matchedExact: number;
  matchedLocalityCandidate: number;
  matchedPoiOnly: number;
  unmatched: number;
  localityRecallAt5: number;
  anyHitRecallAt5: number;
};

export type LocalityCrosswalkReport = {
  denominator: {
    source: string;
    total: number;
    nonStlmt: number;
    stlmt: number;
    malformedRows: number[];
    governorateCount: number;
  };
  nonStlmtMetrics: {
    matchedExact: number;
    matchedLocalityCandidate: number;
    matchedPoiOnly: number;
    unmatched: number;
    localityRecallAt5: number;
    anyHitRecallAt5: number;
    p50Ms: number;
    p95Ms: number;
  };
  byGovernorate: Record<string, GovernorateCrosswalkSummary>;
  unmatchedSample: CrosswalkEntry[];
};

const isLocalityHit = (hit: SuggestHit) => hit.kind === 'town' || hit.kind === 'area';

function classifyHits(query: string, hits: readonly SuggestHit[]): { status: CrosswalkStatus; matched: SuggestHit | null } {
  if (!hits.length) return { status: 'unmatched', matched: null };
  const qKeys = new Set(placeNameKeys(query));
  for (const hit of hits) {
    if (!isLocalityHit(hit)) continue;
    const hitKeys = placeNameKeys(hit.name);
    if (hitKeys.some(k => qKeys.has(k))) return { status: 'matched_exact', matched: hit };
  }
  const locality = hits.find(isLocalityHit);
  if (locality) return { status: 'matched_locality_candidate', matched: locality };
  return { status: 'matched_poi_only', matched: hits[0]! };
}

function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Math.round(sorted[idx]! * 100) / 100;
}

const roundRate = (num: number, den: number) => den > 0 ? Math.round((num / den) * 1000) / 1000 : 0;

/** Evaluates live West Bank locality search recall and deterministic crosswalk status across all 11 OCHA governorates. */
export function evaluateLocalityCrosswalk({
  checklistPath = new URL('../../reports/west-bank-locality-checklist.csv', import.meta.url),
  limit = 5,
}: {
  checklistPath?: URL | string;
  limit?: number;
} = {}): LocalityCrosswalkReport {
  if (!existsSync(checklistPath)) throw new Error(`missing_locality_checklist:${String(checklistPath)}`);
  const { rows, malformed } = parseCsv(readFileSync(checklistPath, 'utf8'));

  // Warm the in-memory index before timing individual queries so cold startup gzip decompression is not mixed into query p95.
  suggestPlaces('tulkarm', 'en', null, 1);

  const byGov: Record<string, GovernorateCrosswalkSummary> = {};
  const latencies: number[] = [];
  const unmatchedEntries: CrosswalkEntry[] = [];
  let total = 0, nonStlmt = 0, stlmt = 0;
  let matchedExact = 0, matchedLocalityCandidate = 0, matchedPoiOnly = 0, unmatched = 0;

  for (const r of rows) {
    total++;
    const pcode = r.governorate_pcode || 'UNKNOWN';
    const g = byGov[pcode] ??= {
      governorate: r.governorate || pcode,
      total: 0,
      nonStlmt: 0,
      stlmt: 0,
      matchedExact: 0,
      matchedLocalityCandidate: 0,
      matchedPoiOnly: 0,
      unmatched: 0,
      localityRecallAt5: 0,
      anyHitRecallAt5: 0,
    };
    g.total++;
    if (r.geonames_feature_code === 'STLMT') {
      stlmt++;
      g.stlmt++;
      continue;
    }
    nonStlmt++;
    g.nonStlmt++;

    const query = r.locality_label || '';
    const t0 = performance.now();
    const hits = suggestPlaces(query, 'en', null, limit);
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    latencies.push(latencyMs);

    const { status, matched } = classifyHits(query, hits);
    if (status === 'matched_exact') { matchedExact++; g.matchedExact++; }
    else if (status === 'matched_locality_candidate') { matchedLocalityCandidate++; g.matchedLocalityCandidate++; }
    else if (status === 'matched_poi_only') { matchedPoiOnly++; g.matchedPoiOnly++; }
    else {
      unmatched++;
      g.unmatched++;
      unmatchedEntries.push({
        geonamesId: r.geonames_id || '',
        localityLabel: query,
        foldedLabel: foldPlace(query),
        governorate: g.governorate,
        governoratePcode: pcode,
        featureCode: r.geonames_feature_code || '',
        baselineDistanceBand: r.locality_distance_band || '',
        status,
        topHitName: matched?.name ?? null,
        topHitKind: matched?.kind ?? null,
        topHitPlaceKey: matched?.placeKey ?? null,
        latencyMs,
      });
    }
  }

  const sortedGovs: Record<string, GovernorateCrosswalkSummary> = {};
  for (const pcode of Object.keys(byGov).sort((a, b) => a.localeCompare(b))) {
    const g = byGov[pcode]!;
    g.localityRecallAt5 = roundRate(g.matchedExact + g.matchedLocalityCandidate, g.nonStlmt);
    g.anyHitRecallAt5 = roundRate(g.nonStlmt - g.unmatched, g.nonStlmt);
    sortedGovs[pcode] = g;
  }
  latencies.sort((a, b) => a - b);

  return {
    denominator: {
      source: 'reports/west-bank-locality-checklist.csv (GeoNames PS.txt non-STLMT separated from STLMT across 11 OCHA governorates)',
      total,
      nonStlmt,
      stlmt,
      malformedRows: malformed,
      governorateCount: Object.keys(sortedGovs).length,
    },
    nonStlmtMetrics: {
      matchedExact,
      matchedLocalityCandidate,
      matchedPoiOnly,
      unmatched,
      localityRecallAt5: roundRate(matchedExact + matchedLocalityCandidate, nonStlmt),
      anyHitRecallAt5: roundRate(nonStlmt - unmatched, nonStlmt),
      p50Ms: percentile(latencies, 0.5),
      p95Ms: percentile(latencies, 0.95),
    },
    byGovernorate: sortedGovs,
    unmatchedSample: unmatchedEntries,
  };
}
