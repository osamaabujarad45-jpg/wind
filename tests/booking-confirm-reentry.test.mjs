import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { ApiError, errorCode } from '../src/api-client.ts';
import { newBooking, orderRequest, pendingKey, pendingOutcome, pendingReleasable, readBooking } from '../src/booking.ts';
import { bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired } from '../src/booking-submit.ts';
import { isServiceStop, isValidPhone } from '../src/model.ts';
import { deadlineMilliseconds } from '../src/api-clock.ts';

// Exercise the same onPress closure twice, not two calls through mutable React-state getters.
// The first POST really commits in the Wind SQLite HTTP handler. No server listens on a port.
const source = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const submit = source.slice(source.indexOf('  async function submit() {'), source.indexOf('  const located =', source.indexOf('  /** Drop a command')));
assert.ok(submit.includes("'/orders'") && source.includes('onPress={submit}'));
const code = ts.transpileModule('(pending, releasable = false) => { ' + submit + '\nreturn { submit, release }; }',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const scratch = mkdtempDisposableSync(join(tmpdir(), 'wind-confirm-reentry-'));
Object.assign(process.env, { DB_PATH: join(scratch.path, 'wind.sqlite'), WIND_DB_MODE: 'sqlite', WIND_ENABLED_SERVICES: 'parcel', NODE_ENV: 'test' });
const originalFetch = globalThis.fetch;
const unexpectedFetch = [];
globalThis.fetch = async () => { unexpectedFetch.push(true); throw new Error('No network in this test'); };
const { server, shutdown } = await import('../server/main.ts');
const reader = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
after(async () => { try { await shutdown(); } finally { reader.close(); scratch.remove(); globalThis.fetch = originalFetch; } });

function call(path, body, token) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    method: body ? 'POST' : 'GET', url: '/api' + path,
    headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
    socket: { remoteAddress: '127.0.0.1' },
  });
  return new Promise((resolve, reject) => {
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, writeHead(status) { this.statusCode = status; return this; },
      end(bytes) { this.writableEnded = true; this.emit('finish'); const value = JSON.parse(String(bytes));
        if (this.statusCode !== 200) reject(new ApiError(value.error, this.statusCode)); else resolve(value); },
    });
    server.listeners('request')[0](req, res).catch(reject);
  });
}

const noop = () => {};
async function screen(phone, drop = false) {
  const customer = await call('/auth/register', { name: 'Fixture', phone, password: 'fixture-example' });
  const userId = customer.user.id, token = customer.token;
  const latest = { current: null }, settled = { current: false }, writes = [], posts = [], navigation = [];
  let loseResponse = drop, scheduledPending = null, holdClear;
  const ref = () => ({ current: false });
  const render = runInNewContext(code, {
    newBooking, orderRequest, bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired, deadlineMilliseconds,
    ApiError, errorCode, isValidPhone, isServiceStop, busy: false, alive: { current: true }, sending: ref(), settled, latest,
    apiSessionRevision: () => 1, savedKey: pendingKey(userId), submitBlocked: false, scopeIncomplete: false,
    routeChosen: true, scheduledFor: null, service: 'parcel', priority: 'standard', sameDayAllowed: true, askCaptainOffline: false,
    cashPayer: 'sender', selectedRail: 'cash', payCash: true, goodsOk: true,
    pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: { latitude: 31.906, longitude: 35.2 }, dropoffPoint: null,
    pickupNote: 'Fixture gate', dropoffNote: 'Fixture door', detail: 'Fixture box', contact: phone, option: 'small', pieceCount: 1,
    loadingHelp: false, sharedSeats: false, forOtherRide: false, riderPhone: '', riderOk: false, declaredScope: null, recipientPhone: '', recipientName: '',
    applied: null, smart: null, price: 20, fixMarked: ref(), c: {}, err: e => e.message, haptic: { tap: noop, success: noop, error: noop },
    setInvalid: noop, setBusy: noop, setError: noop, setOutcome: noop, setSheetOpen: noop,
    setPending: next => { scheduledPending = next; },
    // Navigation and state updates are requested synchronously but not committed into the old render.
    router: { replace: route => navigation.push(route) },
    storage: { set: async (key, value, secure) => { assert.equal(key, pendingKey(userId)); assert.equal(secure, true);
      if (value === null && holdClear) { const wait = holdClear; holdClear = undefined; wait.entered.resolve(); await wait.gate.promise; }
      writes.push(value); } },
    checkPending: noop, // receipt transport remains offline until the user selects Retry
    api: async (path, wire) => { assert.equal(path, '/orders'); posts.push(wire.requestId);
      const order = await call(path, wire, token);
      if (loseResponse) throw new ApiError('network');
      return order; },
  });
  const durable = () => ({ ...reader.prepare('SELECT COUNT(*) orders, SUM(price) fare, COUNT(collected_cents) cashCollections FROM orders WHERE customer_id=?').get(userId) });
  const pauseClear = () => { const entered = Promise.withResolvers(), gate = Promise.withResolvers();
    holdClear = { entered, gate }; return { started: entered.promise, resume: gate.resolve, fail: gate.reject }; };
  return { render, userId, token, latest, writes, posts, navigation, durable, pauseClear, pending: () => scheduledPending, reconnect: () => { loseResponse = false; } };
}

for (const lostReply of [false, true]) test(lostReply ? 'queued fresh Confirm after a lost reply' : 'queued Confirm before navigation commits', async () => {
  const h = await screen(lostReply ? '0599222211' : '0599222212', lostReply);
  const { userId, token, navigation, writes, posts, durable, render } = h;
  const freshConfirm = render(null).submit; // capture the real callback bound to this screen's Confirm button
  await freshConfirm();
  const before = writes.length;
  await freshConfirm(); // a second queued press from that same render, not explicit Order Again
  assert.deepEqual(durable(), { orders: 1, fare: 20, cashCollections: 0 });
  assert.equal(posts.length, 1, 'no second POST even when the first reply was lost');
  assert.equal(writes.length, before, 'the old callback cannot overwrite or clear stored identity');
  if (lostReply) {
    assert.deepEqual(navigation, []);
    const held = readBooking(writes.at(-1));
    assert.equal(held.requestId, posts[0]);
    assert.equal(held.requestId, h.pending().requestId);
    h.reconnect();
    await render(h.pending()).submit(); // the freshly rendered Retry button may replay the original durable command
    assert.deepEqual(posts, [held.requestId, held.requestId]);
  }
  const receipt = await call('/orders/commands/' + posts[0], undefined, token);
  assert.deepEqual(navigation, ['/order/' + receipt.orderId]);
  assert.equal(writes.at(-1), null);
  assert.equal(reader.prepare('SELECT COUNT(*) n FROM order_commands WHERE user_id=?').get(userId).n, 1);
  assert.deepEqual(durable(), { orders: 1, fare: 20, cashCollections: 0 });
  assert.equal(unexpectedFetch.length, 0);
});


for (const withReplacement of [false, true]) test(withReplacement
  ? 'retired Retry cannot replace a newer held command' : 'retired Retry cannot restore a command after Edit', async () => {
  const phone = withReplacement ? '0599222213' : '0599222214', h = await screen(phone, true);
  const retired = newBooking({ service: 'parcel', option: 'small', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
    pickupNote: 'Old gate', dropoffNote: 'Old door', detail: 'Box', contact: phone, loadingHelp: false, shared: false, quotedPrice: 20 });
  retired.commandExpiresAt = Date.now() - 60_000;
  const absent = pendingOutcome(await call('/orders/commands/' + retired.requestId, undefined, h.token), retired);
  assert.equal(absent.state, 'absent');
  h.latest.current = retired; // the restore effect installs this exact object in both React state and the live ref
  const old = h.render(retired, pendingReleasable(absent));
  await old.release(true);
  assert.equal(h.latest.current, null);
  assert.deepEqual(h.writes, [null]);
  if (withReplacement) await h.render(null).submit(); // B commits; its network reply is lost and B owns secure recovery
  const identity = h.writes.at(-1), calls = [...h.posts], writeCount = h.writes.length;
  await old.submit(); // delayed Retry for the released A, never permission to replace B
  assert.deepEqual(h.posts, calls, 'no POST for the retired attempt');
  assert.equal(h.writes.length, writeCount, 'no new secure write');
  assert.equal(h.writes.at(-1), identity);
  await old.release(!withReplacement); // both Edit and Discard share this removal path
  assert.equal(h.writes.length, writeCount, 'a retired action may not clear a newer command');
  assert.deepEqual(h.navigation, []);
  assert.equal(h.writes.at(-1), identity);
  assert.equal(h.durable().orders, withReplacement ? 1 : 0);
});

test('older Retry render cannot resend the same ID after a new attempt has taken ownership', async () => {
  const h = await screen('0599222215', true);
  await h.render(null).submit();
  const first = h.pending(), firstRetry = h.render(first).submit;
  await firstRetry(); // legitimate Retry; its reply is lost again
  assert.equal(h.pending().requestId, first.requestId);
  assert.notEqual(h.pending(), first, 'the retry installed a new attempt object even within the same clock tick');
  const writes = h.writes.length;
  await firstRetry();
  assert.deepEqual(h.posts, [first.requestId, first.requestId]);
  assert.equal(h.writes.length, writes);
  h.reconnect();
  await h.render(h.pending()).submit();
  assert.deepEqual(h.posts, [first.requestId, first.requestId, first.requestId]);
  assert.equal(h.durable().orders, 1);
  assert.equal(h.navigation.length, 1);
});

for (const failClear of [false, true]) test('confirmed-absent release serializes secure clear: ' + (failClear ? 'storage failed' : 'saved'), async () => {
  const phone = failClear ? '0599222216' : '0599222217', h = await screen(phone);
  const a = newBooking({ service: 'parcel', option: 'small', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
    pickupNote: 'Old gate', dropoffNote: 'Old door', detail: 'Box', contact: phone, loadingHelp: false, shared: false, quotedPrice: 20 });
  a.commandExpiresAt = Date.now() - 60_000; h.latest.current = a;
  const receipt = await call('/orders/commands/' + a.requestId, undefined, h.token);
  const recovery = h.render(a, pendingReleasable(pendingOutcome(receipt, a))), pause = h.pauseClear();
  const edit = recovery.release(true);
  await pause.started;
  await recovery.submit(); // currently-visible Retry must not reinstate the command while storage is clearing it
  if (failClear) pause.fail(new Error('test storage unavailable')); else pause.resume();
  await edit;
  assert.deepEqual(h.posts, []);
  assert.deepEqual(h.writes, failClear ? [] : [null]);
  if (failClear) {
    assert.equal(h.latest.current, a, 'failure retains the original saved attempt');
    await recovery.release(true); // a deliberate second Edit can retry a failed clear
    assert.deepEqual(h.writes, [null]);
  }
  assert.equal(h.latest.current, null);
});
