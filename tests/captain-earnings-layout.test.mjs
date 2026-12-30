import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { cashLines } from '../src/cash-lines.ts';
import { copy } from '../src/copy.ts';
import { cashMeter, ltr } from '../src/model.ts';
import { themeModules } from './theme-mock.mjs';

const jsx = (type, props) => ({ type, props });
const entries = [
  { id: 12, kind: 'remittance', status: 'pending', amountCents: 675, reference: 'CASH-12' },
  { id: 8, kind: 'remittance', status: 'pending', amountCents: 300, reference: 'CASH-08' },
];
const data = { entries: entries.slice(), owedCents: 1200, commissionCents: 1200, discountsCents: 0, adjustmentsCents: 0, remittedCents: 0 };
const requests = [];
let states = [], effects = [], cursor = 0, changed = false, language = 'en';
const modules = {
  'react/jsx-runtime': { jsx, jsxs: jsx },
  react: {
    useRef: value => ({ current: value }),
    useEffect: (fn, deps) => {
      const index = cursor++;
      const prev = states[index];
      const run = !prev || !deps || deps.some((d, i) => !Object.is(d, prev[i]));
      states[index] = deps;
      if (run) effects.push(fn);
    },
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; changed = true; }];
    },
  },
  'react-native': { StyleSheet: { create: value => value, hairlineWidth: 1 }, View: 'View' },
  'expo-router': { router: { push() {} } },
  '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
  '../../api': {
    useApi: path => path === '/driver/cash' ? { data, reload: async () => {} } : {},
    api: async (path, command) => { requests.push([path, command.decision]); },
  },
  '../../cash-lines': { cashLines }, '../../model': { cashMeter, isolate: text => `⁨${text}⁩`, ltr, tripCountKey: n => n === 0 ? 'zero' : n === 1 ? 'one' : n === 2 ? 'two' : n % 100 >= 3 && n % 100 <= 10 ? 'few' : 'many' }, '../../use-once': { useOnce: () => work => work() },
  '../../captain-disclosure': { CaptainDisclosure: 'CaptainDisclosure' },
  '../../parts': { PlanCard: 'PlanCard', useFormat: () => ({ time: String }) },
  '../../ui': { BoundedFooter: 'BoundedFooter', Button: 'Button', Choices: 'Choices', ErrorText: 'ErrorText', Header: 'Header', Loading: 'Loading',
    Press: 'Press', Row: 'Row', Screen: 'Screen', Txt: 'Txt', useCopy: () => ({ c: copy[language], money: amount => `₪ ${amount}`, err: String }),
    haptic: { success() {} }, iconSize: {}, confirm: (_prompt, yes) => yes() },
  '../../order-plates': { Plate: 'Plate', PlateRow: 'PlateRow' },
  '../../wind-kit': { Banner: 'Banner', SignPanel: 'SignPanel', SkeletonCard: 'SkeletonCard', SkeletonList: 'SkeletonList' },
  ...themeModules('../../'),
};
const sandbox = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; } };
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/driver/earnings.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox);

const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const render = () => {
  for (let pass = 0; pass < 4; pass++) {
    cursor = 0; changed = false; effects = [];
    const screen = sandbox.exports.default();
    for (const run of effects) run();
    if (!changed) return screen;
  }
  assert.fail('Earnings did not settle');
};
const action = (screen, title) => nodes(screen.props.footer).find(node => node.type === 'Button' && node.props.title === title);
const choose = (screen, entry) => nodes(screen).find(node => node.props.accessibilityRole === 'radio' && node.props.accessibilityLabel.includes(entry.reference));

for (language of ['ar', 'en']) {
  const c = copy[language];
  states = [];
  data.entries = entries.slice();
  assert.equal(action(render(), c.cashConfirm), undefined, 'multiple handovers require an explicit selection');
  choose(render(), entries[0]).props.onPress();
  data.entries.reverse();
  const picked = render();
  assert.equal(choose(picked, entries[0]).props.accessibilityState.checked, true, 'reordering must preserve the same selected reference');
  assert.ok(nodes(picked.props.footer).some(node => node.props.children === `₪ 6.75 · ${ltr('CASH-12')}`));
  await action(picked, c.cashConfirm).props.onPress();
  assert.deepEqual(requests.at(-1), ['/driver/cash/12/confirm', 'confirm']);
  data.entries = [entries[1]];
  const reconciled = render();
  assert.equal(action(reconciled, c.cashConfirm), undefined, 'removing the selected handover must not attach Confirm to the next one');
  choose(reconciled, entries[1]).props.onPress();
  await action(render(), c.cashDispute).props.onPress();
  assert.deepEqual(requests.at(-1), ['/driver/cash/8/confirm', 'dispute']);
  states = [];
  assert.ok(action(render(), c.cashConfirm), 'one initial handover can still be confirmed directly');
}
