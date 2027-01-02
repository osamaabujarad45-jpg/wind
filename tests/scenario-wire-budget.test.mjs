import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  MAP_WIRE_BUDGET_BYTES,
  ROUTE_BUDGET_ETA_LABEL,
  assertMapWireBudget,
  assetPathname,
  checkAssetEncoding,
  routeBudgetEtaGlyphMatches,
  summarizeMapTransfer,
} from '../scripts/lib/scenario-wire-budget.mjs';
import { ARABIC_INDIC_SEVEN, MISSING_GLYPH_FALLBACK_PROBE } from '../scripts/map-assets/browser.mjs';
import { resolveHarnessTilesDir } from '../scripts/lib/tiles-dir.mjs';

const baseColdAssets = [
  { path: '/map/v1/map.html', status: 200, wireStatus: 200, encoding: 'br', bytes: 14_000 },
  { path: '/vendor/maplibre-6.12.0/maplibre-gl.mjs', status: 200, wireStatus: 200, encoding: 'br', bytes: 165_000 },
  { path: '/vendor/maplibre-6.12.0/maplibre-gl-worker.mjs', status: 200, wireStatus: 200, encoding: 'br', bytes: 5_500 },
  { path: '/vendor/maplibre-6.12.0/maplibre-wind-29f10b0e990a.css', status: 200, wireStatus: 200, encoding: 'br', bytes: 4_500 },
  { path: '/map-style-v1.mjs', status: 200, wireStatus: 200, encoding: 'br', bytes: 1_200 },
  { path: '/tiles/manifest.json', status: 200, wireStatus: 200, encoding: 'none', cacheControl: 'no-store', bytes: 420 },
  { path: '/tiles/style-day-abc123.json', status: 200, wireStatus: 200, encoding: 'br', bytes: 9_800 },
  { path: '/tiles/sprites/ofm_f384.json', status: 200, wireStatus: 200, encoding: 'br', bytes: 2_600 },
  { path: '/tiles/sprites/ofm_f384@2x.png', status: 200, wireStatus: 200, encoding: 'none', bytes: 18_000 },
  { path: '/tiles/fonts/Noto%20Sans%20Regular/0-255.pbf', status: 200, wireStatus: 200, encoding: 'br', bytes: 12_000 },
];

const cold = assertMapWireBudget(baseColdAssets, { label: 'cold browse' });
assert.equal(cold.manifestBytes, 420);
assert.equal(cold.pmtilesRangeBytes, 0);
assert.equal(cold.totalBytes, 233_020);
assert.ok(cold.totalBytes <= MAP_WIRE_BUDGET_BYTES);

// Labelled route adds label font, RTL plugin, and identity 206 PMTiles byte range.
const routeAssets = [
  ...baseColdAssets,
  { path: '/vendor/wind-sans-v1/WindSans-SemiBold.woff2', status: 200, wireStatus: 200, encoding: 'none', bytes: 26_000 },
  { path: '/vendor/mapbox-gl-rtl-text.js', status: 200, wireStatus: 200, encoding: 'br', bytes: 32_000 },
  { path: '/tiles/west-bank-ci.pmtiles', status: 206, wireStatus: 206, encoding: 'identity', bytes: 28_000 },
];
const route = assertMapWireBudget(routeAssets, { label: 'cold route', minBytes: cold.totalBytes + 1 });
assert.equal(route.manifestBytes, 420);
assert.equal(route.pmtilesRangeBytes, 28_000);
assert.equal(route.totalBytes, 319_020);
assert.ok(route.totalBytes <= MAP_WIRE_BUDGET_BYTES);

// Dev mode may serve /tiles/manifest.json with Brotli and no-cache.
assert.equal(
  checkAssetEncoding({ path: '/tiles/manifest.json', status: 200, encoding: 'br', cacheControl: 'no-cache' }),
  null,
);

// 206 PMTiles byte range AND manifest.json MUST count toward the 330,000 B ceiling.
assert.throws(
  () => assertMapWireBudget([
    ...baseColdAssets,
    { path: '/tiles/west-bank-ci.pmtiles', status: 206, wireStatus: 206, encoding: 'none', bytes: 100_000 },
  ], { label: 'overflow via pmtiles 206' }),
  /wire weight 333020 B outside .* pmtiles206=100000 B/,
);
assert.throws(
  () => assertMapWireBudget([
    ...baseColdAssets.filter(a => a.path !== '/tiles/manifest.json'),
    { path: '/tiles/manifest.json', status: 200, wireStatus: 200, encoding: 'none', cacheControl: 'no-store', bytes: 100_000 },
  ], { label: 'overflow via manifest' }),
  /wire weight 332600 B outside .*\(manifest=100000 B/,
);

// Compressible assets MUST still fail closed when uncompressed.
for (const path of [
  '/map/v1/map.html',
  '/vendor/maplibre-6.12.0/maplibre-gl.mjs',
  '/vendor/mapbox-gl-rtl-text.js',
  '/vendor/maplibre-6.12.0/maplibre-wind-29f10b0e990a.css',
  '/tiles/style-day-abc123.json',
  '/tiles/sprites/ofm_f384.json',
  '/tiles/fonts/Noto%20Sans%20Regular/0-255.pbf',
  '/tiles/NOTICE.txt',
]) {
  assert.throws(
    () => assertMapWireBudget([{ path, status: 200, encoding: 'none', bytes: 1_000 }], { label: path }),
    /Compressible map asset must be Brotli-encoded/,
    `${path} must fail when uncompressed`,
  );
}

// Narrow exemptions must not widen to non-range PMTiles, compressed 206 ranges,
// non-PMTiles 206 responses, query/fragment spoofed binary extensions, or
// missing/empty/immutable uncompressed manifest Cache-Control headers.
assert.equal(assetPathname('/map/v1/map.html?x=.png#y=.webp'), '/map/v1/map.html');
assert.equal(assetPathname('/tiles/manifest.json?x=.png'), '/tiles/manifest.json');
assert.equal(assetPathname('/tiles/west-bank.pmtiles#x=.png'), '/tiles/west-bank.pmtiles');
assert.match(checkAssetEncoding({ path: '/map/v1/map.html?x=.png', status: 200, encoding: 'none', bytes: 100 }), /Brotli-encoded/);
assert.match(checkAssetEncoding({ path: '/tiles/manifest.json?x=.png', status: 200, encoding: 'none', cacheControl: 'public, max-age=31536000', bytes: 100 }), /no-store/);
assert.match(checkAssetEncoding({ path: '/tiles/west-bank.pmtiles?x=.png', status: 200, encoding: 'none', bytes: 100 }), /Brotli-encoded/);
assert.match(checkAssetEncoding({ path: '/tiles/west-bank.pmtiles#x=.png', status: 200, encoding: 'none', bytes: 100 }), /Brotli-encoded/);
assert.match(checkAssetEncoding({ path: '/tiles/west-bank.pmtiles?x=.png', status: 206, encoding: 'br', bytes: 100 }), /identity encoding/);
assert.equal(checkAssetEncoding({ path: '/tiles/west-bank.pmtiles?x=.png', status: 206, encoding: 'identity', bytes: 100 }), null);
assert.match(checkAssetEncoding({ path: '/tiles/west-bank-ci.pmtiles', status: 200, encoding: 'none', bytes: 100 }), /Brotli-encoded/);
assert.match(checkAssetEncoding({ path: '/tiles/west-bank-ci.pmtiles', status: 206, encoding: 'br', bytes: 100 }), /identity encoding/);
assert.match(checkAssetEncoding({ path: '/map/v1/map.html', status: 206, encoding: 'none', bytes: 100 }), /Brotli-encoded/);
assert.match(checkAssetEncoding({ path: '/tiles/manifest.json', status: 200, encoding: 'none', cacheControl: undefined, bytes: 100 }), /no-store/);
assert.match(checkAssetEncoding({ path: '/tiles/manifest.json', status: 200, encoding: 'none', cacheControl: '', bytes: 100 }), /no-store/);
assert.match(checkAssetEncoding({ path: '/tiles/manifest.json', status: 200, encoding: 'identity', cacheControl: undefined, bytes: 100 }), /no-store/);
assert.match(checkAssetEncoding({ path: '/tiles/manifest.json', status: 200, encoding: 'none', cacheControl: 'public, max-age=31536000, immutable', bytes: 100 }), /no-store/);
assert.match(checkAssetEncoding({ path: '/vendor/maplibre-6.12.0/maplibre-gl.mjs', status: 200, encoding: 'gzip', bytes: 100 }), /Brotli-encoded/);

// Spoofed binary query strings must still be classified under manifest/PMTiles/compressible totals.
const spoofed = summarizeMapTransfer([
  { path: '/tiles/manifest.json?x=.png', status: 200, encoding: 'none', cacheControl: 'no-store', bytes: 400 },
  { path: '/tiles/west-bank.pmtiles?x=.png', status: 206, encoding: 'identity', bytes: 900 },
  { path: '/map/v1/map.html?x=.png', status: 200, encoding: 'br', bytes: 500 },
]);
assert.deepEqual(spoofed, { totalBytes: 1_800, manifestBytes: 400, pmtilesRangeBytes: 900, brotliBytes: 500, binaryBytes: 0, count: 3 });

// Invalid byte counts fail closed.
for (const bytes of [-1, Number.NaN, undefined]) {
  assert.throws(() => summarizeMapTransfer([{ path: '/map/v1/map.html', status: 200, encoding: 'br', bytes }]), /invalid byte count/);
}

// Verify clean-checkout tile directory resolution fails closed with actionable hints.
const tempRoot = mkdtempSync(join(tmpdir(), 'wind-tiles-dir-test-'));
const savedTilesDir = process.env.WIND_TILES_DIR;
try {
  delete process.env.WIND_TILES_DIR;
  assert.throws(
    () => resolveHarnessTilesDir({ root: tempRoot, label: 'unit-test' }),
    /WIND_TILES_DIR is unset and public\/tiles\/manifest\.json is absent.*scripts\/test-device\.sh tiles.*build-wb-tiles\.mjs.*build-ci-tiles\.mjs/,
  );
  const customDir = join(tempRoot, 'custom');
  mkdirSync(customDir);
  process.env.WIND_TILES_DIR = customDir;
  assert.throws(() => resolveHarnessTilesDir({ root: tempRoot, label: 'unit-test' }), /missing manifest\.json/);
  writeFileSync(join(customDir, 'manifest.json'), '{}');
  assert.equal(resolveHarnessTilesDir({ root: tempRoot, label: 'unit-test' }), resolve(customDir));
  delete process.env.WIND_TILES_DIR;
  const publicTiles = join(tempRoot, 'public', 'tiles');
  mkdirSync(publicTiles, { recursive: true });
  writeFileSync(join(publicTiles, 'manifest.json'), '{}');
  assert.equal(resolveHarnessTilesDir({ root: tempRoot, label: 'unit-test' }), publicTiles);
} finally {
  if (savedTilesDir === undefined) delete process.env.WIND_TILES_DIR;
  else process.env.WIND_TILES_DIR = savedTilesDir;
  rmSync(tempRoot, { recursive: true, force: true });
}

// Verify shared ETA label matches scripts/map-assets/browser.mjs glyph probe and rejects ASCII '7'.
assert.ok(
  MISSING_GLYPH_FALLBACK_PROBE.includes(ARABIC_INDIC_SEVEN),
  'browser.mjs glyph probe must include Arabic-Indic 7',
);
assert.equal(routeBudgetEtaGlyphMatches(ROUTE_BUDGET_ETA_LABEL, ARABIC_INDIC_SEVEN), true);
assert.equal(routeBudgetEtaGlyphMatches('7 \u062f\u0642\u0627\u0626\u0642', ARABIC_INDIC_SEVEN), false);
assert.equal(routeBudgetEtaGlyphMatches('\u0667 \u062f\u0642\u0627\u0626\u0642 7', ARABIC_INDIC_SEVEN), false);
assert.equal(routeBudgetEtaGlyphMatches(null, ARABIC_INDIC_SEVEN), false);

// Verify scripts/check-scenarios.mjs uses ROUTE_BUDGET_ETA_LABEL without hardcoded Western '7'.
const scenarios = readFileSync(new URL('../scripts/check-scenarios.mjs', import.meta.url), 'utf8');
const routeAssetsBlock = scenarios.match(/const routeAssets = await measureFirstPartyMap\([\s\S]*?\);/)?.[0] ?? '';
assert.match(routeAssetsBlock, /eta:\s*ROUTE_BUDGET_ETA_LABEL/, 'check-scenarios.mjs routeAssets must use ROUTE_BUDGET_ETA_LABEL');
assert.doesNotMatch(scenarios, /7 دقائق/, 'check-scenarios.mjs must not mix Western 7 into Arabic ETA labels');
assert.match(scenarios, /assertMapWireBudget\(/, 'check-scenarios.mjs must enforce assertMapWireBudget');
assert.match(scenarios, /checkMissingGlyphRange\(/, 'check-scenarios.mjs must run checkMissingGlyphRange');
assert.doesNotMatch(scenarios, /coldAssets\.every\(a => a\.encoding === 'br'\)/, 'Ticket #18 regression: blanket br check must stay removed');

console.log('Scenario wire budget and Ticket #18 checks passed');
