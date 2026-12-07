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

function renderScreen(relPath, apiMap) {
  const slots = [];
  let cursor = 0;
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
  };
  const modules = {
    react,
    'react/jsx-runtime': {
      jsx: (type, props) => ({ type, props }),
      jsxs: (type, props) => ({ type, props }),
      Fragment: 'Fragment',
    },
    'expo-router': { router: { navigate() {}, push() {} } },
    'react-native': { View: 'View', ScrollView: 'ScrollView', Linking: { openURL: async () => {} } },
    '../../admin-layout': { AdminActions: 'AdminActions', AdminLine: 'AdminLine', useAdminColumns: () => false },
    '../../api': {
      api: async () => ({}),
      useApi: path => apiMap[path] ?? { data: undefined, error: undefined, reload: async () => {} },
    },
    '../../model': model,
    '../../use-once': { useOnce: () => work => work() },
    '../../parts': { useFormat: () => ({ date: () => '2026-12-02' }) },
    '../../session': { useSession: () => ({ me: { capabilities: { enabledServices: ['parcel'] } } }) },
    '../../wind-kit': { SkeletonList: 'SkeletonList' },
    '../../ui': {
      Button: 'Button', Card: 'Card', Choices: 'Choices', Empty: 'Empty', ErrorText: 'ErrorText', Header: 'Header',
      Loading: 'Loading', Row: 'Row', Screen: 'Screen', Section: 'Section', Txt: 'Txt',
      confirm() {},
      haptic: { success() {}, error() {} },
      fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key])),
      useCopy: () => ({
        language: 'en', rtl: false,
        money: n => `${n} ILS`,
        err: e => `ERR:${String(e)}`,
        c: {
          approvalsTitle: 'Approvals', approvalsAllPlans: 'All plans', approvalsNone: 'Nothing waiting',
          placeSuggestTitle: 'Places', placeSuggestPending: 'Pending', placeSuggestApproved: 'Published',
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
  const context = { exports: {}, require: name => modules[name] ?? require(name) };
  runInNewContext(source, context, { filename: relPath });
  return context.exports.default();
}

// 1. admin/approvals.tsx: failed place-suggestions fetch surfaces error and must NOT render "Nothing waiting".
{
  const tree = renderScreen('app/admin/approvals.tsx', {
    '/admin/users?q=&role=driver': { data: [], error: undefined, reload: async () => {} },
    '/admin/subscriptions': { data: [], error: undefined, reload: async () => {} },
    '/admin/place-suggestions?status=pending': { data: undefined, error: 'network_failed', reload: async () => {} },
    '/admin/stats': { data: { pendingDrivers: 0, pendingSubscriptions: 0 }, error: undefined, reload: async () => {} },
  });
  assert.equal(find(tree, 'ErrorText')?.children, 'ERR:network_failed', 'approvals surfaces placeSuggestions error');
  assert.equal(find(tree, 'Empty'), undefined, 'approvals must not render Nothing waiting when places fetch failed');
  assert.equal(find(tree, 'Loading')?.failed, true, 'approvals shows failed Loading retry state when places fetch failed');
}

// 2. admin/approvals.tsx: when all queues succeed empty, "Nothing waiting" renders cleanly.
{
  const tree = renderScreen('app/admin/approvals.tsx', {
    '/admin/users?q=&role=driver': { data: [], error: undefined, reload: async () => {} },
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

console.log('Admin places fetch error handling (approvals + places screens) passed');
