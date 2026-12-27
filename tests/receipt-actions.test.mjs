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
  const jsx = (type, props, key) => ({ type, props, key });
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
    '../ui': { ...ui, fill, haptic: { success() {}, error() {} }, useCopy: () => ({ c, err: error => error?.message || 'lost reply', rtl: language === 'ar' }) },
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
  function messageIds(tree, ids = []) {
    if (!tree || typeof tree !== 'object') return ids;
    if (Array.isArray(tree)) { for (const child of tree) messageIds(child, ids); return ids; }
    if (tree.type === 'View' && tree.props.accessible) ids.push(tree.key);
    return messageIds(tree.props?.children, ids);
  }
  function messageErrors(tree, errors = []) {
    if (!tree || typeof tree !== 'object') return errors;
    if (Array.isArray(tree)) { for (const child of tree) messageErrors(child, errors); return errors; }
    if (tree.type === 'ErrorText' && tree.props.children) errors.push(tree.props.children);
    messageErrors(tree.props?.footer, errors);
    return messageErrors(tree.props?.children, errors);
  }
  function render() {
    cursor = 0;
    const tree = exports.default().type();
    for (const effect of effects.splice(0)) effect();
    return { field: find(tree, 'Field', () => true), send: find(tree, 'Button', p => p.title === c.supportSend),
      earlier: find(tree, 'Button', p => p.title === c.supportEarlier), messageIds: messageIds(tree), errors: messageErrors(tree) };
  }
  const type = text => render().field.onChangeText(text);
  return { type, render, calls, durable,
    thread(id) { data = { thread: { id, status: 'open' }, messages: [{ id: 51, mine: true, body: 'Latest', createdAt: 100 }], more: true }; },
    poll(next) { data = next; },
    bumpRevision() { sessionRev += 1; },
    accept(index, reply = calls[index].reply) { calls[index].deferred.resolve(reply); },
    lose(index, message = 'Losing a successful reply') { calls[index].deferred.reject(new Error(message)); } };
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

// The real endpoint returns up to 50 messages in ascending id order; polling can move this window while an earlier
// request is outstanding. Exercise both the page's cursor and the actual rendered bubble identities.
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
const supportPage = (thread, first, last, more) => ({
  thread: { id: thread, status: 'open', orderId: null },
  messages: range(first, last).map(id => ({ id, fromStaff: id % 2 === 0, mine: id % 2 !== 0,
    body: `Fictional message ${id}`, orderId: null, createdAt: id })),
  more,
});
for (const language of ['en', 'ar']) {
  test(`${language}: earlier pages retain the sliding polled window in order, with no gaps or duplicate bubbles`, async () => {
    const m = supportHarness(language);
    m.poll(supportPage(1, 101, 150, true));
    const first = m.render().earlier.onPress();
    assert.equal(m.calls[0].path, '/support/thread?before=101');
    m.poll(supportPage(1, 104, 153, true));
    const during = m.render().messageIds;
    m.accept(0, supportPage(1, 51, 100, true)); await first;
    const next = m.render(), afterFirst = next.messageIds;
    const second = next.earlier.onPress();
    assert.equal(m.calls[1].path, '/support/thread?before=51');
    m.poll(supportPage(1, 106, 155, true));
    const duringSecond = m.render().messageIds;
    m.accept(1, supportPage(1, 1, 50, false)); await second;
    const afterSecond = m.render();
    m.poll(supportPage(1, 110, 159, true));
    const afterPoll = m.render();
    assert.equal(afterSecond.earlier, undefined, 'the real oldest page exhausted the earlier cursor');
    assert.equal(afterPoll.earlier, undefined, 'the latest page may still report more, but the history is complete');
    assert.deepEqual(during, range(101, 153), 'the pending page must not lose the displaced start of the latest window');
    assert.deepEqual(afterFirst, range(51, 153));
    assert.deepEqual(duringSecond, range(51, 155));
    assert.deepEqual(afterSecond.messageIds, range(1, 155));
    assert.deepEqual(afterPoll.messageIds, range(1, 159));
  });
  test(`${language}: steady latest polling stays bounded until history is requested, and a new thread resets history`, async () => {
    const m = supportHarness(language);
    m.poll(supportPage(1, 51, 100, true)); m.render();
    m.poll(supportPage(1, 53, 102, true));
    assert.deepEqual(m.render().messageIds, range(53, 102));
    const load = m.render().earlier.onPress();
    m.accept(0, supportPage(1, 3, 52, true)); await load;
    assert.deepEqual(m.render().messageIds, range(3, 102));
    const stale = m.render().earlier.onPress();
    m.poll(supportPage(2, 201, 250, true)); m.render();
    const next = m.render().earlier.onPress();
    m.accept(1, supportPage(1, 1, 2, false)); await stale;
    assert.equal(m.render().earlier.loading, true, 'stale completion cannot release the new thread page');
    m.accept(2, supportPage(2, 199, 200, false)); await next;
    assert.deepEqual(m.render().messageIds, range(199, 250));
    assert.equal(m.render().earlier, undefined);
  });
}

for (const language of ['en', 'ar']) {
  test(`${language}: a disjoint latest window reopens the earlier action and fills by explicit bounded pages`, async () => {
    const m = supportHarness(language);
    m.poll(supportPage(7, 51, 100, true));
    const history = m.render().earlier.onPress();
    m.accept(0, supportPage(7, 1, 50, false)); await history;
    assert.deepEqual(m.render().messageIds, range(1, 100)); assert.equal(m.render().earlier, undefined);
    m.poll(supportPage(7, 171, 220, true));
    const gap = m.render();
    assert.equal(m.calls.length, 1, 'polling does not automatically fetch earlier pages');
    assert.deepEqual(gap.messageIds, [...range(1, 100), ...range(171, 220)]);
    assert.ok(gap.earlier, 'disjoint window has an unresolved gap even when oldest history is complete');
    const first = gap.earlier.onPress(); assert.equal(m.calls[1].path, '/support/thread?before=171');
    m.accept(1, supportPage(7, 121, 170, true)); await first;
    assert.deepEqual(m.render().messageIds, [...range(1, 100), ...range(121, 220)]);
    const second = m.render().earlier.onPress(); assert.equal(m.calls[2].path, '/support/thread?before=121');
    m.accept(2, supportPage(7, 71, 120, true)); await second;
    const done = m.render(); assert.deepEqual(done.messageIds, range(1, 220)); assert.equal(done.earlier, undefined);
    assert.equal(m.calls.length, 3, 'each explicit Earlier request fetches exactly one page');
  });
  test(`${language}: paging retry clears only its own error, not an outstanding send failure`, async () => {
    const m = supportHarness(language); m.poll(supportPage(7, 51, 100, true));
    const first = m.render().earlier.onPress(); m.lose(0, 'Earlier page unavailable'); await first;
    assert.ok(m.render().errors.includes('Earlier page unavailable'));
    m.type('Fictional send'); const send = m.render().send.onPress(); m.lose(1, 'Send still unavailable'); await send;
    const concurrent = m.render(); assert.ok(concurrent.errors.includes('Earlier page unavailable')); assert.ok(concurrent.errors.includes('Send still unavailable'));
    const retry = m.render().earlier.onPress(); m.accept(2, supportPage(7, 1, 50, false)); await retry;
    const after = m.render(); assert.ok(!after.errors.includes('Earlier page unavailable')); assert.ok(after.errors.includes('Send still unavailable'));
    assert.deepEqual(after.messageIds, range(1, 100)); assert.equal(after.earlier, undefined);
  });
}

test('sparse ID windows and a second long reconnect during paging recover in newest-gap order', async () => {
  const m = supportHarness('en');
  const sparse = (first, last, more) => ({ ...supportPage(8, first, last, more), messages: supportPage(8, first, last, more).messages.map(row => ({ ...row, id: row.id * 2 + 1 })) });
  const ids = (first, last) => range(first, last).map(id => id * 2 + 1);
  m.poll(sparse(51, 100, true)); let pending = m.render().earlier.onPress(); m.accept(0, sparse(1, 50, false)); await pending;
  m.poll(sparse(171, 220, true)); pending = m.render().earlier.onPress(); assert.equal(m.calls[1].path, '/support/thread?before=343');
  m.poll(sparse(271, 320, true)); m.render();
  m.accept(1, sparse(121, 170, true)); await pending;
  assert.deepEqual(m.render().messageIds, [...ids(1, 100), ...ids(121, 220), ...ids(271, 320)]);
  pending = m.render().earlier.onPress(); assert.equal(m.calls[2].path, '/support/thread?before=543');
  m.accept(2, sparse(221, 270, true)); await pending;
  // This window is adjacent in thread order, but no exact overlap proves the connection to earlier known rows yet.
  pending = m.render().earlier.onPress(); assert.equal(m.calls[3].path, '/support/thread?before=443');
  m.accept(3, sparse(171, 220, true)); await pending;
  pending = m.render().earlier.onPress(); assert.equal(m.calls[4].path, '/support/thread?before=243');
  m.accept(4, sparse(71, 120, true)); await pending;
  const final = m.render(); assert.deepEqual(final.messageIds, ids(1, 320)); assert.equal(final.earlier, undefined);
});

test('acknowledged earlier retry removes an earlier-only failure', async () => {
  const m = supportHarness('en'); m.poll(supportPage(7, 51, 100, true));
  const first = m.render().earlier.onPress(); m.lose(0, 'Earlier page unavailable'); await first;
  assert.ok(m.render().errors.includes('Earlier page unavailable'));
  const retry = m.render().earlier.onPress(); m.accept(1, supportPage(7, 1, 50, false)); await retry;
  assert.ok(!m.render().errors.includes('Earlier page unavailable'));
});
