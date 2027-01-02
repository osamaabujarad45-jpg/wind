// Invoked only by the remote tiles suite, with the actual build and its cut.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from '../public/vendor/pmtiles-4.5.0/pmtiles.mjs';
import { mapTiles } from '../server/http/map-tiles.ts';
import { verifyMapRelease } from '../server/map-release.ts';
import { cameras, openArchive, tileAt } from '../scripts/map-assets/archive.mjs';

const [, , release, cut] = process.argv;
await verifyMapRelease(release);
await assert.rejects(verifyMapRelease(cut), /fixture manifest/);
const manifest = root => JSON.parse(readFileSync(join(root, 'manifest.json')));
assert.equal(manifest(cut).parent, manifest(release).sha256);
const load = root => openArchive(join(root, manifest(root).pmtiles.slice(7)));
const full = await load(release), fixture = await load(cut);
const header = await full.getHeader();
assert.deepEqual([header.minZoom, header.maxZoom, header.tileType, header.tileCompression], [0, 14, 1, 2]);
assert.ok(header.minLon < 35 && header.minLat < 31.53 && header.maxLon > 35.46 && header.maxLat > 32.46);
assert.ok(header.maxLon - header.minLon < 1 && header.maxLat - header.minLat < 1.6, 'clipped to West Bank');
assert.ok(header.numAddressedTiles > (await fixture.getHeader()).numAddressedTiles);
const counts = new Map();
const streets = new Set();
for (const [lon, lat] of cameras) {
  const xyz = tileAt(14, lon, lat);
  const source = await full.getZxy(...xyz), selected = await fixture.getZxy(...xyz);
  assert.ok(source && selected, `missing z14 camera tile ${lon},${lat}`);
  assert.ok(selected.data.byteLength > 100, `empty z14 camera tile ${lon},${lat}`);
  assert.deepEqual(new Uint8Array(selected.data), new Uint8Array(source.data));
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(selected.data)));
  for (const [name, layer] of Object.entries(layers)) counts.set(name, (counts.get(name) ?? 0) + layer.length);
  const roads = layers.transportation_name;
  for (let i = 0; i < (roads?.length ?? 0); i++) {
    const p = roads.feature(i).properties;
    const name = p['name:ar'] ?? p.name;
    if (/[\u0621-\u064a]/.test(name)) streets.add(name);
  }
}
for (const key of ['transportation', 'transportation_name', 'poi', 'building'])
  assert.ok(counts.get(key) > 10, `missing real ${key} features`);
assert.ok(streets.size >= 10, 'distinct Arabic street names must survive the profile and cut');
console.log('Camera archive matches the full build', Object.fromEntries(counts), 'Arabic streets', streets.size);

// Exercise the production allowlist, headers and renderer against real
// bytes. The same server must refuse a camera directory as its source.
const handler = await mapTiles({ webRoot: null, production: true, external: release });
await assert.rejects(mapTiles({ webRoot: null, production: true, external: cut }), /fixture manifest/);
const server = createServer((req, res) => handler(decodeURIComponent(req.url.slice(7)), req, res));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(origin + '/tiles/manifest.json');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const current = await response.json();
  assert.deepEqual(current, manifest(release));
  for (const path of [current.dayStyle, current.nightStyle, current.dayStyleEn, current.nightStyleEn]) {
    const style = await fetch(origin + path);
    assert.match(style.headers.get('cache-control'), /immutable/);
    assert.equal((await style.json()).sources.openmaptiles.url, 'pmtiles://' + current.pmtiles);
  }
  const range = await fetch(origin + current.pmtiles, { headers: { Range: 'bytes=0-126' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-encoding'), null);
  assert.equal(range.headers.get('content-range'), 'bytes 0-126/' + current.bytes);
  assert.equal((await range.arrayBuffer()).byteLength, 127);
  const remote = new PMTiles(origin + current.pmtiles);
  const ramallah = tileAt(14, 35.2034, 31.9038);
  const actual = await remote.getZxy(...ramallah);
  assert.deepEqual(new Uint8Array(actual.data), new Uint8Array((await full.getZxy(...ramallah)).data));
  for (const path of ['/tiles/west-bank-ci.pmtiles', '/tiles/unknown.json'])
    assert.equal((await fetch(origin + path)).status, 404);
  const glyph = await fetch(origin + '/tiles/fonts/Noto%20Sans%20Regular/65024-65279.pbf');
  assert.deepEqual(Buffer.from(await glyph.arrayBuffer()), readFileSync(join(release, 'fonts/Noto Sans Regular/65024-65279.pbf')));
  console.log('Production manifest, immutable styles, range reads and Arabic glyphs served correctly');
} finally {
  server.close();
  await once(server, 'close');
}
