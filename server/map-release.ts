import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const assets: Record<string, string> = JSON.parse(readFileSync(new URL('./map-assets.json', import.meta.url), 'utf8'));

export const extractSha = 'fd016959388e047641ca17d6382d6d11a989f7c3747a5fd02a2a512e31295b4b';
export const maxTileBytes = 150 * 1024 * 1024;
export const requiredOpenMapTilesLayers = [
  'transportation',
  'place',
  'boundary',
  'water',
  'landuse',
  'building',
  'transportation_name',
] as const;
const requiredSpriteIcons = ['arrow', 'airport_11', 'circle_11_black', 'pedestrian_polygon', 'wetland_bg_11'] as const;
const maxMetadataBytes = 4 * 1024 * 1024;
const minGlyphBytes = 256;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fixtureNamePattern = /(?:^|[^a-z0-9])(fixture|synthetic|ci)(?:$|[^a-z0-9])/i;
const fixtureTypes = new Set(['fixture', 'synthetic', 'ci']);
const supportedCompressions = new Set([1, 2]);
const styleKeys = ['dayStyle', 'nightStyle', 'dayStyleEn', 'nightStyleEn'] as const;

type StyleKey = typeof styleKeys[number];
type Manifest = Record<StyleKey, string> & {
  kind: string; pmtiles: string; sha256: string; extract: string; bytes: number;
};
type Release = { root: string; manifest: Manifest };
type ReleaseRoot = { root: string };
type AssetRef = { root: string; name: string };
type FileRead = { fd: number; position: number; length: number; message: string };
type CompressedBlock = { raw: Buffer; compression: number };
type ArchiveFile = { path: string; size: number };
type MetadataHeader = { header: Buffer; size: number };
type SectionRange = { offset: bigint; length: bigint };
type SectionRef = { header: Buffer; position: number };
type BoundsSpec = { label: string; range: SectionRange; size: bigint; optional?: boolean; maxLength?: bigint };
type DirectoryLimits = { tileLength: number; leafLength: number };
type VarintCursor = { buffer: Buffer; position: number };
type VarintArraySpec = { cursor: VarintCursor; count: number };
type OffsetSpec = { index: number; rawOffset: number; prevEnd: number };
type DirEntryCheck = { runLength: number; length: number; offset: number; limits: DirectoryLimits };
type DirFields = { runLengths: number[]; lengths: number[]; rawOffsets: number[]; limits: DirectoryLimits };
type RootDirectorySpec = { block: CompressedBlock; limits: DirectoryLimits };
type StyleCheck = { release: Release; key: StyleKey };
type SpriteSize = { width: number; height: number };
type SpriteRect = SpriteSize & { x: number; y: number };
type SpriteScale = { suffix: '' | '@2x'; expectedRatio: number };
type SpriteSheetSpec = ReleaseRoot & SpriteScale;
type SpriteCheck = { name: string; entry: unknown; sheet: SpriteSize; expectedRatio: number };

const spriteScales: readonly SpriteScale[] = [
  { suffix: '', expectedRatio: 1 },
  { suffix: '@2x', expectedRatio: 2 },
];

export async function fileSha256(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object') return false;
  if (value === null) return false;
  return !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function requireFile({ root, name }: AssetRef) {
  const file = resolve(root, name);
  if (realpathSync(file) !== file) throw new Error(`Expected regular map file: ${name}`);
  if (!lstatSync(file).isFile()) throw new Error(`Expected regular map file: ${name}`);
  return file;
}

function readExact({ fd, position, length, message }: FileRead) {
  const buffer = Buffer.alloc(length);
  if (readSync(fd, buffer, 0, length, position) !== length) throw new Error(message);
  return buffer;
}

function decompressMetadata({ raw, compression }: CompressedBlock) {
  if (compression === 1) return raw;
  if (compression === 2) return gunzipSync(raw, { maxOutputLength: maxMetadataBytes });
  throw new Error(`Unsupported PMTiles metadata compression: ${compression}`);
}

function hasFixtureFlag(record: Record<string, unknown>) {
  if (record.windFixture) return true;
  if (record.fixture) return true;
  return Boolean(record.synthetic);
}

function isFixtureType(value: unknown) {
  if (value === undefined) return false;
  if (typeof value !== 'string') return true;
  return fixtureTypes.has(value.toLowerCase());
}

function isFixtureMetadata(record: Record<string, unknown>) {
  if (hasFixtureFlag(record)) return true;
  if (isFixtureType(record.type)) return true;
  if (typeof record.name !== 'string') return false;
  return fixtureNamePattern.test(record.name);
}

function layerId(layer: unknown): string | null {
  if (!isPlainObject(layer)) return null;
  return typeof layer.id === 'string' ? layer.id : null;
}

export function verifyOpenMapTilesMetadata(metadata: unknown) {
  assert.ok(isPlainObject(metadata), 'Expected PMTiles metadata object');
  assert.equal(isFixtureMetadata(metadata), false, 'Synthetic or fixture PMTiles metadata refused in production');
  assert.ok(Array.isArray(metadata.vector_layers), 'Missing PMTiles vector_layers metadata');
  const ids = metadata.vector_layers.map(layerId).filter((id): id is string => id !== null);
  const present = new Set(ids);
  const missing = requiredOpenMapTilesLayers.filter(id => !present.has(id));
  assert.equal(missing.length, 0, `Missing required OpenMapTiles layers: ${missing.join(', ')}`);
}

function verifyCounts(header: Buffer) {
  const incomplete = 'Incomplete West Bank tile coverage';
  assert.ok(header.readBigUInt64LE(72) >= 1000n, incomplete);
  assert.ok(header.readBigUInt64LE(80) >= 1n, incomplete);
  assert.ok(header.readBigUInt64LE(88) >= 1n, incomplete);
}

function verifyCoverage(header: Buffer) {
  assert.equal(header.toString('ascii', 0, 7), 'PMTiles', 'Expected PMTiles');
  assert.equal(header[7], 3, 'Expected PMTiles v3');
  assert.ok(supportedCompressions.has(header[98]), `Unsupported PMTiles tile compression: ${header[98]}`);
  assert.equal(header[99], 1, 'Expected MVT');
  // The camera cut has only a few hundred entries. A full build covers
  // thousands of z14 tiles in addition to every lower zoom.
  const incomplete = 'Incomplete West Bank tile coverage';
  assert.equal(header[100], 0, incomplete);
  assert.equal(header[101], 14, incomplete);
  verifyCounts(header);
}

function readSectionRange({ header, position }: SectionRef): SectionRange {
  return { offset: header.readBigUInt64LE(position), length: header.readBigUInt64LE(position + 8) };
}

function validateSection({ label, range: { offset, length }, size, optional, maxLength }: BoundsSpec) {
  if (optional) {
    if (length === 0n) return { offset: 0, length: 0 };
  }
  const checks = [offset >= 127n, length > 0n, offset + length <= size];
  if (maxLength !== undefined) checks.push(length <= maxLength);
  assert.ok(checks.every(Boolean), `Invalid PMTiles ${label} bounds`);
  return { offset: Number(offset), length: Number(length) };
}

function verifyArchiveSections({ header, size }: MetadataHeader) {
  const limit = BigInt(maxMetadataBytes);
  const sizeBig = BigInt(size);
  const root = validateSection({ label: 'root directory', range: readSectionRange({ header, position: 8 }), size: sizeBig, maxLength: limit });
  const metadata = validateSection({ label: 'metadata', range: readSectionRange({ header, position: 24 }), size: sizeBig, maxLength: limit });
  const leaf = validateSection({ label: 'leaf directory', range: readSectionRange({ header, position: 40 }), size: sizeBig, optional: true });
  const tile = validateSection({ label: 'tile data', range: readSectionRange({ header, position: 56 }), size: sizeBig });
  return { root, metadata, limits: { tileLength: tile.length, leafLength: leaf.length } };
}

function readVarint(cursor: VarintCursor): number {
  assert.ok(cursor.position < cursor.buffer.length, 'Truncated PMTiles root directory');
  let value = 0, shift = 0;
  while (cursor.position < cursor.buffer.length) {
    if (shift > 49) throw new Error('Invalid PMTiles root directory varint');
    const byte = cursor.buffer[cursor.position++];
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return value;
    shift += 7;
  }
  throw new Error('Truncated PMTiles root directory');
}

function readVarintArray({ cursor, count }: VarintArraySpec): number[] {
  const values: number[] = [];
  for (let i = 0; i < count; i++) values.push(readVarint(cursor));
  return values;
}

function resolveEntryOffset({ index, rawOffset, prevEnd }: OffsetSpec) {
  if (rawOffset === 0) {
    assert.ok(index > 0, 'Invalid PMTiles root directory offset');
    return prevEnd;
  }
  return rawOffset - 1;
}

function assertDirectoryEntry({ runLength, length, offset, limits }: DirEntryCheck) {
  assert.ok(length >= 1, 'Invalid PMTiles root directory entry length');
  assert.ok(offset >= 0, 'Invalid PMTiles root directory offset');
  const bound = runLength === 0 ? limits.leafLength : limits.tileLength;
  assert.ok(length <= bound, 'PMTiles root directory entry out of bounds');
  assert.ok(offset <= bound - length, 'PMTiles root directory entry out of bounds');
}

function verifyDirectoryEntries({ runLengths, lengths, rawOffsets, limits }: DirFields) {
  let prevEnd = 0;
  for (let i = 0; i < runLengths.length; i++) {
    const offset = resolveEntryOffset({ index: i, rawOffset: rawOffsets[i], prevEnd });
    assertDirectoryEntry({ runLength: runLengths[i], length: lengths[i], offset, limits });
    prevEnd = offset + lengths[i];
  }
}

function verifyRootDirectory({ block, limits }: RootDirectorySpec) {
  const buffer = decompressMetadata(block);
  const cursor: VarintCursor = { buffer, position: 0 };
  const count = readVarint(cursor);
  assert.ok(count >= 1, 'Invalid or empty PMTiles root directory');
  const remaining = buffer.length - cursor.position;
  assert.ok(count * 4 <= remaining, 'Truncated PMTiles root directory');
  // Parse tileId deltas, runLengths, lengths, and rawOffsets in PMTiles v3 order.
  readVarintArray({ cursor, count });
  const runLengths = readVarintArray({ cursor, count });
  const lengths = readVarintArray({ cursor, count });
  const rawOffsets = readVarintArray({ cursor, count });
  assert.equal(cursor.position, buffer.length, 'Trailing bytes in PMTiles root directory');
  verifyDirectoryEntries({ runLengths, lengths, rawOffsets, limits });
}

function verifyArchiveContent({ path, size }: ArchiveFile) {
  const fd = openSync(path, 'r');
  try {
    const header = readExact({ fd, position: 0, length: 127, message: 'Truncated PMTiles header' });
    verifyCoverage(header);
    const sections = verifyArchiveSections({ header, size });
    const rawRoot = readExact({ fd, position: sections.root.offset, length: sections.root.length, message: 'Truncated PMTiles root directory' });
    verifyRootDirectory({ block: { raw: rawRoot, compression: header[97] }, limits: sections.limits });
    const rawMeta = readExact({ fd, position: sections.metadata.offset, length: sections.metadata.length, message: 'Truncated PMTiles metadata' });
    const metadata = JSON.parse(decompressMetadata({ raw: rawMeta, compression: header[97] }).toString('utf8'));
    verifyOpenMapTilesMetadata(metadata);
  } finally { closeSync(fd); }
}

async function verifyArchive({ root, manifest }: Release) {
  assert.equal(manifest.kind, 'west-bank', 'Missing production map provenance or fixture manifest');
  assert.equal(manifest.extract, extractSha, 'Unexpected OSM extract');
  assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
  assert.equal(manifest.pmtiles, `/tiles/west-bank-${manifest.sha256}.pmtiles`);
  const path = requireFile({ root, name: manifest.pmtiles.slice(7) });
  const size = lstatSync(path).size;
  const badFile = 'Bad production archive size or digest';
  assert.equal(size, manifest.bytes, badFile);
  assert.ok(size <= maxTileBytes, badFile);
  assert.equal(await fileSha256(path), manifest.sha256, badFile);
  verifyArchiveContent({ path, size });
}

function verifyStyle({ release: { root, manifest }, key }: StyleCheck) {
  const url = manifest[key];
  const match = /^\/tiles\/style-(day|night)-([0-9a-f]{12})\.json$/.exec(url);
  assert.ok(match, 'Missing production map style URL');
  assert.ok(key.startsWith(match[1]), 'Wrong map theme');
  const bytes = readFileSync(requireFile({ root, name: url.slice(7) }));
  assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 12), match[2], 'Bad map style digest');
  const style = JSON.parse(bytes.toString());
  const language = key.endsWith('En') ? 'en' : 'ar';
  assert.equal(style.name, `Wind 6 ${match[1]} ${language}`);
  assert.deepEqual(Object.keys(style.sources), ['openmaptiles']);
  assert.equal(style.sources.openmaptiles.url, 'pmtiles://' + manifest.pmtiles);
  assert.equal(style.glyphs, '/tiles/fonts/{fontstack}/{range}.pbf');
  assert.equal(style.sprite, '/tiles/sprites/ofm_f384');
}

export function verifyGlyphFile(path: string, name: string) {
  assert.ok(lstatSync(path).size >= minGlyphBytes, `Stub glyph asset: ${name}`);
  const fd = openSync(path, 'r');
  try {
    const tag = readExact({ fd, position: 0, length: 1, message: `Empty glyph asset: ${name}` });
    assert.equal(tag[0], 10, `Invalid glyph PBF header: ${name}`);
  } finally { closeSync(fd); }
}

function hasValidSpriteCoords(entry: Record<string, unknown>) {
  return [entry.x, entry.y, entry.width, entry.height].every(isFiniteNumber);
}

function isSpriteRectInside({ rect, sheet }: { rect: SpriteRect; sheet: SpriteSize }) {
  const checks = [
    rect.x >= 0,
    rect.y >= 0,
    rect.width > 1,
    rect.height > 1,
    rect.x + rect.width <= sheet.width,
    rect.y + rect.height <= sheet.height,
  ];
  return checks.every(Boolean);
}

function spriteDimensionError({ name, entry, sheet, expectedRatio }: SpriteCheck) {
  if (!isPlainObject(entry)) return `Missing sprite icon: ${name}`;
  if (entry.pixelRatio !== expectedRatio) return `Invalid sprite icon bounds: ${name}`;
  if (!hasValidSpriteCoords(entry)) return `Invalid sprite icon bounds: ${name}`;
  const rect: SpriteRect = {
    x: entry.x as number,
    y: entry.y as number,
    width: entry.width as number,
    height: entry.height as number,
  };
  return isSpriteRectInside({ rect, sheet }) ? null : `Invalid sprite icon bounds: ${name}`;
}

function readSpriteSheet({ root, suffix }: SpriteSheetSpec): SpriteSize {
  const pngName = `sprites/ofm_f384${suffix}.png`;
  const png = readFileSync(requireFile({ root, name: pngName }));
  const hasSignature = png.length >= 24 && png.subarray(0, 8).equals(pngSignature);
  assert.ok(hasSignature, `Invalid sprite PNG: ${pngName}`);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  assert.ok(width > 1 && height > 1, `Empty sprite PNG: ${pngName}`);
  return { width, height };
}

function readSpriteIndex({ root, suffix }: SpriteSheetSpec): Record<string, unknown> {
  const jsonName = `sprites/ofm_f384${suffix}.json`;
  const index = JSON.parse(readFileSync(requireFile({ root, name: jsonName }), 'utf8'));
  assert.ok(isPlainObject(index), `Invalid sprite atlas JSON: ${jsonName}`);
  assert.ok(Object.keys(index).length > 0, `Empty sprite atlas: ${jsonName}`);
  return index;
}

function assertSpriteEntry(check: SpriteCheck) {
  const error = spriteDimensionError(check);
  if (error) throw new Error(error);
}

function verifySpriteScale(spec: SpriteSheetSpec) {
  const sheet = readSpriteSheet(spec);
  const index = readSpriteIndex(spec);
  for (const name of requiredSpriteIcons) {
    assertSpriteEntry({ name, entry: index[name], sheet, expectedRatio: spec.expectedRatio });
  }
  for (const [name, entry] of Object.entries(index)) {
    assertSpriteEntry({ name, entry, sheet, expectedRatio: spec.expectedRatio });
  }
}

export function verifySpriteAtlas(root: string) {
  for (const scale of spriteScales) verifySpriteScale({ root, ...scale });
}

async function verifyAssets({ root }: ReleaseRoot) {
  for (const [name, hash] of Object.entries(assets)) {
    const path = requireFile({ root, name });
    if (name.startsWith('fonts/') && name.endsWith('.pbf')) verifyGlyphFile(path, name);
    if (await fileSha256(path) !== hash) throw new Error(`Bad map asset: ${name}`);
  }
  verifySpriteAtlas(root);
}

// Invoked before packaging, before the VM switches the live symlink, and by the
// production server. Only these files may be copied to the shared Caddy store.
export async function verifyMapRelease(directory: string) {
  const root = realpathSync(directory);
  const bytes = readFileSync(requireFile({ root, name: 'manifest.json' }));
  const manifest: Manifest = JSON.parse(bytes.toString());
  const release = { root, manifest };
  await verifyArchive(release);
  for (const key of styleKeys) verifyStyle({ release, key });
  await verifyAssets({ root });
  const files = [manifest.pmtiles, ...styleKeys.map(key => manifest[key])].map(url => url.slice(7));
  return { bytes, files: new Set([...files, ...Object.keys(assets)]) };
}

// The packager copies an allowlist into a fresh release. On the VM the
// unprivileged verifier emits that same list for the root-owned installer.
export async function packageMapRelease(source: string, destination: string) {
  const { files, bytes } = await verifyMapRelease(source);
  mkdirSync(destination);
  for (const name of files) {
    const target = resolve(destination, name);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(source, name), target);
  }
  writeFileSync(resolve(destination, 'manifest.json'), bytes);
  await verifyMapRelease(destination);
}

if (import.meta.main) {
  const [, , source, destination] = process.argv;
  if (!source) throw new Error('Supply the West Bank release directory');
  if (destination) await packageMapRelease(source, destination);
  else for (const name of (await verifyMapRelease(source)).files) process.stdout.write(name + '\0');
}
