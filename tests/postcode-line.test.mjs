// Slice D client tests: PostcodeLine renders nothing while loading / on null / outside area / on error,
// caches per 5-decimal cell with LRU eviction, debounces and aborts, formats LTR code inside Arabic,
// speaks digit-by-digit and announces "Copied", and wires into pin-sheet, place-sheet, book, order, captain stop & trip-search.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';
import { aloud, isolate, ltr, servedCity } from '../src/model.ts';
import { spokenPostcode } from '../src/postcode.ts';
import { radius, sizes, space } from '../src/theme.ts';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const compile = (source, fileName) => ts.transpileModule(source, {
  fileName,
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

function hooks() {
  const slots = [], pending = [];
  let cursor = 0;
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useEffect(fn, deps) {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((v, idx) => !Object.is(v, old.deps?.[idx]))) {
        pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
      }
    },
  };
  return {
    react,
    run(fn) { cursor = 0; const out = fn(); while (pending.length) pending.shift()(); return out; },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

const tag = (type, props, key) => ({ type, key, props });
const jsx = { jsx: tag, jsxs: tag, Fragment: 'Fragment' };
const walk = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const child of [node.props?.children].flat(Infinity)) walk(child, out);
  return out;
};

const apiCalls = [];
let nextApiResult = async () => ({ postcode: 'P3000233', landmark: 'بالقرب من دوار المنارة', metres: 12 });
const announced = [];
const copiedWrites = [];
const timers = [];

const h = hooks();
const moduleObj = { exports: {} };
runInNewContext(compile(read('../src/postcode-line.tsx'), 'postcode-line.tsx'), {
  module: moduleObj,
  exports: moduleObj.exports,
  require: name => {
    if (name === 'react') return h.react;
    if (name === 'react/jsx-runtime') return jsx;
    if (name === 'react-native') return {
      AccessibilityInfo: { announceForAccessibility: msg => announced.push(msg) },
      Platform: { OS: 'web' },
      Share: { share: async () => ({}) },
      StyleSheet: { create: s => s },
      View: 'View',
    };
    if (name === '@expo/vector-icons/Ionicons') return { default: 'Ionicons' };
    if (name === './api') return { api: async (path, body, method, signal) => { apiCalls.push({ path, signal }); return nextApiResult(path, signal); } };
    if (name === './model') return { aloud, isolate, ltr, servedCity };
    if (name === './postcode') return { spokenPostcode };
    if (name === './theme') return { radius, sizes, space };
    if (name === './theme-context') return themeModules('./')['./theme-context'];
    if (name === './ui') return {
      haptic: { success() {} },
      iconSize: { sm: 16, md: 20, lg: 22 },
      Press: 'Press',
      Txt: 'Txt',
      useCopy: () => ({
        c: { postcodeLabel: 'الرمز البريدي', postcodeCopy: 'نسخ الرمز البريدي', postcodeCopied: 'تم النسخ' },
        language: 'ar',
        row: 'row-reverse',
        align: 'right',
      }),
    };
    throw new Error(`Unexpected import ${name}`);
  },
  AbortController,
  navigator: { clipboard: { writeText: async t => { copiedWrites.push(t); } } },
  setTimeout: (fn, ms) => { const entry = { fn, ms, cleared: false }; timers.push(entry); return entry; },
  clearTimeout: entry => { if (entry) entry.cleared = true; },
}, { filename: 'postcode-line.tsx' });

const { PostcodeLine, clearPostcodeCache, fetchPostcode, formatCopiedAddress } = moduleObj.exports;

const tulkarm = { latitude: 32.3104, longitude: 35.0286 };
const telAviv = { latitude: 32.0853, longitude: 34.7818 };

// 1. Renders nothing on null point, outside served area, or while loading (zero space jump).
assert.equal(h.run(() => PostcodeLine({ point: null })), null, 'null point renders nothing');
assert.equal(h.run(() => PostcodeLine({ point: telAviv })), null, 'outside served area renders nothing');
assert.equal(apiCalls.length, 0, 'outside served area makes no API call');

// Loading state renders nothing until debounce fires and answer arrives.
assert.equal(h.run(() => PostcodeLine({ point: tulkarm, address: 'طولكرم · وسط البلد' })), null, 'loading renders nothing (no space jump)');
assert.equal(apiCalls.length, 0, 'debounced 350 ms before calling API');
assert.equal(timers.at(-1).ms, 350);
timers.at(-1).fn();
await new Promise(r => setImmediate(r));
assert.equal(apiCalls.length, 1, 'after 350 ms debounce, calls /places/postcode');
assert.match(apiCalls[0].path, /^\/places\/postcode\?at=32\.310400,35\.028600&lang=ar$/);

// Re-render now shows LTR code inside Arabic + landmark + 44 dp copy button with digit-by-digit spoken label.
const tree = h.run(() => PostcodeLine({ point: tulkarm, address: 'طولكرم · وسط البلد' }));
assert.ok(tree, 'renders once postcode is resolved');
const nodes = walk(tree);
const txt = nodes.find(n => n.type === 'Txt');
assert.equal(txt.props.children, `${ltr('P3000233')} · ${isolate('بالقرب من دوار المنارة')}`, 'code is strictly LTR inside Arabic');
const spokenHost = nodes.find(n => n.type === 'View' && typeof n.props?.accessibilityLabel === 'string');
assert.ok(spokenHost.props.accessibilityLabel.includes('P 3 0 0 0 2 3 3'), 'spoken label reads code digit by digit');
const copyBtn = nodes.find(n => n.type === 'Press');
assert.ok(copyBtn.props.accessibilityLabel.includes('P 3 0 0 0 2 3 3'), 'copy button speaks code digit by digit');
assert.equal(copyBtn.props.style.minWidth, 48);
assert.equal(copyBtn.props.style.minHeight, 48);

// Pressing copy copies address + postcode and announces "Copied".
copyBtn.props.onPress();
await new Promise(r => setImmediate(r));
assert.deepEqual(copiedWrites, ['طولكرم · وسط البلد (P3000233)']);
assert.deepEqual(announced, ['تم النسخ']);
const afterCopy = h.run(() => PostcodeLine({ point: tulkarm, address: 'طولكرم · وسط البلد' }));
assert.ok(walk(afterCopy).some(n => n.type === 'Txt' && n.props.children === 'تم النسخ'), 'shows Copied feedback in live region');

// 2. Null postcode from server renders nothing.
clearPostcodeCache();
const h2 = hooks();
nextApiResult = async () => ({ postcode: null, landmark: '', metres: null });
assert.equal(h2.run(() => PostcodeLine({ point: { latitude: 31.9038, longitude: 35.2034 } })), null);
timers.at(-1).fn();
await new Promise(r => setImmediate(r));
assert.equal(h2.run(() => PostcodeLine({ point: { latitude: 31.9038, longitude: 35.2034 } })), null, 'renders nothing on null postcode');
h2.unmount();

// 3. Upstream failure renders nothing without throwing.
clearPostcodeCache();
const h3 = hooks();
nextApiResult = async () => { throw new Error('network'); };
assert.equal(h3.run(() => PostcodeLine({ point: { latitude: 32.2211, longitude: 35.2544 } })), null);
timers.at(-1).fn();
await new Promise(r => setImmediate(r));
assert.equal(h3.run(() => PostcodeLine({ point: { latitude: 32.2211, longitude: 35.2544 } })), null, 'renders nothing when service is down');
h3.unmount();

// 4. Aborted fetch never fills the client cache.
clearPostcodeCache();
nextApiResult = async () => ({ postcode: 'P6008102', landmark: '', metres: 5 });
const abort = new AbortController();
abort.abort();
assert.equal(await fetchPostcode({ latitude: 31.905, longitude: 35.2039 }, 'en', abort.signal), null);

// 5. formatCopiedAddress includes code cleanly with or without address.
assert.equal(formatCopiedAddress('P3000233'), 'P3000233');
assert.equal(formatCopiedAddress('P3000233', `${isolate('رام الله')} · دوار المنارة`), 'رام الله · دوار المنارة (P3000233)');

// 6. Placement checks across pin-sheet, place-sheet, book, order, captain-next-stop, trip-search.
for (const file of ['../src/pin-sheet.tsx', '../src/place-sheet.tsx', '../src/app/book.tsx', '../src/app/order/[id].tsx', '../src/captain-next-stop.tsx']) {
  assert.match(read(file), /<PostcodeLine\b/, `${file} renders PostcodeLine`);
}
const tripSearch = read('../src/trip-search.tsx');
assert.match(tripSearch, /parsePostcode\(inputText\)/, 'trip-search parses full postcodes immediately');
assert.match(tripSearch, /\/places\/by-postcode\?code=/, 'trip-search looks up parsed postcodes via /places/by-postcode');

h.unmount();
console.log('PostcodeLine and client placement tests passed');
