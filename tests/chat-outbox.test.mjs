import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { delivered, MAX_UNSENT, outboxKey, outboxStore, queue, readOutbox, sendText, undeliverable, UNSENT_TTL_MS, without } from '../src/chat-outbox.ts';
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
  const before = queue([], order, 'Gate', 1000, 40, '11:100').entry;
  const restored = readOutbox(JSON.parse(JSON.stringify([before])), 2000);
  assert.equal(queue(restored, order, 'Gate', 2100, 40, '11:100').entry.requestId, before.requestId);
  for (const next of ['12:200', '11:300']) {
    const replacement = queue(restored, order, 'Gate', 2200, 40, next);
    assert.notEqual(replacement.entry.requestId, before.requestId);
    assert.deepEqual(delivered(replacement.list, order, [{ id: 41, mine: true, body: 'Gate' }], next), [replacement.entry]);
  }
  assert.notEqual(queue([a], order, a.body, 2200, 40, '11:100').entry.requestId, a.requestId, 'never infer a legacy recipient');
}

// Delivery is inferred only from a message newer than everything on screen when the text was queued.
const sentEarlier = { id: 40, mine: true, body: 'On my way' };
assert.deepEqual(delivered(list, order, [sentEarlier]), [], 'the same words sent and delivered earlier never clear a new unsent copy');
assert.deepEqual(delivered(list, order, [sentEarlier, { id: 42, mine: true, body: 'On my way' }]).map(u => u.body), ['On my way']);
assert.deepEqual(delivered(list, order, [{ id: 99, mine: false, body: 'Gate 2' }]), [], 'the other side typing the same words is not mine');
assert.deepEqual(delivered([{ ...a, afterId: null }], order, [{ id: 99, mine: true, body: 'On my way' }]), [], 'no history on screen: left for a resend');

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
  const store = outboxStore({ read: async () => JSON.stringify([a]), write: async v => { await new Promise(r => setTimeout(r, v ? 5 : 0)); writes.push(v); } }, () => 2_000);
  assert.deepEqual((await store.load()).map(u => u.body), ['On my way']);
  const first = store.save([a, list[1]]), second = store.save([]);
  assert.deepEqual([await first, await second], [true, true]);
  assert.deepEqual(writes.map(w => w && JSON.parse(w).length), [2, null], 'the later write lands last');
  assert.deepEqual(without(list, a.requestId).map(u => u.body), ['Gate 2']); }

for (const language of ['ar', 'en']) for (const key of ['chatNotSent', 'chatResend', 'chatDiscard', 'chatDiscardConfirm', 'chatDiscardPrevious', 'chatOutboxFull'])
  assert.ok(copy[language][key]?.trim(), `${language} ${key}`);
// The screen wires the module: one slot per account (cleared on chosen sign-out), confirmed discard, no grouped bubble.
const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
assert.match(screen, /sendText\(\{ list: outbox\.current/);
assert.match(screen, /latest: \(\) => outbox\.current/, 'a text queued or discarded during a send is kept');
assert.ok(screen.includes('queueState={chatOutbox}') && !screen.includes('outbox.current = outcome.list'), 'remounting the composer cannot replace the queue with an old snapshot');
assert.ok(screen.includes('<Chat key={`${me.user.id}:${order.id}:${chatAssignment}`}'), 'another account, order or assignment starts its own chat');
assert.ok(screen.includes('expectedAssignment: entry.assignment') && screen.includes('u.assignment !== assignment'), 'retry and display stay scoped to the original assignment');
assert.match(screen, /openChatKey !== null && openChatKey !== chatKey\) setOpenChatKey\(null\)/, 'a released assignment cannot reopen a stale chat');
assert.match(screen, /confirm\(c\.chatDiscardConfirm/);
assert.doesNotMatch(screen, /styles\.unsent[^>]*accessible/, 'Resend and Discard stay reachable by screen readers');
assert.match(readFileSync(new URL('../src/session.tsx', import.meta.url), 'utf8'), /if \(revoke && endedUser\) await storage\.set\(outboxKey\(endedUser\)/);
// A closed chat says how many messages wait: before, a captain's "I'm at the other gate" made no visible mark on the order screen.
{
  const theirs = (...ids) => ids.map(id => ({ id, mine: false }));
  assert.equal(newFromThem('7:a', []), 0);
  assert.equal(newFromThem('7:a', theirs(3, 5)), 2, 'nothing opened yet: all of theirs are new');
  assert.equal(newFromThem('7:a', [...theirs(3), { id: 4, mine: true }, ...theirs(6)]), 1, 'an answered message was read');
  readUpTo('7:a', lastTheirs(theirs(3, 5)));
  assert.equal(newFromThem('7:a', theirs(3, 5)), 0, 'opened: read');
  assert.equal(newFromThem('7:a', theirs(3, 5, 8)), 1, 'only what came after');
  assert.equal(newFromThem('7:a', [...theirs(3, 5, 6), { id: 7, mine: true }]), 1, 'their message landed just before my answer and was never on screen');
  readUpTo('7:a', 3);
  assert.equal(newFromThem('7:a', theirs(3, 5)), 0, 'an older page never makes read messages new again');
  assert.equal(newFromThem('7:b', theirs(5)), 1, "another captain's chat on the same order counts by itself");
  assert.equal(lastTheirs([{ id: 9, mine: true }, ...theirs(2)]), 2);
  const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  for (const card of ['<DrivingTools', '<CaptainCard', '<SenderPickupCodeCard', '<Chat key'])
    assert.match(order.slice(order.lastIndexOf(card), order.lastIndexOf(card) + 700), /newMessages={newMessages}/, `${card} shows the count`);
  assert.match(order, /const readKey = `\$\{accountId\}:\$\{id\}:\$\{chatAssignment\}`;[^\n]*\n.*unread\?\.chat === readKey \? unread\.count : 0/, "one order's count never shows on another");
}

console.log('PASS: unsent chat texts survive a restart, resend with their first id, and are never dropped silently');
