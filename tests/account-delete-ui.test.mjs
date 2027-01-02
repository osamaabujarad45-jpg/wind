import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { themeModules } from './theme-mock.mjs';

const require = createRequire(import.meta.url), copy = require('../src/copy.ts'), model = require('../src/model.ts');
const source = ts.transpileModule(readFileSync(new URL('../src/parts.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const flush = () => new Promise(resolve => setImmediate(resolve));
const find = (node, type, property, value) => {
  if (!node || typeof node !== 'object') return;
  if (node.type === type && node.props[property] === value) return node.props;
  for (const child of [node.props?.children, node.props?.footer].flat(Infinity)) { const found = find(child, type, property, value); if (found) return found; }
};
function account({ linked = true } = {}) {
  let revision = 1, cursor = 0, effects = [], calls = [], forgot = 0, resolveMicrosoft, refreshChallenge, challengeFails = false, challengeCount = 0;
  const slots = [], same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    memo: component => component,
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useState(value) { const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }]; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const c = copy.copy.en, ui = Object.fromEntries(['Appear','Avatar','Badge','Button','Card','Choices','ErrorText','Field','FilterChips','Header','ListGroup','ListRow','Press','Row','Screen','Txt'].map(name => [name, name]));
  const modules = {
    react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'web' }, StyleSheet: { create: value => value }, View: 'View', Share: {} },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' }, 'expo-router': { router: {} }, './model': model, './booking': {}, './map-math': {}, './copy': copy,
    './format-money': { formatMoney: () => '' },
    './api': { api: async (path, body) => { calls.push({ path, body });
      if (path.endsWith('/challenge')) { if (!linked) throw new Error('entra_unavailable'); if (challengeFails) throw new Error('offline'); return { nonce: `nonce-${++challengeCount}` }; }
      return {}; }, apiSessionRevision: () => revision, errorCode: e => e.message, useApi: () => ({ data: undefined }) },
    './push': { pushSupported: () => false }, './native-push-row': { NativePushRow: 'NativePushRow' }, './profile-switch': {},
    './session': { useSession: () => ({ me: { user: { id: 1, role: 'customer', name: 'Test', phone: '0599000000' } }, forget: async () => { forgot++; }, signOut: async () => {}, language: 'en', setLanguage() {} }) },
    './use-once': { useOnce: () => { let busy = false; return async work => { if (busy) return; busy = true; try { return await work(); } finally { busy = false; } }; } },
    './entra-auth': { entraConfigured: true, prepareEntraRequest: async nonce => ({ nonce }), signInWithEntra: async () => new Promise(resolve => { resolveMicrosoft = resolve; }) },
    ...themeModules('./'), './wind-kit': { SignPanel: 'SignPanel', StopMark: 'StopMark' },
    './ui': { ...ui, iconSize: { xs: 14, sm: 16, md: 18, lg: 20, xl: 22 }, confirm: (_text, yes) => yes(), useCopy: () => ({ c, err: e => e.message }), haptic: { error() {}, success() {} } },
  };
  const context = { exports: {}, setInterval: fn => { refreshChallenge = fn; return 1; }, clearInterval: () => { refreshChallenge = null; }, require: name => { assert.ok(name in modules, name); return modules[name]; } };
  runInNewContext(source, context);
  return { c, calls, render() { cursor = 0; effects = []; const tree = context.exports.AccountScreen(); effects.forEach(fn => fn()); return tree; },
    renderPassword() { cursor = 0; effects = []; const tree = context.exports.PasswordCard(); effects.forEach(fn => fn()); return tree; },
    switchAccount() { revision++; }, refresh: () => refreshChallenge(), failChallenges() { challengeFails = true; }, get challengeCount() { return challengeCount; }, get refreshing() { return !!refreshChallenge; }, resolveMicrosoft(value) { resolveMicrosoft(value); }, get forgot() { return forgot; } };
}
{
  const h = account();
  find(h.render(), 'ListRow', 'label', h.c.deleteAccount).onPress();
  let tree = h.render();
  assert.equal(h.calls.some(call => call.path === '/me/delete'), false, 'opening the form cannot delete');
  assert.equal(find(tree, 'Button', 'title', h.c.deleteAccount).disabled, true, 'the inline action requires the current password');
  find(tree, 'Field', 'label', h.c.currentPassword).onChangeText('secret1');
  tree = h.render(); assert.equal(tree.props.footer, undefined, 'Delete stays with its reauthentication form');
  find(tree, 'Button', 'title', h.c.deleteAccount).onPress(); await flush();
  assert.equal(h.calls.find(call => call.path === '/me/delete').body.password, 'secret1');
  assert.equal(h.forgot, 1);
}
{
  const h = account();
  find(h.render(), 'ListRow', 'label', h.c.deleteAccount).onPress();
  h.render(); await flush(); await flush();
  const button = find(h.render(), 'Button', 'title', h.c.deleteMicrosoft);
  assert.ok(button, 'linked identity challenge prepares a Microsoft button');
  button.onPress();
  h.switchAccount(); h.resolveMicrosoft({ idToken: 'token', nonce: 'nonce' }); await flush();
  assert.equal(h.calls.some(call => call.path === '/me/delete'), false, 'late Microsoft result cannot delete a replacement account');
  assert.equal(h.forgot, 0);
}
{
  // A Microsoft-only account has no password to type: the new one, then a Microsoft sign-in, sets it.
  const h = account();
  find(h.renderPassword(), 'ListRow', 'label', h.c.changePassword).onPress();
  h.renderPassword(); await flush(); await flush();
  let button = find(h.renderPassword(), 'Button', 'title', h.c.deleteMicrosoft);
  assert.ok(button, 'a linked account gets the Microsoft option');
  assert.equal(button.disabled, true, 'not before a valid new password');
  find(h.renderPassword(), 'Field', 'label', h.c.newPassword).onChangeText('long-enough-password');
  button = find(h.renderPassword(), 'Button', 'title', h.c.deleteMicrosoft);
  assert.equal(button.disabled, false);
  assert.equal(find(h.renderPassword(), 'Button', 'title', h.c.save).disabled, true, 'the password route still needs the current one');
  button.onPress(); await flush();
  h.resolveMicrosoft({ idToken: 'token', nonce: 'nonce' }); await flush();
  assert.equal(JSON.stringify(h.calls.find(call => call.path === '/me/password').body), JSON.stringify({ idToken: 'token', nonce: 'nonce', password: 'long-enough-password' }));
}
{
  const h = account();
  find(h.renderPassword(), 'ListRow', 'label', h.c.changePassword).onPress();
  h.renderPassword(); await flush(); await flush();
  find(h.renderPassword(), 'Field', 'label', h.c.newPassword).onChangeText('long-enough-password');
  find(h.renderPassword(), 'Button', 'title', h.c.deleteMicrosoft).onPress(); await flush();
  h.resolveMicrosoft(null); await flush(); // the person closed the browser
  assert.equal(h.calls.some(call => call.path === '/me/password'), false, 'a cancelled sign-in changes nothing');
  assert.equal(find(h.renderPassword(), 'Button', 'title', h.c.save).loading, false, 'and the form is usable again');
}
{
  const h = account({ linked: false });
  find(h.renderPassword(), 'ListRow', 'label', h.c.changePassword).onPress();
  h.renderPassword(); await flush(); await flush();
  const tree = h.renderPassword();
  assert.equal(find(tree, 'Button', 'title', h.c.deleteMicrosoft), undefined, 'an unlinked account sees no Microsoft option');
  assert.equal(find(tree, 'Button', 'title', h.c.retry), undefined, 'and no retry for something it does not have');
}
{
  // A challenge lasts five minutes and the popup must open from the tap: an open panel keeps a fresh one ready.
  const h = account();
  find(h.renderPassword(), 'ListRow', 'label', h.c.changePassword).onPress();
  h.renderPassword(); await flush(); await flush();
  assert.equal(h.challengeCount, 1);
  h.refresh(); await flush(); await flush();
  assert.equal(h.challengeCount, 2, 'an open panel fetches a new challenge before the old one lapses');
  h.failChallenges(); h.refresh(); await flush(); await flush();
  const tree = h.renderPassword();
  assert.ok(find(tree, 'Button', 'title', h.c.deleteMicrosoft), 'a failed refresh keeps the last challenge');
  assert.equal(find(tree, 'Button', 'title', h.c.retry), undefined, 'and shows no error while it may still be good');
  assert.equal(h.refreshing, true);
}
console.log('Account deletion UI requires proof and fences a late Microsoft sign-in; a Microsoft account can set a password');
