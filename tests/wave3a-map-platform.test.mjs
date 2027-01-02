import assert from 'node:assert/strict';
import { mergeMapStyle } from '../public/map-style-v1.mjs';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { fn as createExpression } from 'maplibre-gl/dist/maplibre-gl-shared-dev.mjs';
import { buildMapStyles } from '../scripts/build-map-styles.mjs';
import { openArchive } from '../scripts/map-assets/archive.mjs';
import { extractSha, fileSha256, verifyMapRelease } from '../server/map-release.ts';
import { firstSemicolonPart, labelField } from '../src/map-math.ts';
import { createDiagnosticBuffer } from '../src/client-diagnostics.ts';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

// Minimal valid MVT layer ("area", version 2, extent 4096) encoded as protobuf wire bytes.
const SYNTHETIC_MVT_TILE = Buffer.from([0x1a, 0x0b, 0x78, 0x02, 0x0a, 0x04, 0x61, 0x72, 0x65, 0x61, 0x28, 0x80, 0x20]);

function encodeVarint(value) {
  const bytes = [];
  let remaining = value;
  while (remaining >= 128) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining = Math.floor(remaining / 128);
  }
  bytes.push(remaining);
  return bytes;
}

// Build CI overview styles + valid 1-tile PMTiles v3 fixture into a temporary directory
// so this test never depends on committed public/tiles/{manifest.json,style-*.json,*.pmtiles}.
function writeValidOverviewPmtiles(path, { maxZoom = 7, tileCount = 1 } = {}) {
  const tileData = gzipSync(SYNTHETIC_MVT_TILE);
  // Single entry for tileId=0 (z=0, x=0, y=0), runLength=1, rawOffset=1 (offset 0 in tile data).
  const rootDir = gzipSync(Buffer.from([1, 0, 1, ...encodeVarint(tileData.length), 1]));
  const metadata = gzipSync(Buffer.from(JSON.stringify({ windFixture: true, vector_layers: [{ id: 'area' }] })));
  const metadataOffset = 127 + rootDir.length;
  const tileOffset = metadataOffset + metadata.length;
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii');
  header[7] = 3; // PMTiles spec v3
  const fields = [127, rootDir.length, metadataOffset, metadata.length, tileOffset, 0, tileOffset, tileData.length, tileCount, 1, 1];
  fields.forEach((value, i) => header.writeBigUInt64LE(BigInt(value), (i + 1) * 8));
  header.set([1, 2, 2, 1, 0, maxZoom], 96); // clustered=1, internal/tile=gzip, mvt, minZ=0, maxZ
  writeFileSync(path, Buffer.concat([header, rootDir, metadata, tileData]));
}

async function assertRejectsInvalidReleases(overviewDir, rejectDir) {
  await assert.rejects(() => verifyMapRelease(overviewDir), /fixture manifest/);
  const ciNamePath = join(rejectDir, 'west-bank-ci.pmtiles');
  writeValidOverviewPmtiles(ciNamePath);
  const ciSha = await fileSha256(ciNamePath);
  buildMapStyles(rejectDir, { kind: 'west-bank', extract: extractSha, pmtiles: '/tiles/west-bank-ci.pmtiles', sha256: ciSha, bytes: statSync(ciNamePath).size });
  await assert.rejects(() => verifyMapRelease(rejectDir), /west-bank-/);
  const sparseTmp = join(rejectDir, 'sparse.pmtiles');
  writeValidOverviewPmtiles(sparseTmp, { maxZoom: 14, tileCount: 999 });
  const sparseSha = await fileSha256(sparseTmp);
  const sparsePath = join(rejectDir, `west-bank-${sparseSha}.pmtiles`);
  renameSync(sparseTmp, sparsePath);
  buildMapStyles(rejectDir, { kind: 'west-bank', extract: extractSha, pmtiles: `/tiles/west-bank-${sparseSha}.pmtiles`, sha256: sparseSha, bytes: statSync(sparsePath).size });
  await assert.rejects(() => verifyMapRelease(rejectDir), /Incomplete West Bank tile coverage/);
}

const tileDir = mkdtempSync(join(tmpdir(), 'wind-wave3a-tiles-'));
const rejectDir = mkdtempSync(join(tmpdir(), 'wind-wave3a-reject-'));
const serverDir = mkdtempSync(join(tmpdir(), 'wind-wave3a-server-'));
let shutdownServer;
try {
  const pmtilesPath = join(tileDir, 'west-bank-ci.pmtiles');
  writeValidOverviewPmtiles(pmtilesPath);
  const archive = await openArchive(pmtilesPath);
  const archiveHeader = await archive.getHeader();
  assert.deepEqual([archiveHeader.specVersion, archiveHeader.numAddressedTiles, archiveHeader.numTileEntries, archiveHeader.numTileContents], [3, 1, 1, 1]);
  const z0Tile = await archive.getZxy(0, 0, 0);
  assert.ok(z0Tile && Buffer.from(z0Tile.data).equals(SYNTHETIC_MVT_TILE), 'PMTiles v3 archive must serve a readable gzipped MVT tile');
  const manifest = buildMapStyles(tileDir, {
    kind: 'overview',
    pmtiles: '/tiles/west-bank-ci.pmtiles',
    sha256: await fileSha256(pmtilesPath),
    bytes: statSync(pmtilesPath).size,
    parent: 'test-fixture',
  });
  await assertRejectsInvalidReleases(tileDir, rejectDir);
  const readTileAsset = urlPath => readFileSync(join(tileDir, urlPath.slice('/tiles/'.length)), 'utf8');

  const html = read('public/map.html');
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const csp = html.match(/sha256-([^']+)/)[1];
  assert.equal(createHash('sha256').update(script).digest('base64'), csp);
  const placeStart = script.indexOf('const HEBREW = /');
  const placeSource = script.slice(placeStart, script.indexOf('function placeTap', placeStart));
  const placeSandbox = { config: { language: 'ar' } };
  runInNewContext(`${placeSource}; result = [placeName({'name:ar':'رام الله'}), placeName({name:'Ramallah'}), placeName({name:'ירושלים'})];`, placeSandbox);
  assert.deepEqual(Array.from(placeSandbox.result), ['رام الله', undefined, undefined]);

  function section(start, end) {
    const from = script.indexOf(start), to = script.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, 'missing map section ' + start);
    return script.slice(from, to);
  }

  const parsed = createExpression(firstSemicolonPart(['get', 'name']), 'layers.place.layout.text-field', { type: 'string' });
  assert.equal(parsed.result, 'success', 'the compiled expression uses operators supported by MapLibre');
  assert.equal(parsed.value.evaluate({}, { properties: { name: 'نابلس ; Nablus' } }), 'نابلس');
  assert.equal(parsed.value.evaluate({}, { properties: { name: 'Main Street' } }), 'Main Street');
  const arabicTap = runInNewContext(placeSource + 'placeName', { config: { language: 'ar' } });
  assert.equal(arabicTap({ 'name:ar': 'Latin; בית', name: 'Main | السوق ; Street' }), 'السوق');
  assert.equal(arabicTap({ 'name:ar': 'Latin', 'name:en': 'القدس' }), undefined);
  const englishTap = runInNewContext(placeSource + 'placeName', { config: { language: 'en' } });
  assert.equal(englishTap({ 'name:en': ' ; Main Street ; Second Street' }), 'Main Street');

  for (const language of ['ar', 'en']) {
    const choose = runInNewContext(section('const styleFor =', 'const STYLE_URL') + 'styleFor', { tileManifest: manifest, config: { language } });
    for (const dark of [true, false]) {
      const style = JSON.parse(readTileAsset(choose(dark)));
      assert.equal(style.name, `Wind 6 ${dark ? 'night' : 'day'} ${language}`);
    }
  }
  const themeCalls = [];
  const themeSandbox = {
    night: false, tileManifest: manifest, config: { language: 'ar' }, M: {}, THEMES: { day: { route: 'day' }, night: { route: 'night' } },
    paintGround() {}, document: { documentElement: { classList: { toggle() {} } } }, recenter: { style: {} }, drawPin() {}, ready: true,
    map: {
      setStyle: (...args) => themeCalls.push(['style', ...args]),
      on: (event, callback) => { assert.equal(event, 'style.load'); themeSandbox.loaded = callback; },
    },
    transformStyle() {}, ensureWindLayers() {}, collectBuildingLayers() {},
    landmarkWidths: { disconnect: () => themeCalls.push(['disconnect']) },
    startMarker: { remove: () => themeCalls.push(['start-remove']) }, endMarker: { remove: () => themeCalls.push(['end-remove']) }, free: () => false,
    drawStops: () => themeCalls.push(['draw-stops']), applyThreeD: value => themeCalls.push(['3d', value]), aerialActive: true,
    styleAerialOverlays: () => themeCalls.push(['aerial']),
  };
  runInNewContext(section('const styleFor =', 'const STYLE_URL') + section('function setTheme(next)', 'let threeD = false')
    + section("map.on('style.load'", 'function applyMode()') + 'setTheme(true); setTheme(true);', themeSandbox);
  assert.equal(themeCalls[0][1], manifest.nightStyle);
  assert.equal(themeCalls[0][2].diff, true);
  assert.equal(themeCalls[0][2].transformStyle, themeSandbox.transformStyle);
  assert.deepEqual(themeCalls.map(call => call[0]), ['style', 'disconnect', 'start-remove', 'end-remove', 'draw-stops']);
  assert.equal(themeSandbox.recenter.style.color, 'night');
  themeSandbox.loaded();
  assert.deepEqual(themeCalls.slice(-3), [['3d', false], ['aerial'], ['draw-stops']], 'reapply overlays once the new style is installed');
  themeSandbox.setTheme(false);
  assert.equal(themeCalls.filter(call => call[0] === 'style').at(-1)[1], manifest.dayStyle);

  // A full style reload can keep the cars layer and its near-N icon names while losing all runtime images.
  {
    const images = new Set(), layers = new Map(), sources = new Map();
    const map = {
      hasImage: name => images.has(name), addImage: name => images.add(name),
      getLayer: name => layers.get(name), addLayer: layer => layers.set(layer.id, layer),
      getSource: name => sources.get(name), addSource: (name, source) => sources.set(name, source),
      setLayoutProperty: (name, key, value) => { layers.get(name).layout[key] = value; },
    };
    const canvas = { getContext: () => ({ drawImage() {}, getImageData() { return {}; } }) };
    const restore = runInNewContext(section('function ensureWindLayers()', "map.on('style.load'")
      + section('function dressCars()', 'function drawCars()') + 'ensureWindLayers', {
      map, document: { createElement: () => canvas }, M: { route: '#111', routeCasing: '#fff' }, C: { blue: '#123' },
      empty: { type: 'FeatureCollection', features: [] }, carImage: () => ({}), nearSheet: { complete: true, naturalWidth: 360 },
    });
    restore();
    assert.equal(layers.get('road').paint['line-width'], 6);
    assert.equal(layers.get('road').paint['line-color'], '#111');
    assert.equal(layers.get('road-casing').paint['line-width'], 10);
    assert.equal(layers.get('cars').layout['icon-image'][1], 'near-');
    const cars = sources.get('cars');
    images.clear();
    restore();
    assert.equal(sources.get('cars'), cars, 'live car positions survive the reload');
    for (let i = 0; i < 36; i++) assert.ok(images.has('near-' + i), 'restores car heading ' + i);
    assert.ok(images.has('stop-guard') && images.has('nearby-car'));
  }

  const layoutSource = section('function layLabels()', "map.on('move', () =>");
  const label = () => ({ hidden: false, offsetWidth: 50, offsetHeight: 20, style: { visibility: '', setProperty() {} } });
  const marker = value => ({ getElement: () => ({ querySelector: () => value }) });
  const pickupLabel = label(), dropoffLabel = label();
  const state = {
    approach: [[0, 0], [400, 300]], road: null, pickup: { latitude: 150, longitude: 200 }, dropoff: { latitude: 150, longitude: 200 },
    insets: { left: 167, right: 167 },
  };
  let creditsButton;
  const laySandbox = {
    state, map: { project: ([x, y]) => ({ x, y }) },
    mapEl: { clientWidth: 400, clientHeight: 300, querySelector: selector => selector === '.maplibregl-ctrl-attrib-button' ? creditsButton : null },
    startMarker: marker(pickupLabel), endMarker: marker(dropoffLabel), rail: null, validPoint: point => Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude),
  };
  const placeLabels = runInNewContext(layoutSource + 'layLabels', laySandbox);
  placeLabels();
  assert.equal(pickupLabel.style.visibility, 'hidden', 'diagonal crosses both pickup candidates in a narrow strip');
  assert.equal(dropoffLabel.style.visibility, '', 'the higher destination label clears the diagonal');
  state.approach = null;
  state.pickup.latitude = 500;
  placeLabels();
  assert.equal(dropoffLabel.style.visibility, '', 'secondary label remains visible when the primary has no clear candidates');
  state.insets.bottom = 140;
  creditsButton = { getBoundingClientRect: () => ({ left: 178, right: 222, top: 70, bottom: 114, width: 44, height: 44 }) };
  placeLabels();
  assert.equal(dropoffLabel.style.visibility, 'hidden', 'the only safe vertical slot is occupied by the credits button');
  creditsButton = null;
  placeLabels();
  assert.equal(dropoffLabel.style.visibility, '', 'the label returns once credits no longer block it');

  const transformStyle = runInNewContext(section('const OWN_LAYERS =', 'map.setStyle(STYLE_URL') + 'transformStyle', {
    mergeMapStyle, M: { route: '#111', routeCasing: '#fff' },
    location: { origin: 'http://localhost:4101' }, hiddenPois: new Map([['poi_r7', 'visible']]),
  });
  const previous = {
    sources: { road: { type: 'geojson' }, 'wind-aerial': { type: 'raster' } },
    layers: [{ id: 'road', type: 'line', paint: { 'line-color': '#000', 'line-opacity': 0.35 } }, { id: 'wind-aerial', type: 'raster' }],
  };
  const next = JSON.parse(readTileAsset(manifest.nightStyle));
  const original = structuredClone(next);
  const transformed = transformStyle(previous, next);
  assert.deepEqual(next, original, 'a style diff keeps the raw style intact for a possible fallback reload');
  assert.equal(transformed.sources.road, previous.sources.road);
  assert.equal(transformed.sources['wind-aerial'], previous.sources['wind-aerial']);
  assert.deepEqual({ ...transformed.layers.find(layer => layer.id === 'road').paint }, { 'line-color': '#111', 'line-opacity': 0.35 });
  const ids = transformed.layers.map(layer => layer.id);
  assert.equal(ids.indexOf('wind-aerial') + 1, ids.indexOf('tunnel_motorway_link_casing'), 'imagery stays under the roads after switching styles');
  assert.equal(transformed.layers.find(layer => layer.id === 'poi_r7').layout.visibility, 'none', 'journey focus survives the switch');
  assert.deepEqual(transformed.layers.find(layer => layer.id === 'label_city').layout['text-field'], labelField('ar'));
  assert.equal(transformed.sprite, 'http://localhost:4101/tiles/sprites/ofm_f384');
  assert.equal(transformed.glyphs, 'http://localhost:4101/tiles/fonts/{fontstack}/{range}.pbf');
  assert.equal(transformed.sources.openmaptiles.url, 'pmtiles://http://localhost:4101/tiles/west-bank-ci.pmtiles');
  const arrayStyle = transformStyle({}, { ...next, sprite: [{ id: 'default', url: '/tiles/sprites/ofm_f384' }] });
  assert.equal(arrayStyle.sprite[0].url, transformed.sprite);
  assert.equal(arrayStyle.glyphs, transformed.glyphs);
  const noLocation = runInNewContext(section('const OWN_LAYERS =', 'map.setStyle(STYLE_URL') + 'transformStyle', {
    mergeMapStyle, M: {}, hiddenPois: new Map(),
  });
  const relative = noLocation({}, next);
  assert.equal(relative.sprite, '/tiles/sprites/ofm_f384');
  assert.equal(relative.sources.openmaptiles.url, 'pmtiles:///tiles/west-bank-ci.pmtiles');

  const gpuSource = section('function lowEndGpu()', 'let gpuBudgetExceeded');
  function lowEndGpu(hardwareConcurrency, deviceMemory, renderer) {
    const gl = { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => renderer };
    return runInNewContext(gpuSource + 'lowEndGpu()', {
      navigator: { hardwareConcurrency, deviceMemory },
      map: { getCanvas: () => ({ getContext: type => type === 'webgl2' ? gl : null }) },
    });
  }
  assert.equal(lowEndGpu(8, 8, 'ANGLE (SwiftShader)'), true, 'MapLibre owns a WebGL2 context');
  assert.equal(lowEndGpu(4, 8, 'hardware'), true);
  assert.equal(lowEndGpu(8, 3, 'hardware'), true);
  assert.equal(lowEndGpu(8, 8, 'hardware'), false);
  assert.equal(runInNewContext(gpuSource + 'lowEndGpu()', {
    navigator: {}, map: { getCanvas: () => ({ getContext: () => ({ getExtension() { throw new Error('restricted'); } }) }) },
  }), false, 'restricted GPU details do not block the initial map');
  let now = 0;
  const gpuState = { performance: { now: () => now }, threeD: true, extrude: () => gpuState.threeD,
    applyThreeD: animate => { gpuState.animation = animate; } };
  const watch = runInNewContext(section('let gpuBudgetExceeded', 'const extrude') + 'previousFrame = 0; globalThis.budget = () => gpuBudgetExceeded; watchFrames', gpuState);
  for (let i = 0; i < 3; i++) { now += 60; watch(); }
  gpuState.resetFrameBudget();
  for (const elapsed of [60, 60, 60, 60, 16, 60, 60, 60]) { now += elapsed; watch(); }
  assert.equal(gpuState.threeD, true, 'a fast frame resets the watchdog');
  now += 60;
  watch();
  assert.equal(gpuState.threeD, false, 'four consecutive slow frames stop 3D');
  assert.equal(gpuState.animation, false, 'return to flat immediately');
  assert.equal(gpuState.budget(), true);

  const sw = read('public/sw.js');
  assert.match(sw, /wind-static-v4/);
  assert.match(sw, /range/i);
  const host = read('src/map-host.tsx');
  for (const metric of ['map_host_boot_total', 'map_host_reuse_total', 'map_bridge_bytes_total', 'map_bridge_messages_total']) assert.ok(read('src/client-diagnostics.ts').includes(metric));
  const diagnostics = createDiagnosticBuffer(() => 1_000);
  diagnostics.record('map_ready', { provider: 'maplibre' });
  for (let i = 0; i < 5; i++) diagnostics.record('api_result', { durationMs: i });
  diagnostics.incrementCounter('map_bridge_bytes_total', 10);
  diagnostics.incrementCounter('map_bridge_bytes_total', 4);
  diagnostics.incrementCounter('map_bridge_messages_total', 3);
  diagnostics.record('map_host_boot_total', { value: 2 });
  assert.equal(diagnostics.snapshot().length, 6);
  assert.ok(diagnostics.snapshot().some(item => item.category === 'map_ready'), 'counter updates never evict map_ready from the event ring');
  assert.deepEqual(diagnostics.counters(), { map_bridge_bytes_total: 14, map_bridge_messages_total: 3, map_host_boot_total: 2 });
  diagnostics.clear(); assert.deepEqual(diagnostics.counters(), {});
  assert.match(host, /\['android', 'web'\]/);
  const metro = read('metro.config.js');
  for (const anchor of ['build/react-navigation/native-stack/views/NativeStackView.native.js', 'build/react-navigation/native-stack/views/NativeStackView.js', 'build/react-navigation/bottom-tabs/views/BottomTabView.js'])
    assert.ok(metro.includes(anchor), `Metro keeps the router anchor ${anchor}`);
  assert.match(metro, /function resolveMapTouchRedirect\([^)]*\)\s*\{\s*if \(platform !== 'android' && platform !== 'web'\) return null;/, 'Metro applies router pass-through on web');
  assert.match(metro, /request: '\.\/ScreenFallback'/, 'Metro redirects the web bottom-tab fallback');
  const navigationPassThrough = read('src/nav-pass-through.tsx');
  assert.match(navigationPassThrough, /hasPassThroughChild/);
  assert.match(navigationPassThrough, /transparentPassThrough/);
  assert.match(navigationPassThrough, /pointerEvents: 'box-none'/);
  assert.match(read('scripts/screens.mjs'), /assertVisibleMapNotOccluded/);
  const caddy = read('infra/vm-israel/Caddyfile');
  assert.match(caddy, /handle_path \/tiles\/\*/);
  assert.match(caddy, /@notPmtiles not path \/tiles\/\*\.pmtiles/);
  assert.ok(statSync(pmtilesPath).size <= 60 * 1024);

  writeFileSync(join(tileDir, 'probe.pbf'), Buffer.from('0123456789abcdef'));
  Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(serverDir, 'wind.db'), WIND_DB_MODE: 'sqlite', WIND_TILES_DIR: tileDir });
  delete process.env.WIND_DATABASE_URL;
  const { server, shutdown } = await import('../server/main.ts');
  shutdownServer = shutdown;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const glyph = await fetch(`${base}/tiles/probe.pbf`, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(glyph.headers.get('content-encoding'), 'br');
  assert.equal(await glyph.text(), '0123456789abcdef');
  const missing = await fetch(`${base}/tiles/fonts/missing/0-255.pbf`);
  assert.equal(missing.status, 404, 'the renderer needs a failed range for local rasterization');
  const suffix = await fetch(`${base}/tiles/probe.pbf`, { headers: { Range: 'bytes=-10' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get('content-encoding'), null);
  assert.equal(suffix.headers.get('content-type'), 'application/x-protobuf');
  assert.equal(await suffix.text(), '6789abcdef');
  const zero = await fetch(`${base}/tiles/probe.pbf`, { headers: { Range: 'bytes=-0' } });
  assert.equal(zero.status, 416);
  assert.equal(zero.headers.get('content-range'), 'bytes */16');
  console.log('Wave 3A PMTiles, style, runtime, CSP, service-worker, diagnostics, server-range and Caddy checks passed');
} finally {
  await shutdownServer?.();
  rmSync(serverDir, { recursive: true, force: true });
  rmSync(rejectDir, { recursive: true, force: true });
  rmSync(tileDir, { recursive: true, force: true });
}
