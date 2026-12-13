// Public trip-share links (SPEC-trip-share-link.md): owner-issued, rotating, PII-free, expiring.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { trackLiveStateTag } from '../src/order-live-state.ts';
import { Realtime } from '../server/domain/realtime.ts';

const dir = mkdtempSync(join(tmpdir(), 'wind-share-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, db, persistence, promote, liveWatcherCount } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(path, { token, body, expect = 200 } = {}) {
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const data = await res.json();
  assert.equal(res.status, expect, `${path}: ${JSON.stringify(data)}`);
  if (path.startsWith('/track/') || path.includes('/share')) {
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  }
  return data;
}
const advance = (token, order, extra = {}) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });
// Per-address counters of the public share routes (the key hashes the caller's address, so match on the kind).
const addressCounter = async kind => db.prepare('SELECT key, count FROM request_limits WHERE key LIKE ?').all(`${kind}:%`);
const exhaustAddress = async kind => db.prepare('UPDATE request_limits SET count = ? WHERE key LIKE ?').run(1_000_000, `${kind}:%`);
const resetAddress = async kind => db.prepare('DELETE FROM request_limits WHERE key LIKE ?').run(`${kind}:%`);
const until = async (condition, label) => {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

try {
  const admin = await call('/auth/register', { body: { phone: '0599400001', name: 'Admin', password: 'secret1' } });
  await promote('0599400001');
  admin.token = (await call('/auth/login', { body: { phone: '0599400001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599400002', name: 'Lina Haddad', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599400005', name: 'Other', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599400003', name: 'Sami Khalil', password: 'secret1', role: 'driver', vehicle: 'van' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Secret landmark', dropoffNote: 'Private door', contact: '0599400002', detail: 'Gift',
    pickupPoint: { latitude: 31.9, longitude: 35.2 }, dropoffPoint: { latitude: 32.2222, longitude: 35.2611 } };
  let order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });

  // Only the order's customer can share it.
  await call(`/orders/${order.id}/share`, { token: stranger.token, body: {}, expect: 404 });
  await call(`/orders/${order.id}/share`, { token: driver.token, body: {}, expect: 404 });
  const first = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.equal(first.path, `/track/${first.token}`); // the app prefixes its own API origin
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE share_token_hash = ?').get(first.token).n, 0); // stored hashed

  const searching = await call(`/track/${first.token}`);
  // scheduledFor: the booked pickup time, so the recipient's page says "Scheduled" like the sender's (12 Nov); no person data.
  assert.deepEqual(Object.keys(searching).sort(),
    ['driver', 'driverLocation', 'dropoffCity', 'orderCode', 'pickupCity', 'scheduledFor', 'service', 'status', 'updatedAt'].sort());
  assert.equal(searching.scheduledFor, null, 'an order for now has no booked time');
  assert.equal(searching.status, 'searching');
  assert.equal(searching.driver, null);

  // Rotation invalidates the previous link.
  const second = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  await call(`/track/${first.token}`, { expect: 404 });

  order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  await call('/location', { token: driver.token, body: { latitude: 32.0, longitude: 35.25 } });
  const live = await call(`/track/${second.token}`);
  assert.equal(live.status, 'assigned');
  assert.deepEqual(Object.keys(live).sort(),
    ['driver', 'driverLocation', 'dropoffCity', 'orderCode', 'pickupCity', 'scheduledFor', 'service', 'status', 'updatedAt'].sort());
  const { ref, ...shownDriver } = live.driver;
  assert.deepEqual(shownDriver, { firstName: 'Sami', vehicle: 'van' });
  assert.match(ref, /^[a-f0-9]{12}$/); // opaque per link, never the driver id
  assert.equal((await call(`/track/${second.token}`)).driver.ref, ref); // stable while the driver stays
  assert.deepEqual(Object.keys(live.driverLocation).sort(), ['heading', 'latitude', 'longitude', 'updatedAt']);
  assert.equal(live.driverLocation.latitude, 32);
  // The public live push answers with the same fix and names the driver it belongs to (an opaque ref per link).
  const pushed = await call(`/track/${second.token}/live?since=0&driver=${ref}`);
  assert.equal(pushed.driverKey, ref);
  assert.equal(pushed.driverLocation.latitude, 32);
  // A fix for another driver is never returned: a reassignment cannot show the previous driver's position.
  const switched = await call(`/track/${second.token}/live?since=0&driver=000000000000`);
  assert.equal(switched.driverLocation, null);
  assert.equal(switched.driverChanged, true);
  // Check the explicit public contract rather than matching numeric substrings in a timestamp.
  // For example, a legitimate `updatedAt` can happen to contain the price "49".
  assert.equal('price' in live, false);
  const body = JSON.stringify(live);
  for (const secret of ['0599400002', '0599400003', 'Secret landmark', 'Private door', 'Lina', 'Khalil', 'Gift', '32.2222', '35.2611'])
    assert.ok(!body.includes(secret), `public view leaked ${secret}`);
  db.prepare('UPDATE driver_locations SET updated_at = ?').run(Date.now() - 121_000);
  const quiet = await call(`/track/${second.token}`);
  assert.equal(quiet.driverLocation, null); // stale positions are not shown

  // Rotating the link releases a listener held on the old one at once (404), instead of after the long-poll hold.
  const heldUrl = `${base}/track/${second.token}/live?since=0&driver=${ref}&state=${encodeURIComponent(trackLiveStateTag(quiet))}`;
  const heldStarted = Date.now();
  const held = fetch(heldUrl).then(async res => ({ status: res.status, body: await res.json(), at: Date.now() }));
  await until(() => liveWatcherCount(order.id) === 1, 'the old link to hold a live listener');
  const rotated = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  const released = await held;
  assert.equal(released.status, 404, `rotated-out listener answers 404: ${JSON.stringify(released.body)}`);
  assert.ok(released.at - heldStarted < 6_000, `rotation woke the listener (${released.at - heldStarted} ms), not the 12 s hold`);
  assert.equal(liveWatcherCount(order.id), 0);
  await call(`/track/${second.token}/live?since=0`, { expect: 404 });
  assert.equal((await call(`/track/${rotated.token}`)).status, 'assigned', 'the new link carries on');

  // Legacy listeners (no state= query parameter) also wake immediately with 404 on both rotation and revocation.
  const legacyFixAt = Date.now();
  db.prepare('UPDATE driver_locations SET updated_at = ?').run(legacyFixAt);
  const rotatedView = await call(`/track/${rotated.token}`);
  const legacyRotStarted = Date.now();
  const legacyRot = fetch(`${base}/track/${rotated.token}/live?since=${legacyFixAt}&driver=${rotatedView.driver.ref}`)
    .then(async res => ({ status: res.status, body: await res.json(), at: Date.now() }));
  await until(() => liveWatcherCount(order.id) === 1, 'legacy listener to hold before rotation');
  const rotatedAgain = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  const legacyRotRes = await legacyRot;
  assert.equal(legacyRotRes.status, 404, `legacy listener answers 404 on rotation: ${JSON.stringify(legacyRotRes.body)}`);
  assert.ok(legacyRotRes.at - legacyRotStarted < 6_000, `rotation woke legacy listener (${legacyRotRes.at - legacyRotStarted} ms)`);
  assert.equal(liveWatcherCount(order.id), 0);

  // Revoke, re-share, then finish: status only, then expiry.
  await call(`/orders/${order.id}/share/revoke`, { token: stranger.token, body: {}, expect: 404 });
  const rotatedAgainView = await call(`/track/${rotatedAgain.token}`);
  const legacyRevStarted = Date.now();
  const legacyRev = fetch(`${base}/track/${rotatedAgain.token}/live?since=${legacyFixAt}&driver=${rotatedAgainView.driver.ref}`)
    .then(async res => ({ status: res.status, body: await res.json(), at: Date.now() }));
  await until(() => liveWatcherCount(order.id) === 1, 'legacy listener to hold before revoke');
  await call(`/orders/${order.id}/share/revoke`, { token: customer.token, body: {} });
  const legacyRevRes = await legacyRev;
  assert.equal(legacyRevRes.status, 404, `legacy listener answers 404 on revoke: ${JSON.stringify(legacyRevRes.body)}`);
  assert.ok(legacyRevRes.at - legacyRevStarted < 6_000, `revoke woke legacy listener (${legacyRevRes.at - legacyRevStarted} ms)`);
  assert.equal(liveWatcherCount(order.id), 0);
  await call(`/track/${rotatedAgain.token}`, { expect: 404 });
  const third = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  order = await advance(driver.token, await advance(driver.token, order));
  const { handoverCode } = await call(`/orders/${order.id}`, { token: customer.token });
  await advance(driver.token, order, { code: handoverCode });
  const done = await call(`/track/${third.token}`);
  assert.equal(done.status, 'completed');
  assert.equal(done.driverLocation, null);
  await call(`/orders/${order.id}/share`, { token: customer.token, body: {}, expect: 409 });
  db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(Date.now() - 25 * 3_600_000, order.id);
  await call(`/track/${third.token}`, { expect: 404 });
  await call(`/track/${third.token}/eta`, { expect: 404 });
  for (const bad of ['abc', 'g'.repeat(64), '0'.repeat(64)]) await call(`/track/${bad}`, { expect: 404 });

  // Public live, ETA and realtime routes count the caller's address before the token lookup: once that budget is
  // spent, a made-up token and a real link both get 429 without reading the order (a valid link works again after).
  const madeUp = 'e'.repeat(64);
  let tracked = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  const link = await call(`/orders/${tracked.id}/share`, { token: customer.token, body: {} });
  const hasRealtime = persistence.backend === 'postgres';
  for (const [kind, suffix, missing, open] of [
    ['track-live-address', '/live?since=0', 404, 200],
    ['track-eta-address', '/eta', 404, 200],
    ['track-realtime-address', '/realtime', hasRealtime ? 404 : 409, hasRealtime ? 200 : 409],
  ]) {
    await resetAddress(kind);
    await call(`/track/${madeUp}${suffix}`, { expect: missing });
    assert.deepEqual((await addressCounter(kind)).map(row => Number(row.count)), [1], `${kind} counted the made-up token before its lookup`);
    await exhaustAddress(kind);
    for (const token of [madeUp, link.token]) {
      const refused = await call(`/track/${token}${suffix}`, { expect: 429 });
      assert.equal(refused.error, 'too_many_attempts', `${kind} refuses ${token === madeUp ? 'a made-up token' : 'a real link'}`);
    }
    await resetAddress(kind);
    await call(`/track/${link.token}${suffix}`, { expect: open });
  }
  assert.ok((await call(`/track/${link.token}`)).status, 'the page view keeps its own budget');

  // Rotation is limited per customer (each call issues a new link), generously enough for normal sharing.
  const sharer = await call('/auth/register', { body: { phone: '0599400006', name: 'Rotator', password: 'secret1' } });
  const spun = await call('/orders', { token: sharer.token, body: { ...input, contact: '0599400006', quotedPrice: quote(defaultSettings, input) } });
  let latest;
  for (let n = 0; n < 60; n += 1) latest = await call(`/orders/${spun.id}/share`, { token: sharer.token, body: {} });
  assert.equal((await call(`/orders/${spun.id}/share`, { token: sharer.token, body: {}, expect: 429 })).error, 'too_many_attempts');
  assert.equal((await call(`/track/${latest.token}`)).status, 'searching', 'a refused rotation keeps the last issued link');
  tracked = await call(`/orders/${tracked.id}/share`, { token: customer.token, body: {} }); // another customer is unaffected
  assert.match(tracked.token, /^[a-f0-9]{64}$/);

  // Realtime share credentials (PostgreSQL service, driven here through a minimal persistence double): the throttle
  // runs before the share lookup, and the open set matches trackView, so a booked-ahead `requested` order stays live.
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const shareToken = 'a'.repeat(64), shareHash = createHash('sha256').update(shareToken).digest('hex');
  let shared = { id: 41, customer_id: customer.user.id, driver_id: null, version: 1, assignment_epoch: 0, status: 'requested',
    updated_at: Date.now() - 25 * 3_600_000, share_token_hash: shareHash }; // older than the finished-trip grace
  let lookups = 0;
  const durable = { backend: 'postgres', async one(sql) {
    if (sql.includes('to_regclass')) return { migrations: 'schema_migrations', events: 'domain_events', outbox: 'outbox' };
    if (sql.startsWith('SELECT version FROM schema_migrations')) return { version: 4 };
    if (sql.includes('FROM event_sequences')) return { sequence: 3 };
    if (sql.includes('FROM orders')) { lookups += 1; return shared; }
    throw new Error(`unexpected query: ${sql}`);
  } };
  const hub = new Realtime(durable, fail);
  const shareContext = { user: null, params: [shareToken], req: { headers: {} } };
  const minted = await hub.forShare(shareContext);
  assert.equal(minted.group, 'order-41');
  assert.equal((await hub.verify(minted.token)).subjectType, 'share', 'a requested order keeps its share credential');
  for (const status of ['searching', 'assigned']) {
    shared = { ...shared, status };
    assert.equal((await hub.verify(minted.token)).orderId, 41, `${status} stays open past the grace`);
  }
  shared = { ...shared, status: 'completed' };
  await assert.rejects(() => hub.verify(minted.token), e => e.status === 401 && e.message === 'realtime_revoked');
  await assert.rejects(() => hub.forShare(shareContext), e => e.status === 404);
  shared = { ...shared, status: 'requested' };
  const throttled = new Realtime(durable, fail, { beforeShareLookup: async () => fail(429, 'too_many_attempts') });
  lookups = 0;
  await assert.rejects(() => throttled.forShare(shareContext), e => e.status === 429);
  assert.equal(lookups, 0, 'a throttled share request never reads the order');

  console.log('share: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
