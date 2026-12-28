// Wave 5 Step 3: MapSheet v2 geometry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeMapSheetLayout,
  restingPeek,
  isSideSheetViewport,
  SHEET_CONTENT_MAX_WIDTH,
  SHEET_GRIP_AREA,
  SHEET_PEEK_MAX,
} from '../src/map-sheet-geometry.ts';
import { sheet } from '../src/theme.ts';

assert.equal(SHEET_GRIP_AREA, sheet.grip.area, 'the geometry reads the grip from src/theme.ts');
assert.equal(sheet.grip.touch, 48, 'the grip button is 48dp tall');
assert.equal(SHEET_GRIP_AREA, sheet.grip.touch, 'the grip owns its full touch area above the header');
// 1. Compact 320x568 phone at 200% text (huge headerHeight = 320): closed sheet must respect peekMax (45%).
const phone320 = computeMapSheetLayout({
  viewportWidth: 320,
  viewportHeight: 568,
  insetTop: 24,
  insetBottom: 16,
  headerHeight: 320,
  footerHeight: 84,
  hasFooter: true,
  expandable: true,
  open: false,
});
assert.equal(phone320.side, false);
assert.equal(phone320.centeredTablet, false);
assert.ok(phone320.peek <= Math.floor(phone320.available * SHEET_PEEK_MAX), 'closed peek never exceeds 45% of available height');
assert.ok(phone320.mapStripRatio >= 0.55, 'map retains >= 55% of available viewport height on 320dp at 200% text');
const phone320TallFooter = computeMapSheetLayout({
  viewportWidth: 320,
  viewportHeight: 568,
  insetTop: 24,
  insetBottom: 16,
  headerHeight: 120,
  footerHeight: 200,
  hasFooter: true,
  expandable: true,
  open: false,
});
assert.ok(phone320TallFooter.peek <= Math.floor(phone320TallFooter.available * SHEET_PEEK_MAX), 'oversized portrait footer still clamps closed peek within 45%');

for (const expandable of [false, true]) {
  const input = { viewportWidth: 320, viewportHeight: 568, insetTop: 24, headerHeight: 320,
    hasFooter: true, footerHeight: 300, expandable, scrollHeader: true };
  const sheet = computeMapSheetLayout(input);
  assert.equal(sheet.headerLimit, expandable ? 48 : 72);
  assert.equal(sheet.peek, Math.floor(sheet.available * SHEET_PEEK_MAX));
  assert.equal(sheet.footerMax + sheet.grip + sheet.headerLimit, sheet.peek);
  if (!expandable) assert.equal(computeMapSheetLayout({ ...input, scrollHeader: false }).headerLimit, 72,
    'PlaceSheet also reserves its name when the caller relies on the measured ScrollView');
  const keyboard = computeMapSheetLayout({ ...input, roomHeight: 268, open: true, expandable: true });
  assert.equal(keyboard.footerMax, 72, '48dp action with two 12dp padding edges');
  for (const [viewportHeight, roomHeight] of [[640, 360], [568, 308]]) {
    const typing = computeMapSheetLayout({ ...input, viewportHeight, roomHeight });
    assert.equal(typing.footerMax, 72, 'a closed sheet keeps its code field above the keyboard');
    assert.equal(typing.grip + typing.headerLimit + typing.footerMax, Math.floor(typing.available * SHEET_PEEK_MAX), 'the header takes what is left');
  }
  const tiny = computeMapSheetLayout({ ...input, roomHeight: 110, open: true, expandable: true });
  assert.equal(tiny.footerMax, tiny.available - tiny.grip);
}

// 2. Standard 390x844 phone.
const phone390 = computeMapSheetLayout({
  viewportWidth: 390,
  viewportHeight: 844,
  insetTop: 44,
  insetBottom: 34,
  headerHeight: 120,
  footerHeight: 96,
  hasFooter: true,
});
assert.equal(phone390.sheetWidth, 390);
assert.ok(phone390.travel > 0);

// 3. Tab S4 portrait tablet (711x1138 — SYSTEM.md §12 V7): centered 640dp sheet.
const tab711 = computeMapSheetLayout({
  viewportWidth: 711,
  viewportHeight: 1138,
  insetTop: 24,
  insetBottom: 24,
  headerHeight: 140,
  footerHeight: 96,
  hasFooter: true,
});
assert.equal(tab711.side, false);
assert.equal(tab711.centeredTablet, true);
assert.equal(tab711.sheetWidth, SHEET_CONTENT_MAX_WIDTH);
assert.equal(tab711.sheetRectClosed.left, Math.floor((711 - 640) / 2));

// 4. Landscape side-sheet (844x390 and narrow 640x360) in RTL and LTR: fixed 340dp width & matching edge placement.
assert.equal(isSideSheetViewport(844, 390), true);
const landLtr = computeMapSheetLayout({
  viewportWidth: 640,
  viewportHeight: 360,
  insetTop: 0,
  insetBottom: 16,
  headerHeight: 100,
  footerHeight: 72,
  hasFooter: true,
  rtl: false,
});
assert.equal(landLtr.side, true);
assert.equal(landLtr.sheetWidth, 340, 'matches src/map-sheet.tsx fixed 340dp side sheet even on narrow landscape');
assert.equal(landLtr.sheetRectClosed.left, 300);

const landRtl = computeMapSheetLayout({
  viewportWidth: 844,
  viewportHeight: 390,
  insetTop: 0,
  insetBottom: 16,
  headerHeight: 100,
  footerHeight: 72,
  hasFooter: true,
  rtl: true,
});
assert.equal(landRtl.sheetRectClosed.left, 0);
assert.equal(landRtl.sheetRectClosed.right, 340);

// 5. Web keyboard shrink: 800x600 window (side=false) with 500px visual viewport must NOT flip into side-sheet detents.
const webKeyboardPortrait = computeMapSheetLayout({
  viewportWidth: 800,
  viewportHeight: 500,
  roomHeight: 500,
  headerHeight: 110,
  footerHeight: 80,
  hasFooter: true,
  isWeb: true,
  scrollHeader: false,
  side: isSideSheetViewport(800, 600),
  rtl: false,
});
assert.equal(webKeyboardPortrait.side, false, 'explicit window-dimension side=false overrides shrunk visual viewport');
assert.equal(webKeyboardPortrait.centeredTablet, true);
assert.equal(webKeyboardPortrait.expanded, Math.round(500 * 0.92));

// 6. An open sheet's header takes up to half of the free room before it scrolls (OPPO, captain's active job: a 175 px header was cut at 144).
const openJob = { viewportWidth: 360, viewportHeight: 756, roomHeight: 756, insetTop: 40, topClearance: 113, headerHeight: 175, footerHeight: 178, hasFooter: true, open: true };
const roomy = computeMapSheetLayout(openJob);
assert.ok(roomy.headerLimit >= 175, `the header fits (${roomy.headerLimit})`);
assert.ok(roomy.expanded - SHEET_GRIP_AREA - 178 - roomy.headerLimit >= roomy.headerLimit - 1, 'and the body keeps at least as much');
// With the keyboard up there is no room to spare: the earlier cap stands.
assert.equal(computeMapSheetLayout({ ...openJob, roomHeight: 460 }).headerLimit, Math.min(144, Math.floor(420 * 0.32) - SHEET_GRIP_AREA));
// The map keeps the resting peek while that taller header is open (MAP.md rule 1).
const liveOpen = computeMapSheetLayout({ ...openJob, scrollHeader: false }), closedJob = computeMapSheetLayout({ ...openJob, open: false });
assert.ok(liveOpen.peek > closedJob.peek, 'the open header is taller than at rest');
assert.equal(restingPeek(liveOpen, true), closedJob.peek);
assert.equal(restingPeek(liveOpen, false), liveOpen.peek, 'a header that never scrolls rests at its full height');
assert.match(readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8'), /value = side \? 0 : rest;/);

console.log('Wave 5 Step 3: MapSheet v2 geometry passed');
