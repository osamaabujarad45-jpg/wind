import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Execute the public page's actual fragment parser and SVG/CSS builders. No
// browser/device or network is needed to prove untrusted markup never reaches
// innerHTML. This does not claim a browser exploit or CSP execution test.
const page = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
const script = page.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g, '\n');
const scriptHash = createHash('sha256').update(script).digest('base64');
assert.equal(page.match(/\bscript-src ([^;]+);/)?.[1], `'self' 'sha256-${scriptHash}'`,
  'the map permits same-origin scripts and only its exact inline module');
assert.match(script, /map\.setStyle\([^\n]*transition: \{ duration: 0, delay: 0 \}/, 'the provider style must not fade from light under the dark app');
const start = page.indexOf('<script type="module">') + '<script type="module">'.length;
const parser = page.slice(start, page.indexOf('// The live camera:', start));
const stop = page.slice(page.indexOf('function stopMarker('), page.indexOf('function noEntry('));
const driver = page.slice(page.indexOf('function driverIcon('), page.indexOf('const halo ='));
assert.ok(parser.includes('JSON.parse') && driver.includes('innerHTML'), 'test exercises the real fragment-to-markup boundary');
function render(colors) {
  const context = { window: {}, location: { hash: '#' + encodeURIComponent(JSON.stringify({ colors })) },
    document: { documentElement: {}, createElement: () => ({ style: {}, classList: { add() {} } }) } };
  runInNewContext(parser + stop + driver + `
    globalThis.result = { colors: C, icon: driverIcon(true).innerHTML,
      marker: stopMarker(C.forest, false).innerHTML };`, context);
  return JSON.parse(JSON.stringify(context.result));
}
const defaults = { forest: '#143FC4', olive: '#17703F', clay: '#FFC72C', blue: '#0A5F9E' }; // Wind 5
assert.deepEqual(render(undefined).colors, defaults);
const valid = { forest: '#112233', olive: '#aAbBcC', clay: '#ABCDEF', blue: '#123abc', ignored: 'not a palette key' };
const accepted = render(valid);
assert.deepEqual(accepted.colors, { forest: valid.forest, olive: valid.olive, clay: valid.clay, blue: valid.blue });
assert.ok(accepted.icon.includes('fill="#ABCDEF"'));
assert.ok(accepted.marker.includes('solid #112233'));
const injection = '"><image href="x" onerror="globalThis.compromised=true"/><circle fill="';
const poisoned = render({ blue: injection, olive: 'red;position:fixed;inset:0;background:url(https://attacker.invalid/x)',
  clay: { toString: 'untrusted' }, forest: injection, extra: injection });
assert.deepEqual(poisoned.colors, defaults, 'markup, CSS declarations, objects and arrays cannot become colors');
assert.ok(poisoned.icon.includes('fill="#FFC72C"'));
assert.doesNotMatch(poisoned.icon, /onerror|<image|compromised/);
assert.doesNotMatch(poisoned.marker, /position:fixed|attacker|url\(/);
for (const invalid of [null, [], 'blue', 7, { blue: '#123' }, { blue: '#12345678' }, { blue: '#123456\n' },
  { blue: ' #123456' }, { blue: 'url(javascript:alert(1))' }]) assert.deepEqual(render(invalid).colors, defaults);
const deadline = page.slice(page.indexOf('const readyTimeout ='), page.indexOf('let timer ='));
for (const input of [undefined, null, '7000', 4999, 30001, NaN, Infinity, {}, []]) {
  const context = { config: { readyMs: input } };
  runInNewContext(deadline + ';globalThis.result = readyTimeout;', context);
  assert.equal(context.result, 20000, 'invalid map deadlines use the safe default');
}
for (const input of [5000, 7000, 30000]) {
  const context = { config: { readyMs: input } };
  runInNewContext(deadline + ';globalThis.result = readyTimeout;', context);
  assert.equal(context.result, input, 'valid runtime deadlines are preserved');
}
console.log('Map fragment security: real parser/SVG/CSS reject color injection and preserve valid palette colors');
{ // Strict review 8 Nov: the canvas must describe the actual mode, not assume a keyboard or pin placement everywhere.
  assert.doesNotMatch(page, /arrow keys|مفاتيح الأسهم/, 'map canvas label assumes a keyboard');
  assert.match(page, /const canvasLabel = \(\) =>[\s\S]*?!pinning\(\)/, 'canvas label is mode-aware');
  const modeChange = page.slice(page.indexOf('function applyMode()'), page.indexOf("map.once('style.load'"));
  assert.match(modeChange, /drawnMode = state\.mode;[\s\S]*?canvasLabel\(\);\s*(?:applyThreeD\(false\);[^\n]*\s*)?if \(free\(\)\)/, 'both modes refresh the canvas label before their camera updates');
  assert.match(page, /baseTileLoaded = window\.windBaseTile = true/, 'capture readiness requires a real basemap tile');
}
{ // Execute the real readiness listeners: old success must not hide a failed camera generation.
  const start = page.indexOf('let mapLoaded ='), end = page.indexOf("map.once('load'", start);
  const handlers = {}, online = [], timers = [], refreshed = [];
  const context = { window: {}, failed: false, timer: null, send() {}, document: { querySelector: () => null },
    setTimeout: (fn, wait) => timers.push({ fn, wait }), clearTimeout() {}, addEventListener: (name, fn) => { if (name === 'online') online.push(fn); },
    map: { on: (name, fn) => { handlers[name] = fn; }, areTilesLoaded: () => true, refreshTiles: (source, tiles) => refreshed.push([source, ...tiles.map(t => `${t.z}/${t.x}/${t.y}`)]) } };
  runInNewContext(page.slice(start, end), context);
  const id = y => ({ canonical: { z: 12, x: 2446, y } });
  const loaded = y => handlers.sourcedata({ source: { type: 'vector' }, coord: id(y), tile: { state: 'loaded' } });
  const lost = y => handlers.error({ error: new Error('network'), tile: { state: 'errored', tileID: id(y) } }); // MapLibre reports a failed tile here, never in sourcedata
  loaded(1659);
  assert.equal(context.window.windBaseTile, true);
  handlers.error({ error: new Error('style warning') });
  assert.equal(context.window.windTileFailed, false, 'an error without a tile is not a missing tile');
  lost(1658);
  assert.equal(context.window.windTileFailed, true, 'an error after an earlier success fails capture readiness');
  lost(1657);
  assert.deepEqual(timers.map(t => t.wait), [2000], 'one timer covers every tile that failed together');
  timers[0].fn();
  assert.deepEqual(refreshed, [['openmaptiles', '12/2446/1658', '12/2446/1657']], 'the failed tiles are asked for again');
  loaded(1657);
  lost(1658);
  assert.equal(timers[1].wait, 4000, 'a tile that keeps failing waits longer each time');
  handlers.movestart();
  assert.equal(context.window.windBaseTile, false, 'a new camera cannot reuse the old tile success');
  assert.equal(context.window.windTileFailed, false, 'a new camera generation gets a fresh verdict');
  handlers.idle();
  assert.deepEqual(refreshed[1], ['openmaptiles', '12/2446/1658'], 'the settled view asks at once; MapLibre skips a tile that left it');
  handlers.idle();
  assert.equal(context.window.windTileFailed, false, 'a tile that left the view stops counting');
  lost(1658);
  handlers.idle();
  assert.equal(context.window.windTileFailed, true, 'a tile still missing in view keeps failing capture readiness');
  assert.equal(refreshed.length, 2, 'the same view waits for the timer');
  online[0]();
  assert.deepEqual(refreshed[2], ['openmaptiles', '12/2446/1658'], 'the network coming back asks at once');
  loaded(1658);
  assert.equal(context.window.windTileFailed, false, 'the drawn tile clears the failure');
  handlers.idle();
  lost(1658);
  assert.equal(timers.at(-1).wait, 2000, 'a later failure starts from the short wait');
  handlers.resize();
  assert.equal(context.window.windTileFailed, false, 'resize also starts a new tile verdict');
}
{ // A driver update can cache the new DOM width using the old camera before the resize event.
  const start = page.indexOf("map.on('resize', () => {"), end = page.indexOf('map.resize();', start);
  let resize;
  const fits = [];
  const context = { state: { mode: 'route', driver: {} }, moved: false, sizeStopLabels() {},
    map: { on: (_, callback) => { resize = callback; } },
    previousOverview: null, drawnDriver: '', width: 760, cameraWidth: 760,
    drawDriver() {
      if (context.drawnDriver === context.width) return;
      context.drawnDriver = context.width;
      if (context.previousOverview !== context.width) fits.push(context.cameraWidth);
      context.previousOverview = context.width;
    } };
  runInNewContext(page.slice(start, end), context);
  context.width = 360;
  context.drawDriver();
  context.cameraWidth = 360;
  resize();
  assert.deepEqual(fits, [760, 360], 'the resize handler refits using the updated camera dimensions');
  context.moved = true;
  resize();
  assert.deepEqual(fits, [760, 360], 'resizing after a manual pan leaves the camera under user control');
}
{ // Blank maps and unquoted forms are failed captures, never release evidence.
  const screens = readFileSync(new URL('../scripts/screens.mjs', import.meta.url), 'utf8');
  assert.match(screens, /async function mapsReady\(page, where\)/, 'captures wait for map frames');
  assert.match(screens, /window\.windBaseTile === true && window\.windTileFailed === false && window\.windMap\?\.loaded\(\) && window\.windMap\.areTilesLoaded\(\)/, 'and for actual loaded tiles without later errors');
  assert.ok((screens.match(/await mapsReady\(page,/g) ?? []).length >= 3, 'ordinary, interactive and narrow captures all use the guard');
  assert.match(screens, /getByText\(t\.quote_calculating, \{ exact: true \}\)\.first\(\)\.waitFor\(\{ state: 'hidden'/, 'narrow booking captures wait for a settled quote');
  assert.match(screens, /getByText\(t\.quote_failed, \{ exact: true \}\)\.count\(\), 0/, 'and reject a failed quote');
  assert.match(screens, /view\.id\.startsWith\('book-'\)\) assert\.notEqual\(await target\.getAttribute\('aria-disabled'\), 'true'/, 'specific quote errors cannot leave a disabled Request button in evidence');
}
{ // Rendered vehicles: a heading picks its frame, only a known vehicle may name a file, and the drawn marker turns until the sheet is here.
  const sheets = [];
  const node = () => ({ style: {}, dataset: {}, names: new Set(), classList: { add(n) { this.o.names.add(n); }, contains(n) { return this.o.names.has(n); } }, replaceChildren(c) { this.firstElementChild = c; } });
  const element = () => { const el = node(); el.classList.o = el; el.firstElementChild = { style: {} }; return el; };
  const context = { document: { createElement: () => ({ style: {} }) }, Image: class { set src(v) { this.url = v; sheets.push(this); } get src() { return this.url; } } };
  runInNewContext(page.slice(page.indexOf('const SHEETS ='), page.indexOf('function driverIcon(')) + ';Object.assign(globalThis, { headingFrame, faceDriver, dressDriver });', context);
  assert.deepEqual([0, 4, 6, 90, 355, 359.9, -10].map(context.headingFrame), [0, 0, 1, 9, 0, 0, 35], 'headings wrap around the 36 frames');
  const el = element();
  context.faceDriver(el, 90);
  assert.equal(el.firstElementChild.style.transform, 'rotate(90deg)', 'the drawn marker turns while the sheet loads');
  for (const bad of [null, undefined, 'bicycle', '../x', '__proto__', 'constructor']) context.dressDriver(el, bad, () => 0);
  assert.equal(sheets.length, 0, 'an unknown vehicle asks for nothing');
  context.dressDriver(el, 'motorcycle', () => 200);
  assert.equal(sheets[0].url, '/art/turn-scooter.webp');
  sheets[0].onload();
  assert.equal(el.firstElementChild.style.backgroundPosition, '40% 60%', 'frame 20 = third column, fourth row');
  context.faceDriver(el, 0);
  assert.equal(el.firstElementChild.style.backgroundPosition, '0% 0%');
}
