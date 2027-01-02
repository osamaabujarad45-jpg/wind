import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accountOutboxStore, clearAccountOutboxStore, delivered, dropAccountOutboxStore, MAX_UNSENT, outboxKey, outboxStore, queue, readOutbox, sendText, undeliverable, UNSENT_TTL_MS, without } from '../src/chat-outbox.ts';
import { lastTheirs, newFromThem, readUpTo } from '../src/chat-unread.ts';
import { copy } from '../src/copy.ts';

// Unsent chat texts survive a lost reply and a restart with the id they were first sent with, so a resend is replayed
// by the server, never posted twice; nothing is dropped silently.
const order = 7;
let { list, entry: a } = queue([], order, 'On my way', 1_000, 40);
({ list } = queue(list, order, 'Gate 2', 2_000, 41));
assert.equal(queue(list, order, 'On my way', 3_000, 41).entry.requestId, a.requestId, 'an unsent text sent again retries the same entry');
assert.notEqual(queue(list, 8, 'On my way', 3_000, 41).entry.requestId, a.requestId, 'the same words in another order are another message');
assert.deepEqual(readOutbox(JSON.parse(JSON.stringify(list)), 5_000), list, 'what is saved reads back the same');
assert.deepEqual(readOutbox(list, 1_000 + UNSENT_TTL_MS), [{ ...list[1] }].filter(u => 1_000 + UNSENT_TTL_MS - u.at < UNSENT_TTL_MS), 'a day-old text is pruned');
assert.deepEqual(readOutbox('nope', 0), []);
const [uncertain, emptyHistory] = readOutbox([{ ...a, afterId: -1 }, { ...list[1], afterId: 0 }], 5_000);
assert.deepEqual(uncertain, { ...a, afterId: null }, 'keep the retry ID when the history cursor is damaged');
assert.deepEqual(delivered([uncertain], order, [{ id: 1, mine: true, body: a.body }]), [], 'an older identical message cannot clear the retry');
assert.equal(emptyHistory.afterId, 0, 'zero represents a loaded, empty history');
assert.deepEqual(readOutbox([{ ...a, requestId: [a.requestId] }, { ...a, requestId: { toString: null } }, a], 5_000), [a],
  'malformed request IDs cannot block the next valid message');
assert.deepEqual(readOutbox([{ requestId: 'x', orderId: 7, body: 'a', at: 1, afterId: null }, null], 2), [], 'damaged entries never block the chat');
// A full outbox refuses the new text instead of evicting an old one.
let many = [];
for (let i = 0; i < MAX_UNSENT; i++) many = queue(many, order, `m${i}`, i, null).list;
assert.equal(queue(many, order, 'one more', 9, null), null);
assert.equal(outboxKey(4), 'chatOutbox.4');
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const firstScreen = accountOutboxStore(9001, io, () => 2_000);
  const secondScreen = accountOutboxStore(9001, io, () => 2_000);
  assert.strictEqual(firstScreen, secondScreen, 'all mounted orders for an account share one outbox store');
  await firstScreen.load();
  const pending = queue([], 701, 'Gate code', 1_000, null).list;
  await firstScreen.save(pending);
  await secondScreen.save(queue(secondScreen.list, 702, 'Front door', 1_001, null).list);
  assert.deepEqual(JSON.parse(saved).map(u => u.orderId), [701, 702], 'one order cannot overwrite another order pending in the same account');
}
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const firstTab = outboxStore(io, () => 2_000);
  const secondTab = outboxStore(io, () => 2_000);
  await firstTab.load(); await secondTab.load();
  const fromSecondTab = queue([], 708, 'Other tab', 1_500, null).list;
  await secondTab.save(fromSecondTab);
  assert.deepEqual((await firstTab.load()).map(entry => entry.body), ['Other tab'], 'a mounted tab refreshes entries saved by another tab');
}
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const firstTab = outboxStore(io, () => 2_000);
  const secondTab = outboxStore(io, () => 2_000);
  await firstTab.load(); await secondTab.load();
  const entry = queue([], 711, 'Discarded in another tab', 1_500, null).list;
  await secondTab.save(entry);
  await firstTab.load();
  await secondTab.save([]);
  assert.deepEqual(await firstTab.load(), [], 'a mounted tab drops an entry discarded by another tab');
  assert.deepEqual(await outboxStore(io, () => 2_000).load(), [], 'a discarded entry is not resurrected for a fresh tab');
}
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const firstTab = outboxStore(io, () => 2_000);
  const secondTab = outboxStore(io, () => 2_000);
  await firstTab.load(); await secondTab.load();
  const old = queue([], 714, 'Stale tab text', 1_500, null).list;
  await secondTab.save(old);
  await firstTab.load();
  await secondTab.save([]);
  const fresh = queue(firstTab.list, 715, 'New text', 1_501, null).list;
  await firstTab.save(fresh);
  assert.deepEqual(JSON.parse(saved).map(entry => entry.body), ['New text'], 'a stale tab save cannot resurrect a cross-tab discard');
}
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const firstTab = outboxStore(io, () => 2_000);
  const secondTab = outboxStore(io, () => 2_000);
  await firstTab.load(); await secondTab.load();
  const first = queue([], 712, 'First concurrent save', 1_500, null).list;
  const second = queue([], 713, 'Second concurrent save', 1_501, null).list;
  await Promise.all([firstTab.save(first), secondTab.save(second)]);
  assert.deepEqual(JSON.parse(saved).map(entry => entry.orderId).sort(), [712, 713], 'concurrent tab saves merge under the outbox lock');
}
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const store = accountOutboxStore(9002, io, () => 2_000);
  await store.load();
  const entry = queue([], 703, 'Private gate', 1_000, null).list;
  const pendingWrite = store.save(entry);
  await clearAccountOutboxStore(9002);
  await pendingWrite;
  assert.equal(saved, null, 'a late write from a signed-out screen cannot resurrect private text');
  const fresh = accountOutboxStore(9002, io, () => 2_000);
  assert.deepEqual(await fresh.load(), [], 'the next session starts with a clean account outbox');
}
{
  const before = queue([], order, 'Gate', 1000, 40, '11:100').entry;
  const restored = readOutbox(JSON.parse(JSON.stringify([before])), 2000);
  assert.equal(queue(restored, order, 'Gate', 2100, 40, '11:100').entry.requestId, before.requestId);
  for (const next of ['12:200', '11:300']) {
    const replacement = queue(restored, order, 'Gate', 2200, 40, next);
    assert.notEqual(replacement.entry.requestId, before.requestId);
    assert.deepEqual(delivered(replacement.list, order, [{ id: 41, mine: true, body: 'Gate' }], next), [replacement.entry]);
  }
  assert.notEqual(queue([a], order, a.body, 2200, 40, '11:100').entry.requestId, a.requestId, 'never infer a legacy recipient');
  const malformed = { ...a, assignment: 123 };
  assert.notEqual(queue([malformed], order, a.body, 2200, 40, '11:100').entry.requestId, a.requestId, 'malformed assignment never matches a live assignment');
  assert.deepEqual(delivered([malformed], order, [{ id: 41, mine: true, body: a.body }], '11:100'), [], 'malformed assignment cannot be cleared by a live thread');
}

// Delivery is inferred only from a message newer than everything on screen when the text was queued.
const sentEarlier = { id: 40, mine: true, body: 'On my way' };
assert.deepEqual(delivered(list, order, [sentEarlier]), [], 'the same words sent and delivered earlier never clear a new unsent copy');
assert.deepEqual(delivered(list, order, [sentEarlier, { id: 42, mine: true, body: 'On my way' }]).map(u => u.body), ['On my way']);
assert.deepEqual(delivered(list, order, [{ id: 99, mine: false, body: 'Gate 2' }]), [], 'the other side typing the same words is not mine');
assert.deepEqual(delivered([{ ...a, afterId: null }], order, [{ id: 99, mine: true, body: 'On my way' }]), [], 'no history on screen: left for a resend');
assert.deepEqual(delivered([{ ...a, afterId: null, at: 5_000 }], order, [{ id: 99, mine: true, body: 'On my way', createdAt: 4_999 }]), [], 'older timestamped message does not clear pre-history send');
assert.deepEqual(delivered([{ ...a, afterId: null, at: 5_000 }], order, [{ id: 99, mine: true, body: 'On my way', createdAt: 5_000 }]).map(u => u.requestId), [a.requestId], 'confirmed message at/after pre-history send reconciles without duplicate');

// Only a refusal of the message itself drops it; a lost reply, a timeout or a session problem keeps it.
for (const status of [400, 403, 404, 409]) assert.equal(undeliverable({ status }), true, String(status));
for (const status of [undefined, 0, 401, 408, 429, 500, 503]) assert.equal(undeliverable({ status }), false, String(status));

// sendText: saved before the request, cleared on success, kept on a lost reply, dropped (and reported) on a refusal.
const failing = status => async () => { throw Object.assign(new Error('x'), { status }); };
const run = async (post, { durable = true, start = [] } = {}) => {
  const saves = [];
  const outcome = await sendText({ list: start, orderId: order, body: 'Hello', now: 10, afterId: 5,
    save: async l => { saves.push(l.map(u => u.body)); return durable; }, post });
  return { outcome, saves };
};
{ let seen; const { outcome, saves } = await run(async entry => { seen = entry; return ['reply']; });
  assert.equal(outcome.state, 'sent'); assert.deepEqual(outcome.reply, ['reply']);
  assert.deepEqual(saves, [['Hello'], []], 'saved before the request, cleared after it');
  assert.equal(seen.body, 'Hello'); }
{ const { outcome, saves } = await run(failing(undefined));
  assert.equal(outcome.state, 'unsent'); assert.equal(outcome.durable, true); assert.deepEqual(outcome.list.map(u => u.body), ['Hello']);
  assert.deepEqual(saves, [['Hello']], 'a lost reply keeps the saved text'); }
{ const { outcome } = await run(failing(503), { durable: false });
  assert.equal(outcome.durable, false, 'the screen keeps the draft when the text is only in memory'); }
{ const { outcome, saves } = await run(failing(409));
  assert.equal(outcome.state, 'refused'); assert.deepEqual(outcome.list, []); assert.deepEqual(saves, [['Hello'], []]); }
{ const { outcome } = await run(async () => [], { start: many });
  assert.equal(outcome.state, 'full'); }

// A late response from the old assignment must not wipe a message saved by its replacement.
for (const refused of [true, false]) {
  let saved = null;
  const store = outboxStore({ read: async () => saved, write: async raw => { saved = raw; } }, () => 5_000);
  await store.load();
  const result = await sendText({
    list: store.list, latest: () => store.list, save: next => store.save(next),
    orderId: order, body: 'Gate', now: 1000, afterId: 40, assignment: '11:100',
    post: async () => {
      await store.save(queue(store.list, order, 'Gate', 2000, 0, '12:200').list);
      if (refused) throw Object.assign(new Error('assignment changed'), { status: 409 });
      return [];
    },
  });
  assert.equal(result.state, refused ? 'refused' : 'sent');
  assert.deepEqual((await store.load()).map(u => u.assignment), ['12:200']);
}

// CL-06: sendText with latest() never overwrites concurrent updates or resurrects delivered entries.
{
  const other = queue([], order, 'Other', 1, 1).entry;
  const loaded = queue([], order, 'Loaded', 2, 2).entry;
  let live = [other];
  const saves = [];
  const sent = await sendText({
    list: live, orderId: order, body: 'New', now: 10, afterId: 5,
    latest: () => live,
    save: async l => { live = l; saves.push(l.map(u => u.body)); return true; },
    post: async () => {
      // Simulate 5s poll removing 'Other' and store.load() surfacing 'Loaded' while POST is in flight.
      live = live.filter(u => u.requestId !== other.requestId).concat(loaded);
      return ['reply'];
    },
  });
  assert.equal(sent.state, 'sent');
  assert.deepEqual(sent.list.map(u => u.body), ['Loaded'], 'sent removes only its own id from live list');
  assert.deepEqual(saves.at(-1), ['Loaded']);
}
{
  const other = queue([], order, 'Other', 1, 1).entry;
  let live = [other];
  const refused = await sendText({
    list: live, orderId: order, body: 'Rejected', now: 10, afterId: 5,
    latest: () => live,
    save: async l => { live = l; return true; },
    post: async () => {
      live = live.filter(u => u.requestId !== other.requestId);
      throw Object.assign(new Error('conflict'), { status: 409 });
    },
  });
  assert.equal(refused.state, 'refused');
  assert.deepEqual(refused.list, [], 'refused does not resurrect concurrently delivered entry');
}
{
  const other = queue([], order, 'Other', 1, 1).entry;
  let live = [other];
  const unsent = await sendText({
    list: live, orderId: order, body: 'Flaky', now: 10, afterId: 5,
    latest: () => live,
    save: async l => { live = l; return true; },
    post: async () => {
      live = live.filter(u => u.requestId !== other.requestId);
      throw Object.assign(new Error('timeout'), { status: 503 });
    },
  });
  assert.equal(unsent.state, 'unsent');
  assert.deepEqual(unsent.list.map(u => u.body), ['Flaky'], 'unsent preserves live list without resurrecting delivered entry');
}

// The store never writes over a record it could not read, and writes in order.
{ const writes = [];
  const broken = outboxStore({ read: async () => { throw new Error('locked'); }, write: async v => { writes.push(v); } }, () => 0);
  await broken.load();
  assert.equal(await broken.save([a]), false, 'unread record: memory only');
  assert.deepEqual(writes, []);
   let durable = JSON.stringify([a]);
   const store = outboxStore({ read: async () => durable, write: async v => { await new Promise(r => setTimeout(r, v ? 5 : 0)); durable = v; writes.push(v); } }, () => 2_000);
  assert.deepEqual((await store.load()).map(u => u.body), ['On my way']);
  const first = store.save([a, list[1]]), second = store.save([]);
  assert.deepEqual([await first, await second], [true, true]);
  assert.deepEqual(writes.map(w => w && JSON.parse(w).length), [2, null], 'the later write lands last');
  assert.deepEqual(without(list, a.requestId).map(u => u.body), ['Gate 2']); }

// A broken read leaves the chat usable in memory, and a later successful read merges the disk and memory queues by request ID.
{
  let readable = false;
  const disk = JSON.stringify([a]);
  const memory = { ...a, body: 'Memory override' };
  const memoryOnly = queue([], 704, 'Memory-only', 1_500, null).entry;
  let durable = disk;
  const store = outboxStore({ read: async () => { if (!readable) throw new Error('damaged'); return durable; }, write: async value => { durable = value; } }, () => 2_000);
  await store.load();
  assert.equal(store.ready, true, 'an unreadable record still completes the load for the chat UI');
  assert.equal(await store.save([memory, memoryOnly]), false, 'memory queued while storage is unreadable is marked non-durable');
  readable = true;
  assert.deepEqual((await store.load()).map(u => u.body), ['Memory override', 'Memory-only'], 'a recovery read merges entries and live data wins for a duplicate request ID');
  const afterRecovery = outboxStore({ read: async () => durable, write: async value => { durable = value; } }, () => 2_000);
  assert.deepEqual((await afterRecovery.load()).map(u => u.body), ['Memory override', 'Memory-only'], 'a recovery merge is durable for the next session');
}

// A legacy record can exceed the current queue cap, but valid unexpired entries are never silently dropped on read.
{
  const legacy = Array.from({ length: MAX_UNSENT + 2 }, (_, i) => ({ ...a, requestId: `${String(i + 1).padStart(8, '0')}-0000-0000-0000-000000000000`, body: `legacy-${i}`, at: i }));
  assert.equal(readOutbox(legacy, 2_000).length, MAX_UNSENT + 2, 'reading a legacy full outbox preserves every unexpired entry');
}

// A mounted account store reapplies the 24-hour expiry and queue() also filters a stale in-memory list before counting slots.
{
  let now = 1_000;
  const old = { ...a, at: now };
  let saved = JSON.stringify([old]);
  const store = outboxStore({ read: async () => saved, write: async value => { saved = value; } }, () => now);
  await store.load();
  now += UNSENT_TTL_MS;
  assert.deepEqual(await store.load(), [], 'expired entries disappear without remounting the process');
  assert.equal(saved, null, 'refresh persists expiry cleanup instead of leaving private text on disk');
  assert.equal(queue([old], 705, 'Fresh', now, null).list.length, 1, 'an expired slot does not make the outbox appear full');
}

// Sign-out fences an in-flight write before a replacement store is allowed to read or write the same account key.
{
  let saved = null;
  let enterWrite;
  let releaseWrite;
  const entered = new Promise(resolve => { enterWrite = resolve; });
  const release = new Promise(resolve => { releaseWrite = resolve; });
  let reads = 0;
  const io = {
    read: async () => { reads++; return saved; },
    write: async value => { if (value) { enterWrite(); await release; } saved = value; },
  };
  const oldStore = accountOutboxStore(9100, io, () => 2_000);
  await oldStore.load();
  const pending = oldStore.save(queue([], 706, 'Old private text', 1_000, null).list);
  await entered;
  const clearing = clearAccountOutboxStore(9100);
  const fresh = accountOutboxStore(9100, io, () => 2_000);
  const freshLoad = fresh.load();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2, 'the replacement store cannot read while the old write and purge are fenced');
  releaseWrite();
  await Promise.all([pending, clearing, freshLoad]);
  assert.deepEqual(fresh.list, [], 'the replacement store waits for the old purge and starts empty');
  const replacement = queue([], 707, 'New session text', 1_001, null).list;
  assert.equal(await fresh.save(replacement), true);
  assert.deepEqual(JSON.parse(saved).map(u => u.body), ['New session text'], 'the old purge cannot erase a replacement write');
}

// A replacement store cannot start its read until the old store's in-flight read and purge both release.
{
  let saved = null;
  let reads = 0;
  let startRead;
  let releaseRead;
  const readStarted = new Promise(resolve => { startRead = resolve; });
  const readRelease = new Promise(resolve => { releaseRead = resolve; });
  const io = {
    read: async () => { reads++; startRead(); await readRelease; return saved; },
    write: async value => { saved = value; },
  };
  const oldStore = accountOutboxStore(9102, io, () => 2_000);
  const oldLoad = oldStore.load();
  await readStarted;
  const clearing = clearAccountOutboxStore(9102);
  const fresh = accountOutboxStore(9102, io, () => 2_000);
  const freshLoad = fresh.load();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1, 'a replacement store cannot read before the old in-flight read is released');
  releaseRead();
  await Promise.all([oldLoad, clearing, freshLoad]);
  assert.equal(reads, 2, 'the replacement read starts only after the old purge releases');
}

// A cross-tab sign-out drops this tab's memory but leaves the durable key for the replacement session.
{
  let saved = null;
  const io = { read: async () => saved, write: async value => { saved = value; } };
  const oldStore = accountOutboxStore(9101, io, () => 2_000);
  await oldStore.load();
  const entry = queue([], 709, 'Keep for replacement tab', 1_000, null).list;
  await oldStore.save(entry);
  await dropAccountOutboxStore(9101);
  const fresh = accountOutboxStore(9101, io, () => 2_000);
  assert.deepEqual((await fresh.load()).map(item => item.body), ['Keep for replacement tab'], 'cross-tab sign-out leaves the saved account key intact');
}
{
  let saved = JSON.stringify([queue([], 910, 'Before sign-out', 1_000, null).entry]);
  let allowWrite = true;
  let blockRead = false, releaseRead;
  const readRelease = new Promise(resolve => { releaseRead = resolve; });
  let readStartedResolve;
  const started = new Promise(resolve => { readStartedResolve = resolve; });
  const io = {
    read: async () => { if (blockRead) { readStartedResolve(); await readRelease; } return saved; },
    write: async value => { saved = value; },
    canWrite: () => allowWrite,
  };
  const store = outboxStore(io, () => 2_000);
  await store.load();
  blockRead = true;
  const pending = store.save(queue(store.list, 911, 'After sign-out', 1_001, null).list);
  await started;
  allowWrite = false;
  releaseRead();
  await pending;
  assert.deepEqual(JSON.parse(saved).map(item => item.body), ['Before sign-out'], 'a revoked session cannot resurrect an outbox entry after its storage token changes');
}
// A retirement that wins while canWrite is awaiting must fence both load and persist writes.
{
  const initial = JSON.stringify([{ ...queue([], 915, 'Expired', 2_000 - UNSENT_TTL_MS, null).entry }]);
  let saved = initial, enterCanWrite, release;
  const entered = new Promise(resolve => { enterCanWrite = resolve; });
  const canWrite = new Promise(resolve => { release = resolve; });
  const io = { read: async () => saved, write: async value => { saved = value; }, canWrite: () => { enterCanWrite(); return canWrite; } };
  const store = outboxStore(io, () => 2_000);
  const loading = store.load();
  await entered;
  const clearing = store.clear(false);
  release(true);
  await Promise.all([loading, clearing]);
  assert.equal(saved, initial, 'a load retired during canWrite cannot overwrite storage with its merged snapshot');
}
for (const pauseOnCall of [1, 2, 3]) {
  let saved = null, reads = 0, writes = 0, canWriteCalls = 0, saving = false, enterCanWrite, release;
  const entered = new Promise(resolve => { enterCanWrite = resolve; });
  const canWrite = new Promise(resolve => { release = resolve; });
  const io = {
    read: async () => { if (saving) reads++; return saved; },
    write: async value => { if (saving) writes++; saved = value; },
    canWrite: () => {
      if (!saving) return true;
      canWriteCalls++;
      if (canWriteCalls === pauseOnCall) { enterCanWrite(); return canWrite; }
      return true;
    },
  };
  const store = outboxStore(io, () => 2_000);
  await store.load();
  saving = true;
  const pending = store.save(queue([], 912 + pauseOnCall, `Retired at persist canWrite #${pauseOnCall}`, 1_000, null).list);
  await entered;
  const clearing = store.clear(false);
  release(true);
  const [durable] = await Promise.all([pending, clearing]);
  assert.equal(durable, false, `persist retired during canWrite #${pauseOnCall} reports non-durable`);
  assert.equal(canWriteCalls, pauseOnCall, `persist retired during canWrite #${pauseOnCall} stops without advancing to later checkpoints`);
  assert.equal(reads, pauseOnCall === 1 ? 0 : 1, `persist retired during canWrite #${pauseOnCall} performs only expected reads`);
  assert.equal(writes, 0, `persist retired during canWrite #${pauseOnCall} never calls io.write`);
  assert.equal(saved, null, `a persist retired during canWrite #${pauseOnCall} cannot write private text`);
}
// Without canWrite, persist checks active synchronously after io.read with zero extra microtask hop before io.write.
{
  let saved = null, writes = 0, saving = false, enterRead, releaseRead, clearing = Promise.resolve();
  const readStarted = new Promise(resolve => { enterRead = resolve; });
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  const store = outboxStore({
    read: () => { if (!saving) return Promise.resolve(saved); enterRead(); return readGate; },
    write: async value => { writes++; saved = value; },
  }, () => 2_000);
  await store.load();
  saving = true;
  let wroteBeforeQueuedClear = false;
  const pending = store.save(queue([], 916, 'Same-turn write without canWrite', 1_000, null).list);
  await readStarted;
  releaseRead(null);
  queueMicrotask(() => { wroteBeforeQueuedClear = writes === 1; clearing = store.clear(false); });
  const [durable] = await Promise.all([pending, clearing]);
  assert.equal(wroteBeforeQueuedClear, true, 'without canWrite, io.write starts in the same microtask turn as io.read resume');
  assert.equal(durable, true);
}
// With canWrite #3, checking !active and starting io.write happen in the same microtask turn as canWrite resolves (no wrapper hop).
{
  let saved = null, writes = 0, canWriteCalls = 0, saving = false, enterCanWrite, release, clearing = Promise.resolve();
  const entered = new Promise(resolve => { enterCanWrite = resolve; });
  const canWrite = new Promise(resolve => { release = resolve; });
  const store = outboxStore({
    read: async () => saved,
    write: async value => { writes++; saved = value; },
    canWrite: () => {
      if (!saving) return true;
      canWriteCalls++;
      if (canWriteCalls === 3) { enterCanWrite(); return canWrite; }
      return true;
    },
  }, () => 2_000);
  await store.load();
  saving = true;
  let wroteBeforeQueuedClear = false;
  const pending = store.save(queue([], 918, 'Same-turn write after canWrite #3', 1_000, null).list);
  await entered;
  release(true);
  queueMicrotask(() => { wroteBeforeQueuedClear = writes === 1; clearing = store.clear(false); });
  const [durable] = await Promise.all([pending, clearing]);
  assert.equal(wroteBeforeQueuedClear, true, 'io.write starts in the exact microtask turn canWrite #3 resolves, leaving no gap for retirement');
  assert.equal(durable, true);
}
// Even if clear(false) lands in the exact same microtask drain immediately before persist resumes from canWrite #3, io.write never runs.
{
  let saved = null, writes = 0, canWriteCalls = 0, saving = false, enterCanWrite, release, clearing = Promise.resolve();
  const entered = new Promise(resolve => { enterCanWrite = resolve; });
  const canWrite = new Promise(resolve => { release = resolve; });
  const store = outboxStore({
    read: async () => saved,
    write: async value => { writes++; saved = value; },
    canWrite: () => {
      if (!saving) return true;
      canWriteCalls++;
      if (canWriteCalls === 3) {
        canWrite.then(() => { clearing = store.clear(false); });
        enterCanWrite();
        return canWrite;
      }
      return true;
    },
  }, () => 2_000);
  await store.load();
  saving = true;
  const pending = store.save(queue([], 917, 'Same-drain retirement at canWrite #3', 1_000, null).list);
  await entered;
  release(true);
  const [durable] = await Promise.all([pending, clearing]);
  assert.equal(durable, false, 'same-drain retirement before canWrite #3 continuation reports non-durable');
  assert.equal(writes, 0, 'same-drain retirement before canWrite #3 continuation never calls io.write');
  assert.equal(saved, null, 'same-drain retirement before canWrite #3 continuation cannot write private text');
}
// If a read cannot write, keep the known-on-disk set tied to the actual disk so a later retry persists memory-only text.
{
  let saved = JSON.stringify([queue([], 913, 'On disk', 1_000, null).entry]), allow = false;
  const io = { read: async () => saved, write: async value => { saved = value; }, canWrite: () => allow };
  const store = outboxStore(io, () => 2_000);
  await store.load();
  const memory = queue(store.list, 914, 'Memory only', 1_001, null).list;
  await store.save(memory);
  await store.load();
  allow = true;
  assert.equal(await store.save(store.list), true);
  assert.deepEqual(JSON.parse(saved).map(item => item.body), ['On disk', 'Memory only'], 'a blocked load does not mark unwritten memory as on disk');
}
{
  let saved = JSON.stringify([queue([], 710, 'Private stale text', 1_000, null).entry]);
  await dropAccountOutboxStore(9103, async () => { saved = null; });
  assert.equal(saved, null, 'a cross-tab sign-out purges a durable key when no local store is mounted');
}
{
  let saved = JSON.stringify([queue([], 716, 'Keep durable text', 1_000, null).entry]);
  await dropAccountOutboxStore(9104);
  assert.notEqual(saved, null, 'an unmounted forced-expiry drop without a purge callback leaves durable text intact');
}
// Overlapping retirements chain onto the in-flight barrier and wait for it before running purgeStored.
{
  let saved = null, enterRead, releaseRead, purged = false;
  const readStarted = new Promise(resolve => { enterRead = resolve; });
  const readRelease = new Promise(resolve => { releaseRead = resolve; });
  const io = {
    read: async () => { enterRead(); await readRelease; return saved; },
    write: async value => { saved = value; },
  };
  const first = accountOutboxStore(9105, io, () => 2_000);
  const loading = first.load();
  await readStarted;
  const retire1 = clearAccountOutboxStore(9105, false);
  const retire2 = dropAccountOutboxStore(9105, async () => { purged = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(purged, false, 'an overlapping drop waits behind the in-flight retirement barrier before running purgeStored');
  releaseRead();
  await Promise.all([loading, retire1, retire2]);
  assert.equal(purged, true, 'purgeStored runs once the chained retirement finishes');
}

for (const language of ['ar', 'en']) for (const key of ['chatNotSent', 'chatResend', 'chatDiscard', 'chatDiscardConfirm', 'chatDiscardPrevious', 'chatOutboxFull'])
  assert.ok(copy[language][key]?.trim(), `${language} ${key}`);
// The screen wires the module: one slot per account (cleared on chosen sign-out), confirmed discard, no grouped bubble.
const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
assert.match(screen, /sendText\(\{ list: store\?\.list \?\? \[\]/);
assert.match(screen, /latest: \(\) => store\?\.list \?\? \[\]/, 'a text queued or discarded during a send is kept');
assert.ok(screen.includes('queueState={chatOutbox}') && !screen.includes('outbox.current = outcome.list'), 'remounting the composer cannot replace the queue with an old snapshot');
assert.match(screen, /<Chat key=\{\`\$\{me\.user\.id\}:\$\{order\.id\}:\$\{chatAssignment\}\`\}[\s\S]*?context=\{chatContext\}/, 'the order screen wires timed context into Chat');
assert.match(screen, /refreshTimer = setInterval\(load, 5_000\)/, 'a mounted web chat, or a failed native read, refreshes and retries its outbox read');
assert.match(screen, /const syncTimer = \(\) => \{\s*if \(!mounted\) return;/, 'an outbox retry timer cannot be created after the screen unmounts');
assert.match(screen, /write: value => storage\.set\(outboxKey\(userId\), value, true\)/, 'outbox writes fail closed when web storage rejects a write');
assert.ok(screen.indexOf('{context}') > screen.indexOf('{error && data &&') && screen.indexOf('{context}') < screen.indexOf('{canWrite && <>'), 'timed actions stay beside the composer');
assert.ok(screen.includes('<Chat key={`${me.user.id}:${order.id}:${chatAssignment}`}'), 'another account, order or assignment starts its own chat');
assert.ok(screen.includes('expectedAssignment: entry.assignment') && screen.includes('u.assignment !== assignment'), 'retry and display stay scoped to the original assignment');
assert.match(screen, /openChatKey !== null && openChatKey !== chatKey\) setOpenChatKey\(null\)/, 'a released assignment cannot reopen a stale chat');
assert.match(screen, /confirm\(c\.chatDiscardConfirm/);
assert.doesNotMatch(screen, /styles\.unsent[^>]*accessible/, 'Resend and Discard stay reachable by screen readers');
assert.match(screen, /<OrderDetail key=\{\`\$\{me\?\.user\.id\}:\$\{me\?\.user\.role\}:\$\{me\?\.accountProfile\?\.revision \?\? ''\}:\$\{id \?\? ''\}\`\}/, 'profile switches remount OrderDetail');
assert.match(screen, /announce\(fresh\.map\(m => \`\$\{c\[m\.role\]\}: \$\{m\.body\}\`\)\.join\('\. '\), \{ revision \}\)/, 'live message announcements stay scoped to session revision');
assert.match(screen, /alignSelf: m\.mine === rtl \? 'flex-start' : 'flex-end'/, 'message bubble alignment follows RTL/LTR direction');
assert.match(screen, /<Txt style=\{\{ color: m\.mine \? palette\.onFill : palette\.ink \}\}>\{isolate\(m\.body\)\}<\/Txt>/, 'message text isolates bidi runs');
const sessionSource = readFileSync(new URL('../src/session.tsx', import.meta.url), 'utf8');
assert.match(sessionSource, /if \(revoke && endedUser\) await storage\.exclusive\(async \(\) => \{[\s\S]*?if \(await storage\.get\('token', true\) === null\) await storage\.set\(outboxKey\(endedUser\), null, true\)/, 'chosen sign-out purges the durable outbox only while no replacement token exists');
assert.match(sessionSource, /if \(revoke\) await clearAccountOutboxStore\(endedUser, false\)/, 'chosen sign-out retires the mounted outbox before the guarded key purge');
assert.match(screen, /const credential = apiSessionCredential\(\);[\s\S]*?credential !== null && credential === apiSessionCredential\(\)[\s\S]*?sessionRevision === apiSessionRevision\(\) && \(await storage\.get\('token', true\)\) === credential[\s\S]*?&& credential === apiSessionCredential\(\) && sessionRevision === apiSessionRevision\(\)/, 'outbox writes are fenced to the original non-null session credential and revision before and after async token read');
assert.match(sessionSource, /if \(dead === apiSessionCredential\(\)\) \{\s*if \(deadUser\) await dropAccountOutboxStore\(deadUser\)\.catch\(\(\) => \{\}\);\s*if \(dead === apiSessionCredential\(\)\) endLocally\(\);\s*\}/, 'forced session expiry rechecks the active credential after awaiting outbox retirement');
assert.match(sessionSource, /if \(endedUser\) void dropAccountOutboxStore\(endedUser\)\.catch\(\(\) => \{\}\)/, 'a generic token event only retires this tab memory');
assert.doesNotMatch(sessionSource, /if \(endedUser\) void dropAccountOutboxStore\(endedUser,[\s\S]*outboxKey\(endedUser\)/, 'forced expiry and replacement sessions never purge the shared durable key');
// A closed chat says how many messages wait: before, a captain's "I'm at the other gate" made no visible mark on the order screen.
{
  const theirs = (...ids) => ids.map(id => ({ id, mine: false }));
  assert.equal(newFromThem('7:1:a', []), 0);
  assert.equal(newFromThem('7:1:a', theirs(3, 5)), 2, 'nothing opened yet: all of theirs are new');
  assert.equal(newFromThem('7:1:a', [...theirs(3), { id: 4, mine: true }, ...theirs(6)]), 1, 'an answered message was read');
  readUpTo('7:1:a', lastTheirs(theirs(3, 5)));
  assert.equal(newFromThem('7:1:a', theirs(3, 5)), 0, 'opened: read');
  assert.equal(newFromThem('7:1:a', theirs(3, 5, 8)), 1, 'only what came after');
  assert.equal(newFromThem('7:1:a', [...theirs(3, 5, 6), { id: 7, mine: true }]), 1, 'their message landed just before my answer and was never on screen');
  readUpTo('7:1:a', 3);
  assert.equal(newFromThem('7:1:a', theirs(3, 5)), 0, 'an older page never makes read messages new again');
  assert.equal(newFromThem('7:2:a', theirs(3, 5)), 2, 'a new session revision starts its own unread state');
  assert.equal(newFromThem('7:1:b', theirs(5)), 1, "another captain's chat on the same order counts by itself");
  assert.equal(lastTheirs([{ id: 9, mine: true }, ...theirs(2)]), 2);
  for (const card of ['<DrivingTools', '<CaptainCard', '<Chat key'])
    assert.match(screen.slice(screen.lastIndexOf(card), screen.lastIndexOf(card) + 700), /newMessages=\{newMessages\}/, `${card} shows the count`);
  assert.match(screen, /const readKey = `\$\{accountId\}:\$\{apiSessionRevision\(\)\}:\$\{id\}:\$\{chatAssignment\}`;[^\n]*\n.*unread\?\.chat === readKey \? unread\.count : 0/, "one order's or session's count never shows on another");
  assert.match(screen, /const landedIds = new Set\(landedList\.map\(u => u\.requestId\)\);/, 'delivered unsent entries are hidden on the same render as the server message');
assert.match(screen, /const mineUnsent = unsent\.filter\(u => u\.orderId === orderId && !landedIds\.has\(u\.requestId\)\);/, 'chat never renders both confirmed and unsent copies');
assert.match(screen, /const recent = \[\.\.\.new Map\(\(data \?\? \[\]\)\.map\(m => \[m\.id, m\]\)\)\.values\(\)\]\.slice\(-20\);/, 'chat deduplicates server messages by id across poll and retry');
assert.match(screen, /<Check checked=\{!!messagesOnly\}/, 'Messages only uses the kit Check component');
}
console.log('PASS: unsent chat texts survive a restart, resend with their first id, and are never dropped silently');
