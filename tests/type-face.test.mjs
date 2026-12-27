// Type (wind-design skill §5): one Readex Pro family for Arabic and Latin. A Text without a family falls back to the system
// font, which is a book Naskh face in Arabic, and fontWeight on a named file makes Android fake a second bold.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { face } from '../src/theme.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

// The web files are subsets, and the font's licence keeps its own name for the unchanged files: they go by another.
const webFont = name => name.replace('IBMPlexSansArabic', 'WindSans');
// Every file is shipped, embedded in native builds and loaded on the web under the same name.
const app = read('app.json'), html = read('public/index.html');
for (const name of Object.values(face)) {
  assert.ok(existsSync(join(root, 'assets/fonts', `${name}.ttf`)), `${name}.ttf is in assets/fonts`);
  assert.ok(app.includes(`./assets/fonts/${name}.ttf`), `${name} is embedded by the expo-font plugin`);
  const file = webFont(name);
  assert.ok(html.includes(`font-family: ${name}; src: url('/fonts/${file}.woff2') format('woff2'); font-display: swap;`));
  assert.equal(readFileSync(join(root, 'public/fonts', file + '.woff2')).toString('ascii', 0, 4), 'wOF2');
}

// The iframe and WebView load these faces independently of the Expo app.
const mapHtml = read('public/map.html');
const rtlPluginUrl = /fetch\('(\/vendor\/mapbox-gl-rtl-text\.js)'/.exec(read('scripts/check-scenarios.mjs'))?.[1];
assert.ok(rtlPluginUrl, 'the cold route budget includes the RTL plugin');
assert.ok(mapHtml.includes(`ml.setRTLTextPlugin('${rtlPluginUrl}',`), 'the map registers the RTL plugin URL counted in the route budget');
const mapCss = /<style>([\s\S]*?)<\/style>/.exec(mapHtml)?.[1] ?? '';
const stop = /\n\s*\.stop-label\s*\{([^{}]+)\}/.exec(mapCss)?.[1] ?? '';
const stopFont = /\bfont:\s*(\d+)\s+(\d+)px\/([\d.]+)\s+"Wind Sans",\s*system-ui,\s*sans-serif;/.exec(stop);
assert.ok(stopFont, 'pickup and dropoff chips use the app face with a system fallback');
assert.ok(Number(stopFont[3]) >= 1.7, 'map stop line height is at least 1.7x');
const eta = /\n\s*\.stop-label b\s*\{([^{}]+)\}/.exec(mapCss)?.[1] ?? '';
const etaWeight = /\bfont-weight:\s*(\d+);/.exec(eta)?.[1];
assert.equal(etaWeight, '600', 'ETA shares the one downloaded face and inherits the stop font and line height');
assert.doesNotMatch(eta, /\b(?:font|font-family|font-size|line-height):/);
assert.equal(stopFont[1], '600', 'stop names use Semibold');
const mapFaces = [...mapCss.matchAll(/@font-face\s*\{([^{}]+)\}/g)].map(([, declarations]) => declarations);
assert.equal(mapFaces.length, 1, 'a labelled route downloads one face: two went over the cold map budget');
assert.ok(statSync(join(root, 'public/vendor/wind-sans-v1/WindSans-SemiBold.woff2')).size <= 22_500, // Plex draws the same places in 4.5 KB more than Readex did
  'the label face stays a place-name subset (see .scratch/map-label-type)');
// Without a GPOS table (mark, mkmk) the browser draws a kasra above its letter, so بِيرزيت reads with the wrong vowel.
const woff2Tables = bytes => {
  const known = 'cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB'.split(' ');
  const tables = []; let at = 48;
  const length = () => { while (bytes[at++] & 0x80); };
  for (let i = bytes.readUInt16BE(12); i > 0; i--) {
    const flags = bytes[at++], index = flags & 63, tag = index === 63 ? bytes.toString('ascii', at, at += 4) : known[index] ?? index;
    length();
    if (['glyf', 'loca'].includes(tag) ? flags >> 6 !== 3 : flags >> 6 !== 0) length();
    tables.push(tag);
  }
  return tables;
};
const labelTables = woff2Tables(readFileSync(join(root, 'public/vendor/wind-sans-v1/WindSans-SemiBold.woff2')));
for (const table of ['cmap', 'glyf', 'GSUB', 'GPOS']) assert.ok(labelTables.includes(table), `the map label face keeps ${table}`);
for (const [weight, file] of [[stopFont[1], 'WindSans-SemiBold']]) {
  const declarations = mapFaces.find(rule => rule.includes(`font-weight: ${weight};`)) ?? '';
  assert.match(declarations, /font-family:\s*"Wind Sans";/);
  assert.match(declarations, /font-display:\s*swap;/, 'map text remains readable while the font loads');
  const url = /src:\s*url\("(\/vendor\/[^"]+\.woff2)"\)/.exec(declarations)?.[1];
  assert.ok(url?.endsWith(`/${file}.woff2`), `the map loads ${file} from its own origin`);
  assert.equal(readFileSync(join(root, 'public', url.slice(1))).toString('ascii', 0, 4), 'wOF2', `${file} ships with the map`);
}

// Every type role and the text inputs name a file.
const ui = read('src/ui.tsx');
const roles = /const useTextVariants = themedStyles\([\s\S]*?satisfies/.exec(ui)?.[0] ?? '';
for (const role of ['display', 'h1', 'h2', 'title', 'body', 'label', 'caption', 'micro'])
  assert.match(roles, new RegExp(`\\n  ${role}: \\{[^\\n]*fontFamily: (face|headingFont)\\.`), `the ${role} role names a font file`);
assert.match(ui, /\n {2}input: \{ fontFamily: face\.regular,/, 'text inputs use the app face');

// Readex's dots under a final ي sit half an em below the baseline: a line-limited label needs about 1.75x the size.
const styled = name => {
  const m = new RegExp(`\\n  ${name}: \\{[^\\n]*?fontSize: (\\d+)[^\\n]*?lineHeight: (\\d+)`).exec(ui);
  assert.ok(m, `${name} sets its size and line height together`);
  return [Number(m[1]), Number(m[2])];
};
for (const name of ['display', 'h1', 'h2', 'title', 'body', 'label', 'caption', 'micro', 'barText', 'listLabel', 'railText']) {
  const [size, line] = styled(name);
  assert.ok(line >= Math.ceil(size * 1.7), `${name}: line height ${line} for size ${size} clips Arabic dots (needs 1.7x)`);
}
const sources = walk(join(root, 'src')).map(file => [relative(root, file).replace(/\\/g, '/'), readFileSync(file, 'utf8')]);
const at = (text, index) => text.slice(0, index).split('\n').length;
const tight = sources.flatMap(([file, text]) => [...text.matchAll(/\{[^{}]*\}/g)].filter(([style]) => {
  const size = /\bfontSize: (\d+)/.exec(style), line = /\blineHeight: (\d+)/.exec(style);
  return size && line && Number(line[1]) < Math.ceil(Number(size[1]) * 1.7);
}).map(m => `${file}:${at(text, m.index)}`));
assert.deepEqual(tight, [], 'line height is at least 1.7x the size');

// A named style with a size and no line height falls back to the font's 1.25, which cuts the dots in a line-limited label.
// Exempt: digits only (no dots), and one-line text inputs, where a line height moves the text off centre on iOS.
const digitsOrInput = new Set(['input', 'stepperValue', 'codeDigit', 'digitText', 'railCountText', 'barBadgeText']);
const missing = sources.flatMap(([file, text]) => [...text.matchAll(/\n\s*(\w+): (\{[^{}]*\})/g)]
  .filter(([, name, style]) => /\bfontSize:/.test(style) && !/\blineHeight:/.test(style) && !digitsOrInput.has(name))
  .map(m => `${file}:${at(text, m.index) + 1} ${m[1]}`));
assert.deepEqual(missing, [], 'set lineHeight with fontSize (wind-design §5)');

// What counts is the pair that renders. A size written over a named style keeps that style's line height…
const overridden = sources.flatMap(([file, text]) => [...text.matchAll(/style=\{\[([\s\S]*?)\]\}/g)].flatMap(m => {
  const last = pattern => [...m[1].matchAll(pattern)].at(-1);
  const size = last(/\bfontSize: (\d+)/g), own = last(/\blineHeight: (\d+)/g);
  const named = [...m[1].matchAll(/\bstyles\.(\w+)/g)].map(([, name]) => new RegExp(`\\n\\s*${name}: \\{[^{}]*?\\blineHeight: (\\d+)`).exec(text)).filter(Boolean);
  const line = own ?? named.at(-1);
  return size && line && Number(line[1]) < Math.ceil(Number(size[1]) * 1.7) ? [`${file}:${at(text, m.index)} size ${size[1]} on line ${line[1]}`] : [];
}));
assert.deepEqual(overridden, [], 'a size override needs its own line height (1.7x)');
// …and a one-line input's exemption does not cover a wrapping one: it sets its line height where it turns multiline.
// (An attribute follows the tag name; `RefObject<TextInput | null>` is a type, not a tag.)
const inputs = sources.flatMap(([file, text]) => [...text.matchAll(/<TextInput\s+(?=[A-Za-z{])[\s\S]*?\/>/g)].map(m => [`${file}:${at(text, m.index)}`, m[0]]));
const inputLine = Math.ceil(Number(/\n  input: \{[^\n]*?fontSize: (\d+)/.exec(ui)?.[1]) * 1.7);
const wrapping = inputs.filter(([, tag]) => /\smultiline\b/.test(tag) && !(Number(/multiline && \{ lineHeight: (\d+)/.exec(tag)?.[1]) >= inputLine)).map(([where]) => where);
assert.deepEqual(wrapping, [], `a multiline input needs lineHeight ${inputLine}`);
assert.ok(inputs.some(([, tag]) => /\smultiline=\{multiline\}/.test(tag)), 'the multiline Field input is being read');

// SRS A11Y-03: a compact route fallback draws shapes only (its words overlapped, sat under Retry or stopped at 130%);
// the full-screen one shows the stop names in a column between the top bar and the sheet. The cards stay wordless only
// while every screen that shows a route map names both stops in its own text.
const previewSource = read('src/route-preview.tsx');
assert.ok(previewSource.includes('{!plain && fill && <ScrollView style={[styles.overlay, uncovered]}'), 'only the full-screen fallback shows words, bounded by the bar and the sheet');
assert.doesNotMatch(previewSource, /maxFontSizeMultiplier=\{[\d.]+\}|numberOfLines/, 'the fallback words scale to 200% and are never cut to a line');
for (const wrapper of ['src/map-provider-boundary.tsx', 'src/google-map.web.tsx', 'src/route-map.native.tsx', 'src/google-map.native.tsx'])
  assert.match(read(wrapper), /<RoutePreview \{\.\.\.(props|route)\}[^>]*onRetry=\{(props\.fill|column) \?/, `${wrapper} hands a full-screen Retry to the preview column`);
assert.match(read('src/route-preview.tsx'), /top: insets\?\.top \?\? 0, bottom: insets\?\.bottom \?\? 0, left: insets\?\.left \?\? 0, right: insets\?\.right \?\? 0/, 'the drawing stays clear of the full-screen map chrome');
const routeScreens = sources.filter(([file, text]) => file.startsWith('src/app/') && (/<RouteMap\b/.test(text) || /<SceneMap\b[^\n]*'route'/.test(text)));
assert.ok(routeScreens.length >= 3, 'booking, order and tracking show route maps');
for (const [file, text] of routeScreens) assert.match(text, /<RouteLine\b/, `${file} names both stops in text`);

// No source sets fontWeight.
const offenders = walk(join(root, 'src')).flatMap(file => readFileSync(file, 'utf8').split('\n')
  .map((line, i) => /\bfontWeight\s*:/.test(line) ? `${relative(root, file).replace(/\\/g, '/')}:${i + 1}` : null).filter(Boolean));
assert.deepEqual(offenders, [], 'pick a weight with fontFamily: face.* (src/theme.ts)');
console.log('type face ok');
