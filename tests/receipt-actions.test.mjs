// TRK-11 (02b): the receipt's "Lost item" action appears only for the customer of a finished order (the server's own
// rule, finishedStatuses), and it opens the support composer with the order and the lost_item topic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { receiptActions } from '../src/receipt-actions.ts';
import { aloud, finishedStatuses, ltr, orderCode } from '../src/model.ts';
import { copy, fill } from '../src/copy.ts';

const statuses = ['requested', 'searching', 'assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning', 'completed', 'returned', 'cancelled'];
for (const service of ['ride', 'parcel', 'shop']) for (const status of statuses) {
  const order = { id: 7, service, status };
  const lost = receiptActions(order, 'customer').lostItem;
  if (finishedStatuses.includes(status)) assert.deepEqual(lost, { pathname: '/support', params: { order: '7', topic: 'lost_item' } }, `${service} ${status}`);
  else assert.equal(lost, null, `${service} ${status} has no lost-item action`);
  for (const role of ['driver', 'admin', 'merchant', undefined]) assert.equal(receiptActions(order, role).lostItem, null, `${role} never reports a lost item`);
}
assert.equal(copy.ar.lostItem, 'غرض مفقود');
assert.equal(copy.en.lostItem, 'Lost item');

// The composer shows the target order caption, sends the topic with its order, and never offers to detach it.
const support = readFileSync(new URL('../src/app/support.tsx', import.meta.url), 'utf8');
assert.match(support, /const captionOrder = lostItem \? orderId : linked;/);
assert.match(support, /\{captionOrder != null &&[\s\S]*code\(captionOrder\)/);
assert.match(support, /lostItem \? \{ orderId, topic: 'lost_item' \}/);
assert.match(support, /const offerOrder = !lostItem && /);
// The optional attachment shares the kit checkbox (named, 48 dp); the receipt stays LTR, even in Arabic.
const attachment = /offerOrder && <Check\b([^>]*)\/>/.exec(support)?.[1] ?? '';
assert.match(attachment, /checked=\{attach\}/);
assert.match(attachment, /onChange=\{setAttach\}/);
assert.match(attachment, /label=\{fill\(c\.supportAttachOrder, \{ order: code\(orderId\) \}\)\}/);
assert.match(support, /const code = \(id: number\) => ltr\(orderCode\(id\)\);/);
for (const [language, spoken] of [['ar', 'إرفاق الطلب W-00007'], ['en', 'Attach order W-00007']]) {
  const label = fill(copy[language].supportAttachOrder, { order: ltr(orderCode(7)) });
  assert.ok(label.includes('\u2066W-00007\u2069'));
  assert.equal(aloud(label), spoken);
}
console.log('receipt actions: lost item only for a finished order\'s customer, sent with its order and topic');

// Execute the real support composer through the same deterministic TSX/React host pattern as
// the existing announcement tests. The endpoint below models only its existing request-id replay
// contract; this is a client intent/race test, not an API/database substitute (those have their own suites).
const { runInNewContext } = await import('node:vm');
const { default: ts } = await import('typescript');
const { test } = await import('node:test');
function supportHarness(language) {
  const c = copy[language];
  const slots = [], effects = [], calls = [], durable = new Map();
  let cursor = 0, serial = 0, sessionRev = 1;
  let data = { thread: null, messages: [], more: false };
  const react = {
    useState(initial) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
      return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value; }];
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(effect, deps) {
      const slot = cursor++, before = slots[slot];
      if (!before || deps.some((v, i) => !Object.is(v, before[i]))) { slots[slot] = deps; effects.push(effect); }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const names = ['Button', 'Card', 'Check', 'ErrorText', 'Field', 'Header', 'Loading', 'Screen', 'Txt'];
  const ui = Object.fromEntries(names.map(name => [name, name]));
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'web' }, StyleSheet: { create: x => x } },
    'expo-router': { router: { push() {} }, useLocalSearchParams: () => ({ order: '7' }) },
    '../announcements': { announce() {} },
    '../api': {
      apiSessionRevision: () => sessionRev,
      useApi: () => ({ data, error: undefined, reload() {}, setData(next) { data = next; } }),
      api(path, body) {
        if (path.startsWith('/support/thread?before=')) {
          const deferred = Promise.withResolvers();
          calls.push({ path, deferred, reply: { thread: data.thread, messages: [], more: false } });
          return deferred.promise;
        }
        assert.equal(path, '/support/messages');
        const old = durable.get(body.requestId);
        if (old) assert.equal(old.body, body.body, 'same durable request identity cannot change its body');
        else durable.set(body.requestId, { id: durable.size + 1, fromStaff: false, mine: true, body: body.body, orderId: body.orderId ?? null, createdAt: 100 });
        const deferred = Promise.withResolvers();
        const reply = { thread: { id: 1, status: 'open', orderId: 7 }, messages: [...durable.values()], more: false };
        calls.push({ body, deferred, reply });
        return deferred.promise;
      },
    },
    '../command-id': { newRequestId: () => `fixture-${++serial}` },
    '../model': { isolate: x => x, ltr, orderCode },
    '../parts': { useFormat: () => ({ stamp: () => 'now' }) },
    '../session': { useSession: () => ({ me: { user: { id: 1 } } }) },
    '../theme': { radius: { lg: 16 }, space: [0, 4, 8, 12, 16] },
    '../ui': { ...ui, fill, haptic: { success() {}, error() {} }, useCopy: () => ({ c, err: () => 'lost reply', rtl: language === 'ar' }) },
    '../theme-context': { useTheme: () => ({ colors: {}, palette: {} }) },
    '../wind-kit': { SkeletonList: 'SkeletonList' },
  };
  const source = readFileSync(new URL('../src/app/support.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(compiled, { exports, require: name => modules[name] }, { filename: 'support.tsx' });
  function find(tree, type, predicate) {
    if (!tree || typeof tree !== 'object') return undefined;
    if (Array.isArray(tree)) return tree.map(child => find(child, type, predicate)).find(Boolean);
    if (tree.type === type && predicate(tree.props)) return tree.props;
    return find(tree.props?.footer, type, predicate) ?? find(tree.props?.children, type, predicate);
  }
  function render() {
    cursor = 0;
    const tree = exports.default().type();
    for (const effect of effects.splice(0)) effect();
    return { field: find(tree, 'Field', () => true), send: find(tree, 'Button', p => p.title === c.supportSend),
      earlier: find(tree, 'Button', p => p.title === c.supportEarlier) };
  }
  const type = text => render().field.onChangeText(text);
  return { type, render, calls, durable,
    thread(id) { data = { thread: { id, status: 'open' }, messages: [{ id: 51, mine: true, body: 'Latest', createdAt: 100 }], more: true }; },
    bumpRevision() { sessionRev += 1; },
    accept(index) { const call = calls[index]; call.deferred.resolve(call.reply); },
    lose(index) { calls[index].deferred.reject(new Error('Losing a successful reply')); } };
}
test('support history fences double taps, ignores stale replies and releases the current page', async () => {
  const m = supportHarness('ar');
  m.thread(1);
  const press = m.render().earlier.onPress;
  const first = press();
  await press();
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0].path, '/support/thread?before=51');
  assert.equal(m.render().earlier.loading, true);
  m.thread(2);
  const second = m.render().earlier.onPress();
  m.accept(0); await first;
  assert.equal(m.render().earlier.loading, true);
  m.bumpRevision();
  m.accept(1); await second;
  assert.equal(m.render().earlier.loading, false);
  const retry = m.render().earlier.onPress();
  m.accept(2); await retry;
  assert.equal(m.render().earlier, undefined);
});
for (const language of ['en', 'ar']) {
  test(`${language}: editing then restoring the same text during a lost support reply does not create another durable message`, async () => {
    const m = supportHarness(language), text = language === 'ar' ? 'رسالة عن التوصيل' : 'Question about the delivery';
    m.type(text);
    const sent = m.render().send.onPress();
    assert.equal(m.calls.length, 1);
    m.type(`${text}!`); m.type(text); // same intent restored while the response is still outstanding
    m.lose(0); await sent;
    const retry = m.render().send.onPress();
    m.accept(1); await retry;
    assert.equal(m.calls[1].body.requestId, m.calls[0].body.requestId, 'retry kept the immutable body’s original request id');
    assert.equal(m.durable.size, 1);
    assert.equal(m.render().field.value, '');
    // A new deliberate identical message after the acknowledged reply is still allowed.
    m.type(text);
    const next = m.render().send.onPress(); m.accept(2); await next;
    assert.notEqual(m.calls[2].body.requestId, m.calls[0].body.requestId);
    assert.equal(m.durable.size, 2);
  });
  test(`${language}: two presses from the same support render start only one send and a later explicit send works`, async () => {
    const m = supportHarness(language);
    m.type('One fictional support message');
    const press = m.render().send.onPress;
    const a = press(), b = press();
    const count = m.calls.length;
    for (let i = 0; i < count; i++) m.accept(i);
    await Promise.all([a, b]);
    assert.equal(count, 1, 'same-render presses must be fenced before the busy render');
    assert.equal(m.durable.size, 1);
    m.type('A different fictional message');
    const next = m.render().send.onPress(); m.accept(1); await next;
    assert.equal(m.durable.size, 2);
  });
}
for (const language of ['en', 'ar']) {
  test(`${language}: successful support acknowledgement fences stale send callback and preserves a genuinely new draft`, async () => {
    const m = supportHarness(language);
    m.type('Fictional first message');
    const stale = m.render().send.onPress;
    const first = stale(); m.accept(0); await first;
    const afterAck = stale(); // old callback sees old props, not a new intent
    const count = m.calls.length;
    for (let i = 1; i < count; i++) m.accept(i); // finish even the negative-control duplicate before asserting
    await afterAck;
    assert.equal(count, 1);
    assert.equal(m.render().field.value, '');
    m.type('Fictional second message');
    const second = m.render().send.onPress();
    m.type('Fictional next draft');
    m.accept(1); await second;
    assert.equal(m.render().field.value, 'Fictional next draft');
    const third = m.render().send.onPress(); m.accept(2); await third;
    assert.equal(m.durable.size, 3);
    assert.deepEqual(m.calls.map(x => x.body.body), ['Fictional first message', 'Fictional second message', 'Fictional next draft']);
  });
  test(`${language}: same-user profile switch during send clears busy so Send does not stay stuck loading`, async () => {
    const m = supportHarness(language);
    m.type('Message before profile switch');
    const inflight = m.render().send.onPress();
    assert.equal(m.render().send.loading, true);
    m.bumpRevision();
    m.accept(0); await inflight;
    assert.equal(m.render().send.loading, false, 'busy must reset even when apiSessionRevision() changed on the same mounted SupportThread');
  });
}
