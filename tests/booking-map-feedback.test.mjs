import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sizes } from '../src/theme.ts';
import { brotliCompressSync, constants } from 'node:zlib';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('../public/map.html'), book = read('../src/app/book.tsx'), ar = read('../src/copy-ar.ts'), copy = ar + read('../src/copy-en.ts');
const segment = (from, to) => {
  const start = page.indexOf(from), end = page.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} must be present`);
  return page.slice(start, end);
};
// MP-02. This guards the page's contribution. The scenario separately measures all assets and headers.
assert.ok(brotliCompressSync(page, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length < 17_837,
  'the inline page stays smaller than the LF-normalized 20092d6a baseline');

const state = { labels: { pickup: 'Pickup' }, eta: null, insets: { top: 60, bottom: 100, left: 340, right: 0 } };
const styles = new Map();
const style = { setProperty: (key, value) => styles.set(key, value) };
const mapEl = { clientWidth: 844, style, classList: { toggle() {} } };
const context = { state, padding: 40, mapEl, document: { documentElement: { style } } };
runInNewContext(`${segment('const hasStopLabel =', 'insetCss();')} globalThis.fit = fitPadding; globalThis.free = freePadding; globalThis.insetCss = insetCss;`, context);
assert.equal(context.fit().left, 388, 'Arabic landscape framing reserves the left sheet');
assert.equal(context.fit().right, 48);
assert.equal(context.fit().top, 144, 'the chip can clear the top edge without covering the stop');
mapEl.clientHeight = 384;
assert.equal(context.fit().top, 120, 'a short route keeps its top chip, inset and 16px minimum margin');
assert.equal(context.fit().bottom, 140, 'the bottom marker clears the sheet even at the minimum margin');
mapEl.clientHeight = 760;
assert.equal(context.fit().top, 144, 'normal route margins return with space');
assert.equal(context.free().left, 340, 'pin camera and the visible pin reserve the same side');
context.insetCss();
assert.equal(styles.get('--inset-left'), '340px');
mapEl.clientWidth = 516;
context.insetCss();
assert.equal(styles.get('--stop-chip-width'), '152px');
assert.equal(516 - context.fit().left - context.fit().right, 80);
mapEl.clientWidth = 844;
runInNewContext(`${segment('const followOffset =', 'let drawnLines')} globalThis.follow = followOffset;`, context);
assert.equal(context.follow()[0], 170, 'follow camera shifts away from a left sheet');
state.insets = { top: 0, bottom: 0, left: 0, right: 340 };
assert.equal(context.fit().right, 388);
assert.equal(context.free().right, 340);
assert.equal(context.follow()[0], -170);
{
  const visibility = { poi_cafe: 'visible', poi_shops: 'none', airport_label: 'visible', 'highway-name': 'visible' };
  const paints = [];
  const live = {
    state: { journey: true, follow: true, focus: 'dropoff', driver: { latitude: 32, longitude: 35 },
      approach: [[35, 32], [35, 32], [35, 32.002]], insets: { top: 80, bottom: 240 } },
    mapEl: { clientWidth: 390, clientHeight: 844, classList: { toggle() {} } },
    map: {
      getStyle: () => ({ layers: Object.keys(visibility).map(id => ({ id, type: 'symbol' })) }),
      getLayer: id => id in visibility, getLayoutProperty: id => visibility[id],
      setLayoutProperty: (id, key, value) => { visibility[id] = value; },
      setPaintProperty: (...args) => paints.push(args),
    },
    rad: deg => deg * Math.PI / 180, free: () => false, moved: false,
    validPoint: Boolean, validLine: a => a?.length >= 2,
  };
  runInNewContext(`${segment('const followOffset =', 'const framePoints =')}
    globalThis.redraw = () => { updateJourney(wantsJourney()); return followOffset(); };`, live);
  const north = live.redraw();
  assert.ok(north[1] > -20 && north[1] < 0, 'northbound car sits below the clear centre');
  assert.equal(visibility.poi_cafe, 'none');
  assert.equal(visibility.airport_label, 'none', 'airport place names also leave the focused layer');
  assert.equal(visibility['highway-name'], 'visible');
  assert.equal(paints[0][2], 0, 'only the active road remains');
  live.state.approach = [[35, 32], [35, 32.0003], [35.002, 32.0003]];
  const bend = live.redraw();
  assert.ok(bend[0] < 0 && bend[1] < north[1] && bend[1] > -80, 'looks along both segments of a right bend');
  live.state.approach = [[35, 32], [35.00001, 32]];
  assert.ok(Math.abs(live.redraw()[0]) < 1, 'lead vanishes at the stop');
  assert.equal(paints.length, 2, 'moving does not repaint route opacity');
  live.moved = true; live.redraw();
  assert.equal(visibility.poi_cafe, 'visible');
  assert.equal(visibility.airport_label, 'visible', 'manual exploration restores airport place names');
  assert.equal(visibility.poi_shops, 'none', 'restores the actual style');
  assert.equal(paints.at(-1)[2], 0.35);
  live.moved = false; live.state.insets.left = 340; live.mapEl.clientWidth = 711;
  live.state.approach = [[35, 32], [34.999, 32]];
  assert.ok(live.redraw()[0] > 170, 'recenter considers left-side sheet and westward road');
  live.state.stale = true; live.redraw();
  assert.equal(visibility.poi_cafe, 'visible');
  live.state.stale = false; live.state.follow = false; live.redraw();
  assert.equal(visibility.poi_cafe, 'none', 'rider has a clean overview');
  live.state.journey = false; live.redraw();
  assert.equal(visibility.poi_cafe, 'visible', 'next scene has full context');
}
// MP-01. During the first 375x669 paint the sheet still occupies its tablet footprint. The camera lands in the same frame
// as the resize: a refit that waits moves the map in paints a person sees, and each move marks its tiles as not drawn.
{
  const fits = [];
  let resize;
  const scene = { mode: 'route', driver: null, labels: { pickup: 'A' }, insets: { top: 165, bottom: 512 } };
  const box = { ...mapEl, clientHeight: 1138, clientWidth: 711 };
  const ctx = { state: scene, mapEl: box, padding: 40, moved: false, previousOverview: null, framed: '',
    framePoints: () => [{}], validPoint: Boolean, fitBounds: x => x, failed: false, webglLost: false, reduced: true, redraws: 0,
    window: { windBaseTile: false }, still: () => ctx.reduced, frameChanged: () => false,
    ready: true, drawnMode: 'route', labelTop: () => 0, document: { documentElement: { style: { setProperty() {} } } }, free: () => false, applyMode() {}, drawUser() {}, fade() {},
    map: { on: (_, fn) => { resize = fn; }, fitBounds: (_, options) => fits.push(options), redraw: () => { ctx.redraws++; } } };
  runInNewContext(segment('const hasStopLabel =', 'insetCss();') + segment('function refit(', 'function draw(paddingChanged')
    + segment("map.on('resize', () => {", 'map.resize();') + 'globalThis.fit = fitPadding; function draw(paddingChanged) {'
    + segment('  if (!state.driver && !moved && (paddingChanged', '}\nfunction frameChanged(') + '}'
    + segment('const safeInset =', 'const state =') + segment('window.wind = update => {', 'function centerPin('), ctx);
  Object.assign(box, { clientWidth: 375, clientHeight: 669 });
  resize();
  assert.equal(ctx.fit().top, 165 + 44);
  assert.equal(ctx.fit().bottom, 512 + 24, 'no extra margin when the labels already exhaust the height');
  assert.equal(fits.length, 1, 'the resize itself frames the route');
  assert.equal(fits[0].duration, 0, 'without a glide');
  assert.equal(fits[0].padding.top + fits[0].padding.bottom, 669 - 80, 'old insets still leave a strip of map');
  assert.equal(fits[0].padding.top, Math.floor(589 * 209 / (209 + 536)));
  const insets = { top: 112, bottom: 301 };
  ctx.window.wind({ insets });
  assert.equal(fits[1].padding.top, 112 + 44 + 16, 'the new insets correct the camera and keep the normal short-screen margin');
  assert.deepEqual([fits[1].duration, ctx.redraws], [0, 1], 'without motion the corrected map is drawn at once');
  ctx.window.wind({ insets });
  assert.equal(fits.length, 2, 'the same insets leave the camera alone');
  ctx.reduced = false; ctx.window.wind({ insets: { ...insets, bottom: 260 } });
  assert.deepEqual([fits[2].padding.top, fits[2].duration, ctx.redraws], [112 + 44 + (669 - 156 - 284 - 160) / 2, 800, 1], 'with motion it glides; more room gives a wider margin');
  ctx.moved = true; resize(); ctx.window.wind({ insets });
  assert.equal(fits.length, 3, 'a gesture owns the camera');
}
state.labels = null;
assert.equal(context.fit().left, 40, 'unlabelled maps only reserve their base padding');
state.eta = '10 min';
assert.equal(context.fit().left, 48, 'an ETA without stop names still needs room');
for (const selector of ['#pin {', '#pin-base {']) {
  const css = segment(selector, '\n');
  assert.ok(css.includes('var(--pin-left) - var(--pin-right)'), 'the pin uses both horizontal sides of the applied padding');
}
assert.ok(page.includes("rail.style.left = 'calc(var(--inset-left) + 12px)'"));
assert.ok(page.includes("map.on('click',"), 'a map tap is a non-drag way to move the pin');
const movestart = segment("  map.on('movestart',", "  map.on('dragstart',");
{
  const moved = [], lifted = [];
  let onMoveStart;
  runInNewContext(movestart, {
    map: { on: (_, handler) => { onMoveStart = handler; } },
    pinning: () => true,
    pinEl: { classList: { add: cls => lifted.push(cls) } },
    send: event => moved.push(event.type),
  });
  onMoveStart({}); // programmatic search/locate jump: must not lift the pin or disable Confirm
  assert.deepEqual(moved, [], 'programmatic camera positioning must not emit moving or disable Confirm');
  assert.deepEqual(lifted, []);
  onMoveStart({ originalEvent: { type: 'touchmove' } });
  assert.deepEqual(moved, ['moving'], 'a user drag/pinch emits moving until moveend settles');
  assert.deepEqual(lifted, ['lift']);
}
const centerPinFn = segment('function centerPin(', '// Faded while');
{
  const jumps = [], eases = [];
  const ctx = {
    validPoint: p => !!p,
    still: () => false,
    announcedReady: true,
    map: { getCenter: () => ({ lat: 31.9, lng: 35.2 }), getZoom: () => 15, jumpTo: c => jumps.push(c), easeTo: c => eases.push(c) },
  };
  runInNewContext(`${centerPinFn} globalThis.centerPin = centerPin;`, ctx);
  assert.equal(ctx.centerPin({ latitude: 32.2211, longitude: 35.2544 }, 15), true);
  assert.equal(jumps.length, 1, 'place pick / locate jumps directly without a 350 ms ease window');
  assert.equal(eases.length, 0);
  assert.equal(ctx.centerPin({ latitude: 32.2211, longitude: 35.2544 }, 15, true), true);
  assert.equal(eases.length, 1, 'explicit map tap still eases smoothly after reporting the tapped point');
}
const click = segment("  map.on('click',", "  map.on('moveend',");
const events = [], centres = [];
runInNewContext(`let pinDragged = false;\n${click}`, { map: { on: (_, handler) => handler({ lngLat: { lat: 31.9, lng: 35.2 } }) }, pinning: () => true,
  send: event => events.push(event), centerPin: (point, _zoom, animate) => { centres.push({ point, animate }); return true; } });
assert.deepEqual(events.map(e => e.type), ['gesture', 'center'], 'a manual tap cancels GPS and immediately reports the tapped coordinate');
assert.equal(events[1].latitude, 31.9);
assert.equal(centres[0].point.latitude, 31.9);
assert.equal(centres[0].animate, true);
// A tap on the pin's own spot moves nothing and fires no moveend: the tap itself already reported the centre.
const still = [];
runInNewContext(`let pinDragged = false;\n${click}`, { map: { on: (_, handler) => handler({ lngLat: { lat: 31.9, lng: 35.2 } }) },
  pinning: () => true, send: event => still.push(event), centerPin: () => false });
assert.deepEqual(still.map(event => event.type), ['gesture', 'center']);
assert.equal(still[1].latitude, 31.9);
assert.match(book, /if \(step === 'pin'\) \{ pinPointRef\.current = result\.point; setPinCenter\(result\.point\); setPinPoint\(result\.point\); setPinLabel\(null\); setPinMoving\(false\); \}/,
  'locating on the pin step updates pinPointRef and pinPoint and clears the previous place label immediately');
assert.match(book, /side && \(rtl \? \{ left: SIDE_SHEET \} : \{ right: SIDE_SHEET \}\)/);
assert.match(book, /side && \(rtl \? \{ left: SIDE_SHEET, right: 0 \} : \{ right: SIDE_SHEET \}\)/);
assert.match(book, /<Button title=\{c.searchLabel\}[^\n]*setField\(pinFor\)[^\n]*setStep\('search'\)/, 'search stays reachable from pin placement, including a failed map');
assert.match(book, /setSwapNotice\(fill\(c.swapDone/);
assert.match(book, /<View accessibilityLiveRegion="polite"[^\n]*<Txt[^\n]*swapNotice/, 'swap feedback uses a native live-region host, not an unsupported Txt prop');
assert.match(book, /\(showFare \|\| pending \|\| quoteStatus\) && !quoteFailed && <PriceSign loading=\{quoting\} amount=\{money\(pay\)\}/, 'loading and a settled quote share one sign');
assert.match(book, /\{quoteFailed && !!quoteStatus && <View accessibilityLiveRegion="polite"[^\n]*\n\s*<Note [^\n]*>\{quoteStatus\}<\/Note>/, 'a failed quote says why in its place');
const sign = read('../src/booking-views.tsx');
assert.match(sign, /signPrice: \{[^}]*minHeight: 68/, 'the sign keeps its height as its state changes');
assert.match(sign, /accessibilityLiveRegion="polite" style=\{\[styles\.signPrice/, 'a price that arrives or changes is announced');
assert.match(book, /const showCash = !!pending \|\| \(\(showFare \|\| quoting \|\| quoteFailed\) && !keyboardInset\)/, 'payment terms stay in the peek when the quote arrives before form completion');
assert.match(book, /const hasQuote = !pending && ready && available && routeChosen && !scopeIncomplete && !parcelNeedsPin && !routeClosedNow && !quoting && !quoteFailed && !!smart/, 'a loading, failed, unpinned or closed-route quote cannot supply the fare');
assert.match(sign, /\{loading \? <Skeleton[^\n]*\n\s*: <Txt variant="display" header[^\n]*\{amount\}/, 'no figure is shown while the price loads');
assert.match(book, /const bookingSummary = [\s\S]*?money\(pay\)[\s\S]*?bookingCashTerms[\s\S]*?noChangeBook[\s\S]*?RouteLine[\s\S]*?holdReason[\s\S]*?header=\{sheetOpen \? null : bookingSummary\}\s*footer=\{<View testID="booking-action"[\s\S]*?title=\{requestTitle\}[\s\S]*?\{sheetOpen && bookingSummary\}/,
  'fare, cash terms, route and blocking reason scroll above a separate, pinned Request action');
assert.match(ar, /swapDone: '[^']*[\u0600-\u06ff]/);
for (const file of ['../src/app/(customer)/index.tsx', '../src/app/order/[id].tsx', '../src/driver-map.tsx']) {
  assert.match(read(file), /side && \(rtl \? \{ left: SIDE_SHEET \} : \{ right: SIDE_SHEET \}\)/, `${file} reserves the sheet's actual side`);
}
for (const file of ['../src/app/(customer)/index.tsx', '../src/app/order/[id].tsx', '../src/app/driver/index.tsx']) {
  assert.match(read(file), /side && \(rtl \? \{ left: SIDE_SHEET, right: 0 \} : \{ right: SIDE_SHEET \}\)/, `${file} keeps top controls outside the sheet`);
}
assert.match(read('../src/app/(customer)/index.tsx'), /<MapControls bottom=\{side \? 0 : peek\} sideInset=\{side \? SIDE_SHEET : 0\}>/, 'the Arabic Home locate control clears its left sheet');
// The page is LTR: without its own direction a long Arabic landmark is cut at its start, and only its end shows.
assert.ok(page.includes("createElement('span'), { textContent: text, dir: 'auto' }"), 'map pin names take their direction from their text');
// The page's own policy runs its inline script only when the fingerprint matches: a stale one leaves every map blank.
const inline = /<script type="module">([\s\S]*?)<\/script>/.exec(page)[1];
assert.ok(page.includes(`'sha256-${createHash('sha256').update(inline).digest('base64')}'`), 'map.html policy hash matches its inline script');

// Slice 1 regressions: pickup vs destination markers, zoomend sync, compact visual controls in 48dp hit boxes,
// LTR attribution clearance, landscape side pin panel, and Booking options reopen cleanup.
{
  const drawPinFn = segment('function drawPin()', 'drawPin();');
  const pinEl = { dataset: {}, innerHTML: '' };
  const pinCtx = { state: { pinKind: 'pickup' }, pinEl, night: false, M: { ring: '#12342A', markFill: '#FFFFFF' }, C: { clay: '#CB6845' } };
  runInNewContext(`${drawPinFn} globalThis.drawPin = drawPin;`, pinCtx);
  pinCtx.drawPin();
  assert.equal(pinEl.dataset.pinKind, 'pickup');
  const pickupShape = pinEl.innerHTML;
  assert.ok(pickupShape.includes('#12342A') && pickupShape.includes('<circle') && !pickupShape.includes('9 15 9 15'), 'the pickup is a ring on a stem');
  pinCtx.state.pinKind = 'dropoff';
  pinCtx.drawPin();
  assert.equal(pinEl.dataset.pinKind, 'dropoff');
  assert.ok(pinEl.innerHTML.includes('9 15 9 15') && pinEl.innerHTML !== pickupShape, 'the destination is a filled drop: the two differ by shape, not by colour alone');
}
assert.ok(page.includes("map.on('zoomend',") && page.includes("type: 'zoom'"), 'pin map syncs zoom changes back to React');
const bridge = read('../src/map-bridge.ts');
assert.ok(bridge.includes("m.type === 'zoom'") && bridge.includes('reportedZoom'), 'map-bridge tracks reported zoom without echo loops');
assert.match(book, /pinKind=\{pinFor\}/, 'booking map distinguishes pickup vs dropoff pin');
assert.match(book, /const pinRail = Math\.max\(sizes\.control, viewportHeight - pinTopHeight - pin\.height - space\[6\]\)/, 'the control strip gets the room between the top strip and the panel');
assert.match(book, /pointerEvents=\{pinMoving \? 'none' : 'box-none'\}[\s\S]*?maxHeight: pinRail[\s\S]*?<ControlStrip>[\s\S]*?label=\{c\.pinZoomOut\}/, 'the strip scrolls in that room, and never intercepts a map drag');
assert.match(book, /pinZoomState\.stop === pinFor \? pinZoomState\.zoom : 15/, 'switching or re-editing a stop resets pin zoom to street overview');
assert.match(book, /const toggleBookingOptions = \(\) => \{[\s\S]*?if \(optionsRaisedSheet\.current\)/, 'closing Booking options restores collapsed sheet state');

// DOT-PIN-RETRY-1: normal drag keeps pinCenter untouched (no camera echo), while map failure reseeds pinCenter
// from the settled pinPointRef so Retry remounts MapPage at B instead of reverting to A.
{
  const onCenterMatch = /onCenter=\{(point => \{[^\n]+\})\}/.exec(book);
  const onFailMatch = /onFail=\{(\(\) => \{[^\n]+\})\}/.exec(book);
  assert.ok(onCenterMatch, 'SceneMap onCenter handler must be present in book.tsx');
  assert.ok(onFailMatch, 'SceneMap onFail handler must be present in book.tsx');
  assert.match(book, /useEffect\(\(\) => \{ pinPointRef\.current = pinPoint; \}, \[pinPoint\]\);/, 'pinPointRef stays synced across openPin/locate/movePinTo');
  assert.ok(!onCenterMatch[1].includes('setPinCenter'), 'normal drag onCenter must not call setPinCenter (avoids camera echo)');
  const A = { latitude: 31.9038, longitude: 35.2034 };
  const B = { latitude: 31.90003828, longitude: 35.20211254 };
  const state = { step: 'pin', pinCenter: A, pinPoint: A, pinMoving: true, mapReady: true, mapFailed: false, creditsOpen: true, pinPointRef: { current: A } };
  const ctx = {
    pinPointRef: state.pinPointRef,
    get step() { return state.step; },
    setPinPoint: p => { state.pinPoint = p; },
    setPinCenter: p => { state.pinCenter = p; },
    setPinMoving: v => { state.pinMoving = v; },
    setMapReady: v => { state.mapReady = v; },
    setMapFailed: v => { state.mapFailed = v; },
    setCreditsOpen: v => { state.creditsOpen = v; },
  };
  const onCenter = runInNewContext(`(${onCenterMatch[1]})`, ctx);
  const onFail = runInNewContext(`(${onFailMatch[1]})`, ctx);
  onCenter(B);
  assert.deepEqual(state.pinPoint, B, 'settled drag updates pinPoint to B');
  assert.deepEqual(state.pinPointRef.current, B, 'settled drag synchronously updates pinPointRef to B');
  assert.deepEqual(state.pinCenter, A, 'normal drag leaves pinCenter at A to avoid camera echo');
  assert.equal(state.pinMoving, false);
  // Simulate mid-drag or settled WebGL loss -> onFail must reseed pinCenter to B and clear pinMoving
  state.pinMoving = true;
  onFail();
  assert.equal(state.mapReady, false);
  assert.equal(state.mapFailed, true);
  assert.equal(state.pinMoving, false, 'map failure clears in-flight pinMoving spinner');
  assert.equal(state.creditsOpen, false, 'map failure clears stale open credits so pin notice and coach stay available');
  assert.deepEqual(state.pinCenter, B, 'map failure reseeds pinCenter to settled draft B for Retry remount');
  // Outside pin step, map failure must not clobber pinCenter
  state.step = 'trip';
  state.pinCenter = A;
  onFail();
  assert.deepEqual(state.pinCenter, A, 'non-pin failure does not overwrite pinCenter');
  const pinSheet = read('../src/pin-sheet.tsx');
  assert.match(pinSheet, /onLoading=\{\(\) => \{ cameraTarget\.current = null; setPositioning\(false\); setReady\(false\); setFailed\(false\); setCreditsOpen\(false\); \}\}/,
    'pin-sheet map reload clears stale drag, camera target, and open credits');
  assert.match(pinSheet, /onFail=\{\(\) => \{ cameraTarget\.current = null; setPositioning\(false\); setReady\(false\); setFailed\(true\); setCreditsOpen\(false\); \}\}/,
    'pin-sheet map failure clears stale drag, camera target, and open credits before the map controls unmount');
}

// A new language or Retry creates a new page (SceneMapView's run). A previously ready
// booking must not confirm the old pin until that specific replacement page is ready.
{
  const start = book.indexOf('<SceneMap fill shared');
  const scene = book.slice(start, book.indexOf('/>', start));
  const point = { latitude: 31.9, longitude: 35.2 };
  const state = { ready: false, failed: false, moving: false, credits: false, camera: null, applied: [] };
  const ctx = {
    step: 'pin', pinPointRef: { current: point }, setPinCenter: value => { state.camera = value; },
    setMapReady: value => { state.ready = value; }, setMapFailed: value => { state.failed = value; },
    setPinMoving: value => { state.moving = value; }, setCreditsOpen: value => { state.credits = value; },
    get mapReady() { return state.ready; }, get pinMoving() { return state.moving; },
    locating: false, pinPoint: point, pinServed: 'nablus', pinNote: 'Synthetic stop', pinFor: 'pickup',
    haptic: { success() {} }, setPinNote() {}, applyPlace: (_field, value) => { state.applied.push(value.point); },
  };
  const event = name => {
    const cb = new RegExp(name + '=\\{(\\(\\) => \\{[^\\n]*?\\})\\}').exec(scene)?.[1];
    if (cb) runInNewContext('(' + cb + ')', ctx)();
  };
  const confirmStart = book.indexOf('function confirmPinSpot()');
  const confirm = runInNewContext('(' + book.slice(confirmStart, book.indexOf('\n  }', confirmStart) + 4) + ')', ctx);
  event('onReady'); confirm();
  assert.deepEqual(state.applied, [point], 'a ready page allows the settled pin');
  state.applied.length = 0; state.credits = true;
  event('onLoading'); confirm();
  assert.equal(state.applied.length, 0, 'changing language cannot confirm the old ready pin while the next map boots');
  assert.equal(state.credits, false, 'a new page cannot leave the old attribution panel open');
  assert.deepEqual(state.camera, point, 'the replacement page receives the last settled pin as its camera target');
  event('onFail'); confirm();
  assert.equal(state.failed, true); assert.equal(state.applied.length, 0, 'failed map never confirms');
  event('onLoading'); confirm();
  assert.equal(state.failed, false, 'retry leaves the failure state for loading');
  assert.equal(state.applied.length, 0, 'the retry request itself never enables Confirm');
  event('onReady'); confirm();
  assert.deepEqual(state.applied, [point], 'only new ready allows the settled pin again');
}

// Keyboard panning emits moving without gesture. A late location result must never beat a manual pin,
// and even a successful location lookup must leave an existing pickup draft untouched until Confirm.
{
  const locateSrc = book.slice(book.indexOf('  async function locate()'), book.indexOf('  // Opening the screen reuses consent'));
  const moveSrc = book.match(/onMoving=\{(\(\) => \{[\s\S]*?\})\} onGesture=/)[1];
  const gestureSrc = book.match(/onGesture=\{(\(\) => \{[^\n]*\})\}/)[1];
  const centerSrc = book.match(/onCenter=\{(point => \{[^}]+\})\}/)[1];
  const leaveSrc = book.slice(book.indexOf('    const leave ='), book.indexOf('    if (!focused) return;', book.indexOf('    const leave =')));
  const openSrc = ts.transpileModule(book.slice(book.indexOf('  const openPin = ('), book.indexOf('  const pinServed =')),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const old = { latitude: 31.9, longitude: 35.2 };
  const manual = { latitude: 31.91, longitude: 35.21 };
  const gps = { latitude: 31.94, longitude: 35.23 };
  for (const pinFor of ['pickup', 'dropoff']) for (const action of ['moving', 'gesture', 'cancel', 'denied', 'preview']) {
    let resolve, reject, signal, locating = false, point = old, adopted = 0, error = '', step = 'pin';
    const ctx = {
      AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, pinPointRef: { current: old },
      cancelIncomingShare() {}, get step() { return step; }, setStep: v => { step = v; }, routeChosen: true, pinFor, localityPin: false, accountId: 1,
      describeSeq: { current: 0 }, pickupChosen: true, dropoffChosen: true, pickupPoint: old, dropoffPoint: old, here: null,
      setLocalityPreview() {}, setPinFor() {}, setPinNote() {},
      pickupLocation: next => { signal = next; return new Promise((ok, fail) => { resolve = ok; reject = fail; }); },
      setLocating: v => { locating = v; }, setLocationError: v => { error = v; }, setHere() {}, rememberHere() {},
      setPinCenter() {}, setPinPoint: v => { point = { ...v }; }, setPinLabel() {}, setPinMoving() {}, setPinMoved() {},
      setPickupNote() {}, adoptFix() { adopted++; }, pickupErrorKey: () => 'denied', c: { denied: 'Location denied' },
    };
    runInNewContext(locateSrc + leaveSrc + openSrc + ';globalThis.locate=locate;globalThis.leave=leave;globalThis.openPin=openPin;globalThis.moving=' + moveSrc
      + ';globalThis.gesture=' + gestureSrc + ';globalThis.center=' + centerSrc, ctx);
    const pending = ctx.locate(); assert.equal(locating, true);
    if (action === 'moving' || action === 'gesture') {
      ctx[action](); ctx.center(manual);
      assert.equal(signal.aborted, true, pinFor + ' ' + action + ': direct manual input cancels GPS');
    } else if (action === 'cancel') {
      assert.equal(ctx.leave(), true); assert.equal(signal.aborted, true); ctx.openPin(pinFor);
    }
    if (action === 'denied') reject(new Error('denied')); else resolve({ point: gps, accuracy: 8, capturedAt: 10 });
    await pending; assert.equal(locating, false);
    if (action === 'moving' || action === 'gesture') assert.deepEqual(point, manual, 'late fix cannot replace manual centre');
    else if (action === 'preview') {
      assert.deepEqual(point, gps);
      assert.deepEqual({ ...ctx.pinPointRef.current }, gps, 'pin GPS syncs pinPointRef immediately before passive effects');
      assert.equal(ctx.leave(), true); ctx.openPin(pinFor);
      assert.deepEqual(point, old, 'reopen restores the original unconfirmed stop');
      assert.deepEqual({ ...ctx.pinPointRef.current }, old, 'openPin syncs pinPointRef immediately before passive effects');
    }
    else assert.deepEqual(point, old, 'cancel or deny preserves the previous preview');
    if (action === 'denied') assert.equal(error, 'Location denied');
    assert.equal(adopted, 0, 'pin GPS is a preview; it cannot update the pickup draft without confirmation');
  }
}

// MAP-3 (full-screen map pin): the map fills the screen under three pieces that never move. A strip on top closes, names the
// step and opens Search; one strip holds the map's controls; one panel of a height that is never measured (src/pin-layout.ts)
// holds the address, its postcode and Confirm, with skeletons in the same slots, so nothing shifts under the finger.
{
  assert.doesNotMatch(book, /setPinPanel|onLayout=\{e => setPinPanel|setPinFloat|onLayout=\{e => setPinFloat/, 'the bottom clearance is never measured');
  assert.match(book, /const pin = pinPanel\(\{ scale: pinScale, width: viewportWidth, height: viewportHeight, bottom: safe\.bottom,/, 'one fixed bottom clearance from text scale, window and safe area');
  assert.match(book, /\? \{ top: pinTopHeight, bottom: pin\.height, left: safe\.left, right: safe\.right \}/, 'the pin step map inset uses the fixed panel plus horizontal safe areas');
  const pinSection = book.slice(book.indexOf("{step === 'pin' && <>"), book.indexOf("{step === 'trip' && <MapSheet"));
  const top = pinSection.slice(0, pinSection.indexOf('</SafeAreaView>'));
  const panel = pinSection.slice(pinSection.indexOf('styles.pinPanel,'));
  assert.ok(top && panel);
  assert.match(panel, /height: pin\.height/, 'the panel has one height in every state');
  assert.match(panel, /height: Math\.round\(pin\.address \+ \(mapFailed \? pin\.slot : 0\)\)/, 'the address scrolls in one fixed slot across all states, reclaiming pin.slot on mapFailed');
  assert.match(panel, /styles\.pinSlot, \{ flexDirection: row, height: pin\.slot \}/, 'the postcode and coach row keeps its 48dp height when empty');
  assert.match(pinSection, /<ControlStrip>[\s\S]*?pinPhone[\s\S]*?pinWebsite[\s\S]*?<\/ControlStrip>/, 'phone and website live in the vertical ControlStrip so 320dp postcode row stays uncrowded');
  assert.equal((pinSection.match(/<Txt[^>]*>\{c\.pinUnavailable\}/g) ?? []).length, 1, 'map-failed message is shown once');
  assert.match(top, /\{!mapFailed && <IconButton icon="search"/, 'the top Search hides on map failure, where Search is the panel’s own button');
  assert.match(panel, /mapFailed \? <Button title=\{c\.searchLabel\}/);
  assert.doesNotMatch(pinSection, /keyboardInset|<Field|pinTools/, 'no field, keyboard lift or growing tools box on the pin step');
  assert.match(pinSection, /clamp=\{1\}>\{isolate\(pinNote/, 'the address is one line');
  assert.match(pinSection, /<Skeleton width="62%"[\s\S]*?<Skeleton width="38%"/, 'moving and locating hold both address lines with kit Skeleton shimmer');
  assert.match(pinSection, /accessibilityLabel=\{[\s\S]*?pinCoordinatesSpoken/, 'UX-03: the pin coordinates are still read aloud');
  assert.match(book, /const \[creditsOpen, setCreditsOpen\] = useState\(false\);/, 'booking tracks whether MapLibre credits are expanded');
  assert.match(book, /<SceneMap[\s\S]*?onCredits=\{setCreditsOpen\}/, 'booking forwards the credits state from the map in Arabic and English');
  assert.match(book, /!creditsOpen && <PinLocationNotice message=\{locationError\} top=\{pinTopHeight\}/, 'a location error floats under the top chip, outside the measured top inset, and yields to expanded credits');
  assert.match(book, /!creditsOpen && !locationError && !shortLandscape && pinScale <= 1\.3 && <PinDragCoach/, 'the first-pin coach yields to credits/notices and moves into the action dock outside short landscape or large text');
  assert.match(read('../src/pin-layout.ts'), /const inline = height < 520 && width > height && safeWidth >= 480;/, 'short landscape puts the address and Confirm side by side when 480dp safe width is available');
  assert.match(panel, /pin\.inline && \{ flexDirection: row/);
  assert.doesNotMatch(copy, /pinTypedLabel|pinTypedMove/, 'typed coordinates live in Search (GEO-03), not on the pin');
}
// MAP-2: a finger on the map owns the camera. Padding that arrives mid-gesture waits for moveend, then eases.
{
  const refit = page.slice(page.indexOf('if (refit_ && free()) {'), page.indexOf('draw(refit_ ||'));
  assert.match(refit, /else if \(held\(\)\) padLater = true;\s*else padTo\(freePadding\(\)\);/, 'padding never lands during a press or a gesture');
  assert.match(refit, /\(pinning\(\) && !pinDragged && state\.center\) \|\| update\.center\) \{ padLater = padEasing = false; map\.setPadding\(freePadding\(\)\); pinAt\(freePadding\(\)\);/, 'an untouched pin or a new centre jumps, and the drawn pin snaps with it');
  const block = segment('let gesture = false, padLater = false, padEasing = false;', 'const pinEl =');
  const handlers = {}, calls = [], frames = [], listeners = {};
  let padding = { top: 0, bottom: 300, left: 0, right: 0 }, moving = false, pressed = false;
  const flush = () => frames.splice(0).forEach(fn => fn());
  const ctx = {
    requestAnimationFrame: fn => frames.push(fn), document: { addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } },
    still: () => false, announcedReady: true, free: () => true, pinPad: { top: 0, bottom: 300, left: 0, right: 0 },
    pinAt: (p, ease) => { ctx.pinPad = p; calls.push(['pin', p, !!ease]); }, freePadding: () => ({ top: 60, bottom: 188, left: 0, right: 0 }),
    map: { on: (name, fn) => { (handlers[name] ??= []).push(fn); }, getPadding: () => padding, isMoving: () => moving, dragPan: { isActive: () => pressed },
      setPadding: p => { calls.push(['set', p]); padding = p; }, easeTo: o => { calls.push(['ease', o.padding, o.duration]); } },
  };
  runInNewContext(`${block}; globalThis.flag = () => ({ gesture, padLater, padEasing }); globalThis.later = () => { padLater = true; }; globalThis.startPadEase = () => padTo(freePadding());`, ctx);
  const fire = (name, e) => (handlers[name] ?? []).forEach(fn => fn(e));
  fire('movestart', {}); fire('moveend'); flush();
  assert.equal(calls.length, 0, 'a programmatic move with no pending padding changes nothing');
  fire('movestart', { originalEvent: {} });
  assert.equal(ctx.flag().gesture, true, 'a user movestart opens a gesture');
  fire('moveend'); flush();
  assert.deepEqual(calls.slice(-2), [['ease', { top: 60, bottom: 188, left: 0, right: 0 }, 240], ['pin', { top: 60, bottom: 188, left: 0, right: 0 }, true]],
    'the wanted padding eases in when the finger lifts, and the drawn pin eases with it (not before)');
  assert.equal(ctx.flag().gesture, false);
  calls.length = 0; padding = { top: 60, bottom: 188, left: 0, right: 0 };
  fire('movestart', { originalEvent: {} }); fire('moveend'); flush();
  assert.equal(calls.length, 0, 'padding that already matches is left alone');
  // A finger stops an ease part-way: the drawn pin snaps to where the map's padding stopped, not to the ease's target.
  padding = { top: 60, bottom: 240, left: 0, right: 0 };
  fire('movestart', { originalEvent: {} });
  assert.deepEqual(calls.at(-1), ['pin', { top: 60, bottom: 240, left: 0, right: 0 }, false], 'an interrupted ease stops the pin with the map');
  fire('moveend'); flush();
  assert.deepEqual(calls.slice(-2).map(c => c[0]), ['ease', 'pin'], 'and the lifted finger eases both to the wanted padding');
  calls.length = 0; padding = { top: 60, bottom: 188, left: 0, right: 0 };
  ctx.still = () => true; padding = { top: 0, bottom: 0, left: 0, right: 0 }; ctx.later(); fire('moveend'); flush();
  assert.deepEqual(calls.slice(-2).map(c => c[0]), ['set', 'pin'], 'reduced motion sets padding without an ease');
  assert.equal(calls.at(-1)[2], false, 'and the drawn pin snaps');
  // The pin's CSS position is set only where the padding is applied; insets alone (chrome, recenter) never move it.
  const wind = segment('window.wind = update => {', 'function centerPin(');
  assert.match(wind, /insetCss\(\); if \(!ready\) pinAt\(freePadding\(\)\);/, 'before the map is ready the pin takes the insets directly');
  assert.doesNotMatch(segment('const insetCss = () => {', '};'), /--pin-/, 'insetCss never moves the pin');
  assert.match(page, /html\.pin-snap #pin \{ transition: transform \.16s ease-out; \}/, 'a snapped padding snaps the pin');
  assert.match(segment('const pinAt = (', '};'), /pinPad = p;/, 'pinAt records what the pin shows (the stub above mirrors it)');
  // The map reached the wanted padding but the pin was snapped short of it (a gesture with no camera stop): bring the pin.
  ctx.still = () => false; ctx.pinPad = { top: 60, bottom: 240, left: 0, right: 0 }; padding = { top: 60, bottom: 188, left: 0, right: 0 };
  fire('movestart', {}); ctx.later(); fire('moveend'); flush();
  assert.deepEqual(calls.at(-1), ['pin', { top: 60, bottom: 188, left: 0, right: 0 }, true], 'the pin follows a map that already arrived');
  // MapLibre's order when something stops our padding ease: stop -> moveend (synchronous) -> then the new input or camera move.
  const want = { top: 60, bottom: 188, left: 0, right: 0 };
  // An instant camera call (jumpTo after a tap) stops the ease: a frame later nothing is moving, so the padding is finished.
  calls.length = 0; ctx.still = () => false; padding = { top: 60, bottom: 240, left: 0, right: 0 };
  ctx.startPadEase(); calls.length = 0;
  fire('moveend');
  assert.deepEqual(calls, [['pin', { top: 60, bottom: 240, left: 0, right: 0 }, false]],
    'the stop moves no camera: it only stops the drawn pin where the map stopped (its CSS ease would run on, then jump back)');
  flush();
  assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], 'an interrupted padding ease is finished a frame later');
  // An animated camera move stops it: that move's own moveend re-pads.
  calls.length = 0; padding = { top: 60, bottom: 240, left: 0, right: 0 };
  ctx.startPadEase(); calls.length = 0;
  fire('moveend'); moving = true; flush();
  assert.deepEqual(calls, [['pin', { top: 60, bottom: 240, left: 0, right: 0 }, false]],
    'the stop only stops the drawn pin: no second ease starts inside a running camera move');
  moving = false; fire('moveend'); flush();
  assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], 'the move that interrupted it re-pads when it ends');
  const release = type => (listeners[type] ?? []).forEach(fn => fn({}));
  // A finger lands during the ease. MapLibre's real order: touchstart arms the drag (dragPan active) and stops the ease, which
  // fires moveend; a frame passes; only the first touchmove emits movestart. An ease in that frame would reset the armed drag.
  const stopped = { top: 60, bottom: 240, left: 0, right: 0 };
  calls.length = 0; padding = { ...stopped };
  ctx.startPadEase(); calls.length = 0;
  pressed = true; fire('moveend'); flush();
  assert.deepEqual(calls, [['pin', stopped, false]], 'the drawn pin stops with the map at the touch, and nothing eases before the first move: the landing drag survives');
  fire('movestart', { originalEvent: {} });
  assert.deepEqual(calls, [['pin', stopped, false]], 'the first move finds the pin already stopped: no jump');
  for (let i = 0; i < 5; i++) fire('move');
  assert.equal(calls.filter(c => c[0] === 'ease').length, 0, 'dragging never re-eases the padding');
  pressed = false; release('touchend'); fire('moveend'); flush();
  assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], 'the lift eases padding and pin together');
  assert.equal(calls.filter(c => c[0] === 'ease').length, 1, 'once');
  // A press that rests, or a mouse click, never moves: no moveend follows, so its release settles the padding.
  for (const type of ['touchend', 'mouseup']) {
    calls.length = 0; padding = { ...stopped };
    ctx.startPadEase(); calls.length = 0;
    pressed = true; fire('moveend'); flush();
    assert.deepEqual(calls, [['pin', stopped, false]], `a held press (${type}) keeps the padding, and the pin, where the ease stopped`);
    pressed = false; release(type); flush();
    assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], `its release (${type}) finishes the padding`);
  }
  // The last release's padding ease arrives: a finished ease already matches, so its moveend touches nothing.
  calls.length = 0; padding = { ...want }; fire('moveend'); flush();
  assert.deepEqual(calls, [], 'a padding ease that finishes leaves the pin alone');
  // A camera move carries pending insets (padLater) and a finger lands on it: the stop's moveend eases nothing under the finger.
  calls.length = 0; padding = { ...stopped };
  ctx.later(); pressed = true; fire('moveend');
  assert.deepEqual(calls, [], 'no settle runs inside the stop');
  flush();
  assert.deepEqual(calls, [], 'nor in the frame while the finger rests');
  pressed = false; release('touchend'); flush();
  assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], 'the release finishes the pending insets');
  // A pinch ends with one finger lifted: MapLibre ends the move and no longer drags, but the other finger is still down.
  const touch = (type, n) => (listeners[type] ?? []).forEach(fn => fn({ touches: { length: n } }));
  calls.length = 0; padding = { ...stopped };
  touch('touchstart', 2); pressed = true; fire('movestart', { originalEvent: {} }); calls.length = 0;
  touch('touchend', 1); pressed = false; fire('moveend'); flush();
  assert.deepEqual(calls, [], 'no padding eases under the finger left after a pinch');
  touch('touchend', 0); flush();
  assert.deepEqual(calls.slice(-2), [['ease', want, 240], ['pin', want, true]], 'the last finger up finishes the padding');
  // Nothing settles synchronously in a moveend: a jumpTo's stop must not start a padding ease that carries the old centre back.
  { const end = page.slice(page.indexOf("map.on('moveend', () => {"), page.indexOf('const afterPress ='));
    assert.equal(end.match(/settlePad\(\)/g)?.length, 1, 'moveend settles in one place');
    assert.match(end, /requestAnimationFrame\(\(\) => \{ if \(held\(\)\) padLater = true; else settlePad\(\); \}\);/, 'and only a frame later, after the press check'); }
  // Insets that change under a resting finger wait for it too (window.wind).
  assert.match(segment('window.wind = update => {', 'function centerPin('), /else if \(held\(\)\) padLater = true;/, 'window.wind waits for a held press');
  assert.match(page, /const held = \(\) => gesture \|\| fingers > 0 \|\| map\.isMoving\(\) \|\| map\.dragPan\.isActive\(\);/);
  for (const type of ['touchstart', 'touchend', 'touchcancel']) assert.ok(listeners[type]?.length, `fingers are counted on ${type}`);
  for (const type of ['touchend', 'touchcancel', 'mouseup', 'pointerup', 'pointercancel']) assert.ok(listeners[type]?.length, `release listens to ${type}`);
  assert.match(page, /#pin \{[^}]*transition: transform \.16s ease-out, top \.24s/, 'the drawn pin follows the eased padding');
  assert.match(page, /@media \(prefers-reduced-motion: reduce\) \{ html\.pin-snap #pin, #pin, #pin-base \{ transition: none; \} \}/,
    'reduced motion: the pin jumps, also over the snap rule (html.pin-snap #pin outranks #pin)');
}
console.log('Booking map padding, tap/search alternatives, swap feedback, quote stability and pin-retry recovery passed');
