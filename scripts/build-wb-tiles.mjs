// Linux Docker sandbox only. See docs/operations/deploy.md, "West Bank basemap".
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { extractSha, fileSha256, maxTileBytes, requiredOpenMapTilesLayers, verifyMapRelease } from '../server/map-release.ts';
import { buildMapStyles } from './build-map-styles.mjs';
import { cutFixtures } from './build-ci-tiles.mjs';
import { inspectArchive } from './map-assets/archive.mjs';

export const TILE_IMAGE = 'ghcr.io/onthegomap/planetiler:0.12.0@sha256:299c15ae274958c668d5b8fce4c162582becf7c944e7639865dc44006c996e2c';
export const EXTRACT = 'https://download.geofabrik.de/asia/israel-and-palestine/israel-and-palestine-261229.osm.pbf';
const boundary = new URL('../infra/osrm/west-bank.geojson', import.meta.url);

const halo = [0, -0.011, 0.011].flatMap(dx => [0, -0.009, 0.009].map(dy => [dx, dy]));

export function requireDisk({ bavail, bsize }) {
  const available = bavail * bsize;
  if (available < 6 * 1024 ** 3) throw new Error(`Planetiler needs 6 GiB free in the output filesystem. Only ${available} bytes available.`);
}

// Planetiler unions positive .poly rings and restricts the output to tiles
// touching that shape. Include the original and a one-kilometre halo in each
// direction. This keeps crossing ways intact and avoids a rectangular extract.
export function westBankPolygon() {
  const { geometry } = JSON.parse(readFileSync(boundary));
  if (geometry.type !== 'Polygon' || geometry.coordinates.length !== 1) throw new Error('Expected the West Bank outer ring');
  const lines = ['West Bank'];
  for (const [dx, dy] of halo) {
    lines.push(`ring-${lines.length}`);
    for (const [x, y] of geometry.coordinates[0]) lines.push(`  ${(x + dx).toFixed(7)} ${(y + dy).toFixed(7)}`);
    lines.push('END');
  }
  return lines.join('\n') + '\nEND\n';
}

function run(command, args, minutes) {
  const result = spawnSync(command, args, { stdio: 'inherit', timeout: minutes * 60000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal || result.status})`);
}

async function prepareExtract(work, osm) {
  const input = resolve(work, 'region.osm.pbf');
  if (osm) copyFileSync(osm, input);
  else run('curl', ['-fLSs', '--retry', '2', '--max-time', '420', '-o', input, EXTRACT], 10);
  const actual = await fileSha256(input);
  if (actual !== extractSha) throw new Error(`Unexpected Geofabrik SHA-256 ${actual}. Expected ${extractSha} from ${EXTRACT}`);
  console.log('Verified Geofabrik', EXTRACT, actual);
  writeFileSync(resolve(work, 'west-bank.poly'), westBankPolygon());
}

export function dockerArgs(work) {
  return ['run', '--rm', '--init', '--cpus=2', '--memory=4g', '--memory-swap=4g', '--pids-limit=512',
    '--label', `wind.run=${basename(process.cwd())}`, '--user', `${process.getuid()}:${process.getgid()}`,
    '-e', 'JAVA_TOOL_OPTIONS=-Xmx2400m -XX:ActiveProcessorCount=2', '-v', `${work}:/data`, '-w', '/data', TILE_IMAGE,
    '--download', '--download-dir=/data/sources', '--tmpdir=/data/tmp', '--threads=2', '--compress-temp',
    '--osm-path=/data/region.osm.pbf', '--polygon=/data/west-bank.poly', '--output=/data/west-bank.pmtiles',
    '--languages=ar,en', '--fetch-wikidata=false', '--use-wikidata=false', '--minzoom=0', '--maxzoom=14',
    '--tile-format=mvt', '--tile-compression=gzip'];
}

async function publishArchive(work, output) {
  const path = resolve(work, 'west-bank.pmtiles');
  const { layers, bytes } = await inspectArchive(path);
  if (bytes > maxTileBytes) throw new Error(`PMTiles exceeds 150 MiB (${bytes} bytes)`);
  for (const id of [...requiredOpenMapTilesLayers, 'poi']) {
    if (!layers.includes(id)) throw new Error(`Missing OpenMapTiles layer: ${id}`);
  }
  const sha256 = await fileSha256(path);
  const file = `west-bank-${sha256}.pmtiles`;
  renameSync(path, resolve(output, file));
  const manifest = buildMapStyles(output, {
    kind: 'west-bank', built: new Date().toISOString(), pmtiles: '/tiles/' + file, sha256, bytes, extract: extractSha,
  });
  await verifyMapRelease(output);
  console.log('Verified West Bank release', output, manifest);
}

export async function buildWestBankTiles({ output, osm, fixtures }) {
  const root = resolve(output);
  mkdirSync(root); // never write into a live, shared or previous release
  requireDisk(statfsSync(root));
  const work = mkdtempSync(resolve(root, 'build-'));
  try {
    await prepareExtract(work, osm);
    run('docker', dockerArgs(work), 45);
    await publishArchive(work, root);
  } finally { rmSync(work, { recursive: true, force: true }); }
  if (fixtures) await cutFixtures(root, resolve(fixtures));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    output: { type: 'string' }, osm: { type: 'string' }, fixtures: { type: 'string' },
  } });
  if (!values.output) throw new Error('Use --output=<new production directory> [--fixtures=<new QA directory>] [--osm=<pinned local PBF>]');
  await buildWestBankTiles(values);
}
