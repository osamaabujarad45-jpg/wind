import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const model = require('../src/model.ts');

function find(node, type) {
  if (!node || typeof node !== 'object') return;
  if (node.type === type) return node.props;
  for (const child of [node.props?.children].flat()) {
    const found = find(child, type);
    if (found) return found;
  }
}

function all(node, type, out = []) {
  if (Array.isArray(node)) node.forEach(n => all(n, type, out));
  else if (node && typeof node === 'object') { if (node.type === type) out.push(node.props); all(node.props?.children, type, out); }
  return out;
}

function renderScreen(relPath, apiMap, { name = 'default', props, states = {}, sent = [], fails, dir = '../../' } = {}) {
  const slots = [];
  let cursor = 0;
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: i in states ? states[i] : typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
  };
  const modules = {
    react: { ...react, useEffect: fn => { fn(); }, useCallback: fn => fn },
    './admin-layout': { AdminActions: 'AdminActions', AdminLine: 'AdminLine' },
    'react/jsx-runtime': {
      jsx: (type, props) => ({ type, props }),
      jsxs: (type, props) => ({ type, props }),
      Fragment: 'Fragment',
    },
    'expo-router': { router: { navigate() {}, push() {} } },
    'react-native': { View: 'View', ScrollView: 'ScrollView', Linking: { openURL: async () => {} } },
    '../../admin-layout': { AdminActions: 'AdminActions', AdminFields: 'AdminFields', AdminLine: 'AdminLine', useAdminColumns: () => false },
    '../../captain-papers-card': { CaptainFacts: 'CaptainFacts' },
    '../../api': {
      api: async (path, body) => { sent.push([path, body]); if (fails) throw fails; return {}; },
      errorCode: error => error.message,
      useApi: path => apiMap[path] ?? { data: undefined, error: undefined, reload: async () => {} },
    },
    '../../model': model,
    '../../hidden-places': { HiddenPlaces: 'HiddenPlaces' },
    '../../use-once': { useOnce: () => work => work() },
    '../../parts': { useFormat: () => ({ date: () => '2026-12-02' }) },
    '../../session': { useSession: () => ({ me: { capabilities: { enabledServices: ['parcel'] } } }) },
    '../../wind-kit': { Banner: 'Banner', SkeletonList: 'SkeletonList' },
    '../../ui': {
      Button: 'Button', Card: 'Card', Choices: 'Choices', Empty: 'Empty', ErrorText: 'ErrorText', Header: 'Header',
      Loading: 'Loading', Row: 'Row', Screen: 'Screen', Section: 'Section', Txt: 'Txt',
      Field: 'Field',
      confirm: (_, yes) => yes(),
      haptic: { success() { sent.push('ok'); }, error() { sent.push('failed'); } },
      fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key])),
      useCopy: () => ({
        language: 'en', rtl: false, openLink() {},
        money: n => `${n} ILS`,
        err: e => `ERR:${String(e)}`,
        c: {
          approvalsTitle: 'Approvals', approvalsAllPlans: 'All plans', approvalsNone: 'Nothing waiting',
          placeSuggestTitle: 'Places', placeSuggestPending: 'Pending', placeSuggestApproved: 'Published',
          placeSuggestHidden: 'Hidden places', placeHiddenNone: 'No hidden places', placeHideNoMatch: 'No match', placeHideContact: 'Hide contact', placeShowAgain: 'Show again', placeOnMap: 'Map',
          placeHideReason: 'Hidden by staff', placeShowReason: 'Shown again by staff', placeHiddenWhole: 'Whole', placeHiddenContact: 'Contact',
          placeSuggestReviewReason: 'Hidden', placeSuggestNonePublished: 'No published places', approve: 'Approve', hide: 'Hide', cancel: 'Cancel',
          pendingDrivers: 'Drivers', approvalsAllUsers: 'Users', approvalsMore: '+{n}',
          approvalConfirm: 'Approve {name}', subActivateReview: '{n} {p} {a}', subRejectReview: '{n} {p} {a}',
          plusTitle: 'Plus', proTitle: 'Pro', activate: 'Activate', reject: 'Reject',
        },
      }),
    },
  };
  const source = ts.transpileModule(readFileSync(new URL(`../src/${relPath}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // A component in src/ imports the same modules one level up.
  const context = { exports: {}, setTimeout, clearTimeout, require: name => modules[name] ?? modules[name.replace(/^\.\//, dir)] ?? require(name) };
  runInNewContext(source, context, { filename: relPath });
  return context.exports[name](props);
}

// 1. admin/approvals.tsx: failed place-suggestions fetch surfaces error and must NOT render "Nothing waiting".
{
  const tree = renderScreen('app/admin/approvals.tsx', {
    '/admin/users?q=&role=driver&review=captains': { data: [], error: undefined, reload: async () => {} },
    '/admin/subscriptions': { data: [], error: undefined, reload: async () => {} },
    '/admin/place-suggestions?status=pending': { data: undefined, error: 'network_failed', reload: async () => {} },
    '/admin/stats': { data: { pendingDrivers: 0, pendingSubscriptions: 0 }, error: undefined, reload: async () => {} },
  });
  assert.equal(find(tree, 'Banner')?.text, 'ERR:network_failed', 'approvals surfaces placeSuggestions error');
  assert.equal(find(tree, 'Empty'), undefined, 'approvals must not render Nothing waiting when places fetch failed');
  assert.equal(find(tree, 'Loading')?.failed, true, 'approvals shows failed Loading retry state when places fetch failed');
}

// 2. admin/approvals.tsx: when all queues succeed empty, "Nothing waiting" renders cleanly.
{
  const tree = renderScreen('app/admin/approvals.tsx', {
    '/admin/users?q=&role=driver&review=captains': { data: [], error: undefined, reload: async () => {} },
    '/admin/subscriptions': { data: [], error: undefined, reload: async () => {} },
    '/admin/place-suggestions?status=pending': { data: { suggestions: [] }, error: undefined, reload: async () => {} },
    '/admin/stats': { data: { pendingDrivers: 0, pendingSubscriptions: 0 }, error: undefined, reload: async () => {} },
  });
  assert.equal(find(tree, 'Empty')?.title, 'Nothing waiting');
}

// 3. admin/places.tsx: failed fetch renders ErrorText + failed Loading retry instead of "Nothing waiting".
{
  const tree = renderScreen('app/admin/places.tsx', {
    '/admin/place-suggestions?status=pending': { data: undefined, error: 'network_failed', reload: async () => {} },
  });
  assert.equal(find(tree, 'ErrorText')?.children, 'ERR:network_failed', 'places surfaces list error');
  assert.equal(find(tree, 'Empty'), undefined, 'places must not render Nothing waiting on fetch failure');
  assert.equal(find(tree, 'Loading')?.failed, true, 'places shows failed Loading retry state on error');
}

// 4. admin/places.tsx: empty succeeded list still renders "Nothing waiting".
{
  const tree = renderScreen('app/admin/places.tsx', {
    '/admin/place-suggestions?status=pending': { data: { suggestions: [] }, error: undefined, reload: async () => {} },
  });
  assert.equal(find(tree, 'Empty')?.title, 'Nothing waiting');
}

// 5. hidden-places.tsx: a failed list says so, an empty one says so, and each button sends what the server needs.
{
  const at = '/admin/place-withdrawals', open = (map, states, fails) => { const sent = [], reloader = { current: null }; return { sent, tree: renderScreen('hidden-places.tsx', map, { name: 'HiddenPlaces', props: { onReloader: next => { reloader.current = next; } }, states, sent, fails }), reloader }; };
  let reloads = 0;
  const ok = withdrawals => ({ data: { withdrawals }, reload: async () => { reloads++; } });
  const failed = open({ [at]: { error: 'network_failed', reload: async () => {} } }).tree;
  assert.equal(find(failed, 'Loading')?.failed, true); assert.equal(find(failed, 'Empty'), undefined);
  assert.equal(find(open({ [at]: ok([]) }).tree, 'Empty')?.title, 'No hidden places');

  const hit = { name: 'Noor', detail: 'Tulkarm', latitude: 32.31, longitude: 35.02, kind: 'health', placeKey: 'osm:n12', phone: '09 267 0000' };
  const search = '/places/suggest?lang=en&q=noor';
  const { sent, tree } = open({ [search]: { data: { hits: [hit, { ...hit, name: 'Quiet', placeKey: 'osm:n13', phone: undefined }] }, reload: async () => {} },
    [at]: ok([{ id: 7, foldedName: 'amal', latitude: 32.3, longitude: 35, scope: 'record' }]) }, { 1: 'noor', 2: 'noor' });
  const buttons = all(tree, 'Button'), press = async label => { buttons.find(b => b.label === label).onPress(); await new Promise(done => setImmediate(done)); };
  assert.ok(!buttons.some(b => b.label === 'Hide contact: Quiet'), 'no contact details, nothing to hide but the place');
  await press('Hide: Noor · Tulkarm'); await press('Hide contact: Noor'); await press('Show again: amal');
  const target = { reason: 'Hidden by staff', targetKey: 'osm:n12', name: 'Noor', kind: 'health', latitude: 32.31, longitude: 35.02 };
  assert.deepEqual(JSON.parse(JSON.stringify(sent.filter(x => x !== 'ok'))), [[at, { scope: 'record', ...target }], [at, { scope: 'contacts', ...target }], [`${at}/7/restore`, { reason: 'Shown again by staff' }]]);
  assert.equal(reloads, 3, 'the list is read again after each change');

  const refused = open({ [at]: ok([{ id: 7, foldedName: 'amal', latitude: null, longitude: null, scope: 'contacts' }]) }, {}, new Error('withdrawal_changed'));
  reloads = 0; await refused.reloader.current(); assert.equal(reloads, 1, 'pull to refresh reads the hidden list');
  all(refused.tree, 'Button')[0].onPress(); await new Promise(done => setImmediate(done));
  assert.equal(refused.sent.at(-1), 'failed'); assert.equal(reloads, 1);
  assert.equal(find(open({}, { 1: 'noor', 2: 'noor' }).tree, 'Loading')?.failed, undefined, 'a search under way shows it');
}

console.log('Admin places fetch error handling (approvals + places screens) passed');
