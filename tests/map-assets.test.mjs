import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { PbfReader } from 'pbf';
import { compileStyle, liberty } from '../scripts/build-map-styles.mjs';
import { labelField } from '../src/map-math.ts';
import assets from '../server/map-assets.json' with { type: 'json' };

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const samplePmtiles = `/tiles/west-bank-${'0'.repeat(64)}.pmtiles`;
const legacy = read('tests/fixtures/liberty-restyle.txt').toString();

// Run the literal THEMES, labelField and restyle from 8e574eb7:public/map.html.
// Slice 3B adds firstSemicolonPart to src/map-math.ts and tightens semicolon trimming.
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
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  for (const key of ['arrow', 'airport_11', 'circle_11_black', 'pedestrian_polygon', 'wetland_bg_11']) {
    const { x, y, width, height, pixelRatio } = index[key];
    assert.ok(width > 1 && height > 1 && x + width <= png.readUInt32BE(16) && y + height <= png.readUInt32BE(20), key);
    assert.equal(pixelRatio, suffix ? 2 : 1);
  }
}
console.log('Liberty parity, MapLibre validation, localized labels, real glyphs and both sprite scales passed');
