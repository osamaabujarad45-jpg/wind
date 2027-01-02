// Web Push server (SPEC-web-push.md): subscriptions and events, against a mocked push service.
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHash, createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-push-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-push-suite@example.invalid'; // T37: web push requires a configured operator subject
delete process.env.OSRM_URL; // smart prices from the straight-line estimate
const { shutdown, server, promote, db, persistence, alertReleasedJobs } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const realFetch = globalThis.fetch;
const sent = [];
let reply = 201;
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
  if (persistence.backend === 'sqlite') assert.equal(persistence.inTransaction, true, 'provider handoff shares the binding and session lock');
  sent.push({ url: String(url), headers: init.headers, body: init.body });
  return Promise.resolve(new Response(null, { status: reply }));
};
// Wait for the pushes a request queued instead of sleeping. sendPush hands each delivery to
// persistence.detached() after the response, so record those promises and await them; a regression
// that queues an extra push still reaches `sent`.
// scripts/check-postgres-legacy.mjs rewrites the next line to `drainOutbox` in its generated copy.
// const settle = () => new Promise(resolve => setTimeout(resolve, 50));
const inFlight = new Set();
const detached = persistence.detached.bind(persistence);
persistence.detached = work => {
  const running = detached(work);
  inFlight.add(running);
  void running.then(() => inFlight.delete(running), () => inFlight.delete(running));
  return running;
};
const settle = async () => {
  // The generated PostgreSQL copy declares drainOutbox (durable outbox); SQLite delivers through
  // persistence.detached() above.
  // eslint-disable-next-line no-undef
  if (typeof drainOutbox === 'function') await drainOutbox();
  while (inFlight.size) await Promise.allSettled([...inFlight]);
};
const b = s => Buffer.from(s, 'base64url');
const fcm = name => `https://fcm.googleapis.com/fcm/send/${name}`;

const call = apiCaller(() => base, realFetch);
const advance = (token, order, extra = {}) => call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });
const browserKeys = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  return { p256dh: Buffer.concat([Buffer.from([4]), b(jwk.x), b(jwk.y)]).toString('base64url'),
    auth: Buffer.alloc(16, 7).toString('base64url'), bindSession: true };
};
// A browser whose private key the test keeps, so it can read the kind of each push it was sent (RFC 8291 §3.4).
const AUTH = Buffer.alloc(16, 7);
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
function ownBrowser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: AUTH.toString('base64url') },
    read(body) {
      const asPublic = body.subarray(21, 21 + body[20]), sealed = body.subarray(21 + body[20]);
      const ikm = hmac(hmac(AUTH, ecdh.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
      const prk = hmac(body.subarray(0, 16), ikm);
      const decipher = createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16),
        hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
      decipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
      return JSON.parse(plain.subarray(0, -1).toString()); // the last byte is the record delimiter
    },
  };
}

try {
  const admin = await call('/auth/register', { body: { phone: '0599150001', name: 'Admin', password: 'secret1' } });
  await promote('0599150001');
  admin.token = (await call('/auth/login', { body: { phone: '0599150001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599150002', name: 'Rana', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599150003', name: 'Omar', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const truck = await call('/auth/register', { body: { phone: '0599150004', name: 'Truck', password: 'secret1', role: 'driver', vehicle: 'truck' } });
  for (const d of [driver, truck]) await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });

  const { key } = await call('/push/key');
  assert.equal(b(key).length, 65);
  assert.equal((await call('/push/key')).key, key); // stable across requests
  for (const bad of [{ endpoint: 'https://evil.com/x', ...browserKeys() }, { endpoint: fcm('c'), p256dh: 'AAAA', auth: browserKeys().auth },
    { endpoint: fcm('c'), p256dh: browserKeys().p256dh, auth: 'AA' }])
    await call('/push/subscribe', { token: customer.token, body: bad, expect: 400 });
  await call('/push/subscribe', { body: { endpoint: fcm('c'), ...browserKeys() }, expect: 401 });
  for (const [who, name] of [[customer, 'c'], [driver, 'd'], [truck, 't']])
    await call('/push/subscribe', { token: who.token, body: { endpoint: fcm(name), ...browserKeys(), lang: 'en' } });

  // A new job reaches the free car driver only (trucks cannot take parcels); encrypted, signed and urgent.
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599150002', detail: 'Box' };
  let order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('d')]);
  assert.equal(sent[0].headers.Urgency, 'high');
  assert.match(sent[0].headers.Authorization, /^vapid t=.+, k=/);
  assert.equal(sent[0].headers['Content-Encoding'], 'aes128gcm');

  // A refused request notifies nobody: pushes leave only after the work committed.
  sent.length = 0;
  await call('/orders', { token: customer.token, body: { ...input, quotedPrice: 1 }, expect: 409 });
  await settle();
  assert.deepEqual(sent, []);

  // Status changes and chat reach the other party.
  order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('c')]);
  sent.length = 0;
  await call(`/orders/${order.id}/messages`, { token: customer.token, body: { body: 'At the gate' } });
  order = await advance(driver.token, order);
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('d'), fcm('c')]);

  // A courier carrying a parcel still hears about new parcels (SPEC-parcel-standard.md); scheduled orders wait for their release.
  sent.length = 0;
  const another = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('d')]);
  await call(`/orders/${another.id}/cancel`, { token: customer.token, body: {} });

  // 410 Gone removes the subscription; unsubscribe stops pushes.
  sent.length = 0; reply = 410;
  await call(`/orders/${order.id}/messages`, { token: driver.token, body: { body: 'Coming' } });
  await settle();
  reply = 201; sent.length = 0;
  await call(`/orders/${order.id}/messages`, { token: driver.token, body: { body: 'Here now' } });
  await settle();
  assert.deepEqual(sent, []);
  await call('/push/unsubscribe', { token: driver.token, body: { endpoint: fcm('d') } });
  await call(`/orders/${order.id}/messages`, { token: customer.token, body: { body: 'Ok' } });
  await settle();
  assert.deepEqual(sent, []);
  // Scheduled orders alert drivers once, at release; a driver dropping out tells the customer; a cancel tells the driver.
  const second = await call('/auth/register', { body: { phone: '0599150005', name: 'Eid', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${second.user.id}/approve`, { token: admin.token, body: {} });
  await call('/push/subscribe', { token: second.token, body: { endpoint: fcm('e'), ...browserKeys() } });
  await call('/push/subscribe', { token: customer.token, body: { endpoint: fcm('c'), ...browserKeys() } }); // dropped by the 410 above
  sent.length = 0;
  const later = Date.now() + 2 * 3_600_000;
  await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), scheduledFor: later } });
  await settle();
  assert.deepEqual(sent, []);
  const past = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), scheduledFor: later + 60_000 } });
  db.prepare('UPDATE orders SET scheduled_for = ? WHERE id = ?').run(later - 20 * 60_000, past.id); // pickup already passed by the check below
  await alertReleasedJobs(later - 10 * 60_000); // 10 minutes before pickup: released
  await alertReleasedJobs(later - 10 * 60_000); // once only
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('e')]);
  let mine = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  mine = await call(`/jobs/${mine.id}/accept`, { token: second.token, body: {} });
  sent.length = 0;
  await call(`/orders/${mine.id}/release`, { token: second.token, body: {} });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('c')]); // the driver who dropped it is not offered it again
  assert.equal((await call('/jobs', { token: second.token })).some(job => job.id === mine.id), false);
  await call(`/jobs/${mine.id}/accept`, { token: second.token, body: {}, expect: 404 });
  const replacement = await call('/auth/register', { body: { phone: '0599150006', name: 'Nour', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${replacement.user.id}/approve`, { token: admin.token, body: {} });
  assert.equal((await call('/jobs', { token: replacement.token })).some(job => job.id === mine.id), true);
  await call('/push/subscribe', { token: replacement.token, body: { endpoint: fcm('f'), ...browserKeys() } });
  await call(`/jobs/${mine.id}/accept`, { token: replacement.token, body: {} });
  db.prepare('DELETE FROM request_limits').run(); // exercise the second release's job-alert fan-out, not its per-customer throttle
  sent.length = 0;
  await call(`/orders/${mine.id}/release`, { token: replacement.token, body: {} });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('c')]); // every previous dropper stays excluded from push alerts too
  assert.equal((await call('/jobs', { token: second.token })).some(job => job.id === mine.id), false);
  assert.equal((await call('/jobs', { token: replacement.token })).some(job => job.id === mine.id), false);
  const finalDriver = await call('/auth/register', { body: { phone: '0599150007', name: 'Rami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${finalDriver.user.id}/approve`, { token: admin.token, body: {} });
  await call('/push/subscribe', { token: finalDriver.token, body: { endpoint: fcm('g'), ...browserKeys() } });
  await call(`/jobs/${mine.id}/accept`, { token: finalDriver.token, body: {} });
  sent.length = 0;
  await call(`/orders/${mine.id}/cancel`, { token: customer.token, body: {} });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('g')]);

  // Driver offers (SPEC-offer-alerts.md): a first offer rings the customer, a changed price does not; the chosen driver hears.
  // Offers exist for rides and freight; parcels have one standard price (SPEC-parcel-standard.md).
  const smart = await call('/orders', { token: customer.token, body: { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599150002', pricing: 'smart', requestId: randomUUID() } });
  await settle();
  sent.length = 0;
  await call(`/jobs/${smart.id}/offer`, { token: replacement.token, body: { price: smart.recommendedPrice } });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('c')]);
  assert.equal(sent[0].headers.Urgency, 'high');
  assert.equal(sent[0].headers.TTL, '600'); // offers expire after 10 minutes
  sent.length = 0;
  await call(`/jobs/${smart.id}/offer`, { token: replacement.token, body: { price: smart.recommendedPrice + 1 } });
  await settle();
  assert.deepEqual(sent, []);
  await call(`/orders/${smart.id}/offers/${replacement.user.id}/accept`, { token: customer.token, body: {} });
  await settle();
  assert.deepEqual(sent.map(s => s.url), [fcm('f')]);

  // Delivery problems (SPEC-exception-push.md): the sender hears the hold and each new state, the driver hears every decision.
  db.prepare('DELETE FROM request_limits').run(); // a fresh per-customer job-alert budget for this block
  const courier = await call('/auth/register', { body: { phone: '0599150008', name: 'Hani', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${courier.user.id}/approve`, { token: admin.token, body: {} });
  const courierBrowser = ownBrowser(), senderBrowser = ownBrowser(), adminBrowser = ownBrowser();
  const browsers = new Map([[fcm('h'), courierBrowser], [fcm('c'), senderBrowser], [fcm('a'), adminBrowser]]);
  await call('/push/subscribe', { token: courier.token, body: { endpoint: fcm('h'), ...courierBrowser.keys, bindSession: true } });
  await call('/push/subscribe', { token: customer.token, body: { endpoint: fcm('c'), ...senderBrowser.keys, bindSession: true } });
  await call('/push/subscribe', { token: admin.token, body: { endpoint: fcm('a'), ...adminBrowser.keys, bindSession: true } });
  // What each push said, read with the key of the browser it went to. The recipient order inside one fan-out is not part of the contract.
  const heard = () => sent.map(s => [s.url, browsers.get(s.url).read(s.body).kind]);
  const sortedPairs = pairs => pairs.slice().sort((x, y) => (x[0] < y[0] ? -1 : 1));
  let parcel = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  parcel = await call(`/jobs/${parcel.id}/accept`, { token: courier.token, body: {} });
  parcel = await advance(courier.token, parcel);
  parcel = await advance(courier.token, parcel);
  assert.equal(parcel.status, 'in_transit');
  sent.length = 0;
  const report = { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent' };
  const resolve = (action, reason) => call(`/admin/orders/${parcel.id}/resolve`, { token: admin.token, body: { action, reason } });
  await call(`/orders/${parcel.id}/exception`, { token: courier.token, body: report });
  await settle();
  assert.deepEqual(heard(), [[fcm('c'), 'on_hold'], [fcm('a'), 'attention']]);
  sent.length = 0;
  await call(`/orders/${parcel.id}/exception`, { token: courier.token, body: report }); // a replayed report queues nothing
  await settle();
  assert.deepEqual(sent, []);
  await resolve('reattempt', 'Recipient called back');
  await settle();
  assert.deepEqual(heard(), [[fcm('h'), 'decided'], [fcm('c'), 'in_transit']]);
  sent.length = 0;
  await call(`/orders/${parcel.id}/exception`, { token: courier.token, body: { ...report, requestId: randomUUID(), reason: 'refused' } });
  sent.length = 0;
  await resolve('return', 'Recipient refused the parcel');
  await settle();
  assert.deepEqual(heard(), [[fcm('h'), 'decided'], [fcm('c'), 'returning']]);
  sent.length = 0;
  await resolve('confirm_return', 'Sender handed it back at the shop');
  await settle();
  assert.deepEqual(heard(), [[fcm('h'), 'decided'], [fcm('c'), 'return_complete']]);
  // Support, money, safety and plans (SPEC-notification-audit.md): each change someone waits on reaches that person.
  const newcomer = await call('/auth/register', { body: { phone: '0599150009', name: 'Yara', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const newcomerBrowser = ownBrowser();
  browsers.set(fcm('y'), newcomerBrowser);
  await call('/push/subscribe', { token: newcomer.token, body: { endpoint: fcm('y'), ...newcomerBrowser.keys, bindSession: true } });
  sent.length = 0;
  await call(`/admin/users/${newcomer.user.id}/approve`, { token: admin.token, body: {} });
  await settle();
  assert.deepEqual(heard(), [[fcm('y'), 'approved']]);
  sent.length = 0;
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: newcomer.user.id, amountCents: 500, intent: 'charge', reason: 'Fuel receipt not logged' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('y'), 'cash']]);
  sent.length = 0;
  const remittance = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: newcomer.user.id, amountCents: 200 } });
  await settle();
  assert.deepEqual(heard(), [[fcm('y'), 'cash']]);
  sent.length = 0;
  await call(`/driver/cash/${remittance.id}/confirm`, { token: newcomer.token, body: { decision: 'dispute' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('a'), 'attention']]); // the admin who recorded the remittance decides
  sent.length = 0;
  await call(`/orders/${parcel.id}/dispute`, { token: customer.token, body: { reason: 'The parcel arrived damaged' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('a'), 'attention']]);
  const dispute = (await call('/admin/disputes', { token: admin.token })).find(d => d.orderId === parcel.id);
  sent.length = 0;
  await call(`/admin/disputes/${dispute.id}/resolve`, { token: admin.token, body: { resolution: 'Refunded in full by the sender' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('c'), 'support']]);
  let safe = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  safe = await call(`/jobs/${safe.id}/accept`, { token: courier.token, body: {} });
  safe = await advance(courier.token, safe);
  safe = await advance(courier.token, safe);
  sent.length = 0;
  await call(`/orders/${safe.id}/sos`, { token: customer.token, body: { kind: 'threat', note: 'Someone is following' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('a'), 'safety']]);
  const incident = (await call('/admin/incidents', { token: admin.token })).find(i => i.orderId === safe.id);
  sent.length = 0;
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Checked with both parties' } });
  await settle();
  assert.deepEqual(sortedPairs(heard()), sortedPairs([[fcm('c'), 'support'], [fcm('h'), 'support']])); // the freeze lifts for the driver too
  let locked = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  locked = await call(`/jobs/${locked.id}/accept`, { token: courier.token, body: {} });
  locked = await advance(courier.token, locked);
  locked = await advance(courier.token, locked);
  sent.length = 0;
  for (let miss = 0; miss < 5; miss += 1)
    await call(`/orders/${locked.id}/advance`, { token: courier.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: '0000' }, expect: 400 });
  await settle();
  assert.deepEqual(heard(), [[fcm('a'), 'attention']]); // only the fifth wrong code reaches support
  sent.length = 0;
  await call(`/admin/orders/${locked.id}/proof-reset`, { token: admin.token, body: { reason: 'Driver read the code wrongly' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('h'), 'support']]);
  const waiting = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } }); // before the plan changes the price
  sent.length = 0;
  await call('/subscriptions', { token: customer.token, body: {} });
  await settle();
  assert.deepEqual(heard(), [[fcm('a'), 'attention']]);
  const request = db.prepare("SELECT id FROM subscriptions WHERE user_id = ? AND status = 'pending'").get(customer.user.id);
  sent.length = 0;
  await call(`/admin/subscriptions/${request.id}`, { token: admin.token, body: { action: 'activate' } });
  await settle();
  assert.deepEqual(heard(), [[fcm('c'), 'plan']]);
  sent.length = 0;
  await call(`/orders/${waiting.id}/cancel`, { token: admin.token, body: {} });
  await settle();
  assert.deepEqual(heard(), [[fcm('c'), 'cancelled']]); // support cancelled it for the sender

  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const kind of ['on_hold', 'returning', 'decided', 'approved', 'support', 'cash', 'attention', 'safety', 'plan'])
    assert.equal(sw.split(`${kind}:`).length - 1, 2, `${kind} needs Arabic and English words`);

  if (persistence.backend === 'sqlite') {
    const fresh = await call('/auth/login', { body: { phone: '0599150002', password: 'secret1' } });
    const hash = token => createHash('sha256').update(token).digest('hex');
    const owner = () => persistence.one('SELECT user_id, auth_session_hash FROM push_subscriptions WHERE endpoint = ?', fcm('c'));
    assert.equal((await owner()).auth_session_hash, hash(customer.token), 'shadow mode binds the browser to its registering session');
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(Date.now() - 31 * 86_400_000, hash(customer.token));
    const customerUpdate = async () => {
      sent.length = 0;
      await call(`/orders/${order.id}/messages`, { token: driver.token, body: { body: 'Delivery update' } });
      await settle();
    };
    await customerUpdate();
    assert.deepEqual(sent, [], 'another live session does not authorize alerts for an expired browser session');

    // An open legacy tab can renew its registration during deployment and still receives only a neutral alert.
    await call('/push/subscribe', { token: fresh.token, body: { endpoint: fcm('c'), ...senderBrowser.keys } });
    assert.equal((await owner()).auth_session_hash, null, 'legacy requests cannot create a session-specific binding');
    await customerUpdate();
    assert.deepEqual(sent.map(s => [s.url, senderBrowser.read(s.body)]),
      [[fcm('c'), { kind: 'account_update', order: 0, url: '/', lang: 'ar' }]]);
    await call('/push/subscribe', { token: fresh.token, body: { endpoint: fcm('c'), ...senderBrowser.keys, bindSession: true } });
    await customerUpdate();
    assert.deepEqual(heard(), [[fcm('c'), 'message']]);

    const list = persistence.all;
    let seen, release;
    const listed = new Promise(resolve => { seen = resolve; });
    const resume = new Promise(resolve => { release = resolve; });
    persistence.all = async function(sql, ...args) {
      const rows = await list.call(this, sql, ...args);
      if (sql.startsWith('SELECT * FROM push_subscriptions WHERE user_id IN') && rows.some(row => row.endpoint === fcm('c'))) {
        seen();
        await resume;
      }
      return rows;
    };
    const delivery = customerUpdate();
    try {
      await listed;
      await call('/push/subscribe', { token: courier.token, body: { endpoint: fcm('c'), ...senderBrowser.keys, bindSession: true } });
    } finally {
      persistence.all = list;
      release();
      await delivery;
    }
    assert.deepEqual(sent, [], 'a rebind after target enumeration invalidates the queued alert');
    await call('/push/unsubscribe', { token: fresh.token, body: { endpoint: fcm('c') } });
    assert.equal((await owner()).auth_session_hash, hash(courier.token), 'the former browser account cannot remove the replacement endpoint');
    await customerUpdate();
    assert.deepEqual(sent, []);
    customer.token = fresh.token;
  }

  // Logging out ends every session, so every browser of that account stops alerting.
  await call('/auth/logout', { token: customer.token, body: {} });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(customer.user.id).n, 0);

  await verifyWebPushWorkerPrivacyAndRouting(sw);
  console.log('push server: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
  globalThis.fetch = realFetch;
}

function createMemoryCaches() {
  const buckets = new Map();
  return {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async put(key, res) { store.set(String(key), res); },
        async match(key) { return store.get(String(key))?.clone(); },
        async delete(key) { return store.delete(String(key)); },
      };
    },
  };
}

function createSwHarness(swSource, openWindows = [], cachesDouble = {}) {
  const origin = 'https://wind.example';
  const listeners = {};
  const shown = [];
  const opened = [];
  const self = {
    location: new URL(`${origin}/sw.js`),
    addEventListener(type, fn) { listeners[type] = fn; },
    registration: { showNotification(title, options) { shown.push({ title, options }); return Promise.resolve(); } },
    clients: {
      matchAll: async () => openWindows,
      openWindow(url) { opened.push(url); return Promise.resolve(); },
    },
  };
  runInNewContext(swSource, { self, URL, Response, caches: cachesDouble, Request: class {}, fetch: async () => ({}) });
  const dispatch = async (type, event) => {
    const waits = [];
    listeners[type]({ ...event, waitUntil(p) { waits.push(p); } });
    await Promise.all(waits);
  };
  return { origin, shown, opened, dispatch };
}

async function verifyWebPushWorkerPrivacyAndRouting(swSource) {
  const { origin, shown, opened, dispatch } = createSwHarness(swSource);
  const sendPush = payload => dispatch('push', { data: { json: () => payload } });
  const clickPush = url => dispatch('notificationclick', { notification: { close() {}, data: { url } } });

  // NTF-03 & CON-09: lockscreen text stays free of PII/codes/prototype leaks while naming valid order codes.
  await sendPush({ kind: 'assigned', order: 42, url: '/order/42', lang: 'en' });
  await sendPush({ kind: 'merchant_order', order: 55, url: '/merchant/order/55', lang: 'ar' });
  await sendPush({ kind: 'job', order: 77, url: '/driver', lang: 'en' });
  await sendPush({ kind: 'profile_update', order: 88, url: '/profiles?notice=ABCDEFGHIJKLMNOPQRSTUVWX', lang: 'en' });
  await sendPush({ kind: 'return_complete', order: 91, url: '/order/91', lang: 'en' });
  await sendPush({ kind: 'toString', order: 'Omar 0599150002', url: 'https://evil.example/x', lang: 'en' });
  await sendPush({ kind: 'title', order: 99, url: undefined, lang: 'en' });
  await sendPush({ kind: 'assigned', order: '0599150002 Ramallah', url: '/order/42', lang: 'en' });

  assert.equal(shown[0].options.body, 'Captain accepted your order · W-00042');
  assert.equal(shown[1].options.body, 'طلب جديد لمحلك: افتحه واقبله · W-00055');
  assert.equal(shown[2].options.body, 'New job available', 'job alerts never show an order code');
  assert.equal(shown[3].options.body, 'Update. Open Wind to choose profile.', 'cross-profile notices never append order codes');
  assert.equal(shown[4].options.body, 'Return complete · W-00091');
  assert.equal(shown[5].options.body, 'Wind update.', 'prototype keys fall back to neutral copy with no injected order text');
  assert.equal(shown[5].options.data.url, `${origin}/`, 'external URLs in push payload fall back to app root');
  assert.equal(shown[6].options.body, 'Wind update.', 'words.title is not treated as a push kind');
  assert.equal(shown[6].options.data.url, `${origin}/`, 'undefined URLs never produce /undefined');
  assert.equal(shown[7].options.body, 'Captain accepted your order', 'non-integer order values are never rendered on the lock screen');
  for (const item of shown) {
    assert.doesNotMatch(`${item.title} ${item.options.body}`, /Omar|Rana|0599|Ramallah|native code/i);
  }

  // Click routing: registered routes open, /admin/shop/attention normalizes, invalid/external/API routes fall back to /.
  const noticeUrl = '/profiles?notice=ABCDEFGHIJKLMNOPQRSTUVWX';
  const expectedClicks = [
    ['/order/42', `${origin}/order/42`],
    [`${origin}/receipt/42`, `${origin}/receipt/42`],
    ['/merchant/order/55', `${origin}/merchant/order/55`],
    ['/driver/earnings', `${origin}/driver/earnings`],
    [noticeUrl, `${origin}${noticeUrl}`],
    ['/admin/shop/attention', `${origin}/admin/orders`],
    ['https://evil.example/order/42', `${origin}/`],
    ['//evil.example/order/42', `${origin}/`],
    ['/\\evil.example', `${origin}/`],
    ['javascript:alert(1)', `${origin}/`],
    ['/api/auth/logout', `${origin}/`],
    ['/unknown', `${origin}/`],
    ['/order/abc', `${origin}/`],
    ['/order/42?x=1', `${origin}/`],
    ['/order/42#frag', `${origin}/`],
    ['/profiles?notice=short', `${origin}/`],
    [undefined, `${origin}/`],
    [null, `${origin}/`],
  ];
  for (const [inputUrl, want] of expectedClicks) {
    opened.length = 0;
    await clickPush(inputUrl);
    assert.deepEqual(opened, [want], `notificationclick ${String(inputUrl)} -> ${want}`);
  }

  // Existing same-origin window is focused and navigated even when focus() resolves undefined.
  const navigated = [];
  const win = { url: `${origin}/`, focus: async () => undefined, navigate: async url => { navigated.push(url); } };
  const warm = createSwHarness(swSource, [win]);
  await warm.dispatch('notificationclick', { notification: { close() {}, data: { url: '/admin/shop/attention' } } });
  assert.deepEqual(navigated, [`${origin}/admin/orders`]);
  assert.deepEqual(warm.opened, []);

  // Cross-account click protection (#52): when a window belongs to another signed-in user, focus without navigating
  // to the former account's route; when matching (or SW restarted), postMessage for in-app account verification.
  const posted = [];
  const crossNav = [];
  let focused = 0;
  const boundWin = {
    id: 'win-1',
    url: `${origin}/`,
    focus: async () => { focused++; return undefined; },
    navigate: async url => { crossNav.push(url); },
    postMessage: msg => { posted.push(structuredClone(msg)); },
  };
  const bound = createSwHarness(swSource, [boundWin]);
  await bound.dispatch('message', { source: { id: 'win-1' }, data: { type: 'wind:session', userId: 202 } });
  await bound.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  assert.equal(focused, 1, 'cross-account click still focuses the app window');
  assert.deepEqual(crossNav, [], 'cross-account click never navigates the replacement user to the former account URL');
  assert.deepEqual(posted, [], 'cross-account click does not forward another account route');
  await bound.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 202, kind: 'assigned' } } });
  assert.deepEqual(posted, [{ type: 'wind:push-click', url: `${origin}/order/42`, recipient: 202, kind: 'assigned' }]);

  await verifyClosedBrowserClickRouting(swSource, origin);
}

async function verifyClosedBrowserClickRouting(swSource, origin) {
  // Closed-browser recipient-bound click persists across SW restart via Cache Storage until cold-start session confirms recipient.
  const sharedCachesA = createMemoryCaches();
  const coldA = createSwHarness(swSource, [], sharedCachesA);
  await coldA.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  assert.deepEqual(coldA.opened, [`${origin}/`], 'closed-browser bound click opens root instead of deep-linking directly');
  const restartedA = createSwHarness(swSource, [], sharedCachesA);
  const coldAPosted = [];
  const coldASource = { id: 'cold-a', postMessage: msg => coldAPosted.push(structuredClone(msg)) };
  await restartedA.dispatch('message', { source: coldASource, data: { type: 'wind:session', userId: null } });
  assert.deepEqual(coldAPosted, [], 'null cold-start session waits for auth before delivering pending click');
  await restartedA.dispatch('message', { source: coldASource, data: { type: 'wind:session', userId: 101 } });
  assert.deepEqual(coldAPosted, [{ type: 'wind:push-click', url: `${origin}/order/42`, recipient: 101, kind: 'assigned' }], 'matching cold-start account receives persisted pending click after SW restart');
  await restartedA.dispatch('message', { source: coldASource, data: { type: 'wind:session', userId: 101 } });
  assert.equal(coldAPosted.length, 1, 'persisted pending click is deleted after delivery and never replayed');

  const sharedCachesB = createMemoryCaches();
  const coldB = createSwHarness(swSource, [], sharedCachesB);
  await coldB.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  assert.deepEqual(coldB.opened, [`${origin}/`]);
  const restartedB = createSwHarness(swSource, [], sharedCachesB);
  const coldBPosted = [];
  const coldBSource = { id: 'cold-b', postMessage: msg => coldBPosted.push(structuredClone(msg)) };
  await restartedB.dispatch('message', { source: coldBSource, data: { type: 'wind:session', userId: 202 } });
  assert.deepEqual(coldBPosted, [], 'wrong cold-start account never receives former account click after SW restart');
  await restartedB.dispatch('message', { source: coldBSource, data: { type: 'wind:session', userId: 101 } });
  assert.deepEqual(coldBPosted, [], 'mismatch clears persisted pending click immediately so later sign-in cannot replay it');

  // Overlapping concurrent wind:session messages serialize through clickQueue so pendingClick is strictly single-use.
  const raceCaches1 = createMemoryCaches();
  const raceClick1 = createSwHarness(swSource, [], raceCaches1);
  await raceClick1.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  const raceSw1 = createSwHarness(swSource, [], raceCaches1);
  const racePosted1 = [];
  const raceSrc1 = { id: 'race-1', postMessage: msg => racePosted1.push(structuredClone(msg)) };
  await Promise.all([
    raceSw1.dispatch('message', { source: raceSrc1, data: { type: 'wind:session', userId: 101 } }),
    raceSw1.dispatch('message', { source: raceSrc1, data: { type: 'wind:session', userId: 101 } }),
  ]);
  assert.deepEqual(racePosted1, [{ type: 'wind:push-click', url: `${origin}/order/42`, recipient: 101, kind: 'assigned' }], 'concurrent matching wind:session messages deliver only once');

  const raceCaches2 = createMemoryCaches();
  const raceClick2 = createSwHarness(swSource, [], raceCaches2);
  await raceClick2.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  const raceSw2 = createSwHarness(swSource, [], raceCaches2);
  const racePosted2 = [];
  const raceSrc2 = { id: 'race-2', postMessage: msg => racePosted2.push(structuredClone(msg)) };
  await Promise.all([
    raceSw2.dispatch('message', { source: raceSrc2, data: { type: 'wind:session', userId: 202 } }),
    raceSw2.dispatch('message', { source: raceSrc2, data: { type: 'wind:session', userId: 101 } }),
  ]);
  assert.deepEqual(racePosted2, [], 'concurrent wrong+matching wind:session messages consume pendingClick on mismatch and deliver nothing');

  await verifyPendingClickEdgeCases(swSource, origin);
}

async function verifyPendingClickEdgeCases(swSource, origin) {
  // (a) Same client switching A -> B while A's async cache consumption is in flight posts zero messages to B.
  const switchCaches = createMemoryCaches();
  const switchClick = createSwHarness(swSource, [], switchCaches);
  await switchClick.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  const switchSw = createSwHarness(swSource, [], switchCaches);
  const switchPosted = [];
  const switchSrc = { id: 'switch-tab', postMessage: msg => switchPosted.push(structuredClone(msg)) };
  await Promise.all([
    switchSw.dispatch('message', { source: switchSrc, data: { type: 'wind:session', userId: 101 } }),
    switchSw.dispatch('message', { source: switchSrc, data: { type: 'wind:session', userId: 202 } }),
  ]);
  assert.deepEqual(switchPosted, [], 'same-client switch A -> B mid-consumption never posts A payload to B');

  // (b) A throwing cache.delete fails closed and prevents a subsequent session from double-delivering.
  const baseCaches = createMemoryCaches();
  const failingCaches = {
    async open(name) {
      const inner = await baseCaches.open(name);
      return {
        put: (k, v) => inner.put(k, v),
        match: k => inner.match(k),
        delete: async () => { throw new Error('quota_delete_failed'); },
      };
    },
  };
  const failClick = createSwHarness(swSource, [], failingCaches);
  await failClick.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/42', recipient: 101, kind: 'assigned' } } });
  const failSw = createSwHarness(swSource, [], failingCaches);
  const failPosted = [];
  const failSrc = { id: 'fail-del', postMessage: msg => failPosted.push(structuredClone(msg)) };
  await failSw.dispatch('message', { source: failSrc, data: { type: 'wind:session', userId: 101 } });
  await failSw.dispatch('message', { source: failSrc, data: { type: 'wind:session', userId: 101 } });
  assert.deepEqual(failPosted, [], 'throwing cache.delete fails closed and never allows duplicate delivery');
}
