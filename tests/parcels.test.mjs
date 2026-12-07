// SPEC-parcel-standard.md: local and intercity parcels stay fixed-price and stack for couriers.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';
import { city } from '../src/model.ts';

const dir = mkdtempSync(join(tmpdir(), 'wind-parcels-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
process.env.SOUQ_PARTNER_KEY = 'test-partner-key-that-is-at-least-32-characters';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-push-suite@example.invalid'; // T37: web push requires a configured operator subject
delete process.env.OSRM_URL;
const { shutdown, server, db, promote, persistence } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = (url, init) => String(url).startsWith('https://fcm.googleapis.com/')
  ? (sent.push(String(url)), Promise.resolve(new Response(null, { status: 201 })))
  : realFetch(url, init);
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
const fcm = name => `https://fcm.googleapis.com/fcm/send/${name}`;
const browserKeys = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  return { p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') };
};

const call = apiCaller(() => base, realFetch);

try {
  const admin = await call('/auth/register', { body: { phone: '0599300001', name: 'Admin', password: 'secret1' } });
  await promote('0599300001');
  admin.token = (await call('/auth/login', { body: { phone: '0599300001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599300002', name: 'Huda', password: 'secret1' } });
  const driver = async (phone, name) => {
    const d = await call('/auth/register', { body: { phone, name, password: 'secret1', role: 'driver', vehicle: 'car' } });
    await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
    return d;
  };
  const courier = await driver('0599300003', 'Courier'), taxi = await driver('0599300004', 'Taxi');
  for (const [d, name] of [[courier, 'courier'], [taxi, 'taxi']]) await call('/push/subscribe', { token: d.token, body: { endpoint: fcm(name), ...browserKeys() } });

  // ---- the same flat tariff in customer and partner flows ----
  const parcel = { service: 'parcel', option: 'small', shared: false, pickupNote: 'Shop', dropoffNote: 'Home', contact: '0599300002', detail: 'Box' };
  const far = { ...parcel, pickupCity: 'hebron', dropoffCity: 'jenin' }, near = { ...parcel, pickupCity: 'ramallah', dropoffCity: 'bireh' };
  const local = { ...parcel, pickupCity: 'tulkarm', dropoffCity: 'tulkarm',
    pickupPoint: { latitude: 32.312, longitude: 35.029 }, dropoffPoint: { latitude: 32.315, longitude: 35.025 } };
  const quoteFar = await call('/price', { token: customer.token, body: far });
  assert.equal(quoteFar.price, 20);
  assert.equal(quoteFar.standard, true);
  assert.equal((await call('/price', { token: customer.token, body: { ...near, option: 'large' } })).price, 30);
  const partnerKey = process.env.SOUQ_PARTNER_KEY;
  assert.equal((await call('/partner/quotes', { partnerKey, body: { pickupCity: 'hebron', dropoffCity: 'jenin', option: 'small', shared: false } })).price, 20);
  for (const [option, expected] of [['small', 10], ['medium', 10], ['large', 20]]) {
    const price = await call('/price', { token: customer.token, body: { ...local, option } });
    assert.equal(price.price, expected);
    assert.equal(price.standard, true);
  }
  assert.equal((await call('/partner/quotes', { partnerKey, body: { ...local, option: 'large' } })).price, 20);
  for (const missing of [{ pickupPoint: null }, { dropoffPoint: null }, { pickupPoint: null, dropoffPoint: null }]) {
    const unconfirmed = { ...local, ...missing, option: 'large' };
    // B-PinNeeded (7 Dec 2026): customer same-town parcels require both door pins before quoting or booking.
    assert.equal((await call('/price', { token: customer.token, body: unconfirmed, expect: 400 })).error, 'parcel_pin_required');
    assert.equal((await call('/orders', { token: customer.token, body: { ...unconfirmed, quotedPrice: 30, requestId: randomUUID() }, expect: 400 })).error, 'parcel_pin_required');
    assert.equal((await call('/partner/quotes', { partnerKey, body: unconfirmed })).price, 30);
  }
  const book = (input, quotedPrice, pricing) => call('/orders', { token: customer.token, body: { ...input, pricing, quotedPrice, requestId: randomUUID() } });
  const intercityPins = { ...local, option: 'large', pickupPoint: city('tulkarm'), dropoffPoint: city('qalqilya') };
  assert.equal((await call('/price', { token: customer.token, body: intercityPins })).price, 30);
  assert.equal((await call('/partner/quotes', { partnerKey, body: intercityPins })).price, 30);
  for (const pricing of ['smart', undefined]) {
    const refused = await call('/orders', { token: customer.token, body: { ...intercityPins, pricing, quotedPrice: 10, requestId: randomUUID() }, expect: 409 });
    assert.equal(refused.error, 'price_changed');
  }
  for (const input of [intercityPins, { ...local, option: 'large', pickupPoint: null, dropoffPoint: null }]) {
    const refused = await call('/partner/orders', { partnerKey, body: { ...input, externalRef: randomUUID(), quotedPrice: 10 }, expect: 409 });
    assert.equal(refused.error, 'price_changed');
  }
  const orders = [
    await book({ ...far, cashPayer: 'recipient' }, 20, 'smart'),
    await book({ ...local, cashPayer: 'sender' }, 10, 'smart'),
    await book({ ...local, option: 'large' }, 20),
  ];
  assert.deepEqual(orders.map(order => order.price), [20, 10, 20]);
  assert.equal(orders[0].cashPayer, 'recipient');
  assert.equal(orders[1].cashPayer, 'sender');
  assert.equal('cashPayer' in orders[2], false, 'omitted cashPayer keeps WP01 wire shape');
  assert.equal((await call('/orders', { token: customer.token, body: { ...far, cashPayer: 'nobody', quotedPrice: 20, requestId: randomUUID() }, expect: 400 })).error, 'invalid_input');
  // In-app smart parcels accept captain offers in 80–125% (7 Dec 2026); legacy/fixed parcels stay Accept-only.
  assert.equal(orders[0].recommendedPrice, 20);
  assert.equal(orders[1].recommendedPrice, 10);
  assert.equal(orders[2].recommendedPrice, null);
  await call(`/jobs/${orders[0].id}/offer`, { token: courier.token, body: { price: 18 } }); // ₪18 in ₪16–25
  await call(`/jobs/${orders[0].id}/offer`, { token: courier.token, method: 'DELETE' }); // withdraw before accept
  await call(`/jobs/${orders[2].id}/offer`, { token: courier.token, body: { price: 25 }, expect: 409 }); // fixed price: Accept only

  // ---- a courier stacks parcels and keeps sharing one location ----
  await call(`/jobs/${orders[0].id}/accept`, { token: courier.token, body: {} });
  await call('/location', { token: courier.token, body: { latitude: 31.53, longitude: 35.1, accuracy: 20 } });
  await call(`/jobs/${orders[1].id}/accept`, { token: courier.token, body: {} });
  assert.ok((await call(`/orders/${orders[0].id}`, { token: customer.token })).driverLocation, 'the first parcel keeps the live location');
  await call(`/jobs/${orders[2].id}/accept`, { token: courier.token, body: {} });
  const carried = (await call('/orders', { token: courier.token })).filter(o => o.driverId === courier.user.id && o.status === 'assigned');
  assert.equal(carried.length, 3);

  // ---- a multi-parcel run gives no straight-to-you ETA (SPEC-courier-run-eta.md) ----
  for (const o of orders) assert.equal((await call(`/orders/${o.id}`, { token: customer.token })).sharedRun, true);
  const { token: shareToken } = await call(`/orders/${orders[0].id}/share`, { token: customer.token, body: {} });
  const runEta = await call(`/track/${shareToken}/eta`);
  assert.equal(runEta.minutes, null);
  assert.equal(runEta.sharedRun, true);
  assert.equal(runEta.approach, undefined); // no straight line to this stop
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id IN (?, ?)").run(orders[1].id, orders[2].id);
  assert.equal((await call(`/orders/${orders[0].id}`, { token: customer.token })).sharedRun, false); // last stop: normal ETA again
  const lastEta = await (await realFetch(`${base}/track/${shareToken}/eta`)).json();
  assert.equal(lastEta.sharedRun, undefined); // routed like a single job (no OSRM in this test, so no minutes either)
  assert.equal((await call(`/orders/${orders[1].id}`, { token: customer.token })).sharedRun, false); // finished orders never say it
  db.prepare("UPDATE orders SET status = 'assigned' WHERE id IN (?, ?)").run(orders[1].id, orders[2].id);

  // ---- rides are exclusive both ways ----
  const ride = { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false, pickupNote: 'Gate', dropoffNote: 'Square', contact: '0599300002' };
  const rideOrder = await call('/orders', { token: customer.token, body: { ...ride, requestId: randomUUID() } });
  await call(`/jobs/${rideOrder.id}/accept`, { token: courier.token, body: {}, expect: 409 }); // carrying parcels
  await call(`/jobs/${rideOrder.id}/accept`, { token: taxi.token, body: {} });
  assert.equal((await call(`/orders/${rideOrder.id}`, { token: customer.token })).sharedRun, false); // one job: unchanged
  db.prepare('DELETE FROM request_limits').run();
  sent.length = 0;
  const fourth = await book(near);
  await settle();
  assert.deepEqual(sent, [fcm('courier')]); // a new parcel reaches the courier, not the busy taxi
  await call(`/jobs/${fourth.id}/accept`, { token: taxi.token, body: {}, expect: 409 }); // carrying a passenger
  await call(`/jobs/${fourth.id}/accept`, { token: courier.token, body: {} });

  // ---- the load limit ----
  const { PARCEL_LOAD } = await import('../src/model.ts');
  const filler = `INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, driver_id, created_at, updated_at)
    VALUES (?, 'parcel', 0, 'ramallah', 'bireh', 'a', 'b', '0599300002', '0599300002', 'x', 'small', 0, 20, 'assigned', ?, 1, 1)`;
  // Commit bulk fixtures once: hundreds of synchronous fsyncs starve HTTP keep-alive timers on slow disks.
  await persistence.transaction(async () => {
    for (let i = 4; i < PARCEL_LOAD; i++) await persistence.run(filler, customer.user.id, courier.user.id);
  }, { commandId: 'parcels-load-fixture' });
  const over = await book(near);
  await call(`/jobs/${over.id}/accept`, { token: courier.token, body: {}, expect: 409 });

  // ---- open work stays listed under any amount of newer history ----
  db.prepare("UPDATE orders SET status = 'completed' WHERE driver_id = ? AND id <> ? AND status = 'assigned'").run(courier.user.id, orders[0].id);
  const done = `INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, driver_id, created_at, updated_at)
    VALUES (?, 'parcel', 0, 'ramallah', 'bireh', 'a', 'b', '0599300002', '0599300002', 'x', 'small', 0, 20, 'completed', ?, 1, 1)`;
  await persistence.transaction(async () => {
    for (let i = 0; i < 250; i++) await persistence.run(done, customer.user.id, courier.user.id);
  }, { commandId: 'parcels-history-fixture' });
  const listed = await call('/orders', { token: courier.token });
  assert.ok(listed.some(o => o.id === orders[0].id && o.status === 'assigned'));
  assert.equal(listed.filter(o => o.status === 'completed').length, 200);

  // ---- load more: each page continues exactly below the last, open work is never paged out ----
  const { isOpen, HISTORY_PAGE } = await import('../src/model.ts');
  const open = db.prepare("SELECT id FROM orders WHERE driver_id = ? AND status IN ('searching','assigned','at_pickup','in_transit','on_hold','returning') ORDER BY id DESC")
    .all(courier.user.id).map(r => r.id);
  const history = db.prepare("SELECT id FROM orders WHERE driver_id = ? AND status NOT IN ('searching','assigned','at_pickup','in_transit','on_hold','returning') ORDER BY id DESC")
    .all(courier.user.id).map(r => r.id);
  assert.ok(open.length > 0 && history.length > 2 * HISTORY_PAGE && history.length % HISTORY_PAGE > 0); // a full middle page and a short last one
  assert.deepEqual(listed.filter(o => isOpen(o)).map(o => o.id), open);
  let shown = listed.filter(o => !isOpen(o)).map(o => o.id), pages = 0, page;
  assert.deepEqual(shown, history.slice(0, HISTORY_PAGE));
  do {
    page = await call(`/orders?before=${Math.min(...shown)}`, { token: courier.token });
    assert.ok(page.every(o => !isOpen(o)), 'open work only comes on the first page');
    shown = [...shown, ...page.map(o => o.id)];
    pages++;
  } while (page.length === HISTORY_PAGE);
  assert.equal(pages, Math.ceil(history.length / HISTORY_PAGE) - 1);
  assert.deepEqual(shown, history, 'pages neither overlap nor skip an order');
  assert.deepEqual(await call(`/orders?before=${Math.min(...history)}`, { token: courier.token }), []);
  // The sender pages their own history the same way; a bad cursor is refused.
  const customerOlder = await call(`/orders?before=${history[HISTORY_PAGE]}`, { token: customer.token });
  assert.ok(customerOlder.length > 0 && customerOlder.every(o => o.id < history[HISTORY_PAGE] && !isOpen(o)));
  for (const bad of ['0', '-1', 'abc', '1.5', '99999999999999999']) await call(`/orders?before=${bad}`, { token: courier.token, expect: 400 });
  console.log('parcels: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
  globalThis.fetch = realFetch;
}
