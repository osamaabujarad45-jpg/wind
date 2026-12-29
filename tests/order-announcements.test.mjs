import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy, statusText } from '../src/copy.ts';
import { aloud } from '../src/model.ts';

const c = copy.en;
const customer = { id: 1, role: 'customer' };
const captain = { id: 2, role: 'driver' };
const order = { id: 9, customerId: customer.id, driverId: captain.id, status: 'assigned', service: 'parcel', safetyReport: null };
const report = (status, filedAt = 100) => ({
  ...order, safetyHold: status === 'open', safetyReport: { status, filedAt, kind: 'other', resolution: status === 'resolved' ? 'Called both' : null },
});
const loss = () => Promise.reject(new Error('Reply lost'));
const pending = () => Promise.withResolvers();
const send = (m, snapshot = order) => m.sendSafetyReport(snapshot, customer.id, c, m.revision(), { kind: 'other', note: '' });
const receipt = `${c.safetyReported}. ${c.safetyPaused}`;

// Same component harness pattern as the map lifecycle tests: execute the real TSX and effects, control the host clock,
// and keep the root subscription mounted while mounting/unmounting the order observer just like changing routes.
function harness(platform = 'web') {
  const notices = [], timers = new Map(), sessionListeners = new Set();
  let revision = 1, clock = 0, serial = 0, state, cursor;
  let request = () => { throw new Error('Unexpected request'); };
  const requests = [];
  const react = {
    useState(initial) {
      const slot = cursor++;
      if (!(slot in state.slots)) state.slots[slot] = initial();
      return [state.slots[slot]];
    },
    useRef(initial) { return state.slots[cursor++] ??= { current: initial }; },
    useEffect(effect, deps) {
      const slot = cursor++, old = state.slots[slot];
      if (!old || deps.some((value, i) => !Object.is(value, old[i]))) {
        state.slots[slot] = deps; state.effects.push(effect);
      }
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      return react.useRef({ subscribe, getSnapshot }).current.getSnapshot();
    },
  };
  const jsx = (type, props) => ({ type, props });
  const bridge = {
    apiSessionRevision: () => revision,
    subscribeApiSessionRevision(listener) { sessionListeners.add(listener); return () => sessionListeners.delete(listener); },
  };
  let finished;
  const screenReader = { announceForAccessibility: text => notices.push(text),
    announceForAccessibilityWithOptions: (text, options) => { assert.equal(options.queue, false); notices.push(text); },
    addEventListener: (_, listener) => { finished = listener; return { remove() {} }; } };
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', Text: 'Text', Platform: { OS: platform }, AccessibilityInfo: screenReader, StyleSheet: { create: value => value } },
    './api-client': bridge,
    './api': { ...bridge, ApiError: class extends Error {}, api: (path, body) => { requests.push({ path, body }); return request(path, body); } },
    './api-clock': { deadlineSeconds: (deadline, _journey, now = Date.now()) => Math.ceil(Math.max(0, deadline - now) / 1000) },
    './copy': { statusText },
    './text-scale': { maxScale: 2 },
    './model': { aloud },
  };
  function compile(name) {
    const exports = {};
    const source = readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    runInNewContext(compiled, {
      exports, require: name => modules[name],
      setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, at: clock + delay }); return id; },
      clearTimeout: id => timers.delete(id),
    }, { filename: name });
    return exports;
  }
  const root = modules['./announcements'] = compile('announcements.tsx');
  const observer = compile('order-announcements.ts');
  function render(instance, component) {
    state = instance; cursor = 0;
    const tree = component();
    for (const effect of instance.effects.splice(0)) effect();
    return tree;
  }
  const regionState = { slots: [], effects: [] };
  const region = () => render(regionState, root.AnnouncementRegion);
  const text = () => region()?.props.children.props.children;
  let orderState = { slots: [], effects: [] };
  const mounted = region();
  if (mounted) {
    assert.equal(mounted.props.accessibilityLiveRegion, 'polite');
    assert.equal(mounted.props['aria-atomic'], true);
    assert.equal(text(), '', 'the region mounts empty before any route publishes');
  }
  const site = regionState.slots[0].current;
  site.subscribe(() => { if (platform === 'web' && text()) notices.push(text()); });
  return {
    ...root, ...observer, region, text, finish: announcement => finished({ announcement }), revision: bridge.apiSessionRevision, notices, requests,
    route(handler) { request = handler; },
    signOut() { revision++; for (const listener of sessionListeners) listener(); },
    observe(snapshot = order, viewer = customer) { render(orderState, () => observer.useOrderAnnouncements(snapshot, viewer, c)); },
    leave() { orderState = { slots: [], effects: [] }; },
    tick(ms = 2000) {
      const end = clock + ms;
      while (timers.size) {
        const [id, timer] = [...timers].sort(([, a], [, b]) => a.at - b.at)[0];
        if (timer.at > end) break;
        timers.delete(id); clock = timer.at; timer.fn();
      }
      clock = end;
    },
  };
}

test('one rooted web region receives the successful send after leaving the order or opening Help', async () => {
  const source = readFileSync(new URL('../src/app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(source, /<ThemeProvider>\s*<AnnouncementRegion \/>[\s\S]*?<DriverWorkProvider><Routes \/>/);
  const m = harness();
  m.observe();
  const reply = pending();
  m.route(() => reply.promise);
  const inFlight = send(m);
  m.leave();
  assert.equal(m.region().type, 'View');
  reply.resolve(report('open'));
  await inFlight;
  m.tick(100);
  assert.deepEqual(m.notices, [receipt.replace(/\.$/, '')]);
  assert.notEqual(m.text(), c.safetyReported, 'exact visible text locators ignore the live-region copy');
  m.observe(report('open')); m.tick();
  assert.equal(m.notices.length, 1, 'reopening and ordinary polling do not repeat the receipt');
});

test('lost reply uses a read, and a poll arriving before either response still produces one receipt', async () => {
  const m = harness();
  const read = pending();
  m.route((_path, body) => body ? loss() : read.promise);
  m.observe();
  const inFlight = send(m);
  m.observe(report('open'));
  m.leave();
  read.resolve(report('open'));
  assert.equal((await inFlight).safetyReport.filedAt, 100);
  m.tick();
  assert.deepEqual(m.requests.map(x => !!x.body), [true, false], 'the uncertain POST is never retried');
  assert.deepEqual(m.notices, [receipt.replace(/\.$/, '')]);
});

test('a lost reply can precede the commit; the follow-up read works without the order screen', async () => {
  const m = harness();
  const initial = pending();
  let reads = 0;
  m.route((_path, body) => body ? loss() : ++reads === 1 ? initial.promise : Promise.resolve(report('open')));
  m.observe();
  const inFlight = send(m);
  m.leave();
  initial.resolve(order);
  await new Promise(resolve => setImmediate(resolve));
  m.tick(1000);
  await inFlight;
  m.tick();
  assert.deepEqual(m.requests.map(x => !!x.body), [true, false, false]);
  assert.deepEqual(m.notices, [receipt.replace(/\.$/, '')]);
});

test('when the network is still down, the ordinary order refresh confirms receipt later', async () => {
  const m = harness('android');
  m.observe();
  m.route(loss);
  await assert.rejects(send(m), /Reply lost/);
  assert.deepEqual(m.notices, []);
  m.observe(report('open')); m.observe(report('open'));
  assert.deepEqual(m.notices, [receipt]);
});

test('sign-out fences pending sends and removes private queued or displayed messages', async () => {
  const m = harness();
  const reply = pending();
  m.observe();
  m.route(() => reply.promise);
  const inFlight = send(m);
  m.announce('Private text from the old account');
  m.tick(100);
  assert.ok(m.text());
  m.observe(report('open')); // receipt is queued behind the older text
  m.signOut();
  assert.equal(m.text(), '');
  m.leave();
  reply.reject(new Error('Reply lost'));
  assert.equal(await inFlight, undefined);
  m.observe({ ...order, safetyHold: true }, captain);
  m.tick();
  assert.deepEqual(m.notices, ['Private text from the old account.', c.safetyPaused.replace(/\.$/, '')]);
  m.signOut(); m.leave();
  m.observe(report('resolved'));
  m.tick();
  assert.equal(m.notices.at(-1), `${c.safetyReported}. ${c.safetyResolved}.`, 'the original reporter hears the confirmed and resolved report upon return');
  assert.equal(m.requests.length, 1, 'sign-out does not start a reconciliation as another account');
});

test('switching to Shop while a Personal order stays mounted discards its pause and receipt', () => {
  const shop = { ...customer, accountMode: 'shop' };
  const heard = [];
  for (const snapshot of [{ ...order, safetyHold: true }, report('open')]) {
    const m = harness();
    m.observe(snapshot, { ...customer, accountMode: 'personal' });
    m.signOut(); // same API-revision invalidation as a profile switch
    m.observe(snapshot, shop);
    m.observe({ ...snapshot }, shop);
    m.tick();
    heard.push(...m.notices);
  }
  assert.deepEqual(heard, [], 'the old screen cannot requeue private text in the new revision');
  const source = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  assert.match(source, /<OrderDetail key=\{[^\n]*accountProfile\?\.revision/, 'the detail mounts with a fresh read when the profile revision changes');
});

test('iOS keeps waiting messages in the current session until dispatch', () => {
  const m = harness('ios');
  m.announce('First');
  m.announce('Private pending message');
  m.tick(100);
  assert.deepEqual(m.notices, ['First']);
  m.signOut();
  m.announce('First');
  m.finish('First'); // the previous session's native completion arrives before this post
  m.tick(100);
  assert.deepEqual(m.notices, ['First', 'First']);
  m.finish('First');
  m.tick(60000);
  assert.deepEqual(m.notices, ['First', 'First']);
});

test('a notice with direction marks or extra spaces is spoken clean and still finishes on iOS', () => {
  const m = harness('ios');
  m.announce('⁨Layla⁩:  on  the way‏ ');
  m.announce('Next');
  m.tick(100);
  assert.deepEqual(m.notices, ['Layla: on the way'], 'VoiceOver gets the words alone');
  m.finish('Layla: on the way'); // iOS echoes the string it spoke
  m.tick(100);
  assert.deepEqual(m.notices, ['Layla: on the way', 'Next'], 'the queue moves on without waiting for the fallback');
  m.announce('⁨⁩  ');
  m.tick(60000);
  assert.deepEqual(m.notices, ['Layla: on the way', 'Next'], 'a notice of marks and spaces says nothing');
  const web = harness('web');
  web.announce('⁦TK-12⁩ ready');
  web.tick(2000);
  assert.deepEqual(web.notices, ['TK-12 ready.'], 'the web live region reads the cleaned words');
});

test('a resolved-before-return receipt is new even when its kind and resolution match the previous report', async () => {
  const m = harness('ios');
  m.observe(report('resolved', 100));
  m.route((_path, body) => body ? loss() : Promise.resolve(report('resolved', 101)));
  assert.equal((await send(m, report('resolved', 100))).safetyReport.filedAt, 101);
  m.observe(report('resolved', 101));
  m.tick(60000);
  assert.deepEqual(m.notices, Array(2).fill(`${c.safetyReported}. ${c.safetyResolved}`));
});

test('older server still announces a successful send without a filing time', async () => {
  const m = harness('android');
  const older = report('open');
  delete older.safetyReport.filedAt;
  m.route(() => Promise.resolve(older));
  m.observe(older);
  assert.deepEqual(m.notices, []);
  await send(m);
  assert.deepEqual(m.notices, [receipt]);
});

test('status, arrival, takeover and proposal speak once with the viewer’s wording', () => {
  const m = harness('android');
  const ride = { ...order, service: 'ride' };
  m.observe(ride); m.observe({ ...ride });
  assert.deepEqual(m.notices, [], 'first load and unchanged polls stay silent');
  const arrived = { ...ride, ride: { arrivedAt: 42 } };
  m.observe(arrived);
  assert.deepEqual(m.notices, [statusText(c, arrived)]);
  const proposed = { ...arrived, destinationChange: { id: 'p1' } };
  m.observe(proposed); m.observe({ ...proposed });
  assert.equal(m.notices.at(-1), c.destinationWaiting);
  const other = { ...proposed, id: 10 };
  m.observe(other, captain);
  assert.equal(m.notices.length, 2, 'a new order establishes its own baseline');
  const underway = { ...other, status: 'in_transit', destinationChange: { id: 'p2' } };
  m.observe(underway, captain);
  assert.equal(m.notices.at(-1), `${statusText(c, underway, true)} ${c.destinationDriverRequest}`);
  const returned = { ...other, service: 'shop', status: 'returning' };
  m.observe(returned, captain);
  const takeover = { ...returned, supportHasGoods: true };
  m.observe(takeover, captain);
  assert.equal(m.notices.at(-1), c.returning_support, 'custody changes even while the trip status stays returning');
});

test('pickup proposals announce the driver who must decide and a pickup-specific waiting state', () => {
  const pickupPoint = { latitude: 31.9, longitude: 35.2 };
  const proposal = { id: 'pickup-1', point: { latitude: 31.9, longitude: 35.2 }, note: 'Side gate', expiresAt: Date.now() + 60_000 };
  const displayable = { ...order, pickupPoint };
  const customerRun = harness('android');
  customerRun.observe(displayable, customer);
  customerRun.observe({ ...displayable, pendingPickup: proposal }, customer);
  assert.equal(customerRun.notices.at(-1), c.pickupWaiting);

  const driverRun = harness('android');
  driverRun.observe(displayable, captain);
  driverRun.observe({ ...displayable, pendingPickup: proposal }, captain);
  assert.equal(driverRun.notices.at(-1), c.pickupDriverRequest);

  const combined = harness('android');
  combined.observe(displayable, captain);
  combined.observe({ ...displayable, destinationChange: { id: 'destination-1' }, pendingPickup: proposal }, captain);
  assert.equal(combined.notices.at(-1), `${c.destinationDriverRequest} ${c.pickupDriverRequest}`);

  const expired = harness('android');
  expired.observe(displayable, customer);
  expired.observe({ ...displayable, pendingPickup: { ...proposal, expiresAt: Date.now() - 1 } }, customer);
  assert.deepEqual(expired.notices, [], 'expired pickup proposals are not announced');

  const unpinned = harness('android');
  unpinned.observe(order, customer);
  unpinned.observe({ ...order, pendingPickup: proposal }, customer);
  assert.deepEqual(unpinned.notices, [], 'pickup proposals without a visible pickup pin are not announced');
});
