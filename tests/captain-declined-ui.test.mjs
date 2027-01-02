// Standalone UI regression for declined captain application status on /profiles and /captain-apply.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import * as model from '../src/model.ts';

const compile = rel => ts.transpileModule(readFileSync(new URL(rel, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (!node?.props) return [];
  return [node, ...walk(node.props.header), ...walk(node.props.children), ...walk(node.props.footer)];
}

function renderProfiles({ language, declined }) {
  const jsx = (type, props) => ({ type, props });
  const c = copy[language];
  const modules = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
      useRef: current => ({ current }),
      useCallback: fn => fn,
      useEffect: () => {},
    },
    'expo-router': {
      Redirect: 'Redirect',
      router: { replace() {}, push() {}, setParams() {} },
      useLocalSearchParams: () => ({}),
      useFocusEffect() {},
    },
    'react-native': { KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'android' }, View: 'View' },
    '../api': { api: async () => ({}), ApiError: Error, SUPPORT_URL: '' },
    '../captain-application-status': { useDeclinedCaptainApplication: enabled => enabled && declined },
    '../model': model,
    '../profile-switch': { captainStateLabel: (_c, s) => s, shopStateLabel: (_c, s) => s, useProfileSwitch: () => ({ select() {}, confirm: null, setConfirm() {}, error: '', busy: false, done: null, setDone() {} }) },
    '../profile-row': { ProfileRow: 'ProfileRow' },
    '../session': {
      useSession: () => ({
        me: {
          user: { id: 42, name: 'Test User', role: 'customer', status: 'active' },
          capabilities: { enabledServices: ['ride', 'parcel', 'shop'], accountProfiles: true },
          accountProfile: { mode: 'personal', revision: 1, role: 'customer', captainOnline: false, workInHand: false, captain: null, shop: null },
        },
        refreshAccount: async () => {},
      }),
    },
    '../theme': { space: [0, 4, 8, 12, 16, 20, 24] },
    '../ui': {
      BoundedFooter: 'BoundedFooter', Button: 'Button', ErrorText: 'ErrorText', Field: 'Field',
      fill: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])),
      Header: 'Header', ListGroup: 'ListGroup', ListRow: 'ListRow', Screen: 'Screen', Txt: 'Txt',
      useCopy: () => ({ c, err: String, openLink() {} }),
    },
  };
  const mod = { exports: {} };
  runInNewContext(compile('../src/app/profiles.tsx'), {
    module: mod,
    exports: mod.exports,
    require: name => { assert.ok(name in modules, `missing stub: ${name}`); return modules[name]; },
    Promise,
  });
  return mod.exports.default();
}

test('a refused captain finds the answer beside Apply, not only in a push', () => {
  for (const [language, declined] of [['en', true], ['ar', true], ['en', false]]) {
    const c = copy[language];
    const row = walk(renderProfiles({ language, declined })).find(n => n.type === 'ListRow' && n.props.label === c.profileApplyCaptain);
    assert.equal(row.props.value, declined ? c.profileState_rejected : undefined);
  }
  const hook = readFileSync(new URL('../src/captain-application-status.ts', import.meta.url), 'utf8');
  assert.match(hook, /useApi<\{ declined: boolean \}>\(enabled \? '\/captain\/application' : null\)/, 'shared hook queries /captain/application when enabled');
  const apply = readFileSync(new URL('../src/app/captain-apply.tsx', import.meta.url), 'utf8');
  assert.match(apply, /<DeclinedApplicationBanner declined=\{step === 'car' && declined\} text=\{c\.profileState_rejected\} action=\{c\.support\} \/>/,
    'the form renders the declined banner on the car step');
  assert.match(apply, /<Banner icon="chatbubble-ellipses-outline" text=\{text\} action=\{action\} onAction=\{\(\) => router\.push\('\/support'\)\} \/>/,
    'the banner leads to support');
});
