import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sizes } from '../src/theme.ts';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('../public/map.html'), book = read('../src/app/book.tsx'), copy = read('../src/copy.ts');
const segment = (from, to) => {
  const start = page.indexOf(from), end = page.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} must be present`);
  return page.slice(start, end);
};
const state = { labels: { pickup: 'Pickup' }, eta: null, insets: { top: 60, bottom: 100, left: 340, right: 0 } };
const styles = new Map();
const style = { setProperty: (key, value) => styles.set(key, value) };
const mapEl = { clientWidth: 844, style, classList: { toggle() {} } };
const context = { state, padding: 40, mapEl, document: { documentElement: { style } } };
runInNewContext(`${segment('const hasStopLabel =', 'insetCss();')} globalThis.fit = fitPadding; globalThis.free = freePadding; globalThis.insetCss = insetCss;`, context);
assert.equal(context.fit().left, 430, 'Arabic landscape framing reserves the left sheet');
assert.equal(context.fit().right, 90);
assert.equal(context.fit().top, 144, 'the chip can clear the top edge without covering the stop');
assert.equal(context.free().left, 340, 'pin camera and the visible pin reserve the same side');
context.insetCss();
assert.equal(styles.get('--inset-left'), '340px');
mapEl.clientWidth = 516;
context.insetCss();
assert.equal(styles.get('--stop-chip-width'), '128px');
assert.equal(516 - context.fit().left - context.fit().right, 40);
mapEl.clientWidth = 844;
runInNewContext(`${segment('const followOffset =', 'let drawnLines')} globalThis.follow = followOffset;`, context);
assert.equal(context.follow()[0], 170, 'follow camera shifts away from a left sheet');
state.insets = { top: 0, bottom: 0, left: 0, right: 340 };
assert.equal(context.fit().right, 430);
assert.equal(context.free().right, 340);
assert.equal(context.follow()[0], -170);
state.labels = null;
assert.equal(context.fit().left, 40, 'unlabelled maps only reserve their base padding');
state.eta = '10 min';
assert.equal(context.fit().left, 90, 'an ETA without stop names still needs room');
for (const selector of ['#pin {', '#pin-base {']) {
  const css = segment(selector, '\n');
  assert.ok(css.includes('var(--pin-left) - var(--pin-right)'), 'the pin uses both horizontal sides of the applied padding');
}
assert.ok(page.includes("recenter.style.left = 'calc(var(--inset-left) + 10px)'"));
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
assert.match(book, /if \(step === 'pin'\) \{ setPinCenter\(result\.point\); setPinPoint\(result\.point\); setPinLabel\(null\); setPinMoving\(false\); \}/,
  'locating on the pin step updates pinPoint and clears the previous place label immediately');
assert.match(book, /side && \(rtl \? \{ left: SIDE_SHEET \} : \{ right: SIDE_SHEET \}\)/);
assert.match(book, /side && \(rtl \? \{ left: SIDE_SHEET, right: 0 \} : \{ right: SIDE_SHEET \}\)/);
assert.match(book, /<Button title=\{c.searchLabel\}[^\n]*setField\(pinFor\)[^\n]*setStep\('search'\)/, 'search stays reachable from pin placement, including a failed map');
assert.match(book, /setSwapNotice\(fill\(c.swapDone/);
assert.match(book, /<View accessibilityLiveRegion="polite"[^\n]*<Txt[^\n]*swapNotice/, 'swap feedback uses a native live-region host, not an unsupported Txt prop');
assert.match(book, /\(showFare \|\| pending \|\| quoteStatus\) && <View style=\{\[styles.quoteWindow/, 'loading, failure and a settled quote share the same region');
assert.match(book, /quoteWindow: \{ minHeight: (?:4[89]|[5-9]\d|sizes\.control)/, 'the quote region keeps space as its state changes');
assert.ok(sizes.control >= 48, 'sizes.control (the quote region floor) is still at least 48');
assert.match(book, /const showCash = !!pending \|\| \(\(showFare \|\| quoting \|\| quoteFailed\) && !keyboardInset\)/, 'payment terms stay in the peek when the quote arrives before form completion');
assert.match(book, /const hasQuote = !pending && ready && available && routeChosen && !scopeIncomplete && !parcelNeedsPin && !routeClosedNow && !quoting && !quoteFailed && !!smart/, 'a loading, failed, unpinned or closed-route quote cannot supply the fare');
assert.match(book, /\{quoteStatus \? <View accessibilityLiveRegion="polite"><Reason>\{quoteStatus\}<\/Reason><\/View> : <>[\s\S]*?<Txt variant="display" header>\{money\(pay\)\}/, 'the loading or failure reason replaces the price');
assert.match(book, /const bookingSummary = [\s\S]*?money\(pay\)[\s\S]*?bookingCashTerms[\s\S]*?noChangeBook[\s\S]*?RouteLine[\s\S]*?holdReason[\s\S]*?header=\{sheetOpen \? null : bookingSummary\}\s*footer=\{<View testID="booking-action"[\s\S]*?title=\{requestTitle\}[\s\S]*?\{sheetOpen && bookingSummary\}/,
  'fare, cash terms, route and blocking reason scroll above a separate, pinned Request action');
const ar = copy.slice(copy.indexOf('const ar = {'), copy.indexOf('const en: Copy = {'));
assert.match(ar, /swapDone: '[^']*[\u0600-\u06ff]/);
for (const file of ['../src/app/(customer)/index.tsx', '../src/app/order/[id].tsx', '../src/driver-map.tsx']) {
  assert.match(read(file), /side && \(rtl \? \{ left: SIDE_SHEET \} : \{ right: SIDE_SHEET \}\)/, `${file} reserves the sheet's actual side`);
}
for (const file of ['../src/app/(customer)/index.tsx', '../src/app/order/[id].tsx', '../src/app/driver/index.tsx']) {
  assert.match(read(file), /side && \(rtl \? \{ left: SIDE_SHEET, right: 0 \} : \{ right: SIDE_SHEET \}\)/, `${file} keeps top controls outside the sheet`);
}
assert.match(read('../src/app/(customer)/index.tsx'), /rtl \? \{ left: 12 \+ \(side \? SIDE_SHEET : 0\) \}/, 'the Arabic Home locate control clears its left sheet');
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
  const pinCtx = { state: { pinKind: 'pickup' }, pinEl, night: false, M: { ring: '#12342A' }, C: { clay: '#CB6845' } };
  runInNewContext(`${drawPinFn} globalThis.drawPin = drawPin;`, pinCtx);
  pinCtx.drawPin();
  assert.equal(pinEl.dataset.pinKind, 'pickup');
  assert.ok(pinEl.innerHTML.includes('#12342A') && !pinEl.innerHTML.includes('#CB6845'), 'pickup pin uses Wind ink ring, not clay teardrop');
  pinCtx.state.pinKind = 'dropoff';
  pinCtx.drawPin();
  assert.equal(pinEl.dataset.pinKind, 'dropoff');
  assert.ok(pinEl.innerHTML.includes('#CB6845'), 'destination pin uses Wind clay teardrop');
}
assert.ok(page.includes("map.on('zoomend',") && page.includes("type: 'zoom'"), 'pin map syncs zoom changes back to React');
const bridge = read('../src/map-bridge.ts');
assert.ok(bridge.includes("m.type === 'zoom'") && bridge.includes('reportedZoom'), 'map-bridge tracks reported zoom without echo loops');
assert.match(book, /pinKind=\{pinFor\}/, 'booking map distinguishes pickup vs dropoff pin');
assert.match(book, /const railTop = pinTopHeight \+ \(shortLandscape \|\| rtl \? 8 : 60\);[\s\S]*?styles\.pinDock, \{ top: railTop \}[\s\S]*?flex: 1, marginBottom: space\[1\][\s\S]*?styles\.locate[\s\S]*?maxHeight: '100%'/, 'map controls scroll clear of MapLibre attribution and the action dock in short landscape');
assert.match(book, /pointerEvents=\{pinMoving \? 'none' : 'box-none'\}[\s\S]*?style=\{\[styles\.locate/, 'floating map control container never intercepts map drags and hides while moving');
assert.match(book, /<IconButton compact icon="remove" label=\{c\.pinZoomOut\}/, 'map controls use compact visual discs inside 48dp hit targets');
assert.doesNotMatch(book, /styles\.pinPanel\b|styles\.pinFooter\b|PIN_SIDE_SHEET/, 'no opaque bottom or side slide covers the map while choosing a pin');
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
  assert.match(pinSheet, /onFail=\{\(\) => \{ setReady\(false\); setFailed\(true\); setCreditsOpen\(false\); \}\}/,
    'pin-sheet map failure also clears stale open credits before the map controls unmount');
}

// MAP-3 (Uber-style full-screen map pin): no bottom sheet/slide covers the map. Only a single floating Confirm pill sits
// at the bottom (and recedes while dragging) with one fixed unmeasured bottom clearance, while the resolved address and
// Search live in a compact floating top pill with fixed-height skeleton slots so nothing shifts under the finger.
{
  assert.doesNotMatch(book, /setPinPanel|onLayout=\{e => setPinPanel|setPinFloat|onLayout=\{e => setPinFloat/, 'the bottom clearance is never measured');
  assert.match(book, /const pinFloat = Math\.round\(PIN_FLOAT \+ PIN_FLOAT_GROWTH \* \(pinScale - 1\)\) \+ safe\.bottom;/, 'one fixed bottom clearance from text scale and safe area');
  assert.match(book, /const pinClear = pinFloat \+ \(service === 'parcel' && !shortLandscape \? PIN_ASK : 0\);/, 'a parcel adds one fixed row for its Ask Wind pill, never a measured one');
  assert.match(book, /\? \{ top: pinTopHeight, bottom: pinClear, left: safe\.left, right: safe\.right \}/, 'the pin step map inset uses the fixed floating clearance plus horizontal safe areas');
  const pinSection = book.slice(book.indexOf("{step === 'pin' && <>"), book.indexOf("{step === 'trip' && <MapSheet"));
  const topPill = pinSection.slice(pinSection.indexOf('styles.pinTopCard'), pinSection.indexOf('</SafeAreaView>', pinSection.indexOf('styles.pinTopCard')));
  const locateStack = pinSection.slice(pinSection.indexOf('styles.locate'), pinSection.indexOf('{!!locationError'));
  assert.match(pinSection, /styles\.pinTopCard/, 'resolved address and search float in a compact top pill');
  assert.match(topPill, /height: Math\.round\(PIN_ADDRESS \* pinScale\)/, 'top address scroll slot keeps one fixed height across all states');
  assert.doesNotMatch(topPill, /pinPhone|pinWebsite/, 'phone and website buttons stay out of the top pill so the address keeps full width at 320dp');
  assert.match(locateStack, /pinPhone[\s\S]*?pinWebsite/, 'phone and website buttons sit in the floating end-corner control stack');
  assert.equal((pinSection.match(/c\.pinUnavailable/g) ?? []).length, 1, 'map-failed message is shown once, not duplicated in top and bottom');
  assert.match(topPill, /\{!mapFailed && <IconButton compact icon="search"/, 'top Search icon hides on map failure so Search appears once');
  assert.match(pinSection, /styles\.pinDock,[\s\S]*?pinMoving && styles\.pinHidden[\s\S]*?styles\.locate[\s\S]*?styles\.pinAction, \{ minHeight: pinFloat \}/, 'bottom Confirm pill floats directly over the map and recedes while dragging');
  assert.doesNotMatch(pinSection, /keyboardInset|<Field|pinTools|borderTopLeftRadius/, 'no opaque bottom sheet, field, keyboard lift or growing tools box on the pin step');
  assert.match(pinSection, /numberOfLines=\{1\}>\{isolate\(pinNote/, 'the address is one line');
  assert.match(pinSection, /<Skeleton width="62%"[\s\S]*?<Skeleton width="38%"/, 'moving and locating hold both address lines with kit Skeleton shimmer');
  assert.match(pinSection, /accessibilityLabel=\{[\s\S]*?pinCoordinatesSpoken/, 'UX-03: the pin coordinates are still read aloud');
  assert.match(book, /const \[creditsOpen, setCreditsOpen\] = useState\(false\);/, 'booking tracks whether MapLibre credits are expanded');
  assert.match(book, /<SceneMap[\s\S]*?onCredits=\{setCreditsOpen\}/, 'booking forwards the credits state from the map in Arabic and English');
  assert.match(book, /!creditsOpen && <PinLocationNotice message=\{locationError\} top=\{pinTopHeight\}/, 'a location error floats under the top chip, outside the measured top inset, and yields to expanded credits');
  assert.match(book, /!creditsOpen && !locationError && !side && !shortPin && pinScale <= 1\.3 && <PinDragCoach/, 'the first-pin coach yields to credits/notices and moves into the action dock outside short landscape or large text');
  assert.match(book, /const inlineActions = shortLandscape && viewportWidth - safe\.left - safe\.right >= 480;/, 'short landscape puts Confirm and Ask Wind side by side so large text cannot cover the pin');
  assert.match(book, /styles\.pinActionInner, inlineActions && \{ maxWidth: 640 \}/, 'the inline action row widens only in short landscape');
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
