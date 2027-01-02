import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { ApiError, errorCode } from '../src/api-client.ts';
import { copy, errorText, statusText } from '../src/copy.ts';

// Follow booking-session-actions: execute the actual screen callback, display logic and useApi generation guard.
// Only the hook host and transport are synthetic. Neither a real order nor a running server is needed.
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const source = read('app/order/[id].tsx');
function slice(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return text.slice(a, b);
}
const compiled = ts.transpileModule(`
  ${slice(read('api.ts'), 'const RAW_TEXT =', '// Live driver fix').replaceAll('export function ', 'function ')}
  ${slice(read('order-announcements.ts'), 'const orderDetailPath =', '\n')}
  globalThis.render = () => {
    ${slice(source, 'const { data: polled,', '\n')}
    const order = polled, accountId = me.user.id;
    ${slice(source, 'const [actionFailure,', 'const proofContext =')}
    ${slice(source, 'const customerView =', '\n')}
    if (!order) return { setData };
    ${slice(source, 'const cancelled =', 'const returned =')}
    ${slice(source, 'async function act(', 'const location = locationState(')}
    return { act, reload, setData, order, actionFailure, actionError, setActionError };
  };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function screen(service = 'ride', language = 'en', role = 'customer') {
  const calls = [], slots = [];
  let cursor = 0;
  const slot = initial => slots[cursor++] ??= { current: initial };
  const ctx = {
    id: '42', me: { user: { id: 7, role } }, revision: 1, focusRevision: { current: 1 },
    apiSessionRevision: () => ctx.revision, ApiError, errorCode, terminal: () => false,
    effectiveRuntime: () => ({ values: { orderRefreshMs: 4000 } }),
    busy: null, acting: { current: false }, mine: false, isDriver: role === 'driver',
    haptic: { error() {}, success() {} }, setBusy: key => { ctx.busy = key; },
    err: e => errorText(language, errorCode(e)),
    useRef: slot, useCallback: fn => fn, useEffect: fn => fn(), useFocusEffect() {},
    useState(initial) {
      const s = slot(initial);
      return [s.current, value => { s.current = typeof value === 'function' ? value(s.current) : value; }];
    },
    api(path, body, method) {
      const reply = Promise.withResolvers();
      calls.push({ path, method: method ?? (body ? 'POST' : 'GET'), ...reply });
      return reply.promise;
    },
  };
  runInNewContext(compiled, ctx);
  const render = () => { cursor = 0; return ctx.render(); };
  const order = { id: 42, customerId: 7, service, status: 'assigned', updatedAt: 100 };
  render().setData(order);
  const cancelled = { ...order, status: 'cancelled', updatedAt: 101 };
  const cancel = () => render().act('cancel', '/orders/42/cancel', { reason: 'plans' });
  const lose = async (error = new ApiError('network')) => {
    const sent = cancel();
    calls[0].reject(error);
    await sent;
  };
  return { ctx, calls, render, order, cancelled, cancel, lose };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('lost cancellation acknowledgement: one POST, one read-only check and no competing terminal error', async () => {
  for (const language of ['ar', 'en']) for (const service of ['ride', 'parcel', 'freight']) {
    const s = screen(service, language);
    await s.lose();
    assert.deepEqual(s.calls.map(c => [c.method, c.path]), [
      ['POST', '/orders/42/cancel'], ['GET', '/orders/42?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1'],
    ]);
    assert.equal(s.render().actionError, copy[language].err_network);
    s.calls[1].resolve(s.cancelled);
    await flush();
    const view = s.render();
    assert.equal(statusText(copy[language], view.order), copy[language].cancelled);
    assert.equal(view.actionError, '');
    assert.equal(s.render().actionFailure, '');
    assert.equal(s.calls.length, 2);
  }
  assert.match(source, /useOrderAnnouncements\(polled, me\?\.user, c\)/);
  assert.match(source, /<ErrorText>\{recoveryBanner\?\.suppressActionError \? '' : actionError\}<\/ErrorText>/);
});

test('active, non-cancelled, offline or stale detail cannot confirm; a later poll can', async () => {
  for (const next of [{ status: 'assigned' }, { status: 'in_transit' }, { status: 'cancelled', updatedAt: 99 }, null]) {
    const s = screen();
    await s.lose();
    if (next) s.calls[1].resolve({ ...s.order, ...next });
    else s.calls[1].reject(new ApiError('network'));
    await flush();
    assert.equal(s.render().actionError, copy.en.err_network);
    const poll = s.render().reload();
    s.calls[2].resolve(s.cancelled);
    await poll;
    assert.equal(s.render().actionError, '');
    assert.deepEqual(s.calls.map(c => c.method), ['POST', 'GET', 'GET']);
  }
});

test('confirmation can beat local POST failure; a superseded GET cannot erase or revive an error', async () => {
  const early = screen();
  const sent = early.cancel();
  const live = early.render().reload();
  early.calls[1].resolve(early.cancelled);
  await live;
  early.calls[0].reject(new ApiError('network'));
  await sent;
  assert.equal(early.render().actionError, '');
  early.calls[2].reject(new ApiError('network'));
  await flush();
  assert.equal(early.render().actionError, '');

  for (const terminalWins of [false, true]) {
    const s = screen();
    await s.lose(new ApiError('server_error', 502));
    const latest = s.render().reload();
    s.calls[2].resolve(terminalWins ? s.cancelled : s.order);
    await latest;
    s.calls[1].resolve(terminalWins ? s.order : s.cancelled);
    await flush();
    assert.equal(s.render().actionError, terminalWins ? '' : errorText('en', 'server_error'));
  }
});

test('a newer unrelated error survives even with identical translated text; definite refusals never recheck', async () => {
  const s = screen();
  await s.lose();
  s.render().setActionError(copy.en.err_network);
  s.calls[1].resolve(s.cancelled);
  await flush();
  assert.equal(s.render().actionError, copy.en.err_network);
  for (const other of [screen(), screen('shop'), screen('ride', 'en', 'admin'), screen('parcel', 'en', 'driver')]) {
    const refusal = other.ctx.me.user.role === 'customer' && other.order.service === 'ride';
    await other.lose(refusal ? new ApiError('cannot_cancel', 409) : new ApiError('network'));
    other.render().setData(other.cancelled);
    assert.equal(other.render().actionError, refusal ? copy.en.err_cannot_cancel : copy.en.err_network);
    assert.equal(other.calls.length, 1);
  }
});

test('session and focus fence late failures; a different identity cannot settle the stored error', async () => {
  for (const change of [s => s.ctx.revision++, s => s.ctx.focusRevision.current++]) {
    const s = screen();
    const sent = s.cancel();
    change(s);
    s.calls[0].reject(new ApiError('network'));
    await sent;
    assert.equal(s.calls.length, 1);
    assert.equal(s.render().actionError, '');
  }
  for (const change of [s => s.ctx.revision++, s => s.ctx.me.user.id++, s => { s.cancelled.id++; },
    s => { s.cancelled.customerId++; }, s => { s.cancelled.service = 'shop'; }]) {
    const s = screen();
    await s.lose(new ApiError('network', 408));
    const pending = s.render().actionFailure;
    change(s);
    s.calls[1].resolve(s.cancelled);
    await flush();
    assert.equal(s.render().actionError, '');
    assert.equal(s.render().actionFailure, pending);
    assert.equal(s.calls.length, 2);
  }
});

test('a captain whose accept was saved but never confirmed sees their job, not an error', async () => {
  for (const error of [new ApiError('network'), new ApiError('server_error', 502)]) for (const mine of [true, false]) {
    const s = screen('parcel', 'en', 'driver'), taken = [];
    Object.assign(s.ctx, { work: { known: true, orders: [], prepareTracking: async () => true, reload: async () => {}, update: order => taken.push(order.id) },
      canTake: () => true, dispatchAcceptance: () => ({}), tapTime: () => 0, acceptPosition: async () => null, capacityCommand: () => ({}) });
    s.ctx.me.user.vehicle = 'car';
    const sent = s.render().act('accept', '/jobs/42/accept');
    await flush();
    s.calls[0].reject(error);
    await flush();
    assert.deepEqual([s.calls[1].method, s.calls[1].path], ['GET', '/orders/42?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1']);
    s.calls[1].resolve({ ...s.order, status: 'assigned', driverId: mine ? 7 : 8, updatedAt: 200 });
    await flush();
    s.calls[2]?.resolve(s.order);
    await sent;
    assert.deepEqual(taken, mine ? [42] : []);
    assert.equal(s.render().actionError, mine ? '' : errorText('en', errorCode(error)));
    assert.equal(s.calls.filter(call => call.method === 'POST').length, 1, 'an accept is never sent again by itself');
  }
});
