import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';

const require = createRequire(import.meta.url);
const model = require('../src/model.ts');
const copy = require('../src/copy.ts');
const { wrapAbove } = require('../src/text-scale.ts');
let language = 'en', textScale = 1;
const modules = {
  react: {}, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  'react-native': { ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: x => x } },
  './art': {}, './model': model, './text-scale': { wrapAbove }, './use-text-scale': { useTextScale: () => textScale },
  './ui': { IconButton: 'IconButton', Press: 'Press', RailContext: { Provider: 'Rail' }, Txt: 'Txt',
    useCopy: () => ({ c: copy.copy[language], rtl: language === 'ar', row: language === 'ar' ? 'row-reverse' : 'row' }) },
  './wind-kit': {}, ...themeModules('./'),
};
const source = ts.transpileModule(readFileSync(new URL('../src/booking-views.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const ctx = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
runInNewContext(source, ctx);
const walk = node => node && typeof node === 'object' ? [node, ...[node.props?.children].flat(Infinity).flatMap(walk)] : [];
for (language of ['en', 'ar']) {
  for (const [w, h, compact] of [[320, 568, true], [375, 669, true], [390, 844, false], [711, 1138, false], [568, 320, true]]) {
    const fired = [];
    const c = copy.copy[language];
    const from = { label: c.pickup_ride, place: 'Ramallah', empty: false };
    const to = { label: c.dropoff_ride, place: 'Nablus', empty: false };
    const onBack = () => fired.push('back'), onSwap = () => fired.push('swap');
    const page = ctx.exports.RoutePlate({ from, to, stacked: w < 350 || h < 520, maxHeight: Math.round(h * .3),
      onFrom: () => fired.push('pickup'), onTo: () => fired.push('dropoff'), onBack, onSwap, swapDisabled: false });
    const nodes = walk(page), stops = nodes.filter(n => n.type === 'Press');
    assert.equal(stops.length, 2);
    for (const [i, stop] of stops.entries()) {
      const body = stop.props.children, style = Object.assign({}, ...body.props.style.filter(Boolean));
      assert.equal(style.minHeight, 48);
      assert.equal(style.paddingVertical, compact ? 0 : 8, `${w}x${h}: reclaim only the short route plate's surplus padding`);
      assert.equal(style.flexDirection, language === 'ar' ? 'row-reverse' : 'row');
      assert.equal(body.props.children.props.variant, 'title', 'do not shrink the enlarged label');
      assert.equal(body.props.children.props.clamp, 1, 'retain the previous line cap policy');
      const field = i === 0 ? from : to;
      assert.equal(stop.props.accessibilityLabel, `${field.label}: ${field.place}`);
      stop.props.onPress();
    }
    const scroll = nodes.find(n => n.type === 'ScrollView');
    assert.equal(scroll.props.style.maxHeight, Math.round(h * .3));
    assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
    const back = nodes.find(n => n.type === 'IconButton' && n.props.label === c.back);
    const swap = nodes.find(n => n.type === 'IconButton' && n.props.label === c.swap);
    back.props.onPress(); swap.props.onPress();
    assert.deepEqual(fired, ['pickup', 'dropoff', 'back', 'swap']);
  }
}
// Enlarged text keeps a place's words on a second line, except on the short map, where the plate must stay low.
for (const [scale, maxHeight, lines] of [[1, 253, 1], [2, 253, 2], [2, 200, 1]]) {
  textScale = scale;
  const end = { label: 'Pickup', place: 'Al-Zahra shop, Rukab Street', empty: false };
  const page = ctx.exports.RoutePlate({ from: end, to: end, maxHeight, onFrom() {}, onTo() {}, onBack() {}, onSwap() {} });
  const names = walk(page).filter(n => n.type === 'Txt' && n.props.variant === 'title');
  assert.ok(names.length >= 2);
  for (const name of names) assert.equal(name.props.clamp, lines, `scale ${scale}, ${maxHeight} dp: ${lines} line(s)`);
}
console.log('Remake route plate: preserve 48dp stop controls, wording, four actions and scroll bounds in 10 locales/viewport cases');
