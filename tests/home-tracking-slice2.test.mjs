// Slice 2 regressions: Customer Home map-first layout + Claude Wind LiveTracking + DOT-R5 MapSheet framing policy.
// Every assertion below fails on origin/master 0b8006ee and passes on the Slice 2 candidate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const home = read('../src/app/(customer)/index.tsx');
const order = read('../src/app/order/[id].tsx');
const parts = read('../src/parts.tsx');
const sheet = read('../src/map-sheet.tsx');

// 1. Customer Home: LTR locate clears MapLibre (i) attribution, and collapsed peek suppresses extra saved place when an active order leads.
assert.match(home, /const peekPlaces = primary \|\| fontScale > wrapAbove \|\| height < 740 \? 0 : 1;/,
  'Home hides the extra quick place from collapsed peek when an active order leads');
assert.match(read('../public/map.html'), /\.maplibregl-ctrl-attrib-button \{ width: 44px; height: 44px;/,
  'Map credits keep a full 44px touch target');
assert.match(home, /<MapControls bottom=\{side \? 0 : peek\} sideInset=\{side \? SIDE_SHEET : 0\}>/, 'Home locate stands on the sheet, through the shared control strip');
assert.match(read('../src/wind-kit.tsx'), /rtl \? \{ left: space\[3\] \+ sideInset \} : \{ right: space\[3\] \+ sideInset \}/, 'the strip keeps to one side of the map');
assert.match(read('../public/map.html'), /#map\.rail-right \.maplibregl-ctrl-bottom-right \{ left: var\(--inset-left\); right: auto;/, 'and the credits to the other, so they never meet');
// The pill is the kit's SearchPill (design system 3); the breathing room lives in its style.
assert.match(home, /<SearchPill label=\{destination\}/, 'Home asks its question with the kit SearchPill');
assert.match(read('../src/wind-kit.tsx'), /search: \{[^}]*paddingVertical: 6 \}/,
  'Home "Where to?" pill gives Arabic descenders/hamzas vertical breathing room');
assert.match(home, /const strips = active\.slice\(0, stripCount\);/,
  'Home leads the peek with up to two live strips, most urgent first (P-HomeActive)');
assert.match(home, /\.sort\(\(a, b\) => urgency\(b\) - urgency\(a\) \|\| liveRide\(b\) - liveRide\(a\)\)/,
  'attention before live before waiting; among equals a live ride leads');
assert.match(home, /\{more > 0 && <Press accessibilityRole="link" accessibilityLabel=\{moreLabel\} onPress=\{\(\) => router\.push\('\/orders'\)\}/,
  'Home sends the remaining live orders to Orders with a labelled link');
assert.match(home, /const MORE_LINK = 44;[\s\S]*more: \{ minHeight: MORE_LINK,/,
  'Home more-orders link meets the 44pt touch target');

// 2. Shared OrderRow & EtaLine: route-vs-price gap and optional hero display ETA for live tracking.
assert.match(parts, /<Row gap=\{8\} style=\{\{ justifyContent: 'space-between' \}\}>/,
  'OrderRow keeps an explicit gap between route text and fare');
assert.match(parts, /export function EtaLine\([^)]*hero = false/,
  'EtaLine supports hero display mode for live tracking');
assert.match(parts, /testID="eta-line"/,
  'EtaLine exposes a deterministic test hook');
assert.match(parts, /<Txt variant=\{hero \? 'h1' : 'h2'\} style=\{\[hero && styles\.etaHero[\s\S]*etaHero: \{ fontVariant: \['tabular-nums'\]/,
  'EtaLine hero takes the h1 role with even figures');

// 3. Live Order Tracking (Claude Wind Design System):
//    - Floating map-first top bar (pointerEvents="box-none" row + compact pill, no full-width opaque strip)
//    - Filled semantic Badge + 4-step journey progress rail directly in collapsed live sheet header
//    - Hero EtaLine when etaLeads
//    - Bordered .w-plate kerb plate pill + 1-tap Chat action beside Call on live Person card
assert.match(order, /<SafeAreaView edges=\{\['top'\]\} pointerEvents="box-none" style=\{\[styles\.topBar,[\s\S]*?<ControlStrip across>/,
  'Live order top bar floats over the map with box-none pass-through');
assert.match(order, /<Badge label=\{statusText\(c, order, mine, now\)\} status=\{order\.status\} \/>/,
  'Live order sheet header uses Wind semantic filled Badge');
assert.match(order, /<SignPanel style=\{styles\.liveHead\}>[\s\S]*?<JourneyRail step=\{railStep\} label=\{c\.tripProgress\}/,
  'Live order sheet header shows the kit JourneyRail without expanding Details');
assert.match(read('../src/wind-kit.tsx'), /export function JourneyRail[\s\S]*?accessibilityRole="progressbar"/,
  'JourneyRail exposes progressbar accessibility semantics');
assert.match(order, /<EtaLine eta=\{eta\} km=\{km\} now=\{now\} slow=\{alerts\.length > 0\} toPickup=\{toPickup\} hero sign \/>/,
  'Live order sheet uses hero EtaLine typography');
const kitSrc = read('../src/wind-kit.tsx');
assert.match(order, /<PersonRow[\s\S]*?plate=\{plate\}[\s\S]*?messageLabel=\{c\.messages\}/,
  'Live driver/customer card delegates to kit PersonRow with plate and 1-tap Chat');
assert.match(kitSrc, /plate: \{[^}]*borderWidth: 1\.5[^}]*borderColor: palette\.ink/,
  'Vehicle plate renders as a bordered Wind .w-plate kerb pill in PersonRow');
assert.match(kitSrc, /export function PersonRow[\s\S]*?name="chatbubble-ellipses-outline"[\s\S]*?name="call-outline"/,
  'PersonRow exposes 1-tap Chat beside Call');

// 4. DOT-R5 MapSheet framing policy: hold collapsed peek while portrait sheet is expanded.
assert.match(sheet, /const reported = useRef<\{ side: boolean; peek: number \} \| null>\(null\);/,
  'MapSheet tracks the layout and value of its last peek report');
assert.match(sheet, /if \(side \|\| !open \|\| last\?\.side !== side \|\| value > last\.peek\)/,
  'MapSheet holds a smaller peek while a portrait sheet is open, and reports a rotation or a larger footprint');

// 5. Book's service choice is a named radio group of pictures, locked while a request is on its way.
const book = read('../src/app/book.tsx');
assert.match(book, /<PictureChoices label=\{c\.personalServices\} value=\{service\} disabled=\{serviceControlsLocked\}/,
  'Book groups its service options as a named radio group');
assert.match(read('../src/booking-views.tsx'), /<View accessibilityRole="radiogroup" accessibilityLabel=\{aloud\(label\)\}[\s\S]*?disabled=\{disabled\} accessibilityRole="radio" accessibilityState=\{\{ checked: on \}\}/,
  'each picture is a radio that says when it is chosen and locks with the group');
assert.doesNotMatch(book, /serviceOn/, 'the local service row style is gone');

// 6. R3.1: Home active-order live car on shared SceneMap in browse mode without camera hijack.
assert.match(home, /const primaryDriver = strips\[0\] && !strips\[0\]\.driverTrackingEnded && strips\[0\]\.driverLocation \? strips\[0\]\.driverLocation : null;/,
  'Home derives primaryDriver from strips[0] only while tracking is active and a fix exists');
assert.match(home, /<SceneMap[^>]*mode="browse"[^>]*driver=\{primaryDriver\}/,
  'Home passes driver={primaryDriver} to shared SceneMap in browse mode');
const mapHtml = read('../public/map.html');
assert.match(mapHtml, /function drawDriver\(\) \{\s*const driver = state\.mode !== 'pin' \? state\.driver : null;/,
  'map.html draws state.driver in browse and route modes while hiding it in pin mode');
assert.match(mapHtml, /if \(!moved && !free\(\)\) \{/,
  'map.html restricts driver camera follow/auto-fit to route mode so browse mode never hijacks Home camera');

{ // Execute the real drawDriver() from public/map.html in browse, pin, and route modes.
  const { runInNewContext } = await import('node:vm');
  const drawDriverSrc = mapHtml.slice(mapHtml.indexOf('function drawDriver()'), mapHtml.indexOf('</script>'));
  const cameraCalls = [], markers = [], haloSets = [];
  const makeCtx = () => {
    const ctx = {
      state: { mode: 'browse', driver: { latitude: 31.91, longitude: 35.21, heading: 90, accuracy: 12 }, insets: { top: 0, bottom: 0 }, follow: false, focus: null },
      free: () => ctx.state.mode !== 'route',
      validLine: () => null, validPoint: p => !!p, onRoad: p => p,
      labelTop: () => 0, mapEl: { clientWidth: 390, clientHeight: 844 },
      empty: { type: 'FeatureCollection', features: [] },
      FOLLOW_ZOOM: 15, followOffset: () => [0, 0], fitBounds: pts => pts, fitPadding: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      overviewFrame: prev => prev, bearing: () => 0, farJump: () => false, halo: () => 10, still: () => true,
      glideMs: () => 0, ease: (_a, b) => b, turn: (_a, b) => b,
      driverIcon: () => ({}), dressDriver() {}, faceDriver() {},
      ml: { Marker: class { constructor() { markers.push(this); } setLngLat() { return this; } addTo() { return this; } getElement() { return {}; } remove() { this.removed = true; } } },
      map: {
        getSource: () => ({ setData: data => haloSets.push(data) }),
        setPaintProperty() {}, cameraForBounds: () => true,
        fitBounds: (...a) => cameraCalls.push(['fitBounds', ...a]),
        easeTo: (...a) => cameraCalls.push(['easeTo', ...a]),
      },
      performance: { now: () => 1000 },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
    };
    return ctx;
  };
  const ctx = makeCtx();
  runInNewContext(`let drawnDriver = '', marker, shown, at, turned, frame, arrow, previousOverview = null, moved = false, lineAt = 0, haloAt = 0; ${drawDriverSrc} globalThis.runDrawDriver = drawDriver; globalThis.getMarker = () => marker;`, ctx);
  ctx.runDrawDriver();
  assert.equal(markers.length, 1, 'browse mode places the live driver marker');
  assert.equal(cameraCalls.length, 0, 'browse mode never moves the Home camera');
  ctx.state.mode = 'pin';
  ctx.runDrawDriver();
  assert.equal(markers[0].removed, true, 'pin mode removes the driver marker');
  assert.equal(ctx.getMarker(), undefined);
  ctx.state.mode = 'route';
  ctx.runDrawDriver();
  assert.equal(markers.length, 2, 'route mode places the driver marker');
  assert.equal(cameraCalls[0][0], 'easeTo', 'route mode follows the driver when !moved');
}

// Physical C60 walk (12 Dec): the courier's own order screen told them to follow the courier on the map.
assert.match(order, /live && order\.sharedRun && !mine && location && !location\.stale && <FactRow/,
  'the shared-run note (no ETA, follow the courier) shows only to the people following the courier');

console.log('Slice 2 Home + LiveTracking + DOT-R5 regressions passed');
