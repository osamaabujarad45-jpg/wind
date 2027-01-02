import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gzipSync } from 'node:zlib';
import { FetchSource, PMTiles, Protocol, tileIdToZxy, zxyToTileId } from '../public/vendor/pmtiles-4.5.0/pmtiles.mjs';
import { tileAt } from '../scripts/map-assets/archive.mjs';
import { mapTiles } from '../server/http/map-tiles.ts';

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

function sendHttp({ port, path, method = 'GET', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function invokeHandler(handler, name) {
  return new Promise(resolve => {
    const headers = {};
    let status = 200;
    const res = {
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      writeHead(code, extra = {}) { status = code; for (const [k, v] of Object.entries(extra)) headers[k.toLowerCase()] = v; return res; },
      end() { resolve({ status, headers }); },
    };
    handler(name, { method: 'GET', headers: {} }, res);
  });
}

async function testMapTilesHandler() {
  const temp = mkdtempSync(join(tmpdir(), 'wind-map-http-'));
  const tilesDir = join(temp, 'tiles');
  mkdirSync(tilesDir);
  const sampleJson = Buffer.from(JSON.stringify({ ok: true, label: 'Ramallah'.repeat(16) }));
  const samplePbf = Buffer.alloc(512, 10);
  writeFileSync(join(tilesDir, 'sample.json'), sampleJson);
  writeFileSync(join(tilesDir, 'sample.pbf'), samplePbf);
  writeFileSync(join(temp, 'secret.txt'), 'secret');

  const handler = await mapTiles({ webRoot: null, production: false, external: tilesDir });
  const server = createServer((req, res) => handler(req.url.slice(1), req, res));
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const getRes = await sendHttp({ port, path: '/sample.json' });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers['content-type'], 'application/json');
    assert.equal(getRes.headers['accept-ranges'], 'bytes');
    assert.equal(getRes.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(getRes.body, sampleJson);

    const headRes = await sendHttp({ port, path: '/sample.json', method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(Number(headRes.headers['content-length']), sampleJson.length);
    assert.equal(headRes.body.length, 0);

    const partialRes = await sendHttp({ port, path: '/sample.json', headers: { range: 'bytes=0-15', 'accept-encoding': 'br' } });
    assert.equal(partialRes.status, 206);
    assert.equal(partialRes.headers['content-encoding'], undefined, '206 range must stay identity encoded');
    assert.equal(partialRes.headers['content-range'], `bytes 0-15/${sampleJson.length}`);
    assert.deepEqual(partialRes.body, sampleJson.subarray(0, 16));

    for (const badRange of ['bytes=abc-def', 'bytes=99999-100000', 'bytes=0-1,2-3']) {
      const res = await sendHttp({ port, path: '/sample.json', headers: { range: badRange } });
      assert.equal(res.status, 416, badRange);
    }

    for (const [name, expected] of [['sample.json', sampleJson], ['sample.pbf', samplePbf]]) {
      const brRes = await sendHttp({ port, path: '/' + name, headers: { 'accept-encoding': 'br' } });
      assert.equal(brRes.status, 200);
      assert.equal(brRes.headers['content-encoding'], 'br');
      assert.equal(brRes.headers.vary, 'Accept-Encoding');
      assert.deepEqual(brotliDecompressSync(brRes.body), expected);
    }

    for (const badPath of ['../secret.txt', '%2e%2e/secret.txt', '..\\secret.txt', 'sample.json\0.txt']) {
      const res = await invokeHandler(handler, badPath);
      assert.equal(res.status, 404, `traversal refused: ${badPath}`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  }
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

await testMapTilesHandler();
console.log('Published PMTiles browser package, protocol, cache, cancellation and mapTiles HTTP checks passed');
