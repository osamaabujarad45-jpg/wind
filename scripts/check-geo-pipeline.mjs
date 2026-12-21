// Standalone geo pipeline readiness check: validates a PMTiles manifest (--manifest <file> or synthetic WB fixture),
// exercises Valhalla dynamic checkpoint exclusion rings across 4 West Bank corridors, and verifies fail-closed fallback.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildValhallaCostingRequest,
  selectGeoStack,
  validatePmtilesManifest,
} from '../src/geo-pipeline.ts';

const manifestFlagIdx = process.argv.indexOf('--manifest');
const manifestPath = manifestFlagIdx >= 0 ? process.argv[manifestFlagIdx + 1] : null;
if (manifestFlagIdx >= 0 && !manifestPath) {
  throw new Error('Missing path after --manifest');
}

const manifest = manifestPath
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : {
      url: 'https://tiles.wind.ps/west-bank-synthetic.pmtiles',
      sha256: 'a'.repeat(64),
      bytes: 46 * 1024 * 1024,
      minZoom: 0,
      maxZoom: 15,
      bounds: [34.2, 31.0, 35.9, 33.4],
      arabicLabelsVerified: true,
      spriteComplete: true,
    };

const manifestCheck = validatePmtilesManifest(manifest);
assert.equal(manifestCheck.ok, true, `PMTiles manifest failed validation: ${JSON.stringify(manifestCheck)}`);

const corridors = [
  { name: 'ramallah-nablus', from: { latitude: 31.9038, longitude: 35.2034 }, to: { latitude: 32.2211, longitude: 35.2544 } },
  { name: 'bethlehem-hebron', from: { latitude: 31.7054, longitude: 35.2024 }, to: { latitude: 31.5326, longitude: 35.0998 } },
  { name: 'tulkarm-qalqilya', from: { latitude: 32.3104, longitude: 35.0286 }, to: { latitude: 32.1892, longitude: 34.9706 } },
  { name: 'ramallah-jericho', from: { latitude: 31.9038, longitude: 35.2034 }, to: { latitude: 31.8667, longitude: 35.45 } },
];

const closedSample = [
  { id: 'qalandia', latitude: 31.862, longitude: 35.224, radiusMeters: 200 },
  { id: 'huwara', latitude: 32.152, longitude: 35.259, radiusMeters: 180 },
  { id: 'container', latitude: 31.737, longitude: 35.268, radiusMeters: 160 },
];

for (const corridor of corridors) {
  const built = buildValhallaCostingRequest(corridor.from, corridor.to, closedSample, { lang: 'ar', alternates: 2 });
  assert.equal(built.ok, true, `Valhalla costing failed for ${corridor.name}`);
  if (built.ok) {
    assert.equal(built.excludedCheckpointCount, closedSample.length);
    assert.equal(built.request.exclude_polygons?.length, closedSample.length);
  }
}

const failClosed = selectGeoStack({
  preferPmtiles: true,
  pmtilesManifest: manifest,
  pmtilesReachable: false,
  preferValhalla: true,
  valhallaUrl: 'http://127.0.0.1:8002',
  valhallaHealthy: false,
});
assert.equal(failClosed.tileSource, 'baseline_vector');
assert.equal(failClosed.routingEngine, 'osrm_mld');
assert.deepEqual(failClosed.fallbackReasons, ['pmtiles:unreachable', 'valhalla:unhealthy']);

console.log(JSON.stringify({
  ok: true,
  source: manifestPath ?? 'synthetic-west-bank-fixture',
  corridorsChecked: corridors.length,
  sampleExcludedCheckpoints: closedSample.length,
  failClosedVerified: true,
}));
