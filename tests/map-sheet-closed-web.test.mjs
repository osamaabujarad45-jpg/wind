import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { computeMapSheetLayout, isSideSheetViewport } from '../src/map-sheet-geometry.ts';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('map-sheet.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ['readClosedViewport', 'subscribeClosedViewport', 'parseClosedViewport'];
const funcs = names.map(name => {
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(node, name + ' is a real product function');
  return node.getText(ast);
}).join('\n');
const js = ts.transpileModule(funcs, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function events() {
  const entries = new Map();
  return {
    entries,
    addEventListener(event, fn) { const fns = entries.get(event) ?? new Set(); fns.add(fn); entries.set(event, fns); },
    removeEventListener(event, fn) { entries.get(event)?.delete(fn); },
    fire(event) { for (const fn of entries.get(event) ?? []) fn(); },
    count() { return [...entries.values()].reduce((n, fns) => n + fns.size, 0); },
  };
}
const document = { documentElement: { clientWidth: 711, clientHeight: 1138 } };
const window = { ...events(), innerWidth: 711, innerHeight: 1138, visualViewport: { ...events(), height: 1138 } };
const instantiate = new Function('window', 'document', js + '\nreturn {' + names.join(',') + '};');
const { readClosedViewport, subscribeClosedViewport, parseClosedViewport } = instantiate(window, document);
assert.equal(readClosedViewport(), '711:1138:1138');
assert.equal(readClosedViewport(), readClosedViewport(), 'a primitive snapshot is stable across identical reads');
let notices = 0;
const unsubscribe = subscribeClosedViewport(() => notices++);
assert.equal(window.count(), 1);
assert.equal(window.visualViewport.count(), 2);
window.fire('resize'); window.visualViewport.fire('resize'); window.visualViewport.fire('scroll');
assert.equal(notices, 3);
Object.assign(document.documentElement, { clientWidth: 375, clientHeight: 669 });
window.visualViewport.height = 669;
const frame = parseClosedViewport(readClosedViewport());
assert.deepEqual(frame, { width: 375, height: 669, visible: 669 });
for (const [headerHeight, footerHeight, roomHeight, topClearance, prior] of [
  [224, 73, 1138, 112, 345], [391, 73, 1138, 165, 512], [184, 125, 669, 133, 357],
]) {
  const options = { viewportWidth: frame.width, viewportHeight: frame.visible, roomHeight, topClearance,
    insetTop: 0, insetBottom: 0, safeBottom: true, expandable: true, open: false, expandedRatio: 0.92,
    headerHeight, footerHeight, hasFooter: true, isWeb: true, side: false, rtl: false };
  const old = computeMapSheetLayout({ ...options, scrollHeader: false });
  const next = computeMapSheetLayout({ ...options, scrollHeader: true });
  assert.equal(old.expanded - old.travel, prior);
  assert.equal(next.expanded - next.travel, 301);
}
window.visualViewport.height = 300;
const keyboard = parseClosedViewport(readClosedViewport());
assert.deepEqual(keyboard, { width: 375, height: 669, visible: 300 });
assert.equal(isSideSheetViewport(keyboard.width, keyboard.height), false);
Object.assign(document.documentElement, { clientWidth: 568, clientHeight: 320 });
window.visualViewport.height = 320;
const side = parseClosedViewport(readClosedViewport());
assert.equal(isSideSheetViewport(side.width, side.height), true);
unsubscribe();
assert.equal(window.count(), 0); assert.equal(window.visualViewport.count(), 0);
window.fire('resize'); window.visualViewport.fire('resize'); window.visualViewport.fire('scroll');
assert.equal(notices, 3);
assert.equal(instantiate(undefined, undefined).readClosedViewport(), '');
assert.equal(parseClosedViewport(''), null);
assert.match(source, /const closedWeb = synchronousClosedWeb && Platform\.OS === 'web' && !open && scrollHeader/);
assert.match(source, /isWeb: Platform\.OS === 'web',\s*scrollHeader,/, 'every scrolling header reserves its row, native included');
assert.match(source, /scrollHeader: cur\.scrollHeader,/);
assert.match(source, /useLayoutEffect\(\(\) => \{\s*if \(!closedWeb\) \{ lastClosed\.current = null; return; \}/);
console.log('Closed web viewport snapshots, subscription cleanup, 3 stale-detent controls, and viewport classification passed');
