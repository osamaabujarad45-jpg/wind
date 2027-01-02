// Cut existing MVTs only. A CI checkout gets an honest, small overview.
// Screenshots and acceptance use the separate high-zoom cut or the full archive.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileSha256, verifyMapRelease } from '../server/map-release.ts';
import { tileIdToZxy, zxyToTileId } from '../public/vendor/pmtiles-4.5.0/pmtiles.mjs';
import { buildMapStyles } from './build-map-styles.mjs';
import { cameraTileIds, inspectArchive, openArchive, tileAt } from './map-assets/archive.mjs';

function varint(value) {
  const out = [];
  while (value >= 128) {
    out.push((value & 127) | 128);
    value = Math.floor(value / 128);
  }
  return [...out, value];
}

function directory(tiles) {
  // Sorted IDs, no run-length deduplication. Contiguous offsets are encoded
  // as zero after the first entry (whose offset must be encoded as one).
  const fields = [tiles.length,
    ...tiles.map(({ id }, i) => id - (tiles[i - 1]?.id ?? 0)),
    ...tiles.map(() => 1), ...tiles.map(({ data }) => data.length),
    ...tiles.map((_, i) => i === 0 ? 1 : 0)];
  return gzipSync(Buffer.from(fields.flatMap(varint)));
}

async function writeCut(source, ids, path) {
  const tiles = [];
  for (const id of ids) {
    const tile = await source.getZxy(...tileIdToZxy(id));
    if (tile) tiles.push({ id, data: gzipSync(tile.data, { level: 9 }) });
  }
  if (!tiles.length) throw new Error('No source tiles for requested cameras');
  const root = directory(tiles);
  if (127 + root.length > 16384) throw new Error('Fixture directory exceeds PMTiles root limit');
  const metadata = gzipSync(Buffer.from(JSON.stringify({ ...await source.getMetadata(), windFixture: true })));
  const offset = 127 + root.length, start = offset + metadata.length;
  const header = Buffer.from((await source.source.getBytes(0, 127)).data);
  const bytes = tiles.reduce((sum, tile) => sum + tile.data.length, 0);
  const fields = [127, root.length, offset, metadata.length, start, 0, start, bytes, tiles.length, tiles.length, tiles.length];
  fields.forEach((value, i) => header.writeBigUInt64LE(BigInt(value), (i + 1) * 8));
  header.set([1, 2, 2, 1, tileIdToZxy(tiles[0].id)[0], tileIdToZxy(tiles.at(-1).id)[0]], 96);
  header[118] = Math.min(header[118], header[101]);
  writeFileSync(path, Buffer.concat([header, root, metadata, ...tiles.map(tile => tile.data)]));
}

async function fixture(source, directory, ids, { kind, parent }) {
  mkdirSync(directory);
  const path = resolve(directory, 'west-bank-ci.pmtiles');
  await writeCut(source, ids, path);
  const bytes = statSync(path).size;
  if (kind === 'overview' && bytes > 60 * 1024) throw new Error(`Real overview exceeds 60 KiB (${bytes} bytes)`);
  buildMapStyles(directory, { kind, pmtiles: '/tiles/west-bank-ci.pmtiles', sha256: await fileSha256(path), bytes, parent });
  return inspectArchive(path);
}

export async function cutFixtures(release, output) {
  await verifyMapRelease(release);
  const manifest = JSON.parse(readFileSync(resolve(release, 'manifest.json')));
  const source = await openArchive(resolve(release, manifest.pmtiles.slice(7)));
  mkdirSync(output);
  const ids = cameraTileIds();
  const { archive } = await fixture(source, resolve(output, 'cameras'), ids, { kind: 'cameras', parent: manifest.sha256 });
  for (const [lon, lat] of [[35.2034, 31.9038], [35.0299, 32.3102], [35.25, 32.22]]) {
    const xyz = tileAt(14, lon, lat);
    const original = await source.getZxy(...xyz), cut = await archive.getZxy(...xyz);
    if (!cut || !original) throw new Error(`Camera tile missing: ${xyz}`);
    if (!Buffer.from(cut.data).equals(Buffer.from(original.data)))
      throw new Error(`Camera tile missing or differs from source: ${xyz}`);
  }
  const overview = [zxyToTileId(...tileAt(7, 35.2, 31.9))];
  await fixture(source, resolve(output, 'overview'), overview, { kind: 'overview', parent: manifest.sha256 });
}

if (import.meta.main) {
  const [, , release, output] = process.argv;
  if (!release || !output) throw new Error('Use node scripts/build-ci-tiles.mjs <release> <new QA directory>');
  await cutFixtures(resolve(release), resolve(output));
}
