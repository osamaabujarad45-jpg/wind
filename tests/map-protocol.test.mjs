import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { FetchSource, PMTiles, Protocol, tileIdToZxy, zxyToTileId } from '../public/vendor/pmtiles-4.5.0/pmtiles.mjs';
import { tileAt } from '../scripts/map-assets/archive.mjs';

function varint(value) {
  const out = [];
  while (value >= 128) {
    out.push((value & 127) | 128);
    value = Math.floor(value / 128);
  }
  return [...out, value];
}

// Build a synthetic overview archive in memory so no .pmtiles binary is committed.
function makeOverviewArchive(xyz) {
  const tileId = zxyToTileId(...xyz);
  const tile = gzipSync(Buffer.alloc(256, 7));
  const root = gzipSync(Buffer.from([1, tileId, 1, tile.length, 1].flatMap(varint)));
  const metadata = gzipSync(Buffer.from(JSON.stringify({ windFixture: true, vector_layers: [{ id: 'transportation' }] })));
  const metaOffset = 127 + root.length;
  const tileOffset = metaOffset + metadata.length;
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii');
  header[7] = 3;
  const fields = [127, root.length, metaOffset, metadata.length, tileOffset, 0, tileOffset, tile.length, 1, 1, 1];
  fields.forEach((field, index) => header.writeBigUInt64LE(BigInt(field), (index + 1) * 8));
  header.set([1, 2, 2, 1, xyz[0], xyz[0]], 96);
  return Buffer.concat([header, root, metadata, tile]);
}

const vendor = readFileSync(new URL('../public/vendor/pmtiles-4.5.0/pmtiles.mjs', import.meta.url), 'utf8');
const upstream = vendor.slice(0, vendor.indexOf('export const {')) + '//# sourceMappingURL=pmtiles.js.map';
assert.equal(createHash('sha256').update(upstream).digest('hex'), 'caf981bc46f6327ee7e65d5dc964d89d38a69f60edca2bd4c5c890c21b554c6c');
for (const xyz of [[0, 0, 0], [1, 1, 0], [4, 7, 11], [14, 1234, 4321]]) assert.deepEqual(tileIdToZxy(zxyToTileId(...xyz)), xyz);

const url = 'https://wind.invalid/tiles/west-bank-ci.pmtiles';
const protocolUrl = 'pmtiles://' + url;
const overviewXyz = tileAt(7, 35.2, 31.9);
const overview = makeOverviewArchive(overviewXyz);
const original = globalThis.fetch;

function rangeServer(bytes, requests) {
  return async function browserFetch(request, { headers, signal }) {
    assert.ok(this === undefined || this === globalThis, 'browser fetch must be unbound');
    assert.equal(request, url);
    const range = headers.get('range');
    requests.push(range);
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(range);
    await Promise.resolve();
    signal.throwIfAborted();
    return new Response(bytes.subarray(Number(start), Number(end) + 1), {
      status: 206, headers: { 'Cache-Control': 'public, immutable' },
    });
  };
}

// A single root pointer to a leaf, both uncompressed. The overview has no leaves,
// so this exposes directory cache regressions directly.
function leafArchive() {
  const header = Buffer.from(overview.subarray(0, 127));
  const root = Buffer.from([1, 0, 0, 5, 1]), leaf = Buffer.from([1, 0, 1, 3, 1]);
  const fields = [127, 5, 132, 0, 132, 5, 137, 3, 1, 1, 1];
  fields.forEach((field, index) => header.writeBigUInt64LE(BigInt(field), (index + 1) * 8));
  header.set([1, 1, 1, 0, 0], 97);
  return Buffer.concat([header, root, leaf, Buffer.from([1, 2, 3])]);
}

try {
  const ranges = [];
  globalThis.fetch = rangeServer(overview, ranges);
  const protocol = new Protocol();
  const params = { type: 'json', url: protocolUrl };
  const abort = new AbortController();
  const first = protocol.tile(params, abort);
  const second = protocol.tile(params, new AbortController());
  abort.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const { data } = await second;
  assert.deepEqual(data.tiles, [protocolUrl + '/{z}/{x}/{y}']);
  assert.deepEqual(ranges, ['bytes=0-16383'], 'one shared cold header and root request survives a cancellation');
  const archive = protocol.get(url);
  const header = await archive.getHeader();
  assert.deepEqual([header.internalCompression, header.tileCompression, header.tileType], [2, 2, 1]);
  assert.equal((await archive.getMetadata()).windFixture, true);
  const tile = await protocol.tile({ type: 'vector', url: protocolUrl + '/' + overviewXyz.join('/') }, new AbortController());
  assert.ok(tile.data instanceof Uint8Array && tile.data.length > 100);
  assert.match(tile.cacheControl, /immutable/);

  const leafRanges = [];
  globalThis.fetch = rangeServer(leafArchive(), leafRanges);
  const leaves = new PMTiles(url);
  for (let i = 0; i < 3; i++) {
    const value = await leaves.getZxy(0, 0, 0);
    assert.deepEqual([...new Uint8Array(value.data)], [1, 2, 3]);
  }
  assert.equal(leafRanges.filter(range => range === 'bytes=132-136').length, 1, 'leaf reused across tile requests');
  const cyclic = leafArchive();
  cyclic[134] = 0; // the leaf entry points back to itself
  cyclic[135] = 5;
  globalThis.fetch = rangeServer(cyclic, []);
  await assert.rejects(new PMTiles(url).getZxy(0, 0, 0), /Maximum directory depth exceeded/);
  const unsupported = leafArchive();
  unsupported[97] = 3;
  globalThis.fetch = rangeServer(unsupported, []);
  await assert.rejects(new PMTiles(url).getHeader(), /Compression method not supported/);
  globalThis.fetch = async () => new Response(overview, { headers: { 'Content-Length': String(overview.length) } });
  await assert.rejects(new FetchSource(url).getBytes(2, 5), /Byte Serving/, 'do not buffer an entire 200 response for a range');
} finally { globalThis.fetch = original; }

console.log('Published PMTiles browser package, protocol, cache and cancellation checks passed');
