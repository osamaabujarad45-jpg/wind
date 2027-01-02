// Tests of the QA evidence collector, not of Expo or the Wind server.
// Real loopback HTTP makes abort-before-forward and commit-before-losing-reply distinguishable.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { parcelLifecycleTrace } from '../scripts/lib/parcel-lifecycle-evidence.mjs';

const cmd = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const wire = (number = 1, fields = {}) => ({
  requestId: cmd(number), commandExpiresAt: 1_900_000_030_000, service: 'parcel', pieceCount: 2,
  cashPayer: 'recipient', pickupNote: 'synthetic fixture: not for reports', ...fields,
});
async function fixture(t) {
  const orders = new Map(), requests = [];
  let quote = 0;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    requests.push([req.method, path]);
    const send = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method === 'POST' && path === '/api/orders') {
      const buffers = [];
      for await (const chunk of req) buffers.push(chunk);
      const body = JSON.parse(Buffer.concat(buffers));
      if (body.refuseInFixture) return send({ error: 'fixture_refusal' }, 503);
      // An idempotent server allows two wire attempts to leave one row.
      if (!orders.has(body.requestId)) orders.set(body.requestId, { id: orders.size + 1, status: 'searching' });
      return send(orders.get(body.requestId));
    }
    if (path.startsWith('/api/orders/commands/')) {
      return send({ orderId: orders.get(path.split('/').at(-1))?.id ?? null });
    }
    const cancel = /^\/api\/orders\/(\d+)\/cancel$/.exec(path);
    if (cancel) {
      const current = [...orders.values()].find(order => order.id === Number(cancel[1]));
      if (!current) return send({ error: 'fixture_not_found' }, 404);
      current.status = 'cancelled';
      return send(current);
    }
    if (path === '/api/price') return send({ price: 20, quoteId: cmd(++quote + 60) });
    return send({ error: 'fixture_not_found' }, 404);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((yes, no) => server.close(error => error ? no(error) : yes())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const trace = parcelLifecycleTrace(base);
  async function hit(method, path, body) {
    const url = new URL(path, base);
    assert.ok(trace.match(url), `unobserved fixture route ${url.pathname}`);
    const result = {};
    const req = { method: () => method, url: () => url.href, postDataJSON: () => body };
    await trace.handle({
      request: () => req,
      fetch: async options => {
        assert.equal(options.maxRedirects, 0);
        assert.equal(options.maxRetries, 0);
        assert.equal(url.origin, base, 'Fixture must not use an external upstream');
        const res = await fetch(url, { method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: () => res.status, json: async () => res.clone().json(), res };
      },
      fulfill: async response => {
        result.status = response.status ?? response.response?.status();
        result.json = response.json ?? await response.response?.res.json();
      },
      continue: async () => { result.continued = true; },
      abort: async reason => { result.abort = reason; },
    });
    return result;
  }
  return { base, orders, requests, trace, hit };
}
const book = (f, data) => f.hit('POST', '/api/orders?journeyProtocol=1', data);
const receipt = (f, id) => f.hit('GET', `/api/orders/commands/${id}?journeyProtocol=1`);
const quote = f => f.hit('POST', '/api/price?journeyProtocol=1', {});
async function committed(f, payload = wire(), { reopen = payload.requestId } = {}) {
  f.trace.begin('committed-submit');
  assert.equal((await book(f, payload)).abort, 'connectionreset');
  assert.equal((await book(f, payload)).abort, 'connectionreset');
  assert.equal((await receipt(f, payload.requestId)).status, 503);
  f.trace.begin('committed-reopen');
  await receipt(f, reopen);
  return payload;
}
async function uncommitted(f, { initial = wire(), retry = initial, auto = false } = {}) {
  f.trace.begin('uncommitted-submit');
  assert.equal((await book(f, initial)).abort, 'connectionreset');
  assert.equal((await book(f, initial)).abort, 'connectionreset');
  assert.deepEqual((await receipt(f, initial.requestId)).json, { orderId: null });
  assert.equal(f.orders.size, 0);
  f.trace.begin('uncommitted-reopen');
  if (auto) await book(f, initial);
  assert.deepEqual((await receipt(f, initial.requestId)).json, { orderId: null });
  f.trace.begin('uncommitted-retry');
  assert.equal((await book(f, retry)).status, 200);
  return initial;
}
async function reorder(f, { draftWrites = false, quoteDraft = true, lockQuote = false, staleQuote = false, wrongCancel = false, reuseCommand = false } = {}) {
  const original = wire(1, lockQuote ? { quoteId: cmd(60) } : {});
  await uncommitted(f, { initial: original });
  f.trace.begin('cancel');
  await f.hit('POST', `/api/orders/${wrongCancel ? 2 : 1}/cancel?journeyProtocol=1`, { reason: 'plans' });
  f.trace.begin('order-again-draft');
  const currentQuote = quoteDraft ? (await quote(f)).json.quoteId : cmd(61);
  if (draftWrites) await book(f, wire(2));
  f.trace.begin('order-again-submit');
  const newOrder = await book(f, wire(reuseCommand ? 1 : 2, lockQuote ? { quoteId: staleQuote ? cmd(60) : currentQuote } : {}));
  return { original, id: newOrder.json.id };
}

test('two lost replies resolve to one order and reopening only reads its receipt', async t => {
  const f = await fixture(t);
  const payload = await committed(f);
  assert.equal(f.orders.size, 1);
  assert.equal(f.trace.verifyCommitted(1, payload), payload.requestId);
  assert.equal(f.requests.filter(([method, path]) => method === 'POST' && path === '/api/orders').length, 2);
  const json = JSON.stringify(f.trace.report());
  assert.doesNotMatch(json, /pickupNote|cashPayer|not for reports/);
  assert.match(json, /reply-lost/);
});

for (const fault of ['changed payload', 'after receipt', 'third attempt']) {
  test(`transport retry blocked before forwarding: ${fault}`, async t => {
    const f = await fixture(t);
    f.trace.begin('committed-submit');
    await book(f, wire());
    if (fault === 'third attempt') await book(f, wire());
    if (fault === 'after receipt') await receipt(f, cmd(1));
    const attempt = await book(f, fault === 'changed payload' ? wire(1, { pieceCount: 3 }) : wire());
    assert.equal(attempt.abort, 'blockedbyclient');
    assert.throws(() => f.trace.verifyCommitted(1, wire()), /disposition|POST count/);
  });
}

test('an idempotent POST on reopen leaves the old row assertion green but fails the gate', async t => {
  const f = await fixture(t);
  const before = f.orders.size;
  const payload = await committed(f);
  const replay = await fetch(new URL('/api/orders', f.base), { method: 'POST', body: JSON.stringify(payload) });
  assert.equal((await replay.json()).id, 1, 'Control: server idempotency leaves one row even after a second real POST');
  assert.equal(f.orders.size, before + 1); // the legacy scenario's only server-side assertion
  assert.equal((await book(f, payload)).abort, 'blockedbyclient');
  assert.throws(() => f.trace.verifyCommitted(1, payload), /read-only step attempted a booking POST/);
});

test('wrong receipt key and a refused upstream commit do not count as lost-reply recovery', async t => {
  const f = await fixture(t);
  const payload = await committed(f, wire(), { reopen: cmd(4) });
  assert.throws(() => f.trace.verifyCommitted(1, payload), /read another command/);
  const refused = await fixture(t);
  const failed = await committed(refused, wire(1, { refuseInFixture: true }));
  assert.equal(refused.orders.size, 0);
  assert.throws(() => refused.trace.verifyCommitted(1, failed), /server did not accept/);
});

test('cold reopen of a dropped request stays read-only until explicit same-payload retry', async t => {
  const f = await fixture(t);
  const payload = await uncommitted(f);
  assert.equal(f.trace.verifyUncommitted(1, payload), payload.requestId);
  assert.equal(f.orders.size, 1);
  assert.equal(f.requests.filter(([method, path]) => method === 'POST' && path === '/api/orders').length, 1);
});

for (const [label, retry] of [
  ['changed retry ID', wire(9)],
  ['changed retry deadline', wire(1, { commandExpiresAt: 1_900_000_040_000 })],
  ['changed retry cash payer', wire(1, { cashPayer: 'sender' })],
]) {
  test(`${label} fails even if one order was persisted`, async t => {
    const f = await fixture(t);
    const payload = await uncommitted(f, { retry });
    assert.equal(f.orders.size, 1);
    assert.throws(() => f.trace.verifyUncommitted(1, payload), /changed the original command/);
  });
}

test('a silent retry during cold reopen cannot pass by leaving exactly one row', async t => {
  const f = await fixture(t);
  const payload = await uncommitted(f, { auto: true });
  assert.equal(f.orders.size, 1);
  assert.throws(() => f.trace.verifyUncommitted(1, payload), /read-only step attempted a booking POST/);
});

for (const lockQuote of [false, true]) {
  test(`cancel, draft-only reopen, then fresh booking (${lockQuote ? 'locked quote' : 'standard quote'})`, async t => {
    const f = await fixture(t);
    const { id } = await reorder(f, { lockQuote });
    assert.equal(f.trace.verifyReorder(1, id), cmd(2));
    assert.equal(f.orders.get(cmd(1)).status, 'cancelled');
    assert.equal(f.orders.get(cmd(2)).status, 'searching');
  });
}

for (const [label, opts, expected] of [
  ['auto-created from copied draft', { draftWrites: true }, /read-only step attempted a booking POST/],
  ['missing fresh fare', { quoteDraft: false }, /did not fetch a current quote/],
  ['stale locked quote', { lockQuote: true, staleQuote: true }, /reused the old locked fare/],
  ['wrong cancellation target', { wrongCancel: true }, /Wrong parcel cancelled/],
  ['reused cancelled command', { reuseCommand: true }, /reused cancelled command identity/],
]) {
  test(`${label} is a failing Gate A negative control`, async t => {
    const f = await fixture(t);
    const { id } = await reorder(f, opts);
    assert.throws(() => f.trace.verifyReorder(1, id), expected);
  });
}

test('an export pointed at another API fails closed without forwarding any credentials', async t => {
  const f = await fixture(t);
  f.trace.begin('committed-submit');
  const response = await f.hit('POST', 'https://example.test/api/orders?key=qa-not-in-report', wire());
  assert.equal(response.abort, 'blockedbyclient');
  assert.equal(f.requests.length, 0);
  assert.throws(() => f.trace.verifyCommitted(1, wire()), /non-loopback API/);
  assert.doesNotMatch(JSON.stringify(f.trace.report()), /qa-not-in-report/);
  assert.throws(() => parcelLifecycleTrace('https://example.test'), /loopback HTTP origin/);
});

// A benign mock route for an unintended cancellation while a worker reopens a parcel.
// No HTTP server or device is required by this regression fixture.
for (const phase of ['committed-reopen', 'uncommitted-reopen', 'order-again-draft']) {
  test(`reopening cannot cancel a parcel (${phase})`, async () => {
    const trace = parcelLifecycleTrace('http://127.0.0.1:4194');
    trace.begin(phase);
    let forwarded = 0, blocked = false;
    await trace.handle({
      request: () => ({ method: () => 'POST', url: () => 'http://127.0.0.1:4194/api/orders/1/cancel' }),
      fetch: async () => { forwarded++; return { status: () => 200 }; },
      fulfill: async () => {}, abort: async () => { blocked = true; },
    });
    assert.equal(forwarded, 0, 'an ordinary reopen must not forward a cancellation');
    assert.equal(blocked, true);
    assert.throws(() => trace.verifyCommitted(1, wire()), /unexpected cancellation/);
  });
}

test('reopening cancellation guard preserves the explicitly selected cancellation stage', async () => {
  const trace = parcelLifecycleTrace('http://127.0.0.1:4194');
  trace.begin('cancel');
  let forwarded = 0, fulfilled = false;
  await trace.handle({
    request: () => ({ method: () => 'POST', url: () => 'http://127.0.0.1:4194/api/orders/1/cancel' }),
    fetch: async () => { forwarded++; return { status: () => 200 }; },
    fulfill: async () => { fulfilled = true; }, abort: async () => assert.fail('explicit cancellation should not be blocked'),
  });
  assert.equal(forwarded, 1); assert.equal(fulfilled, true);
  assert.equal(trace.report().traffic[0].disposition, 'forwarded');
});
