import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { PbfReader } from 'pbf';
import { mergeMapStyle } from '../public/map-style-v1.mjs';
import { compileStyle, liberty } from '../scripts/build-map-styles.mjs';
import { mapTiles } from '../server/http/map-tiles.ts';
import { labelField } from '../src/map-math.ts';
import assets from '../server/map-assets.json' with { type: 'json' };

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const samplePmtiles = `/tiles/west-bank-${'0'.repeat(64)}.pmtiles`;
const legacy = read('tests/fixtures/liberty-restyle.txt').toString();

// Run the literal THEMES, labelField and restyle from 8e574eb7:public/map.html.
// Slice 3C-1 adds firstSemicolonPart to src/map-math.ts; public/map.html loads compiled styles from /tiles/manifest.json.
function oldLayers(theme, language) {
  const layers = structuredClone(liberty.layers);
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  const map = {
    getStyle: () => ({ layers }),
    getPaintProperty: (id, key) => byId.get(id).paint?.[key],
    getLayoutProperty: (id, key) => byId.get(id).layout?.[key],
    setPaintProperty(id, key, value) { (byId.get(id).paint ??= {})[key] = value; },
    setLayoutProperty(id, key, value) {
      const layout = byId.get(id).layout ??= {};
      if (value === null) delete layout[key];
      else layout[key] = value;
    },
  };
  const oldField = runInNewContext(legacy + '\nconst M = THEMES[theme]; restyle(); labelField(config.language);', {
    C: { forest: '#111318' }, theme, map, config: { language },
    labelsDone: false, night: theme === 'night', OWN_LAYERS: new Set(), hiddenAtNight: new Map(), stylePaint: new Map(),
  });
  assert.equal(byId.get('natural_earth').layout.visibility, 'none');
  const current = labelField(language);
  const expressions = [oldField, current].map(field => {
    const parsed = createExpression(structuredClone(field), 'layers.place.layout.text-field', { type: 'string', default: '' });
    assert.equal(parsed.result, 'success');
    return name => parsed.value.evaluate({}, { properties: { name } });
  });
  for (const name of ['رام الله', 'شارع 60', 'Ramallah', 'ירושלים']) assert.equal(expressions[0](name), expressions[1](name));
  for (const layer of layers) {
    if (JSON.stringify(layer.layout?.['text-field']) === JSON.stringify(oldField)) layer.layout['text-field'] = current;
  }
  return layers.filter(layer => layer.id !== 'natural_earth');
}

function testMergeMapStyle() {
  const origin = 'https://wind.example';
  const own = new Set(['wind-aerial', 'wind-route', 'wind-route-casing']);
  const hiddenPois = new Set(['poi_r1']);
  const colors = { route: '#111318', routeCasing: '#FFFFFF' };
  const previous = {
    sources: { 'wind-route': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, 'wind-aerial': { type: 'raster' } },
    layers: [
      { id: 'wind-aerial', type: 'raster', paint: { 'raster-opacity': 0.9 } },
      { id: 'wind-route-casing', type: 'line', paint: { 'line-color': '#000000', 'line-width': 8 } },
      { id: 'wind-route', type: 'line', paint: { 'line-color': '#000000', 'line-width': 4 } },
    ],
  };
  const next = {
    sources: { openmaptiles: { type: 'vector', url: 'pmtiles:///tiles/west-bank-abc.pmtiles' } },
    sprite: '/tiles/sprites/ofm_f384',
    glyphs: '/tiles/fonts/{fontstack}/{range}.pbf',
    layers: [
      { id: 'background', type: 'background' },
      { id: 'poi_r1', type: 'symbol', layout: { visibility: 'visible' } },
      { id: 'road_primary', type: 'line' },
    ],
  };
  const merged = mergeMapStyle(previous, next, {
    origin, own, aboveAerial: layer => layer.id === 'road_primary', hiddenPois, colors,
  });
  assert.equal(merged.sources.openmaptiles.url, 'pmtiles://https://wind.example/tiles/west-bank-abc.pmtiles');
  assert.equal(merged.sprite, 'https://wind.example/tiles/sprites/ofm_f384');
  assert.equal(merged.glyphs, 'https://wind.example/tiles/fonts/{fontstack}/{range}.pbf');
  assert.deepEqual(merged.sources['wind-route'], previous.sources['wind-route']);
  assert.deepEqual(merged.sources['wind-aerial'], previous.sources['wind-aerial']);
  assert.deepEqual(merged.layers.map(layer => layer.id), ['background', 'poi_r1', 'wind-aerial', 'road_primary', 'wind-route-casing', 'wind-route']);
  assert.equal(merged.layers.find(layer => layer.id === 'poi_r1').layout.visibility, 'none');
  assert.equal(merged.layers.find(layer => layer.id === 'wind-route').paint['line-color'], colors.route);
  assert.equal(merged.layers.find(layer => layer.id === 'wind-route-casing').paint['line-color'], colors.routeCasing);
  assert.deepEqual(merged.transition, { duration: 0, delay: 0 });
  const arraySprite = mergeMapStyle(null, { ...next, sprite: [{ id: 'default', url: '/tiles/sprites/ofm_f384' }] }, {
    origin, own, aboveAerial: () => false, hiddenPois, colors,
  });
  assert.deepEqual(arraySprite.sprite, [{ id: 'default', url: 'https://wind.example/tiles/sprites/ofm_f384' }]);
}

assert.equal(liberty.layers.length, 111);
for (const theme of ['day', 'night']) for (const language of ['ar', 'en']) {
  const style = compileStyle(liberty, theme, language, samplePmtiles);
  assert.deepEqual(style.layers, oldLayers(theme, language), `${theme} ${language} Liberty parity`);
  assert.deepEqual(validateStyleMin(style).map(error => error.message), []);
  assert.equal(style.glyphs, '/tiles/fonts/{fontstack}/{range}.pbf');
  assert.equal(style.sprite, '/tiles/sprites/ofm_f384');
  assert.deepEqual(Object.keys(style.sources), ['openmaptiles']);
  assert.equal(style.sources.openmaptiles.url, 'pmtiles://' + samplePmtiles);
  for (const credit of ['https://openmaptiles.org/', 'https://www.openstreetmap.org/copyright'])
    assert.ok(style.sources.openmaptiles.attribution.includes(credit));
}

for (const [file, sha] of Object.entries(assets))
  assert.equal(createHash('sha256').update(read('public/tiles/' + file)).digest('hex'), sha, file);

function glyphField(tag, glyph, reader) {
  if (tag === 1) glyph.id = reader.readVarint();
  if (tag === 2) glyph.bitmap = reader.readBytes();
  if (tag === 3) glyph.width = reader.readVarint();
  if (tag === 4) glyph.height = reader.readVarint();
}

function stackField(tag, stack, reader) {
  if (tag === 1) stack.name = reader.readString();
  if (tag === 3) {
    const glyph = reader.readMessage(glyphField, {});
    stack.glyphs.set(glyph.id, glyph);
  }
}

function glyphRange(face, start) {
  const reader = new PbfReader(read(`public/tiles/fonts/${face}/${start}-${start + 255}.pbf`));
  assert.equal(reader.readVarint(), 10);
  const stack = reader.readMessage(stackField, { glyphs: new Map() });
  assert.ok(stack.name.startsWith(face + ', Noto Naskh Arabic '), stack.name);
  return stack.glyphs;
}

const faces = new Set(liberty.layers.flatMap(layer => layer.layout?.['text-font'] ?? []));
for (const face of faces) {
  const ranges = new Map();
  for (const char of 'Wind0123456789.,!?راماللهالقدس،؟٠١٢٣٤٥٦٧٨٩…\uFB8E\uFDF2\uFE8E\uFEFB') {
    const id = char.codePointAt(0), start = id - id % 256;
    if (!ranges.has(start)) ranges.set(start, glyphRange(face, start));
    const glyph = ranges.get(start).get(id);
    assert.ok(glyph?.width && glyph.height, `${face} missing ${char}`);
    assert.equal(glyph.bitmap.length, (glyph.width + 6) * (glyph.height + 6));
    assert.ok(new Set(glyph.bitmap).size > 1, `${face} has a blank bitmap for ${char}`);
  }
}

for (const suffix of ['', '@2x']) {
  const file = 'public/tiles/sprites/ofm_f384' + suffix;
  const png = read(file + '.png'), index = JSON.parse(read(file + '.json'));
  const expectedRatio = suffix ? 2 : 1;
  const sheetW = png.readUInt32BE(16), sheetH = png.readUInt32BE(20);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  for (const key of ['arrow', 'airport_11', 'circle_11_black', 'pedestrian_polygon', 'wetland_bg_11']) {
    assert.ok(index[key], key);
  }
  for (const [key, { x, y, width, height, pixelRatio }] of Object.entries(index)) {
    assert.ok(x >= 0 && y >= 0 && width > 1 && height > 1 && x + width <= sheetW && y + height <= sheetH, key);
    assert.equal(pixelRatio, expectedRatio, key);
  }
}
function invokeTile(handler, name) {
  return new Promise(resolve => {
    let status = 200;
    const chunks = [];
    const res = {
      setHeader() {},
      writeHead(code) { status = code; return res; },
      end(chunk) { if (chunk) chunks.push(chunk); resolve({ status, body: Buffer.concat(chunks) }); },
    };
    handler(name, { method: 'GET', headers: {} }, res);
  });
}

async function testCleanDevCheckout() {
  const temp = mkdtempSync(join(tmpdir(), 'wind-clean-checkout-'));
  try {
    const noTilesDir = await mapTiles({ webRoot: temp, production: false, external: '' });
    const missingDirRes = await invokeTile(noTilesDir, 'manifest.json');
    assert.equal(missingDirRes.status, 404, 'clean checkout without tiles/ returns 404 for manifest.json');
    assert.equal(missingDirRes.body.length, 0);

    mkdirSync(join(temp, 'tiles'));
    const emptyTilesDir = await mapTiles({ webRoot: temp, production: false, external: '' });
    const emptyDirRes = await invokeTile(emptyTilesDir, 'manifest.json');
    assert.equal(emptyDirRes.status, 404, 'clean checkout without tiles/manifest.json returns 404');
    assert.equal(emptyDirRes.body.length, 0);

    writeFileSync(join(temp, 'map.html'), '<!doctype html>');
    await assert.rejects(
      mapTiles({ webRoot: temp, production: true, external: '' }),
      /manifest\.json/,
      'production fails closed when tiles/manifest.json is absent',
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

testMergeMapStyle();
await testCleanDevCheckout();
console.log('Liberty parity, MapLibre validation, localized labels, real glyphs, all sprite entries, mergeMapStyle and clean dev checkout passed');
