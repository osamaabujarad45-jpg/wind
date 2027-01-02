// Slice D: Aerial orthophoto tile maths, GeoMOLG proxy guards/cache/magic-bytes, and map.html aerial layer + CSP.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { runInNewContext } from 'node:vm';
import {
  AERIAL_CACHE_CONTROL,
  createAerialTileHandler,
  isJpegBytes,
  tileIntersectsServedArea,
  tileToLatLngBounds,
  tileToWebMercatorBbox,
} from '../server/domain/aerial.ts';

function latLngToTile(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { z, x, y };
}

// 1. Pure tile math: Web Mercator bbox, WGS84 bounds, served-area intersection, JPEG magic bytes.
const ramallah16 = latLngToTile(31.9038, 35.2034, 16);
const tulkarm17 = latLngToTile(32.3104, 35.0286, 17);
const telAviv16 = latLngToTile(32.0853, 34.7818, 16);
const ramallah14 = latLngToTile(31.9038, 35.2034, 14);
const ramallah20 = latLngToTile(31.9038, 35.2034, 20);

const bbox = tileToWebMercatorBbox(ramallah16.z, ramallah16.x, ramallah16.y);
assert.ok(bbox && bbox[0] < bbox[2] && bbox[1] < bbox[3], 'valid z16 Web Mercator bbox');
const bounds = tileToLatLngBounds(ramallah16.z, ramallah16.x, ramallah16.y);
assert.ok(bounds.south <= 31.9038 && bounds.north >= 31.9038 && bounds.west <= 35.2034 && bounds.east >= 35.2034);
assert.equal(tileIntersectsServedArea(ramallah16.z, ramallah16.x, ramallah16.y), true);
assert.equal(tileIntersectsServedArea(tulkarm17.z, tulkarm17.x, tulkarm17.y), true);
assert.equal(tileIntersectsServedArea(telAviv16.z, telAviv16.x, telAviv16.y), false, 'outside served West Bank area');
assert.equal(tileToWebMercatorBbox(ramallah14.z, ramallah14.x, ramallah14.y), null, 'zoom < 15 refused');
assert.equal(tileToWebMercatorBbox(ramallah20.z, ramallah20.x, ramallah20.y), null, 'zoom > 19 refused');
assert.equal(tileToWebMercatorBbox(16, -1, 0), null, 'negative tile index refused');

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
assert.equal(isJpegBytes(VALID_JPEG), true);
assert.equal(isJpegBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47])), false, 'PNG rejected');
assert.equal(isJpegBytes(Buffer.from('<html>not jpeg</html>')), false, 'HTML rejected');
assert.equal(isJpegBytes(Buffer.alloc(2)), false, 'too short rejected');

// Rejects non-HTTPS non-loopback AERIAL_URL.
assert.throws(() => createAerialTileHandler({ baseUrl: 'http://orthophotos.geomolg.ps/export' }), /https/);

// 2. Local fake GeoMOLG upstream + HTTP handler tests.
let upstreamMode = 'ok';
let upstreamHits = [];
let releaseHold = null;

const fakeGeo = createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  upstreamHits.push({ path: u.pathname, params: Object.fromEntries(u.searchParams.entries()), headers: { ...req.headers } });
  if (upstreamMode === 'redirect') {
    res.writeHead(302, { Location: 'http://127.0.0.1/other' }).end();
    return;
  }
  if (upstreamMode === '404') {
    res.writeHead(404).end();
    return;
  }
  if (upstreamMode === 'bad-type') {
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>error</html>');
    return;
  }
  if (upstreamMode === 'bad-magic') {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(Buffer.from('not a real jpeg'));
    return;
  }
  if (upstreamMode === 'oversized') {
    const big = Buffer.concat([VALID_JPEG.subarray(0, 4), Buffer.alloc(410 * 1024)]);
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(big);
    return;
  }
  if (upstreamMode === 'timeout') {
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
    return;
  }
  if (upstreamMode === 'hold') {
    const finish = () => {
      if (!res.writableEnded) res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(VALID_JPEG);
    };
    const prev = releaseHold;
    releaseHold = () => { prev?.(); finish(); };
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(VALID_JPEG);
});

await new Promise(resolve => fakeGeo.listen(0, '127.0.0.1', resolve));
const geoUrl = `http://127.0.0.1:${fakeGeo.address().port}/export`;

let enabled = true;
let ipLimits = 0;
const handler = createAerialTileHandler({
  baseUrl: geoUrl,
  enabled: () => enabled,
  limitIp: async () => { ipLimits += 1; },
  timeoutMs: 150,
  maxCacheBytes: 30, // tiny budget for eviction test
});

const proxy = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  const handled = await handler.handle(pathname, req, res);
  if (!handled) res.writeHead(404).end();
});
await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
const proxyBase = `http://127.0.0.1:${proxy.address().port}`;

try {
  // Valid tile fetch: 200 image/jpeg + immutable cache + no token sent upstream.
  upstreamHits = [];
  const r1 = await fetch(`${proxyBase}/api/map/aerial/${ramallah16.z}/${ramallah16.x}/${ramallah16.y}.jpg`);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('content-type'), 'image/jpeg');
  assert.equal(r1.headers.get('cache-control'), AERIAL_CACHE_CONTROL);
  assert.deepEqual(Buffer.from(await r1.arrayBuffer()), VALID_JPEG);
  assert.equal(upstreamHits.length, 1);
  assert.equal(upstreamHits[0].params.bboxSR, '3857');
  assert.equal(upstreamHits[0].params.imageSR, '3857');
  assert.equal(upstreamHits[0].params.format, 'jpg');
  assert.equal(upstreamHits[0].params.f, 'image');
  assert.equal(upstreamHits[0].params.token, undefined, 'never sends any token');
  assert.equal(ipLimits, 1);

  // Second request served from LRU cache with 0 upstream calls.
  const r2 = await fetch(`${proxyBase}/api/map/aerial/${ramallah16.z}/${ramallah16.x}/${ramallah16.y}.jpg`);
  assert.equal(r2.status, 200);
  assert.equal(upstreamHits.length, 1, 'cached tile skips upstream');

  // LRU byte-cap eviction (budget=30 bytes, each tile=12 bytes -> 3rd distinct tile evicts oldest).
  await fetch(`${proxyBase}/api/map/aerial/${tulkarm17.z}/${tulkarm17.x}/${tulkarm17.y}.jpg`);
  const nablus16 = latLngToTile(32.2211, 35.2544, 16);
  await fetch(`${proxyBase}/api/map/aerial/${nablus16.z}/${nablus16.x}/${nablus16.y}.jpg`);
  assert.ok(handler.stats().cachedBytes <= 30, 'LRU stays within byte budget');

  // Out-of-zoom and outside-area tiles return 404 with 0 upstream calls.
  const beforeOutside = upstreamHits.length;
  for (const bad of [ramallah14, ramallah20, telAviv16]) {
    const res = await fetch(`${proxyBase}/api/map/aerial/${bad.z}/${bad.x}/${bad.y}.jpg`);
    assert.equal(res.status, 404);
  }
  assert.equal(upstreamHits.length, beforeOutside, 'invalid zoom/outside area makes 0 upstream calls');

  // Kill switch WIND_AERIAL=off returns 404 with 0 upstream calls.
  enabled = false;
  const offRes = await fetch(`${proxyBase}/api/map/aerial/${ramallah16.z}/${ramallah16.x}/${ramallah16.y}.jpg`);
  assert.equal(offRes.status, 404);
  assert.equal(upstreamHits.length, beforeOutside, 'kill switch prevents upstream calls');
  enabled = true;

  // Rejects bad content-type, bad magic bytes, oversized body, timeout, redirect, and upstream 404.
  const hebron17 = latLngToTile(31.5326, 35.0998, 17);
  for (const [idx, badMode] of ['bad-type', 'bad-magic', 'oversized', 'timeout', 'redirect', '404'].entries()) {
    upstreamMode = badMode;
    const res = await fetch(`${proxyBase}/api/map/aerial/${hebron17.z}/${hebron17.x + idx}/${hebron17.y}.jpg`);
    assert.equal(res.status, 404, `upstream ${badMode} returns 404`);
  }

  // Max 6 in flight: 6 slow tiles occupy all slots, 7th returns 404 without calling upstream.
  upstreamMode = 'hold';
  releaseHold = null;
  const freshHandler = createAerialTileHandler({ baseUrl: geoUrl, timeoutMs: 2000 });
  const freshProxy = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (!(await freshHandler.handle(pathname, req, res))) res.writeHead(404).end();
  });
  await new Promise(resolve => freshProxy.listen(0, '127.0.0.1', resolve));
  const freshBase = `http://127.0.0.1:${freshProxy.address().port}`;
  try {
    upstreamHits = [];
    const six = [0, 1, 2, 3, 4, 5].map(i => fetch(`${freshBase}/api/map/aerial/18/${ramallah16.x * 4 + i}/${ramallah16.y * 4}.jpg`));
    await new Promise(r => setTimeout(r, 40));
    assert.equal(upstreamHits.length, 6);
    const seventh = await fetch(`${freshBase}/api/map/aerial/18/${ramallah16.x * 4 + 6}/${ramallah16.y * 4}.jpg`);
    assert.equal(seventh.status, 404, '7th concurrent tile fails fast at maxInFlight=6');
    assert.equal(upstreamHits.length, 6);
    releaseHold?.();
    const results = await Promise.all(six);
    assert.ok(results.every(r => r.status === 200));
  } finally {
    await new Promise(resolve => freshProxy.close(resolve));
  }

  // 3. map.html CSP + aerial layer behavior in VM.
  const page = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.doesNotMatch(page, /geomolg\.ps/, 'map.html CSP and tile URL use only our own origin, never geomolg.ps directly');
  const start = page.indexOf('let aerialActive = false');
  const end = page.indexOf('let startMarker, endMarker;', start);
  const sources = new Map(), layers = new Map(), paint = new Map(), sent = [];
  const styleLayers = [{ id: 'land', type: 'fill' }, { id: 'road_primary', type: 'line' }, { id: 'place_label', type: 'symbol' }];
  // The generated styles use hyphens. Keep the underscore case for older layers too.
  styleLayers.splice(1, 0, { id: 'road-major-casing', type: 'line' }, { id: 'road-major', type: 'line' });
  const roadRule = page.slice(page.indexOf('const aboveAerial ='), page.indexOf('function transformStyle('));
  const ctx = {
    location: { origin: 'https://wind.example' },
    state: { mode: 'pin', aerial: true },
    OWN_LAYERS: new Set(['wind-aerial']),
    pinning: () => ctx.state.mode === 'pin',
    webglLost: false,
    failed: false,
    send: msg => sent.push(msg),
    map: {
      getStyle: () => ({ layers: styleLayers }),
      getSource: id => sources.get(id),
      addSource: (id, spec) => sources.set(id, spec),
      removeSource: id => sources.delete(id),
      getLayer: id => layers.get(id),
      addLayer: (spec, before) => layers.set(spec.id, { spec, before }),
      removeLayer: id => layers.delete(id),
      getPaintProperty: (id, prop) => paint.get(`${id}\n${prop}`) ?? '#000',
      setPaintProperty: (id, prop, val) => paint.set(`${id}\n${prop}`, val),
    },
  };
  runInNewContext(roadRule + page.slice(start, end), ctx);
  const plain = v => JSON.parse(JSON.stringify(v));
  ctx.applyAerial();
  assert.equal(sources.get('wind-aerial').attribution, 'GeoMOLG 2024', 'credits include GeoMOLG 2024');
  assert.deepEqual(plain(sources.get('wind-aerial').tiles), ['https://wind.example/api/map/aerial/{z}/{x}/{y}.jpg']);
  assert.equal(layers.get('wind-aerial').before, 'road-major-casing', 'aerial raster sits under the first road casing');
  assert.equal(paint.get('road-major-casing\nline-opacity'), 0.55);
  assert.equal(paint.get('road-major\nline-opacity'), 0.72);
  assert.equal(paint.get('road_primary\nline-opacity'), 0.72);
  assert.equal(paint.get('place_label\ntext-color'), '#FFFFFF', 'labels boosted for readability over roofs');
  // Tile error before any aerial tile loads -> quietly falls back to normal style and notifies host.
  ctx.aerialTileError();
  assert.equal(layers.has('wind-aerial'), false, 'aerial layer removed on tile failure');
  assert.equal(sources.has('wind-aerial'), false, 'aerial source removed on tile failure');
  for (const property of ['road_primary\nline-opacity', 'road-major-casing\nline-opacity', 'road-major\nline-opacity',
    'place_label\ntext-color', 'place_label\ntext-halo-color', 'place_label\ntext-halo-width']) {
    assert.equal(paint.get(property), '#000', property + ' restored on fallback');
  }
  assert.equal(paint.has('land\nfill-color'), false, 'aerial mode leaves unrelated fills alone');
  assert.deepEqual(plain(sent), [{ type: 'aerial-fallback' }]);

  // After a new style load, switching back to the base map must restore the new palette.
  runInNewContext('aerialBroken = false; applyAerial(); aerialTileLoaded();', ctx);
  paint.set('place_label\ntext-color', '#f4f6fa');
  ctx.styleAerialOverlays();
  ctx.aerialTileError();
  ctx.aerialTileError();
  assert.ok(layers.has('wind-aerial'), 'a working layer tolerates two intermittent tile errors');
  ctx.aerialTileError();
  assert.equal(layers.has('wind-aerial'), false);
  assert.equal(paint.get('place_label\ntext-color'), '#f4f6fa');

  console.log('Aerial tile math, proxy guards/LRU/magic-bytes, and map.html aerial layer tests passed');
} finally {
  await Promise.all([
    new Promise(resolve => proxy.close(resolve)),
    new Promise(resolve => fakeGeo.close(resolve)),
  ]);
}
