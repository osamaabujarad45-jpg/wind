import assert from 'node:assert/strict';
import { mergeMapStyle } from '../public/map-style-v1.mjs';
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
// The transform runs inside MapLibre, after the style fetch. Options on setStyle alone
// cannot override a transition in the returned JSON.
const styleSource = script.slice(script.indexOf('const OWN_LAYERS'), script.indexOf("map.on('styleimagemissing'"));
const styles = [];
runInNewContext(styleSource, {
  STYLE_URL: '/tiles/style-night.json', map: { setStyle: (url, options) => styles.push(options) },
  mergeMapStyle, M: {}, hiddenPois: new Map(),
});
const transformed = styles[0].transformStyle(null, { layers: [], sources: {}, transition: { duration: 300, delay: 50 } });
assert.deepEqual({ ...transformed.transition }, { duration: 0, delay: 0 }, 'the provider style must not fade from light under the dark app');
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
const defaults = { forest: '#111318', olive: '#17703F', clay: '#FFC72C', blue: '#2F3542' }; // Wind 6 Monochrome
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
// MP-10. Exercise the actual bridge up to the first style load.
{
  const scene = { mode: 'route', insets: {} };
  const ctx = { window: {}, state: scene, mapEl: {}, ready: false, failed: false, drawnMode: 'route', labelTop: () => 0,
    insetCss() {}, pinAt() {}, freePadding() {}, free: () => false, fade() {} };
  runInNewContext(page.slice(page.indexOf('const safeInset ='), page.indexOf('const state ='))
    + page.slice(page.indexOf('window.wind = update => {'), page.indexOf('function centerPin(')), ctx);
  for (const input of [null, undefined, 3, 'pin', [{ mode: 'pin' }]]) ctx.window.wind(input);
  assert.deepEqual(scene, { mode: 'route', insets: {} });
  ctx.window.wind({ insets: { top: -1, bottom: Infinity, left: '10', right: 34 } });
  assert.deepEqual({ ...scene.insets }, { top: 0, bottom: 0, left: 0, right: 34 });
  ctx.window.wind({ insets: { top: 82, bottom: 208, left: 6, right: NaN } });
  assert.deepEqual({ ...scene.insets }, { top: 82, bottom: 208, left: 6, right: 0 });
}
for (const reduced of [false, true]) {
  const eases = [];
  let labels = 0;
  const ctx = { state: { mode: 'route', driver: { latitude: 32, longitude: 35 }, follow: true, insets: {} },
    mapEl: { clientWidth: 375, clientHeight: 669 }, map: { easeTo: camera => eases.push(camera) },
    recenter: { style: {} }, moved: true, shown: { latitude: 31.99, longitude: 35.01 }, previousOverview: null, drawnDriver: '',
    still: () => reduced, updateJourney() {}, wantsJourney: () => false, followOffset: () => [0, 20],
    validLine: () => null, labelTop: () => 0, FOLLOW_ZOOM: 16, layLabels: () => labels++ };
  runInNewContext(page.slice(page.indexOf('  recenter.onclick ='), page.indexOf("  map.on('resize', () => {"))
    + page.slice(page.indexOf('function drawDriver()'), page.indexOf('</script>')), ctx);
  ctx.recenter.onclick();
  ctx.drawDriver();
  assert.equal(labels, 1, 'recenter repositions labels even without a move event');
  assert.deepEqual([...eases[0].center], [35, 32], 'mid-glide, the camera goes where the car will stop');
  assert.deepEqual(eases.map(camera => camera.duration), [reduced ? 0 : 800], 'same-fix redraw preserves the ease');
}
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
  // The executable checks below, not a source-text assignment, establish tile readiness.
}
{ // Execute the real readiness listeners: old success must not hide a failed camera generation.
  const start = page.indexOf('let mapLoaded ='), end = page.indexOf("map.once('load'", start);
  const handlers = {}, online = [], timers = [], refreshed = [];
  const box = { clientWidth: 320, clientHeight: 568 }, canvas = { ...box, width: 640, height: 1136 };
  let allTiles = true;
  const context = { window: {}, failed: false, webglLost: false, timer: null, send() {}, document: { querySelector: () => null },
    setTimeout: (fn, wait) => timers.push({ fn, wait }), clearTimeout() {}, addEventListener: (name, fn) => { if (name === 'online') online.push(fn); },
    map: { on: (name, fn) => { handlers[name] = fn; }, areTilesLoaded: () => allTiles, getContainer: () => box, getCanvas: () => canvas, triggerRepaint() {}, refreshTiles: (source, tiles) => refreshed.push([source, ...tiles.map(t => `${t.z}/${t.x}/${t.y}`)]) } };
  runInNewContext(page.slice(start, end), context);
  const id = y => ({ canonical: { z: 12, x: 2446, y } });
  const loaded = y => handlers.sourcedata({ source: { type: 'vector' }, coord: id(y), tile: { state: 'loaded' } });
  const lost = y => handlers.error({ error: new Error('network'), tile: { state: 'errored', tileID: id(y) } }); // MapLibre reports a failed tile here, never in sourcedata
  handlers.render();
  assert.equal(context.window.windBaseTile, false, 'a blank initial renderer has not seen a base tile');
  loaded(1659);
  assert.equal(context.window.windBaseTile, false, 'a loaded event has not painted a frame');
  allTiles = false; handlers.render();
  assert.equal(context.window.windBaseTile, false, 'one loaded tile cannot cover a pending sibling');
  allTiles = true; handlers.render();
  assert.equal(context.window.windBaseTile, true, 'settled render keeps the original positive control');
  box.clientWidth = 568; box.clientHeight = 320;
  assert.equal(context.window.windBaseTile, false, 'CSS resized before the renderer observed it');
  handlers.resize(); handlers.render();
  assert.equal(context.window.windBaseTile, false, 'old canvas cannot witness the new viewport');
  Object.assign(canvas, box, { width: 1136, height: 640 }); handlers.render();
  assert.equal(context.window.windBaseTile, true, 'cached current-area tiles need no new sourcedata or idle');
  // The vendor applies each successive ease/gesture camera transform before emitting move.
  // A cached pan/zoom can paint one frame and change camera again without a new tile request.
  handlers.movestart();
  handlers.move(); handlers.render();
  assert.equal(context.window.windBaseTile, true, 'first cached camera step drew');
  handlers.move();
  assert.equal(context.window.windBaseTile, false, 'next cached camera step needs its own render');
  handlers.render();
  assert.equal(context.window.windBaseTile, true, 'second cached camera step drew');
  handlers.move(); handlers.move();
  assert.equal(context.window.windBaseTile, false, 'coalesced steps do not inherit prior camera readiness');
  handlers.render();
  assert.equal(context.window.windBaseTile, true, 'latest cached camera step drew');

  handlers.sourcedataloading({ source: { type: 'vector' }, coord: id(1660) });
  assert.equal(context.window.windBaseTile, false, 'a newly pending basemap request invalidates the witness');
  loaded(1660); handlers.render();
  assert.equal(context.window.windBaseTile, true);
  context.webglLost = true;
  assert.equal(context.window.windBaseTile, false, 'context loss cannot reuse a previous draw');
  context.webglLost = false;
  handlers.error({ error: new Error('style warning') });
  assert.equal(context.window.windTileFailed, false, 'an error without a tile is not a missing tile');
  lost(1658);
  assert.equal(context.window.windTileFailed, true, 'an error after an earlier success fails capture readiness');
  handlers.move(); handlers.render();
  assert.equal(context.window.windTileFailed, true, 'moving within an existing failed generation does not clear the error');
  assert.equal(context.window.windBaseTile, false, 'a rendered camera step cannot hide an unresolved tile error');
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
  handlers.render();
  assert.equal(context.window.windBaseTile, false, 'unretried lost tile keeps windBaseTile false');
  context.failed = true;
  timers.at(-1).fn();
  assert.equal(refreshed.length, 3, 'failed map does not refresh tiles');
  context.failed = false;
  handlers.render();
  assert.equal(context.window.windBaseTile, false, 'failed retry does not drop lost tiles');
  online[0]();
  assert.deepEqual(refreshed[3], ['openmaptiles', '12/2446/1658'], 'lost tiles survive a skipped failed retry');
  loaded(1658); handlers.render();
  assert.equal(context.window.windBaseTile, true);
  context.failed = true;
  assert.equal(context.window.windBaseTile, false, 'readyTimeout failure cannot report windBaseTile true');
  handlers.movestart(); handlers.render();
  assert.equal(context.window.windBaseTile, false, 'a failed map cannot re-mark tileFrame ready on render');
  context.failed = false;
  handlers.error({ sourceId: 'custom-vec', error: new Error('network'), tile: { state: 'errored', tileID: id(1661) } });
  online[0]();
  assert.deepEqual(refreshed[4], ['custom-vec', '12/2446/1661'], 'retryTiles refreshes each errored vector source by its sourceId');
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
{ // Exercise the iframe listener before a delayed ResizeObserver callback.
  const start = page.indexOf("window.addEventListener('resize', () => {");
  const end = page.indexOf('  applyMode();', start);
  let resize;
  const calls = [], mapEl = { clientWidth: 375, clientHeight: 669 };
  const canvas = { clientWidth: 711, clientHeight: 1138 };
  const context = { mapEl, failed: false, moved: false, webglLost: false, free: () => false, state: {},
    window: { addEventListener: (_, cb) => { resize = cb; } },
    map: { getCanvas: () => canvas, resize() { calls.push('resize'); Object.assign(canvas, mapEl); },
      redraw() { calls.push('redraw'); } } };
  runInNewContext(page.slice(start, end), context);
  resize(); resize();
  assert.deepEqual(calls, ['resize', 'redraw'], 'one new-size draw, no redundant draws');
  mapEl.clientWidth = 320;
  for (const key of ['failed', 'moved', 'webglLost']) {
    context[key] = true; resize(); context[key] = false;
  }
  assert.equal(calls.length, 2, 'manual camera and renderer failures stay untouched');
  assert.equal(context.window.windBaseTile, undefined, 'the resize path cannot grant itself readiness');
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
