// Wave 5 Step 3 + Wave 6 Step 3: Self-hosted PMTiles / Valhalla geo pipeline contracts, admin probe & MapSheet v2 geometry.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { apiCaller } from './support/api.mjs';
import {
  buildCheckpointExclusionRing,
  buildValhallaCostingRequest,
  DEFAULT_CHECKPOINT_RADIUS_M,
  MAX_CHECKPOINT_RADIUS_M,
  MAX_EXCLUDE_CHECKPOINTS,
  MIN_CHECKPOINT_RADIUS_M,
  selectGeoStack,
  validatePmtilesManifest,
  WEST_BANK_REQUIRED_BBOX,
} from '../src/geo-pipeline.ts';
import {
  computeFloatingChromeSafeRect,
  computeMapSheetLayout,
  isSideSheetViewport,
  rectsOverlap,
  SHEET_CONTENT_MAX_WIDTH,
  SHEET_GRIP_AREA,
  SHEET_PEEK_MAX,
} from '../src/map-sheet-geometry.ts';

// ---------- Part 1: PMTiles Manifest Validation ----------
const validManifest = {
  url: 'https://tiles.wind.ps/west-bank-20261221.pmtiles',
  sha256: 'a'.repeat(64),
  bytes: 48 * 1024 * 1024,
  minZoom: 0,
  maxZoom: 15,
  bounds: [34.2, 31.0, 35.9, 33.4],
  arabicLabelsVerified: true,
  spriteComplete: true,
};
const okManifest = validatePmtilesManifest(validManifest);
assert.equal(okManifest.ok, true);

// Reject non-HTTPS non-loopback, non-.pmtiles, bad sha256, undersized/oversized, bad zoom, narrow bbox, unverified Arabic/sprites.
assert.deepEqual(validatePmtilesManifest({ ...validManifest, url: 'http://tiles.wind.ps/wb.pmtiles' }), { ok: false, code: 'invalid_url' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, url: 'https://tiles.wind.ps/wb.mbtiles' }), { ok: false, code: 'invalid_url' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, url: 'https://user:pass@tiles.wind.ps/wb.pmtiles' }), { ok: false, code: 'invalid_url' });
assert.equal(validatePmtilesManifest({ ...validManifest, url: 'http://127.0.0.1:8080/wb.pmtiles' }).ok, true);
assert.deepEqual(validatePmtilesManifest({ ...validManifest, sha256: 'xyz' }), { ok: false, code: 'invalid_sha256' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, bytes: 100 }), { ok: false, code: 'invalid_size' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, maxZoom: 12 }), { ok: false, code: 'invalid_zoom' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, bounds: [35.0, 31.8, 35.3, 32.0] }), { ok: false, code: 'bounds_out_of_coverage' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, bounds: [-999, -999, 999, 999] }), { ok: false, code: 'bounds_out_of_coverage' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, arabicLabelsVerified: false }), { ok: false, code: 'arabic_labels_unverified' });
assert.deepEqual(validatePmtilesManifest({ ...validManifest, spriteComplete: false }), { ok: false, code: 'sprite_incomplete' });
assert.equal(WEST_BANK_REQUIRED_BBOX.length, 4);

// ---------- Part 2: Valhalla Dynamic Checkpoint Exclusion & Stack Selection ----------
const ring = buildCheckpointExclusionRing({ latitude: 31.862, longitude: 35.224 });
assert.ok(ring);
assert.equal(ring.length, 7, '6-vertex hexagon closed with repeated start point');
assert.deepEqual(ring[0], ring[6]);
assert.equal(buildCheckpointExclusionRing({ latitude: 95, longitude: 35.2 }), null);
assert.equal(buildCheckpointExclusionRing({ latitude: 31.86, longitude: 35.22, radiusMeters: Number.NaN }), null);

// Pole and antimeridian clamping keeps emitted GeoJSON vertices within WGS84 bounds.
const poleRing = buildCheckpointExclusionRing({ latitude: 90, longitude: 180, radiusMeters: 500 });
assert.ok(poleRing);
for (const [lon, lat] of poleRing) {
  assert.ok(lon >= -180 && lon <= 180, `normalized lon ${lon} in [-180, 180]`);
  assert.ok(lat >= -90 && lat <= 90, `clamped lat ${lat} in [-90, 90]`);
}

// Radius clamping (10m -> 50m floor, 2000m -> 500m cap).
const smallRing = buildCheckpointExclusionRing({ latitude: 31.9, longitude: 35.2, radiusMeters: 10 });
const minRing = buildCheckpointExclusionRing({ latitude: 31.9, longitude: 35.2, radiusMeters: MIN_CHECKPOINT_RADIUS_M });
assert.deepEqual(smallRing, minRing);
const hugeRing = buildCheckpointExclusionRing({ latitude: 31.9, longitude: 35.2, radiusMeters: 2000 });
const maxRing = buildCheckpointExclusionRing({ latitude: 31.9, longitude: 35.2, radiusMeters: MAX_CHECKPOINT_RADIUS_M });
assert.deepEqual(hugeRing, maxRing);
assert.ok(DEFAULT_CHECKPOINT_RADIUS_M >= MIN_CHECKPOINT_RADIUS_M && DEFAULT_CHECKPOINT_RADIUS_M <= MAX_CHECKPOINT_RADIUS_M);

const manyCheckpoints = Array.from({ length: 40 }, (_, i) => ({
  id: `cp-${i}`,
  latitude: 31.8 + i * 0.005,
  longitude: 35.2,
  radiusMeters: 150,
}));
const valhallaReq = buildValhallaCostingRequest(
  { latitude: 31.9038, longitude: 35.2034 },
  { latitude: 32.2211, longitude: 35.2544 },
  manyCheckpoints,
  { lang: 'ar', alternates: 2 },
);
assert.equal(valhallaReq.ok, true);
if (valhallaReq.ok) {
  assert.equal(valhallaReq.excludedCheckpointCount, MAX_EXCLUDE_CHECKPOINTS);
  assert.equal(valhallaReq.request.exclude_polygons.length, MAX_EXCLUDE_CHECKPOINTS);
  assert.equal(valhallaReq.request.costing, 'auto');
  assert.equal(valhallaReq.request.costing_options.auto.use_ferry, 0);
  assert.equal(valhallaReq.request.directions_options.language, 'ar-PS');
}
assert.deepEqual(
  buildValhallaCostingRequest({ latitude: Number.NaN, longitude: 35.2 }, { latitude: 32.2, longitude: 35.2 }),
  { ok: false, code: 'invalid_origin' },
);

// Fail-closed stack selection & fallback reasons.
const baseline = selectGeoStack({});
assert.equal(baseline.tileSource, 'baseline_vector');
assert.equal(baseline.routingEngine, 'osrm_mld');
assert.deepEqual(baseline.fallbackReasons, []);

const fallbackUnhealthy = selectGeoStack({
  preferPmtiles: true,
  pmtilesManifest: { ...validManifest, arabicLabelsVerified: false },
  pmtilesReachable: true,
  preferValhalla: true,
  valhallaUrl: 'http://127.0.0.1:8002',
  valhallaHealthy: false,
});
assert.equal(fallbackUnhealthy.tileSource, 'baseline_vector');
assert.equal(fallbackUnhealthy.routingEngine, 'osrm_mld');
assert.deepEqual(fallbackUnhealthy.fallbackReasons, ['pmtiles:arabic_labels_unverified', 'valhalla:unhealthy']);

const activeSelfHosted = selectGeoStack({
  preferPmtiles: true,
  pmtilesManifest: validManifest,
  pmtilesReachable: true,
  preferValhalla: true,
  valhallaUrl: 'http://127.0.0.1:8002',
  valhallaHealthy: true,
});
assert.equal(activeSelfHosted.tileSource, 'self_hosted_pmtiles');
assert.equal(activeSelfHosted.routingEngine, 'valhalla_dynamic');
assert.equal(activeSelfHosted.pmtilesUrl, validManifest.url);
assert.equal(activeSelfHosted.valhallaUrl, 'http://127.0.0.1:8002/');
assert.deepEqual(activeSelfHosted.fallbackReasons, []);

// ---------- Part 3: MapSheet v2 Geometry & V7 Zero-Overlap Verification ----------
assert.equal(SHEET_GRIP_AREA, 48, 'grip area token matches src/theme.ts sheet.grip.area (48dp touch target)');
// 1. Compact 320x568 phone at 200% text (huge headerHeight = 320): closed sheet must respect peekMax (45%).
const phone320 = computeMapSheetLayout({
  viewportWidth: 320,
  viewportHeight: 568,
  insetTop: 24,
  insetBottom: 16,
  headerHeight: 320,
  footerHeight: 84,
  hasFooter: true,
  expandable: true,
  open: false,
});
assert.equal(phone320.side, false);
assert.equal(phone320.centeredTablet, false);
assert.ok(phone320.peek <= Math.floor(phone320.available * SHEET_PEEK_MAX), 'closed peek never exceeds 45% of available height');
assert.ok(phone320.mapStripRatio >= 0.55, 'map retains >= 55% of available viewport height on 320dp at 200% text');
const phone320TallFooter = computeMapSheetLayout({
  viewportWidth: 320,
  viewportHeight: 568,
  insetTop: 24,
  insetBottom: 16,
  headerHeight: 120,
  footerHeight: 200,
  hasFooter: true,
  expandable: true,
  open: false,
});
assert.ok(phone320TallFooter.peek <= Math.floor(phone320TallFooter.available * SHEET_PEEK_MAX), 'oversized portrait footer still clamps closed peek within 45%');

// 2. Standard 390x844 phone.
const phone390 = computeMapSheetLayout({
  viewportWidth: 390,
  viewportHeight: 844,
  insetTop: 44,
  insetBottom: 34,
  headerHeight: 120,
  footerHeight: 96,
  hasFooter: true,
});
assert.equal(phone390.sheetWidth, 390);
assert.ok(phone390.travel > 0);
const safe390 = computeFloatingChromeSafeRect({ viewportWidth: 390, viewportHeight: 844, layout: phone390, rtl: true, topChromeHeight: 56 });
assert.equal(rectsOverlap(safe390, phone390.sheetRectClosed), false, 'floating chrome safe rect never overlaps closed sheet');

// 3. Tab S4 portrait tablet (711x1138 — SYSTEM.md §12 V7): centered 640dp sheet + zero-overlap safe rect.
const tab711 = computeMapSheetLayout({
  viewportWidth: 711,
  viewportHeight: 1138,
  insetTop: 24,
  insetBottom: 24,
  headerHeight: 140,
  footerHeight: 96,
  hasFooter: true,
});
assert.equal(tab711.side, false);
assert.equal(tab711.centeredTablet, true);
assert.equal(tab711.sheetWidth, SHEET_CONTENT_MAX_WIDTH);
assert.equal(tab711.sheetRectClosed.left, Math.floor((711 - 640) / 2));
const safe711 = computeFloatingChromeSafeRect({ viewportWidth: 711, viewportHeight: 1138, layout: tab711, rtl: true, topChromeHeight: 60 });
assert.equal(rectsOverlap(safe711, tab711.sheetRectClosed, 4), false, '711dp tablet chrome stays clear of sheet header with 4px gap');

// 4. Landscape side-sheet (844x390 and narrow 640x360) in RTL and LTR: fixed 340dp width & matching edge placement.
assert.equal(isSideSheetViewport(844, 390), true);
const landLtr = computeMapSheetLayout({
  viewportWidth: 640,
  viewportHeight: 360,
  insetTop: 0,
  insetBottom: 16,
  headerHeight: 100,
  footerHeight: 72,
  hasFooter: true,
  rtl: false,
});
assert.equal(landLtr.side, true);
assert.equal(landLtr.sheetWidth, 340, 'matches src/map-sheet.tsx fixed 340dp side sheet even on narrow landscape');
assert.equal(landLtr.sheetRectClosed.left, 300);
const safeLandLtr = computeFloatingChromeSafeRect({ viewportWidth: 640, viewportHeight: 360, layout: landLtr, rtl: false });
assert.equal(rectsOverlap(safeLandLtr, landLtr.sheetRectClosed), false);

const landRtl = computeMapSheetLayout({
  viewportWidth: 844,
  viewportHeight: 390,
  insetTop: 0,
  insetBottom: 16,
  headerHeight: 100,
  footerHeight: 72,
  hasFooter: true,
  rtl: true,
});
assert.equal(landRtl.sheetRectClosed.left, 0);
assert.equal(landRtl.sheetRectClosed.right, 340);
const safeLandRtl = computeFloatingChromeSafeRect({ viewportWidth: 844, viewportHeight: 390, layout: landRtl, rtl: true });
assert.equal(rectsOverlap(safeLandRtl, landRtl.sheetRectClosed), false, 'RTL landscape safe rect never overlaps left-pinned side sheet');
assert.ok(safeLandRtl.left >= landRtl.sheetWidth + 8);

// Malformed or NaN rects return false safely.
assert.equal(rectsOverlap({ left: Number.NaN, top: 0, right: 10, bottom: 10 }, { left: 0, top: 0, right: 10, bottom: 10 }), false);
assert.equal(rectsOverlap({ left: 20, top: 0, right: 10, bottom: 10 }, { left: 0, top: 0, right: 30, bottom: 10 }), false);

// 5. Web keyboard shrink: 800x600 window (side=false) with 500px visual viewport must NOT flip into side-sheet detents.
const webKeyboardPortrait = computeMapSheetLayout({
  viewportWidth: 800,
  viewportHeight: 500,
  roomHeight: 500,
  headerHeight: 110,
  footerHeight: 80,
  hasFooter: true,
  isWeb: true,
  scrollHeader: false,
  side: isSideSheetViewport(800, 600),
  rtl: false,
});
assert.equal(webKeyboardPortrait.side, false, 'explicit window-dimension side=false overrides shrunk visual viewport');
assert.equal(webKeyboardPortrait.centeredTablet, true);
assert.equal(webKeyboardPortrait.expanded, Math.round(500 * 0.92));

// ---------- Part 4: Standalone check-geo-pipeline.mjs & Admin /api/admin/geo/pipeline Probe ----------
const checkRun = spawnSync(
  process.execPath,
  ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', resolve(import.meta.dirname, '../scripts/check-geo-pipeline.mjs')],
  { encoding: 'utf8', windowsHide: true },
);
assert.equal(checkRun.status, 0, checkRun.stderr);
const checkOut = JSON.parse(checkRun.stdout.trim());
assert.equal(checkOut.ok, true);
assert.equal(checkOut.corridorsChecked, 4);
assert.equal(checkOut.failClosedVerified, true);

const dir = mkdtempSync(join(tmpdir(), 'wind-w6-geo-probe-'));
process.env.DB_PATH = join(dir, 'test.db');
delete process.env.WIND_PREFER_PMTILES;
delete process.env.WIND_PREFER_VALHALLA;
delete process.env.WIND_PMTILES_MANIFEST_JSON;
delete process.env.WIND_VALHALLA_URL;

const { server, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
try {
  const admin = await call('/auth/register', { body: { phone: '0599630001', name: 'Admin Geo', password: 'secret-geo-password' } });
  await promote('0599630001');
  admin.token = (await call('/auth/login', { body: { phone: '0599630001', password: 'secret-geo-password' } })).token;
  const cust = await call('/auth/register', { body: { phone: '0599630002', name: 'Customer Geo', password: 'secret-geo-password' } });

  await call('/admin/geo/pipeline', { expect: 401 });
  await call('/admin/geo/pipeline', { token: cust.token, expect: 403 });

  const probe1 = await call('/admin/geo/pipeline', { token: admin.token });
  assert.equal(probe1.tileSource, 'baseline_vector');
  assert.equal(probe1.routingEngine, 'osrm_mld');
  assert.deepEqual(probe1.fallbackReasons, []);
  assert.equal(probe1.maxExcludeCheckpoints, MAX_EXCLUDE_CHECKPOINTS);

  // Create a live closed checkpoint and verify the probe counts it for Valhalla exclusion readiness.
  const createdRoads = await call('/admin/roads', {
    token: admin.token,
    body: {
      name: 'Qalandia Test Closure',
      cities: ['ramallah', 'nablus'],
      point: { latitude: 31.862, longitude: 35.224 },
    },
  });
  const cp = createdRoads.find(r => r.name === 'Qalandia Test Closure');
  assert.ok(cp, 'created synthetic checkpoint returned by /admin/roads');
  await call(`/roads/${cp.id}/report`, {
    token: admin.token,
    body: { status: 'closed', note: 'Synthetic closure for geo probe' },
  });
  const probe2 = await call('/admin/geo/pipeline', { token: admin.token });
  assert.ok(probe2.activeClosedCheckpoints >= 1);
  assert.equal(probe2.valhallaReadyExcludedCount, Math.min(probe2.activeClosedCheckpoints, MAX_EXCLUDE_CHECKPOINTS));
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('Wave 5 Step 3 + Wave 6 Step 3: PMTiles/Valhalla geo pipeline, admin probe & MapSheet v2 geometry passed');
