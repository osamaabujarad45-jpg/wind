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

function makeArchive({
  metadata,
  minZoom = 0,
  maxZoom = 14,
  numAddressedTiles = 1000,
  internalCompression = 2,
  tileType = 1,
} = {}) {
  const root = Buffer.from([1, 0, 1, 1, 1]);
  const rawMetadata = Buffer.from(JSON.stringify(metadata));
  const encodedMetadata = internalCompression === 2
    ? gzipSync(rawMetadata)
    : internalCompression === 3
      ? brotliCompressSync(rawMetadata)
      : rawMetadata;
  const tile = Buffer.from([0]);
  const metaOffset = 127 + root.length;
  const tileOffset = metaOffset + encodedMetadata.length;
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii');
  header[7] = 3;
  const fields = [127, root.length, metaOffset, encodedMetadata.length, tileOffset, 0, tileOffset, tile.length,
    numAddressedTiles, numAddressedTiles, 1];
  fields.forEach((value, index) => header.writeBigUInt64LE(BigInt(value), (index + 1) * 8));
  header.set([1, internalCompression, 2, tileType, minZoom, maxZoom], 96);
  return Buffer.concat([header, root, encodedMetadata, tile]);
}

const fullMetadata = { vector_layers: requiredOpenMapTilesLayers.map(id => ({ id })) };

async function writeRelease(dir, { kind = 'west-bank', extract = extractSha, archiveBytes }) {
  const sha256 = await fileSha256Write(dir, archiveBytes);
  const pmtiles = `/tiles/west-bank-${sha256}.pmtiles`;
  return buildMapStyles(dir, { kind, extract, pmtiles, bytes: archiveBytes.length, sha256 });
}

async function fileSha256Write(dir, bytes) {
  const tempPath = join(dir, 'pending.pmtiles');
  writeFileSync(tempPath, bytes);
  const sha256 = await fileSha256(tempPath);
  rmSync(tempPath);
  writeFileSync(join(dir, `west-bank-${sha256}.pmtiles`), bytes);
  return sha256;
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
  const validDir = join(temp, 'valid');
  mkdirSync(validDir);
  await writeRelease(validDir, { archiveBytes: makeArchive({ metadata: fullMetadata }) });
  const verified = await verifyMapRelease(validDir);
  assert.ok(verified.files.size >= 52);

  // Fixture/CI manifest kinds and unpinned extracts are rejected.
  for (const kind of ['ci', 'overview', 'cameras']) {
    const dir = join(temp, `kind-${kind}`);
    mkdirSync(dir);
    await writeRelease(dir, { kind, archiveBytes: makeArchive({ metadata: fullMetadata }) });
    await assert.rejects(verifyMapRelease(dir), /fixture manifest/);
    await assert.rejects(packageMapRelease(dir, join(temp, `pkg-${kind}`)), /fixture manifest/);
  }
  const badExtractDir = join(temp, 'bad-extract');
  mkdirSync(badExtractDir);
  await writeRelease(badExtractDir, { extract: '0'.repeat(64), archiveBytes: makeArchive({ metadata: fullMetadata }) });
  await assert.rejects(verifyMapRelease(badExtractDir), /Unexpected OSM extract/);

  // Incomplete coverage and bad size/digest cannot promote an overview archive.
  const overviewDir = join(temp, 'overview');
  mkdirSync(overviewDir);
  const overviewBytes = makeArchive({ metadata: fullMetadata, maxZoom: 7, numAddressedTiles: 1 });
  const overviewManifest = await writeRelease(overviewDir, { archiveBytes: overviewBytes });
  await assert.rejects(verifyMapRelease(overviewDir), /Incomplete West Bank/);
  writeFileSync(join(overviewDir, overviewManifest.pmtiles.slice(7)), overviewBytes.subarray(0, 128));
  await assert.rejects(productionMap(overviewDir), /size or digest/);

  // Missing OpenMapTiles layers are rejected even when provenance, size, digest and header pass.
  const streetOnlyDir = join(temp, 'street-only');
  mkdirSync(streetOnlyDir);
  await writeRelease(streetOnlyDir, { archiveBytes: makeArchive({ metadata: { vector_layers: [{ id: 'transportation' }] } }) });
  await assert.rejects(verifyMapRelease(streetOnlyDir), /Missing required OpenMapTiles layers:.*place.*boundary.*water.*landuse.*building.*transportation_name/);

  for (const omitted of ['transportation', 'place', 'boundary']) {
    const layers = requiredOpenMapTilesLayers.filter(id => id !== omitted).map(id => ({ id }));
    assert.throws(() => verifyOpenMapTilesMetadata({ vector_layers: layers }), new RegExp(`Missing required OpenMapTiles layers: ${omitted}`));
  }
  assert.throws(() => verifyOpenMapTilesMetadata({}), /Missing PMTiles vector_layers/);

  // Fixture/synthetic metadata markers are rejected even with every required layer present.
  for (const marker of [
    { windFixture: true },
    { synthetic: true },
    { type: 'fixture' },
    { name: 'west-bank-ci' },
  ]) {
    const fixtureMetaDir = join(temp, `fixture-meta-${Object.keys(marker)[0]}`);
    mkdirSync(fixtureMetaDir);
    await writeRelease(fixtureMetaDir, { archiveBytes: makeArchive({ metadata: { ...fullMetadata, ...marker } }) });
    await assert.rejects(verifyMapRelease(fixtureMetaDir), /Synthetic or fixture PMTiles metadata/);
  }

  // Unsupported metadata compression and corrupt bounds fail closed; Brotli metadata is accepted.
  const badCompDir = join(temp, 'bad-comp');
  mkdirSync(badCompDir);
  await writeRelease(badCompDir, { archiveBytes: makeArchive({ metadata: fullMetadata, internalCompression: 4 }) });
  await assert.rejects(verifyMapRelease(badCompDir), /Unsupported PMTiles metadata compression/);

  const badBoundsDir = join(temp, 'bad-bounds');
  mkdirSync(badBoundsDir);
  const badBoundsBytes = Buffer.from(makeArchive({ metadata: fullMetadata }));
  badBoundsBytes.writeBigUInt64LE(BigInt(badBoundsBytes.length + 100), 32);
  await writeRelease(badBoundsDir, { archiveBytes: badBoundsBytes });
  await assert.rejects(verifyMapRelease(badBoundsDir), /Invalid PMTiles metadata bounds/);

  const brotliDir = join(temp, 'brotli');
  mkdirSync(brotliDir);
  await writeRelease(brotliDir, { archiveBytes: makeArchive({ metadata: fullMetadata, internalCompression: 3 }) });
  await verifyMapRelease(brotliDir);

  // Sprite atlas structural checks and SHA-256 tamper rejections.
  const spriteDir = join(temp, 'bad-sprite');
  mkdirSync(spriteDir);
  await writeRelease(spriteDir, { archiveBytes: makeArchive({ metadata: fullMetadata }) });
  const spriteJsonPath = join(spriteDir, 'sprites', 'ofm_f384.json');
  const originalSpriteJson = readFileSync(spriteJsonPath, 'utf8');
  writeFileSync(spriteJsonPath, '{}');
  assert.throws(() => verifySpriteAtlas(spriteDir), /Empty sprite atlas/);
  await assert.rejects(verifyMapRelease(spriteDir), /Bad map asset: sprites\/ofm_f384\.json/);

  const parsedSprite = JSON.parse(originalSpriteJson);
  delete parsedSprite.arrow;
  writeFileSync(spriteJsonPath, JSON.stringify(parsedSprite));
  assert.throws(() => verifySpriteAtlas(spriteDir), /Missing sprite icon: arrow/);
  writeFileSync(spriteJsonPath, originalSpriteJson);

  const spritePngPath = join(spriteDir, 'sprites', 'ofm_f384.png');
  const originalSpritePng = readFileSync(spritePngPath);
  writeFileSync(spritePngPath, Buffer.from('not-a-png'));
  assert.throws(() => verifySpriteAtlas(spriteDir), /Invalid sprite PNG/);
  writeFileSync(spritePngPath, originalSpritePng);

  // Stub glyph PBF, bad protobuf header, and mismatched SHA-256 are rejected.
  const glyphDir = join(temp, 'bad-glyph');
  mkdirSync(glyphDir);
  await writeRelease(glyphDir, { archiveBytes: makeArchive({ metadata: fullMetadata }) });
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

// Slice 3B/infra re-enables install-release.sh and Caddyfile assertions once infra/vm-israel is ported.
console.log('Pinned input, polygon margin, disk, OpenMapTiles layers, sprite/glyph, and production map refusal passed');
