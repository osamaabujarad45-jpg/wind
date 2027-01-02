import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const BUILD_HINT = 'Set WIND_TILES_DIR=<dir> (build tiles via scripts/test-device.sh tiles, scripts/build-wb-tiles.mjs, or scripts/build-ci-tiles.mjs).';

function missingManifestError(label, detail) {
  return new Error(`${label}: ${detail}. ${BUILD_HINT}`);
}

export function resolveHarnessTilesDir({ root, label, fallbackDirs = [] }) {
  const configured = process.env.WIND_TILES_DIR?.trim();
  if (configured) {
    const dir = resolve(configured);
    if (!existsSync(join(dir, 'manifest.json'))) {
      throw missingManifestError(label, `WIND_TILES_DIR (${dir}) is missing manifest.json`);
    }
    return dir;
  }
  const candidates = [...fallbackDirs, join(root, 'public', 'tiles')];
  const found = candidates.find(dir => existsSync(join(dir, 'manifest.json')));
  if (found) return found;
  throw missingManifestError(label, 'WIND_TILES_DIR is unset and public/tiles/manifest.json is absent');
}

export function readTilesManifest(tilesDir) {
  return JSON.parse(readFileSync(join(tilesDir, 'manifest.json'), 'utf8'));
}
