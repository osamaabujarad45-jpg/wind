import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const paths = {
  booking: '/api/orders',
  quote: '/api/price',
  receipt: /^\/api\/orders\/commands\/([^/]+)$/,
  cancel: /^\/api\/orders\/([1-9]\d*)\/cancel$/,
};
const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const policies = {
  'committed-submit': 'lose-reply',
  'committed-reopen': 'read-only',
  'uncommitted-submit': 'lose-request',
  'uncommitted-reopen': 'read-only',
  'uncommitted-retry': 'send',
  'cancel': 'read-only',
  'order-again-draft': 'read-only',
  'order-again-submit': 'send',
};
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const ok = entry => entry.status >= 200 && entry.status < 300;

// api-client retries once after a connection reset, before the UI starts receipt recovery.
// Count wire attempts even when the server correctly returns the same order.
const dropped = policy => policy === 'lose-request' || policy === 'lose-reply';
export function parcelLifecycleTrace(base) {
  const origin = new URL(base).origin;
  assert.ok(['http://localhost', 'http://127.0.0.1'].some(loopback => origin === loopback || origin.startsWith(loopback + ':')),
    'Parcel fixture requires a loopback HTTP origin');
  const entries = [], outside = [];
  let phase = 'setup';
  const match = url => url.origin !== origin || url.pathname === paths.booking || url.pathname === paths.quote
    || paths.receipt.test(url.pathname) || paths.cancel.test(url.pathname);
  const begin = name => {
    assert.ok(Object.hasOwn(policies, name), `Unknown parcel stage: ${name}`);
    phase = name;
  };
  const by = (name, kind) => entries.filter(row => row.phase === name && row.kind === kind);
  async function handle(route) {
    const request = route.request(), method = request.method();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      const externalApi = /^\/api(?:\/|$)/.test(url.pathname);
      if (externalApi || !readMethods.has(method)) {
        // A stale export must never reach a live API even if --no-build was passed.
        if (externalApi) outside.push({ phase, origin: url.origin, method });
        return route.abort('blockedbyclient');
      }
      return route.continue();
    }
    const receipt = method === 'GET' && paths.receipt.exec(url.pathname);
    const cancel = method === 'POST' && paths.cancel.exec(url.pathname);
    const kind = method === 'POST' && url.pathname === paths.booking ? 'booking'
      : method === 'POST' && url.pathname === paths.quote ? 'quote'
        : receipt ? 'receipt' : cancel ? 'cancel' : null;
    if (!kind) return route.continue();
    const row = { phase, kind, disposition: 'pending' };
    entries.push(row); // deliberately before awaiting the upstream response
    try {
      if (kind === 'booking') {
        row.wire = request.postDataJSON(); // internal comparison only, never serialized in the report
        row.commandId = row.wire?.requestId;
        assert.match(row.commandId ?? '', uuid, 'A new parcel must carry a real requestId');
        assert.equal(row.wire?.service, 'parcel', 'Unexpected service on the parcel fixture');
        const policy = policies[row.phase];
        const attempts = by(row.phase, kind);
        const retry = dropped(policy) && attempts.length === 2 && !by(row.phase, 'receipt').length
          && attempts[0].disposition === (policy === 'lose-request' ? 'lost-before-server' : 'reply-lost')
          && isDeepStrictEqual(row.wire, attempts[0].wire);
        if (!policy || policy === 'read-only' || (attempts.length > 1 && !retry)) {
          row.disposition = 'unexpected-post';
          return await route.abort('blockedbyclient');
        }
        if (policy === 'lose-request') {
          row.disposition = 'lost-before-server';
          return await route.abort('connectionreset');
        }
      }
      if (cancel) {
        row.orderId = Number(cancel[1]);
        if (row.phase !== 'cancel') {
          row.disposition = 'unexpected-cancel';
          return await route.abort('blockedbyclient');
        }
      }
      if (receipt) {
        row.commandId = decodeURIComponent(receipt[1]);
        if (row.phase === 'committed-submit') {
          row.disposition = 'receipt-held';
          row.status = 503;
          return await route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } });
        }
      }
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
      row.status = response.status();
      if (ok(row) && kind !== 'cancel') {
        const body = await response.json();
        if (kind === 'quote') row.quoteId = typeof body?.quoteId === 'string' ? body.quoteId : undefined;
        else if (kind === 'receipt') row.orderId = body?.orderId;
        else row.orderId = body?.id;
      }
      if (kind === 'booking' && row.phase === 'committed-submit') {
        row.disposition = 'reply-lost';
        await route.abort('connectionreset');
      } else {
        row.disposition = 'forwarded';
        await route.fulfill({ response });
      }
    } catch {
      row.disposition = 'route-error';
      await route.abort().catch(() => {});
    }
  }
  function booking(name, disposition, orderId) {
    const attempts = by(name, 'booking');
    assert.equal(attempts.length, dropped(policies[name]) ? 2 : 1, `${name}: unexpected browser POST count`);
    for (const row of attempts) {
      assert.equal(row.disposition, disposition, `${name}: wrong delivery disposition`);
      if (orderId !== undefined) {
        assert.ok(ok(row), `${name}: the server did not accept the order`);
        assert.equal(row.orderId, orderId, `${name}: upstream order ID mismatch`);
      }
    }
    return attempts[0];
  }
  function receipt(name, cmd, orderId) {
    const reads = by(name, 'receipt');
    assert.ok(reads.length > 0, `${name}: no actual command receipt lookup`);
    assert.ok(reads.every(row => row.commandId === cmd), `${name}: read another command's receipt`);
    assert.ok(reads.some(row => orderId === undefined
      ? row.disposition === 'receipt-held' && row.status === 503
      : row.disposition === 'forwarded' && ok(row) && row.orderId === orderId), `${name}: wrong receipt outcome`);
  }
  function noWrites(name) {
    assert.equal(by(name, 'booking').length, 0, `${name}: a read-only step attempted a booking POST`);
  }
  function healthy() {
    assert.equal(outside.length, 0, 'Parcel fixture attempted to use a non-loopback API');
    assert.ok(!entries.some(row => row.disposition === 'route-error'), 'A parcel fixture route failed');
    assert.ok(!entries.some(row => row.disposition === 'unexpected-cancel'), 'Parcel fixture attempted an unexpected cancellation');
  }
  function verifyCommitted(orderId, storedWire) {
    healthy();
    const first = booking('committed-submit', 'reply-lost', orderId);
    assert.deepEqual(first.wire, storedWire, 'The committed POST did not match the saved command');
    receipt('committed-submit', first.commandId, undefined);
    receipt('committed-reopen', first.commandId, orderId);
    noWrites('committed-reopen');
    return first.commandId;
  }
  function verifyUncommitted(orderId, storedWire) {
    healthy();
    const first = booking('uncommitted-submit', 'lost-before-server');
    assert.deepEqual(first.wire, storedWire, 'The interrupted POST did not match the saved command');
    receipt('uncommitted-submit', first.commandId, null);
    receipt('uncommitted-reopen', first.commandId, null);
    noWrites('uncommitted-reopen');
    const replay = booking('uncommitted-retry', 'forwarded', orderId);
    assert.deepEqual(replay.wire, first.wire, 'Explicit retry changed the original command, deadline, quote, or inputs');
    return first.commandId;
  }
  function verifyReorder(oldOrder, newOrder) {
    healthy();
    const cancellations = entries.filter(row => row.kind === 'cancel');
    assert.equal(cancellations.length, 1, 'Expected one cancellation POST');
    assert.ok(cancellations[0].phase === 'cancel' && ok(cancellations[0]) && cancellations[0].orderId === oldOrder, 'Wrong parcel cancelled or cancellation failed');
    noWrites('cancel');
    noWrites('order-again-draft');
    const old = booking('uncommitted-retry', 'forwarded', oldOrder);
    const fresh = booking('order-again-submit', 'forwarded', newOrder);
    assert.notEqual(fresh.commandId, old.commandId, 'Fresh booking reused cancelled command identity');
    assert.notEqual(newOrder, oldOrder, 'Fresh booking resolved to the cancelled parcel');
    const quotes = by('order-again-draft', 'quote');
    assert.ok(quotes.some(row => ok(row)), 'Order Again did not fetch a current quote');
    if (old.wire?.quoteId || fresh.wire?.quoteId) {
      assert.match(fresh.wire?.quoteId ?? '', uuid, 'Order Again dropped the locked fare identity');
      assert.notEqual(fresh.wire?.quoteId, old.wire?.quoteId, 'Order Again reused the old locked fare');
      assert.ok(quotes.some(row => ok(row) && row.quoteId === fresh.wire?.quoteId), 'New order did not use a freshly issued locked quote');
    }
    return fresh.commandId;
  }
  const report = () => ({ externalApiAttempts: outside.map(row => ({ ...row })),
    traffic: entries.map(({ phase, kind, disposition, status, commandId, orderId, quoteId }) =>
      ({ phase, kind, disposition, status, commandId, orderId, quoteId })) });
  return { match, handle, begin, verifyCommitted, verifyUncommitted, verifyReorder, report };
}
