import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labelField } from '../src/map-math.ts';
import { colors, mapColors } from '../src/theme.ts';
import assets from '../server/map-assets.json' with { type: 'json' };

const snapshot = readFileSync(new URL('map-assets/liberty.json', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
if (digest(snapshot) !== '408245464e76791801a64393c403433d09e8110eb9516040f8dc2b62584eee2a') throw new Error('Liberty snapshot changed');
export const liberty = JSON.parse(snapshot);
const assetRoot = fileURLToPath(new URL('../public/tiles/', import.meta.url));
const credits = '<a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="/tiles/NOTICE.txt">Wind / OpenFreeMap Liberty</a>';

// Cartographic colours from 8e574eb7. The shared foreground and background
// tokens also paint the app surface below the map while the style loads.
const palettes = {
  day: {
    land: mapColors.land.day, label: colors.day.inkSecondary, city: colors.day.ink,
    block: '#DCDFE5', blockLine: '#CFD3DC', resid: '#E2E4E9', park: '#D3E7D2', water: '#AFCDE3',
    road: colors.day.surface, minor: colors.day.surface, major: colors.day.surface, casing: '#C8CCD4', majorCasing: '#A3A8B3',
  },
  night: {
    land: mapColors.land.night, label: colors.night.inkSecondary, city: colors.night.ink,
    block: '#1D2129', blockLine: colors.night.surface, resid: '#161A21', park: '#13261E', water: '#112538',
    road: '#2A2F38', minor: '#22262E', major: '#3F4652', casing: colors.night.ground, majorCasing: colors.night.ground,
  },
};

function roadColor(id, palette) {
  const main = /motorway|trunk|primary/.test(id) && !id.includes('link');
  if (id.includes('casing')) return main ? palette.majorCasing : palette.casing;
  if (main) return palette.major;
  return /minor|street|service|path/.test(id) ? palette.minor : palette.road;
}

function paintLine({ id, paint }, p, night) {
  if (/^(road|tunnel|bridge)_/.test(id)) paint['line-color'] = roadColor(id, p);
  else if (id.includes('waterway')) paint['line-color'] = p.water;
  else if (id.startsWith('boundary')) Object.assign(paint, { 'line-color': p.majorCasing, 'line-width': 1 });
  else if (night) paint['line-color'] = id.includes('water') ? p.water : p.casing;
}

function hide(layer) {
  (layer.layout ??= {}).visibility = 'none';
}

function paintFill(layer, p, night) {
  const { id, paint } = layer;
  if (id.startsWith('building')) Object.assign(paint, { 'fill-color': p.block, 'fill-outline-color': p.blockLine });
  else if (/residential|landuse_(school|hospital|cemetery)/.test(id)) paint['fill-color'] = p.resid;
  else if (/park|wood|grass|landcover/.test(id)) {
    paint['fill-color'] = p.park;
    if (id === 'park') paint['fill-outline-color'] = p.park;
  } else if (id.includes('water')) paint['fill-color'] = p.water;
  else if (night && paint['fill-pattern']) hide(layer);
  else if (night) Object.assign(paint, { 'fill-color': p.resid, 'fill-outline-color': p.blockLine });
}

function paintSymbol(layer, p, night) {
  const { id } = layer;
  if (!night && !/^(poi|highway-name|label)/.test(id)) return;
  const city = /^label_(city|town)/.test(id);
  const paint = layer.paint ??= {};
  paint['text-color'] = city ? p.city : p.label;
  paint['text-halo-color'] = p.land;
  if (id.startsWith('label')) {
    paint['text-halo-width'] = city ? 1.6 : 1.4;
    paint['text-halo-blur'] = 0;
  }
}

function localize({ id, layout }, field) {
  if (id.startsWith('poi')) delete layout['icon-image'];
  if (JSON.stringify(layout?.['text-field'] ?? '').includes('name')) layout['text-field'] = field;
}

const painters = {
  background(layer, p) { layer.paint['background-color'] = p.land; },
  fill: paintFill, line: paintLine, symbol: paintSymbol, 'fill-extrusion': hide,
};

function styleLayer(layer, p, night, field) {
  if (layer.type === 'symbol') localize(layer, field);
  if (/shield|^boundary_3$|^park_outline$/.test(layer.id)) return hide(layer);
  painters[layer.type](layer, p, night);
}

export function compileStyle(snapshot, theme, language, pmtiles) {
  // The old page hid the shaded raster. Drop its network source too.
  const layers = structuredClone(snapshot.layers.filter(layer => layer.id !== 'natural_earth'));
  const field = labelField(language);
  for (const layer of layers) styleLayer(layer, palettes[theme], theme === 'night', field);
  return {
    version: 8, name: `Wind 6 ${theme} ${language}`, transition: { duration: 0, delay: 0 },
    sources: { openmaptiles: { type: 'vector', url: `pmtiles://${pmtiles}`, attribution: credits } },
    sprite: '/tiles/sprites/ofm_f384', glyphs: '/tiles/fonts/{fontstack}/{range}.pbf', layers,
  };
}

function copyAssets(root) {
  for (const [name, sha] of Object.entries(assets)) {
    const from = resolve(assetRoot, name), to = resolve(root, name);
    if (digest(readFileSync(from)) !== sha) throw new Error(`Bad map asset: ${name}`);
    if (from === to) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

export function buildMapStyles(root, archive) {
  copyAssets(root);
  const manifest = { ...archive };
  for (const theme of ['day', 'night']) for (const language of ['ar', 'en']) {
    const style = compileStyle(liberty, theme, language, archive.pmtiles);
    const bytes = JSON.stringify(style) + '\n';
    const name = `style-${theme}-${digest(bytes).slice(0, 12)}.json`;
    writeFileSync(resolve(root, name), bytes);
    manifest[theme + (language === 'ar' ? 'Style' : 'StyleEn')] = '/tiles/' + name;
  }
  writeFileSync(resolve(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
