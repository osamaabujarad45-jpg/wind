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
assert.match(home, /\{ bottom: \(side \? 0 : peek\) \+ \(rtl \? 12 : 44\) \}/,
  'Home locate button lifts above OSM (i) attribution in LTR portrait and landscape');
assert.match(home, /search: \{[^}]*paddingVertical: 10/,
  'Home "Where to?" pill gives Arabic descenders/hamzas vertical breathing room');
assert.match(home, /\{primaryInSheet && primary && <ActiveRow order=\{primary\} compact[\s\S]*?moreCount=\{otherActive\.length\} moreLabel=\{moreLabel\}/,
  'Compact Home keeps the live primary order visible in one row with a trailing more-orders disclosure chip');
assert.match(home, /moreBadge: \{ minWidth: 44, minHeight: 44,[^}]*borderRadius: 12/,
  'Compact Home more-orders chip meets 44x44 touch target with Wind 12px radius');

// 2. Shared OrderRow & EtaLine: route-vs-price gap and optional hero display ETA for live tracking.
assert.match(parts, /<Row gap=\{8\} style=\{\{ justifyContent: 'space-between' \}\}>/,
  'OrderRow keeps an explicit gap between route text and fare');
assert.match(parts, /export function EtaLine\([^)]*hero = false/,
  'EtaLine supports hero display mode for live tracking');
assert.match(parts, /testID="eta-line"/,
  'EtaLine exposes a deterministic test hook');
assert.match(parts, /etaHero: \{ fontSize: 24, lineHeight: 42/,
  'EtaLine hero uses 24px tabular-nums display typography');

// 3. Live Order Tracking (Claude Wind Design System):
//    - Floating map-first top bar (pointerEvents="box-none" row + compact pill, no full-width opaque strip)
//    - Filled semantic Badge + 4-step journey progress rail directly in collapsed live sheet header
//    - Hero EtaLine when etaLeads
//    - Bordered .w-plate kerb plate pill + 1-tap Chat action beside Call on live Person card
assert.match(order, /<View pointerEvents="box-none" style=\{\[styles\.topRow, \{ flexDirection: row \}\]\}>/,
  'Live order top bar floats over the map with box-none pass-through');
assert.match(order, /<Badge label=\{statusText\(c, order, mine, now\)\} status=\{order\.status\} \/>/,
  'Live order sheet header uses Wind semantic filled Badge');
assert.match(order, /<View style=\{styles\.liveHead\}>[\s\S]*?accessibilityRole="progressbar"/,
  'Live order sheet header shows the journey progress rail without expanding Details');
assert.match(order, /<EtaLine eta=\{eta\} km=\{km\} now=\{now\} slow=\{alerts\.length > 0\} toPickup=\{toPickup\} hero \/>/,
  'Live order sheet uses hero EtaLine typography');
assert.match(order, /plate: \{[^}]*borderWidth: 1\.5[^}]*borderColor: palette\.ink/,
  'Vehicle plate renders as a bordered Wind .w-plate kerb pill');
assert.match(order, /icon="chatbubble-ellipses-outline" label=\{c\.messages\}/,
  'Live driver/customer card exposes 1-tap Chat beside Call');

// 4. DOT-R5 MapSheet framing policy: hold collapsed peek while portrait sheet is expanded.
assert.match(sheet, /const reported = useRef<\{ side: boolean; settled: boolean \} \| null>\(null\);/,
  'MapSheet tracks the layout of its last peek report and whether its sizes were measured there');
assert.match(sheet, /if \(side \|\| !open \|\| last\?\.side !== side \|\| !last\.settled\)/,
  'MapSheet holds collapsed peek while portrait sheet is open, and reports after a rotation until fresh sizes arrive');

console.log('Slice 2 Home + LiveTracking + DOT-R5 regressions passed');
