import { openAsBlob, statSync } from 'node:fs';
import { FileSource, PMTiles, zxyToTileId } from '../../public/vendor/pmtiles-4.5.0/pmtiles.mjs';

export async function openArchive(path) {
  const file = new File([await openAsBlob(path)], path);
  return new PMTiles(new FileSource(file));
}

export function tileAt(zoom, lon, lat) {
  const scale = 2 ** zoom;
  return [zoom, Math.floor((lon + 180) / 360 * scale),
    Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * scale)];
}

// Geolocation, pin, live trip, shop and intercity cameras in screens.mjs.
// At overview zooms retain the whole corridor so a fitBounds centre stays covered.
export const cameras = [
  [35.2, 31.9], [35.2034, 31.9038], [35.216, 31.91], [35.0299, 32.3102],
  [35.035, 32.318], [35.025, 32.315], [35.2837, 31.742], [35.25, 32.22],
  [35.1, 31.53], [35.2, 31.7], [35.23, 31.78], [35.05, 31.95],
  [35.03, 32.31], [35.3, 32.46], [35.46, 31.86], [34.97, 32.19],
  [35.18, 32.08], [35.37, 32.32],
];

function addBox(ids, z, [left, top], [right, bottom]) {
  for (let x = left; x <= right; x++) {
    for (let y = top; y <= bottom; y++) ids.add(zxyToTileId(z, x, y));
  }
}

export function cameraTileIds() {
  const ids = new Set();
  for (let z = 0; z <= 11; z++) {
    const [, left, top] = tileAt(z, 34.86, 32.6);
    const [, right, bottom] = tileAt(z, 35.61, 31.3);
    addBox(ids, z, [left, top], [right, bottom]);
  }
  for (let z = 12; z <= 14; z++) for (const [lon, lat] of cameras) {
    const [, cx, cy] = tileAt(z, lon, lat);
    addBox(ids, z, [cx - 1, cy - 1], [cx + 1, cy + 1]);
  }
  return [...ids].sort((a, b) => a - b);
}

export async function inspectArchive(path) {
  const archive = await openArchive(path);
  const header = await archive.getHeader();
  const metadata = await archive.getMetadata();
  const layers = metadata.vector_layers.map(layer => layer.id).sort();
  const { minZoom, maxZoom, numAddressedTiles, numTileContents, numTileEntries } = header;
  const bytes = statSync(path).size;
  console.log(JSON.stringify({ path, bytes, minZoom, maxZoom, numAddressedTiles, numTileEntries, numTileContents, layers }));
  return { archive, header, layers, bytes };
}
