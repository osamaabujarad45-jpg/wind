import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { mapTiles } from '../server/http/map-tiles.ts';
import {
  extractSha,
  fileSha256,
  packageMapRelease,
  requiredOpenMapTilesLayers,
  verifyGlyphFile,
  verifyMapRelease,
  verifyOpenMapTilesMetadata,
  verifySpriteAtlas,
} from '../server/map-release.ts';
import { buildMapStyles } from '../scripts/build-map-styles.mjs';
import { dockerArgs, EXTRACT, requireDisk, TILE_IMAGE, westBankPolygon } from '../scripts/build-wb-tiles.mjs';

function encodeInternal(raw, compression) {
  if (compression === 2) return gzipSync(raw);
  if (compression === 3) return brotliCompressSync(raw);
  return raw;
}

function makeArchive({
  metadata,
  minZoom = 0,
  maxZoom = 14,
  numAddressedTiles = 1000,
  numTileEntries = numAddressedTiles,
  numTileContents = 1,
  internalCompression = 2,
  tileCompression = 2,
  tileType = 1,
  rootRaw = Buffer.from([1, 0, 1, 1, 1]),
} = {}) {
  const root = encodeInternal(rootRaw, internalCompression);
  const encodedMetadata = encodeInternal(Buffer.from(JSON.stringify(metadata)), internalCompression);
  const tile = Buffer.from([0]);
  const metaOffset = 127 + root.length;
  const tileOffset = metaOffset + encodedMetadata.length;
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii');
  header[7] = 3;
  const fields = [127, root.length, metaOffset, encodedMetadata.length, tileOffset, 0, tileOffset, tile.length,
    numAddressedTiles, numTileEntries, numTileContents];
  fields.forEach((value, index) => header.writeBigUInt64LE(BigInt(value), (index + 1) * 8));
  header.set([1, internalCompression, tileCompression, tileType, minZoom, maxZoom], 96);
  return Buffer.concat([header, root, encodedMetadata, tile]);
}

const fullMetadata = { vector_layers: requiredOpenMapTilesLayers.map(id => ({ id })) };
const requiredIcons = new Set(['arrow', 'airport_11', 'circle_11_black', 'pedestrian_polygon', 'wetland_bg_11']);

async function writeArchiveFile(dir, bytes) {
  const tempPath = join(dir, 'pending.pmtiles');
  writeFileSync(tempPath, bytes);
  const sha256 = await fileSha256(tempPath);
  rmSync(tempPath);
  writeFileSync(join(dir, `west-bank-${sha256}.pmtiles`), bytes);
  return sha256;
}

async function writeRelease(dir, { kind = 'west-bank', extract = extractSha, archiveBytes }) {
  mkdirSync(dir, { recursive: true });
  const sha256 = await writeArchiveFile(dir, archiveBytes);
  const pmtiles = `/tiles/west-bank-${sha256}.pmtiles`;
  return buildMapStyles(dir, { kind, extract, pmtiles, bytes: archiveBytes.length, sha256 });
}

async function assertRejected(temp, label, archiveBytes, pattern) {
  const dir = join(temp, label);
  await writeRelease(dir, { archiveBytes });
  await assert.rejects(verifyMapRelease(dir), pattern);
}

function mutatedHeader(bytes, edit) {
  const copy = Buffer.from(bytes);
  edit(copy);
  return copy;
}

assert.match(TILE_IMAGE, /:0\.12\.0@sha256:[a-f0-9]{64}$/);
assert.ok(EXTRACT.endsWith('/israel-and-palestine-261229.osm.pbf'));
assert.throws(() => requireDisk({ bavail: 1024, bsize: 4096 }), /6 GiB/);
const args = dockerArgs('/data/job');
for (const flag of ['--osm-path=/data/region.osm.pbf', '--polygon=/data/west-bank.poly', '--minzoom=0', '--maxzoom=14',
  '--languages=ar,en', '--tile-format=mvt', '--tile-compression=gzip', TILE_IMAGE]) assert.ok(args.includes(flag), flag);
const polygon = westBankPolygon();
const ring = JSON.parse(readFileSync('infra/osrm/west-bank.geojson')).geometry.coordinates[0];
const points = polygon.split('\n').filter(line => line.startsWith('  ')).map(line => line.trim().split(' ').map(Number));
assert.deepEqual(points.slice(0, ring.length), ring);
for (const dim of [0, 1]) {
  const bounds = list => list.map(point => point[dim]);
  assert.ok(Math.min(...bounds(points)) < Math.min(...bounds(ring)));
  assert.ok(Math.max(...bounds(points)) > Math.max(...bounds(ring)));
}

const temp = mkdtempSync(join(tmpdir(), 'wind-map-release-'));
try {
  const packaged = join(temp, 'packaged');
  const emptySource = join(temp, 'empty-tiles');
  mkdirSync(emptySource);
  writeFileSync(join(temp, 'map.html'), 'map');
  const productionMap = external => mapTiles({ webRoot: temp, production: true, external });
  await assert.rejects(productionMap(''), /manifest.json/);
  await assert.rejects(packageMapRelease(emptySource, packaged), /manifest.json/);
  assert.equal(existsSync(packaged), false, 'no candidate page can use a rejected release');

  // Positive control: a complete release with all required OpenMapTiles layers, styles and assets passes.
  const validBytes = makeArchive({ metadata: fullMetadata });
  const validDir = join(temp, 'valid');
  await writeRelease(validDir, { archiveBytes: validBytes });
  const verified = await verifyMapRelease(validDir);
  assert.ok(verified.files.size >= 52);

  // Fixture/CI manifest kinds and unpinned extracts are rejected.
  for (const kind of ['ci', 'overview', 'cameras']) {
    const dir = join(temp, `kind-${kind}`);
    await writeRelease(dir, { kind, archiveBytes: validBytes });
    await assert.rejects(verifyMapRelease(dir), /fixture manifest/);
    await assert.rejects(packageMapRelease(dir, join(temp, `pkg-${kind}`)), /fixture manifest/);
  }
  const badExtractDir = join(temp, 'bad-extract');
  await writeRelease(badExtractDir, { extract: '0'.repeat(64), archiveBytes: validBytes });
  await assert.rejects(verifyMapRelease(badExtractDir), /Unexpected OSM extract/);

  // Incomplete coverage, zero tile counts, and bad size/digest cannot promote an overview archive.
  const overviewDir = join(temp, 'overview');
  const overviewBytes = makeArchive({ metadata: fullMetadata, maxZoom: 7, numAddressedTiles: 1 });
  const overviewManifest = await writeRelease(overviewDir, { archiveBytes: overviewBytes });
  await assert.rejects(verifyMapRelease(overviewDir), /Incomplete West Bank/);
  writeFileSync(join(overviewDir, overviewManifest.pmtiles.slice(7)), overviewBytes.subarray(0, 128));
  await assert.rejects(productionMap(overviewDir), /size or digest/);
  await assertRejected(temp, 'zero-entries', makeArchive({ metadata: fullMetadata, numTileEntries: 0 }), /Incomplete West Bank/);
  await assertRejected(temp, 'zero-contents', makeArchive({ metadata: fullMetadata, numTileContents: 0 }), /Incomplete West Bank/);

  // Missing OpenMapTiles layers are rejected even when provenance, size, digest and header pass.
  await assertRejected(temp, 'street-only', makeArchive({ metadata: { vector_layers: [{ id: 'transportation' }] } }),
    /Missing required OpenMapTiles layers:.*place.*boundary.*water.*landuse.*building.*transportation_name/);
  for (const omitted of ['transportation', 'place', 'boundary']) {
    const layers = requiredOpenMapTilesLayers.filter(id => id !== omitted).map(id => ({ id }));
    assert.throws(() => verifyOpenMapTilesMetadata({ vector_layers: layers }), new RegExp(`Missing required OpenMapTiles layers: ${omitted}`));
  }
  assert.throws(() => verifyOpenMapTilesMetadata({}), /Missing PMTiles vector_layers/);

  // Fixture/synthetic markers including underscore names, truthy non-booleans, and fixture/non-string types are rejected.
  const fixtureMarkers = [
    { windFixture: true },
    { windFixture: 'true' },
    { fixture: 1 },
    { synthetic: 'yes' },
    { type: 'fixture' },
    { type: 'ci' },
    { type: 123 },
    { name: 'west-bank-ci' },
    { name: 'west_bank_ci' },
    { name: 'west_bank_fixture' },
    { name: 'west_bank_synthetic' },
  ];
  for (const [i, marker] of fixtureMarkers.entries()) {
    await assertRejected(temp, `fixture-meta-${i}`, makeArchive({ metadata: { ...fullMetadata, ...marker } }),
      /Synthetic or fixture PMTiles metadata/);
  }

  // Only browser-supported compressions {1=identity, 2=gzip} pass; Brotli (3) and Zstd (4) fail closed.
  const identityDir = join(temp, 'identity-comp');
  await writeRelease(identityDir, { archiveBytes: makeArchive({ metadata: fullMetadata, internalCompression: 1, tileCompression: 1 }) });
  await verifyMapRelease(identityDir);
  await assertRejected(temp, 'bad-internal-brotli', makeArchive({ metadata: fullMetadata, internalCompression: 3 }),
    /Unsupported PMTiles metadata compression: 3/);
  await assertRejected(temp, 'bad-internal-zstd', makeArchive({ metadata: fullMetadata, internalCompression: 4 }),
    /Unsupported PMTiles metadata compression: 4/);
  await assertRejected(temp, 'bad-tile-comp-0', makeArchive({ metadata: fullMetadata, tileCompression: 0 }),
    /Unsupported PMTiles tile compression: 0/);
  await assertRejected(temp, 'bad-tile-comp-3', makeArchive({ metadata: fullMetadata, tileCompression: 3 }),
    /Unsupported PMTiles tile compression: 3/);
  await assertRejected(temp, 'bad-tile-comp-4', makeArchive({ metadata: fullMetadata, tileCompression: 4 }),
    /Unsupported PMTiles tile compression: 4/);
  await assertRejected(temp, 'bad-tile-comp-9', makeArchive({ metadata: fullMetadata, tileCompression: 9 }),
    /Unsupported PMTiles tile compression: 9/);

  // Out-of-bounds sections and malformed/truncated/out-of-bounds root directories fail closed.
  await assertRejected(temp, 'bad-meta-bounds', mutatedHeader(validBytes, b => b.writeBigUInt64LE(BigInt(b.length + 100), 32)),
    /Invalid PMTiles metadata bounds/);
  await assertRejected(temp, 'bad-root-bounds', mutatedHeader(validBytes, b => b.writeBigUInt64LE(BigInt(b.length + 10), 8)),
    /Invalid PMTiles root directory bounds/);
  await assertRejected(temp, 'bad-tile-bounds', mutatedHeader(validBytes, b => b.writeBigUInt64LE(BigInt(b.length + 5), 56)),
    /Invalid PMTiles tile data bounds/);
  await assertRejected(temp, 'bad-leaf-bounds', mutatedHeader(validBytes, b => {
    b.writeBigUInt64LE(BigInt(b.length + 10), 40);
    b.writeBigUInt64LE(8n, 48);
  }), /Invalid PMTiles leaf directory bounds/);
  await assertRejected(temp, 'empty-root-dir', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([0]) }),
    /Invalid or empty PMTiles root directory/);
  await assertRejected(temp, 'truncated-root-dir', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([1]) }),
    /Truncated PMTiles root directory/);
  await assertRejected(temp, 'trailing-root-dir', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([1, 0, 1, 1, 1, 0]) }),
    /Trailing bytes in PMTiles root directory/);
  await assertRejected(temp, 'oob-root-entry', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([1, 0, 1, 2, 1]) }),
    /PMTiles root directory entry out of bounds/);
  await assertRejected(temp, 'oob-leaf-entry', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([1, 0, 0, 1, 1]) }),
    /PMTiles root directory entry out of bounds/);
  await assertRejected(temp, 'bad-root-offset', makeArchive({ metadata: fullMetadata, rootRaw: Buffer.from([1, 0, 1, 1, 0]) }),
    /Invalid PMTiles root directory offset/);
  await assertRejected(temp, 'corrupt-root-dir', mutatedHeader(validBytes, b => { b[127] = 0xff; b[128] = 0xff; }),
    /incorrect header check|unexpected end|invalid/i);

  // Sprite atlas checks (required + every non-required icon) and SHA-256 tamper rejections.
  const spriteDir = join(temp, 'bad-sprite');
  await writeRelease(spriteDir, { archiveBytes: validBytes });
  const spriteJsonPath = join(spriteDir, 'sprites', 'ofm_f384.json');
  const originalSpriteJson = readFileSync(spriteJsonPath, 'utf8');
  writeFileSync(spriteJsonPath, '{}');
  assert.throws(() => verifySpriteAtlas(spriteDir), /Empty sprite atlas/);
  await assert.rejects(verifyMapRelease(spriteDir), /Bad map asset: sprites\/ofm_f384\.json/);

  const missingRequired = JSON.parse(originalSpriteJson);
  delete missingRequired.arrow;
  writeFileSync(spriteJsonPath, JSON.stringify(missingRequired));
  assert.throws(() => verifySpriteAtlas(spriteDir), /Missing sprite icon: arrow/);

  const badOtherIcon = JSON.parse(originalSpriteJson);
  const otherKey = Object.keys(badOtherIcon).find(key => !requiredIcons.has(key));
  assert.ok(otherKey, 'expected non-required sprite icon');
  badOtherIcon[otherKey] = { ...badOtherIcon[otherKey], x: 99999 };
  writeFileSync(spriteJsonPath, JSON.stringify(badOtherIcon));
  assert.throws(() => verifySpriteAtlas(spriteDir), new RegExp(`Invalid sprite icon bounds: ${otherKey}`));
  writeFileSync(spriteJsonPath, originalSpriteJson);

  const spritePngPath = join(spriteDir, 'sprites', 'ofm_f384.png');
  const originalSpritePng = readFileSync(spritePngPath);
  writeFileSync(spritePngPath, Buffer.from('not-a-png'));
  assert.throws(() => verifySpriteAtlas(spriteDir), /Invalid sprite PNG/);
  writeFileSync(spritePngPath, originalSpritePng);

  // Stub glyph PBF, bad protobuf header, and mismatched SHA-256 are rejected.
  const glyphDir = join(temp, 'bad-glyph');
  await writeRelease(glyphDir, { archiveBytes: validBytes });
  const glyphPath = join(glyphDir, 'fonts', 'Noto Sans Regular', '0-255.pbf');
  const originalGlyph = readFileSync(glyphPath);
  writeFileSync(glyphPath, Buffer.alloc(16, 10));
  assert.throws(() => verifyGlyphFile(glyphPath, 'fonts/Noto Sans Regular/0-255.pbf'), /Stub glyph asset/);
  await assert.rejects(verifyMapRelease(glyphDir), /Stub glyph asset/);

  writeFileSync(glyphPath, Buffer.alloc(512, 0));
  assert.throws(() => verifyGlyphFile(glyphPath, 'fonts/Noto Sans Regular/0-255.pbf'), /Invalid glyph PBF header/);
  await assert.rejects(verifyMapRelease(glyphDir), /Invalid glyph PBF header/);

  const tamperedGlyph = Buffer.from(originalGlyph);
  tamperedGlyph[tamperedGlyph.length - 1] ^= 0xff;
  writeFileSync(glyphPath, tamperedGlyph);
  await assert.rejects(verifyMapRelease(glyphDir), /Bad map asset: fonts\/Noto Sans Regular\/0-255\.pbf/);
} finally { rmSync(temp, { recursive: true, force: true }); }

const install = readFileSync('infra/vm-israel/install-release.sh', 'utf8');
const verify = install.indexOf('as_wind /opt/node/bin/node "$REL/server/map-release.ts"');
const publish = install.indexOf('done < "$WORK/map-files"');
assert.ok(verify > 0 && verify < publish && publish < install.indexOf('point "$REL"'));
assert.ok(install.includes('cmp -s -- "$src" "$dst"'));
const caddy = readFileSync('infra/vm-israel/Caddyfile', 'utf8');
assert.ok(caddy.includes('handle /tiles/manifest.json') && caddy.includes('root * /srv/wind-tiles'));
console.log('Pinned input, polygon margin, disk, OpenMapTiles layers, PMTiles bounds, sprite/glyph, production map refusal and deployment order passed');
