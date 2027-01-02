// Wave 5 Step 3: MapSheet v2 geometry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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

// 28 Dec: a decision is never cut by the closed sheet. On a 360x740 phone the closed summary has 212 px for a 355 px offer, and
// opening used to cap it at 32% of the screen: Accept sat under Cancel, and a parcel sender's code and Call were below an inner scroll.
const { offerFitsPeek, openForDecision } = await import('../src/map-sheet-geometry.ts');
for (const [height, scale, fits] of [[568, 1, false], [740, 1, false], [844, 1, false], [915, 1, false], [1138, 1, true], [1138, 1.6, false]])
  assert.equal(offerFitsPeek(height, scale), fits, `an offer's Accept at ${height} dp and ${scale}x text`);
const ts = createRequire(import.meta.url)('typescript');
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const initializer = (source, name, fileName) => {
  const ast = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found;
  const visit = node => { if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) found ??= node.initializer.getText(ast); ts.forEachChild(node, visit); };
  visit(ast);
  assert.ok(found, `${name} is computed in ${fileName}`);
  return ts.transpileModule(`(${found})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.replace(/^"use strict";/, '').trim().replace(/;$/, '');
};
const orderSource = read('../src/app/order/[id].tsx'), sheetSource = read('../src/map-sheet.tsx');
const run = (code, scope) => new Function(...Object.keys(scope), `return ${code};`)(...Object.values(scope));
const decide = scope => run(initializer(orderSource, 'customerDecision', 'order.tsx'), { offersAtPeek: false, reassignedHigherOffer: null, showParcelPickupCard: false, viewportHeight: 740, textScale: 1, offerFitsPeek, isAdmin: false, order: { status: 'searching' }, ...scope });
const higherOffer = order => run(initializer(orderSource, 'reassignedHigherOffer', 'order.tsx'), {
  isCustomer: true, order, sortOffersByCash: offers => [...offers].sort((a, b) => a.price - b.price),
});
const shown = (sheetOpen, customerDecision) => run(initializer(orderSource, 'sheetShown', 'order.tsx'), { sheetOpen, customerDecision, order: { status: 'searching' },
  isDriver: false, shortUpright: false, mine: false, proposal: null, atPickup: false, doorStep: false, digitalDoor: false, showRideTripCode: false, driving: false, atDoor: false });
assert.equal(shown(null, decide({ offersAtPeek: true })), true, 'an offer that would be cut opens the sheet');
assert.equal(shown(null, decide({ offersAtPeek: true, viewportHeight: 1138 })), false, 'an offer that fits stays at peek over the map (O-Offers)');
assert.equal(shown(null, decide({ offersAtPeek: true, viewportHeight: 1138, reassignedHigherOffer: higherOffer({ status: 'searching', reassignedFrom: { driverName: 'Ahmad', agreedPrice: 20 }, offers: [{ driverId: 1, price: 24 }] }) })), true, 'a reassigned higher-offer card opens the sheet even on tall windows');
assert.equal(shown(null, decide({ offersAtPeek: true, viewportHeight: 1138, reassignedHigherOffer: higherOffer({ status: 'searching', reassignedFrom: { driverName: 'Ahmad', agreedPrice: 20 }, offers: [{ driverId: 1, price: 20 }, { driverId: 2, price: 18 }] }) })), false, 'a reassigned order whose offers are at or below the agreed price stays at peek on tall windows');
assert.equal(shown(null, decide({ showParcelPickupCard: true })), true, 'the sender sees the code and the captain at the door');
assert.equal(shown(null, decide({})), false, 'nothing to decide: the map keeps its room');
// Support opened a held order on a map with the sheet closed, and the decision it waits for was at the foot of the page.
for (const status of ['on_hold', 'returning']) {
  const decision = decide({ isAdmin: true, order: { status } });
  assert.equal(shown(null, decision), true, `support sees the decision a ${status} order waits for`);
  assert.equal(openForDecision(null, decision, false, true), null, 'wait for the active panel to close');
  assert.deepEqual(openForDecision(null, decision, false, false), { open: true });
  assert.equal(openForDecision(decision, decision, false, false), null, 'respect a manual close');
  assert.equal(shown(null, decide({ order: { status } })), false, 'only support decides');
}
const supportDecision = status => decide({ isAdmin: true, order: { status } });
assert.deepEqual(openForDecision(supportDecision('on_hold'), supportDecision('returning'), false, false), { open: true }, 'return confirmation is a new decision');
assert.equal(shown(null, decide({ isAdmin: true, order: { status: 'in_transit' } })), false, 'an order on its way shows support the map');
for (const title of ["{order.status === 'on_hold' && goodsDecision}", '{c.confirmReturnTitle}'])
  assert.ok(orderSource.indexOf(title) > 0 && orderSource.indexOf(title) < orderSource.indexOf('key={`details-${order.id}`}'), `${title} comes before the order's record`);
assert.equal(shown(false, decide({ offersAtPeek: true })), false, 'a sheet the customer closed over the offers stays closed');
// The captain reaches the door while the sender is in the chat: the panel gives back a closed sheet, and the code still opens it.
assert.equal(openForDecision(null, 'pickup', false, true), null, 'not counted as shown behind a panel');
assert.deepEqual(openForDecision(null, 'pickup', false, false), { open: true }, 'shown when the panel closes');
assert.equal(openForDecision('pickup', 'pickup', false, false), null, 'closed again by the customer: it stays closed');
assert.deepEqual(openForDecision('offers', null, false, false), { open: false });
assert.match(orderSource, /openForDecision\(decisionSeen, customerDecision, sheetOpen, focusedPanel \|\| restoringSheet\)/);
const inBody = scope => run(initializer(sheetSource, 'headerInBody', 'map-sheet.tsx'), { openHeaderScrolls: true, open: true, scrollHeader: true, expandable: true, side: false, ...scope });
assert.equal(inBody({}), true, 'open, the summary scrolls with the body');
for (const off of [{ openHeaderScrolls: false }, { open: false }, { scrollHeader: false }, { side: true }]) assert.equal(inBody(off), false, JSON.stringify(off));
assert.match(sheetSource, /\{headerInBody && <View onLayout=\{measureHeader\}[^>]*>\{header\}<\/View>\}\s*\{children\}/, 'it leads the body');
assert.match(sheetSource, /\{headerInBody && notices && /, 'and a refused action still says why above the scrolling part');
assert.match(orderSource, /notices=\{<>[\s\S]*?<ErrorText>[\s\S]*?<\/>\}\s*header=/);

console.log('Wave 5 Step 3: MapSheet v2 geometry passed');
