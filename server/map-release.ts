import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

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
const styleKeys = ['dayStyle', 'nightStyle', 'dayStyleEn', 'nightStyleEn'] as const;
type Manifest = Record<typeof styleKeys[number], string> & {
  kind: string; pmtiles: string; sha256: string; extract: string; bytes: number;
};

export async function fileSha256(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

function requireFile(root: string, name: string) {
  const file = resolve(root, name);
  if (realpathSync(file) !== file || !lstatSync(file).isFile()) throw new Error(`Expected regular map file: ${name}`);
  return file;
}

function readExact(fd: number, position: number, length: number, message: string) {
  const buffer = Buffer.alloc(length);
  if (readSync(fd, buffer, 0, length, position) !== length) throw new Error(message);
  return buffer;
}

function decompressMetadata(raw: Buffer, compression: number) {
  if (compression === 1) return raw;
  if (compression === 2) return gunzipSync(raw, { maxOutputLength: maxMetadataBytes });
  if (compression === 3) return brotliDecompressSync(raw, { maxOutputLength: maxMetadataBytes });
  throw new Error(`Unsupported PMTiles metadata compression: ${compression}`);
}

function isFixtureMetadata(record: Record<string, unknown>) {
  if (Boolean(record.windFixture) || record.fixture === true || record.synthetic === true) return true;
  if (record.type === 'fixture' || record.type === 'synthetic') return true;
  return typeof record.name === 'string' && /\b(fixture|synthetic|ci)\b/i.test(record.name);
}

export function verifyOpenMapTilesMetadata(metadata: unknown) {
  assert.ok(metadata && typeof metadata === 'object' && !Array.isArray(metadata), 'Expected PMTiles metadata object');
  const record = metadata as Record<string, unknown>;
  assert.equal(isFixtureMetadata(record), false, 'Synthetic or fixture PMTiles metadata refused in production');
  assert.ok(Array.isArray(record.vector_layers), 'Missing PMTiles vector_layers metadata');
  const present = new Set<string>();
  for (const layer of record.vector_layers) {
    if (layer && typeof layer === 'object' && typeof (layer as { id?: unknown }).id === 'string') {
      present.add((layer as { id: string }).id);
    }
  }
  const missing = requiredOpenMapTilesLayers.filter(id => !present.has(id));
  assert.equal(missing.length, 0, `Missing required OpenMapTiles layers: ${missing.join(', ')}`);
}

function verifyCoverage(header: Buffer) {
  assert.equal(header.toString('ascii', 0, 7), 'PMTiles', 'Expected PMTiles');
  assert.equal(header[7], 3, 'Expected PMTiles v3');
  assert.equal(header[99], 1, 'Expected MVT');
  // The camera cut has only a few hundred entries. A full build covers
  // thousands of z14 tiles in addition to every lower zoom.
  const incomplete = 'Incomplete West Bank tile coverage';
  assert.equal(header[100], 0, incomplete);
  assert.equal(header[101], 14, incomplete);
  assert.ok(header.readBigUInt64LE(72) >= 1000n, incomplete);
}

function verifyArchiveContent(path: string, size: number) {
  const fd = openSync(path, 'r');
  try {
    const header = readExact(fd, 0, 127, 'Truncated PMTiles header');
    verifyCoverage(header);
    const offset = header.readBigUInt64LE(24);
    const length = header.readBigUInt64LE(32);
    const inBounds = offset >= 127n && length > 0n && length <= BigInt(maxMetadataBytes) && offset + length <= BigInt(size);
    assert.ok(inBounds, 'Invalid PMTiles metadata bounds');
    const raw = readExact(fd, Number(offset), Number(length), 'Truncated PMTiles metadata');
    const metadata = JSON.parse(decompressMetadata(raw, header[97]).toString('utf8'));
    verifyOpenMapTilesMetadata(metadata);
  } finally { closeSync(fd); }
}

type Release = { root: string; manifest: Manifest };

async function verifyArchive({ root, manifest }: Release) {
  assert.equal(manifest.kind, 'west-bank', 'Missing production map provenance or fixture manifest');
  assert.equal(manifest.extract, extractSha, 'Unexpected OSM extract');
  assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
  assert.equal(manifest.pmtiles, `/tiles/west-bank-${manifest.sha256}.pmtiles`);
  const path = requireFile(root, manifest.pmtiles.slice(7));
  const size = lstatSync(path).size;
  const badFile = 'Bad production archive size or digest';
  assert.equal(size, manifest.bytes, badFile);
  assert.ok(size <= maxTileBytes, badFile);
  assert.equal(await fileSha256(path), manifest.sha256, badFile);
  verifyArchiveContent(path, size);
}

function verifyStyle({ root, manifest }: Release, key: typeof styleKeys[number]) {
  const url = manifest[key];
  const match = /^\/tiles\/style-(day|night)-([0-9a-f]{12})\.json$/.exec(url);
  assert.ok(match, 'Missing production map style URL');
  assert.ok(key.startsWith(match[1]), 'Wrong map theme');
  const bytes = readFileSync(requireFile(root, url.slice(7)));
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
    const tag = readExact(fd, 0, 1, `Empty glyph asset: ${name}`);
    assert.equal(tag[0], 10, `Invalid glyph PBF header: ${name}`);
  } finally { closeSync(fd); }
}

function spriteBoundsValid(entry: Record<string, unknown>, width: number, height: number, expectedRatio: number) {
  const { x, y, width: w, height: h, pixelRatio } = entry;
  if (pixelRatio !== expectedRatio) return false;
  if (![x, y, w, h].every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return false;
  const [left, top, boxW, boxH] = [x, y, w, h] as number[];
  return left >= 0 && top >= 0 && boxW > 1 && boxH > 1 && left + boxW <= width && top + boxH <= height;
}

function spriteDimensionError(name: string, entry: unknown, width: number, height: number, expectedRatio: number) {
  if (!entry || typeof entry !== 'object') return `Missing sprite icon: ${name}`;
  const valid = spriteBoundsValid(entry as Record<string, unknown>, width, height, expectedRatio);
  return valid ? null : `Invalid sprite icon bounds: ${name}`;
}

export function verifySpriteAtlas(root: string) {
  for (const suffix of ['', '@2x'] as const) {
    const expectedRatio = suffix ? 2 : 1;
    const jsonName = `sprites/ofm_f384${suffix}.json`;
    const pngName = `sprites/ofm_f384${suffix}.png`;
    const png = readFileSync(requireFile(root, pngName));
    assert.ok(png.length >= 24 && png.subarray(0, 8).equals(pngSignature), `Invalid sprite PNG: ${pngName}`);
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    assert.ok(width > 1 && height > 1, `Empty sprite PNG: ${pngName}`);
    const index = JSON.parse(readFileSync(requireFile(root, jsonName), 'utf8'));
    assert.ok(index && typeof index === 'object' && !Array.isArray(index), `Invalid sprite atlas JSON: ${jsonName}`);
    const record = index as Record<string, unknown>;
    assert.ok(Object.keys(record).length > 0, `Empty sprite atlas: ${jsonName}`);
    for (const icon of requiredSpriteIcons) {
      const error = spriteDimensionError(icon, record[icon], width, height, expectedRatio);
      if (error) throw new Error(error);
    }
  }
}

async function verifyAssets(root: string) {
  for (const [file, hash] of Object.entries(assets)) {
    const path = requireFile(root, file);
    if (file.startsWith('fonts/') && file.endsWith('.pbf')) verifyGlyphFile(path, file);
    if (await fileSha256(path) !== hash) throw new Error(`Bad map asset: ${file}`);
  }
  verifySpriteAtlas(root);
}

// Invoked before packaging, before the VM switches the live symlink, and by the
// production server. Only these files may be copied to the shared Caddy store.
export async function verifyMapRelease(directory: string) {
  const root = realpathSync(directory);
  const bytes = readFileSync(requireFile(root, 'manifest.json'));
  const manifest: Manifest = JSON.parse(bytes.toString());
  const release = { root, manifest };
  await verifyArchive(release);
  for (const key of styleKeys) verifyStyle(release, key);
  await verifyAssets(root);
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
