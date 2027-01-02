import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { ApiError, apiSessionRevision, CLIENT_BUILD, clientUpdateRequired, configureApi, invalidateApiSessionActions, noteClientUpdateRequired, noteServerDate, parseRetryAfterMs, request, serverOffset, subscribeClientUpdate } from '../src/api-client.ts';

const originalFetch = globalThis.fetch, originalTimer = globalThis.setTimeout;
let finish, oldExpired = 0, currentExpired = 0;
try {
  configureApi('old', () => oldExpired++);
  globalThis.fetch = (_url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer old');
    return new Promise(resolve => { finish = resolve; });
  };
  const late401 = request('https://test.invalid/api/me');
  configureApi('current', () => currentExpired++);
  finish(new Response(JSON.stringify({ error: 'expired' }), { status: 401 }));
  await assert.rejects(late401, e => e instanceof ApiError && e.message === 'session_changed');
  assert.equal(oldExpired + currentExpired, 0); // an old response cannot log out the new account

  globalThis.fetch = () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
  await assert.rejects(request('https://test.invalid/api/me'), e => e.status === 401);
  assert.equal(currentExpired, 1);

  globalThis.fetch = () => new Response(JSON.stringify({ error: 'wrong_password' }), { status: 401 });
  await assert.rejects(request('https://test.invalid/api/me/password', { current: 'wrong', password: 'new' }), /wrong_password/);
  assert.equal(currentExpired, 1); // a rejected password confirmation does not expire the authenticated session

  for (const body of [null, { error: { internal: 'unexpected shape' } }]) {
    globalThis.fetch = () => new Response(JSON.stringify(body), { status: 502 });
    await assert.rejects(request('https://test.invalid/api/me'), e => e instanceof ApiError && e.status === 502 && e.message === 'server_error');
  }
  // A logged server failure carries its id; anything not shaped like one is never shown to the person.
  const reference = '0b5e2d6a-8f3c-4c1e-9a7d-2f4b6c8e0a1c';
  for (const [sent, kept] of [[reference, reference], ['<b>x</b>', undefined], ['-'.repeat(36), undefined], [7, undefined]]) {
    globalThis.fetch = () => new Response(JSON.stringify({ error: 'server_error', reference: sent }), { status: 500 });
    await assert.rejects(request('https://test.invalid/api/me'), e => e instanceof ApiError && e.status === 500 && e.reference === kept);
  }

  globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
  const lateData = request('https://test.invalid/api/orders');
  noteServerDate(new Date().toUTCString());
  const originalOffset = serverOffset();
  configureApi('another', () => {});
  finish(new Response(JSON.stringify([{ id: 42 }]), { headers: { Date: new Date(Date.now() - 60_000).toUTCString() } }));
  await assert.rejects(lateData, /session_changed/); // data from the prior account is discarded too
  assert.equal(serverOffset(), originalOffset, 'a discarded response cannot change location freshness');
  noteServerDate(new Date(Date.now() - 60_000).toUTCString(), Date.now(), 10_000);
  assert.equal(serverOffset(), originalOffset, 'a long-held response cannot masquerade as clock skew');

  const beforeLogout = apiSessionRevision();
  const pendingLogout = request('https://test.invalid/api/orders');
  invalidateApiSessionActions();
  assert.notEqual(apiSessionRevision(), beforeLogout, 'sign-out invalidates pending UI actions immediately');
  finish(new Response(JSON.stringify([])));
  await assert.rejects(pendingLogout, /session_changed/);

  // Sol R16-M1 / R17-L4: a refusal that outlives its session keeps the served status and code for the cash helper.
  const lateRefusal = request('https://test.invalid/api/admin/cash/remittance', { driverId: 1, amountCents: 5 });
  invalidateApiSessionActions();
  finish(new Response(JSON.stringify({ error: 'invalid_amount' }), { status: 400 }));
  await assert.rejects(lateRefusal, error => error.message === 'session_changed' && error.servedStatus === 400);

  globalThis.setTimeout = (fn, delay) => originalTimer(fn, delay === 20_000 ? 1 : delay);
  globalThis.fetch = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(request('https://test.invalid/api/orders', { requestId: 'same-on-retry' }), /network/);
  globalThis.setTimeout = originalTimer;

  const originalClear = globalThis.clearTimeout;
  const timers = new Map();
  globalThis.setTimeout = (fn, delay) => { timers.set(fn, delay); return fn; };
  globalThis.clearTimeout = handle => { timers.delete(handle); };
  try {
    let reads = 0;
    globalThis.fetch = async () => {
      if (++reads === 1) throw new Error('offline');
      return new Response('{}');
    };
    const controller = new AbortController();
    const pending = request('https://test.invalid/api/me', undefined, undefined, controller.signal);
    const rejected = assert.rejects(pending, /aborted/);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([...timers.values()], [20_000, 800]);
    controller.abort();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(timers.size, 0, 'abort cancels both the scheduled retry and request deadline');
    await rejected;
    assert.equal(reads, 1, 'an abandoned request is never sent again');

    reads = 0;
    const retried = request('https://test.invalid/api/ping');
    await new Promise(resolve => setImmediate(resolve));
    const [retry] = [...timers].find(([, delay]) => delay === 800);
    retry();
    assert.deepEqual(await retried, {});
    assert.equal(reads, 2, 'an active read still retries a transient network failure once');
    assert.equal(timers.size, 0);

    // The server holds a live answer for up to 12 s: on a link that needs 5 s each way it could never arrive within 20.
    globalThis.fetch = async () => { throw new Error('offline'); };
    const watching = new AbortController();
    const live = assert.rejects(request('https://test.invalid/api/orders/1/live?since=0', undefined, undefined, watching.signal), /aborted/);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([...timers.values()], [30_000, 800]);
    watching.abort();
    await live;

    // A write with its own request id is repeated once, but never under another session.
    let writes = 0;
    globalThis.fetch = async () => { writes++; throw new Error('offline'); };
    const write = assert.rejects(request('https://test.invalid/api/orders', { requestId: 'one-booking' }), /network/);
    await new Promise(resolve => setImmediate(resolve));
    invalidateApiSessionActions();
    [...timers].find(([, delay]) => delay === 800)[0]();
    await write;
    assert.equal(writes, 1);
    assert.equal(timers.size, 0);
  } finally {
    globalThis.setTimeout = originalTimer;
    globalThis.clearTimeout = originalClear;
  }

  // Forced upgrade: every request names its build; a 426 refusal flips the app-wide update screen once.
  let notified = 0;
  const unsubscribe = subscribeClientUpdate(() => notified++);
  noteClientUpdateRequired('other_error');
  noteClientUpdateRequired({ error: 'nope' });
  noteClientUpdateRequired(new ApiError('other_error', 426));
  assert.equal(clientUpdateRequired(), false, 'unrelated error codes never flip forced-upgrade state');
  assert.equal(notified, 0);
  globalThis.fetch = (_url, init) => {
    assert.equal(init.headers['X-Wind-Client'], String(CLIENT_BUILD));
    return new Response(JSON.stringify({ error: 'client_update_required' }), { status: 426 });
  };
  assert.equal(clientUpdateRequired(), false);
  await assert.rejects(request('https://test.invalid/api/me'), e => e.status === 426 && e.message === 'client_update_required');
  await assert.rejects(request('https://test.invalid/api/orders'), /client_update_required/);
  noteClientUpdateRequired('client_update_required');
  noteClientUpdateRequired();
  assert.equal(clientUpdateRequired(), true);
  assert.equal(notified, 1);
  // Each case starts from a fresh module: the requirement is module state.
  const update = () => new Response(JSON.stringify({ error: 'client_update_required' }), { status: 426 });
  const read = 'https://test.invalid/api/synthetic', write = 'https://test.invalid/api/admin/cash/remittance';
  const fresh = async name => { const client = await import(`../src/api-client.ts?${name}`); client.configureApi(null, () => {}); return client; };
  const refuse = async (client, ...args) => { globalThis.fetch = update; await assert.rejects(client.request(...args), /client_update_required/); };
  {
    const client = await fresh('read'), seen = [];
    await refuse(client, read);
    await assert.rejects(client.recheckClientUpdate(), /client_update_required/);
    globalThis.fetch = async () => { throw new TypeError('offline'); };
    await assert.rejects(client.recheckClientUpdate(), e => e.message === 'network');
    globalThis.fetch = () => new Response(JSON.stringify({ error: 'server_error' }), { status: 503 });
    await assert.rejects(client.recheckClientUpdate(), e => e.status === 503);
    assert.equal(client.clientUpdateRequired(), true, 'no answer, or a failing server, proves nothing about the version');
    globalThis.fetch = url => { seen.push(url); return new Response('{}', { status: 200 }); };
    assert.equal(await client.recheckClientUpdate(), true);
    assert.deepEqual([seen, client.clientUpdateRequired()], [[read], false], 'only the refused read is repeated');
  }
  {
    const client = await fresh('race');
    await refuse(client, read);
    let answer; globalThis.fetch = () => new Promise(resolve => { answer = resolve; });
    const retry = client.recheckClientUpdate();
    await refuse(client, read);
    answer(new Response('{}', { status: 200 }));
    assert.equal(await retry, false);
    assert.equal(client.clientUpdateRequired(), true, 'a refusal during the retry is newer than its answer');
    globalThis.fetch = () => new Promise(resolve => { answer = resolve; });
    const crossing = client.recheckClientUpdate();
    client.configureApi('synthetic-token', () => {});
    answer(update());
    await assert.rejects(crossing, /session_changed/);
    assert.equal(client.clientUpdateRequired(), true, 'a session change hides no refusal');
  }
  // A write refused for its version is never replayed; recheck probes GET /api/health?clientCheck=1 to unlock once accepted.
  const healthProbe = 'https://test.invalid/api/health?clientCheck=1';
  for (const order of [[write], [read, write], [write, read]]) {
    const client = await fresh(`write-${order.length}-${order[0] === read}`), seen = [];
    for (const url of order) await (url === write ? refuse(client, url, { amount: 1 }) : refuse(client, url));
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return update(); };
    await assert.rejects(client.recheckClientUpdate(), /client_update_required/);
    assert.deepEqual(seen, [['GET', healthProbe]], 'only the read-only health probe is sent while locked');
    assert.equal(client.clientUpdateRequired(), true);
    seen.length = 0;
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Response(JSON.stringify({ error: 'server_error' }), { status: 503 }); };
    await assert.rejects(client.recheckClientUpdate(), e => e.status === 503);
    assert.equal(client.clientUpdateRequired(), true);
    seen.length = 0;
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
    assert.equal(await client.recheckClientUpdate(), true);
    assert.deepEqual([seen, client.clientUpdateRequired()], [[['GET', healthProbe]], false], 'unlocks via health probe without re-POSTing');
  }
  {
    const client = await fresh('write-race'), seen = [];
    await refuse(client, write, { amount: 1 });
    let answer;
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Promise(resolve => { answer = resolve; }); };
    const retry = client.recheckClientUpdate();
    // A bare non-GET refusal (e.g. background location) must not drop the known origin or let an older probe unlock.
    client.noteClientUpdateRequired('client_update_required');
    answer(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    assert.equal(await retry, false);
    assert.deepEqual(seen, [['GET', healthProbe]]);
    assert.equal(client.clientUpdateRequired(), true, 'a refusal during the write recovery probe keeps the lock');
    seen.length = 0;
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
    assert.equal(await client.recheckClientUpdate(), true);
    assert.deepEqual([seen, client.clientUpdateRequired()], [[['GET', healthProbe]], false], 'bare refusal kept the known origin');
  }
  {
    const client = await fresh('bare-write'), seen = [];
    client.noteClientUpdateRequired('client_update_required');
    globalThis.fetch = () => assert.fail('no origin known yet');
    assert.equal(await client.recheckClientUpdate(), false);
    assert.equal(client.clientUpdateRequired(), true);
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
    assert.equal(await client.recheckClientUpdate(healthProbe), true);
    assert.deepEqual([seen, client.clientUpdateRequired()], [[['GET', healthProbe]], false], 'fallback probe unlocks bare write refusal');
  }
  {
    const client = await fresh('last-origin'), seen = [];
    globalThis.fetch = () => new Response('{}', { status: 200 });
    await client.request(read);
    client.noteClientUpdateRequired('client_update_required');
    globalThis.fetch = (url, init) => { seen.push([init?.method ?? 'GET', url]); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
    assert.equal(await client.recheckClientUpdate(), true);
    assert.deepEqual([seen, client.clientUpdateRequired()], [[['GET', healthProbe]], false], 'bare refusal reuses last API origin');
  }
  // Rate limits: parse delta-seconds and HTTP-date (relative to server Date when present), never blindly retry 429.
  assert.equal(parseRetryAfterMs('45'), 45_000);
  assert.equal(parseRetryAfterMs('0'), 0);
  assert.equal(parseRetryAfterMs('  120  '), 120_000);
  assert.equal(parseRetryAfterMs('-5'), undefined);
  assert.equal(parseRetryAfterMs('invalid'), undefined);
  assert.equal(parseRetryAfterMs(null), undefined);
  const serverNow = Date.parse('Wed, 02 Jan 2027 12:00:00 GMT');
  assert.equal(parseRetryAfterMs('Wed, 02 Jan 2027 12:02:30 GMT', serverNow), 150_000);
  {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts++;
      return new Response(JSON.stringify({ error: 'too_many_attempts' }), { status: 429, headers: { 'Retry-After': '540' } });
    };
    await assert.rejects(
      request('https://test.invalid/api/orders', { requestId: 'no-dup-on-429' }),
      e => e instanceof ApiError && e.status === 429 && e.message === 'too_many_attempts' && e.retryAfterMs === 540_000,
    );
    assert.equal(attempts, 1, '429 write mutation is never blindly retried');

    attempts = 0;
    globalThis.fetch = async () => {
      attempts++;
      return new Response('<html>rate limited</html>', {
        status: 429,
        headers: { Date: new Date(serverNow).toUTCString(), 'Retry-After': new Date(serverNow + 90_000).toUTCString() },
      });
    };
    await assert.rejects(
      request('https://test.invalid/api/me'),
      e => e instanceof ApiError && e.status === 429 && e.message === 'server_error' && e.retryAfterMs === 90_000,
    );
    assert.equal(attempts, 1, '429 read is never blindly retried and HTTP-date uses server Date header');
  }
  unsubscribe();
  console.log('API session race, timeout, rate-limit and forced-upgrade checks passed');
} finally {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalTimer;
  configureApi(null, () => {});
}

// Sol R16-M1: a reply that outlives its session keeps what the server said, for cash settlement.
assert.match(readFileSync(new URL('../src/api-client.ts', import.meta.url), 'utf8'), /servedStatus: res\.status/);
