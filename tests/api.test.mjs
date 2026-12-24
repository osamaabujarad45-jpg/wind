// End-to-end check of the API: roles, order lifecycle, tracking, profits, subscriptions.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { city, crowKm, defaultSettings, quote } from '../src/model.ts';

const dir = mkdtempSync(join(tmpdir(), 'wind-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.SUPPORT_CONTACT = 'Synthetic <support> & "contact"';
process.env.SOUQ_PARTNER_KEY = 'test-partner-key-that-is-at-least-32-characters';
const { server, db, promote, persistence } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(path, { token, partnerKey, body, expect = 200 } = {}) {
  if (path.endsWith('/advance') && body && !body.expectedStatus) {
    const order = await call(path.slice(0, -'/advance'.length), { token });
    body = { ...body, expectedStatus: order.status, requestId: randomUUID() };
  }
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(partnerKey && { 'X-Partner-Key': partnerKey }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  assert.equal(res.status, expect, `${path}: ${JSON.stringify(data)}`);
  return data;
}

try {
  // A contended write waits a quarter of a second, then fails retryably: a long wait would freeze every other request.
  assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 250);
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 2);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal((await call('/ready')).ok, true);
  // Registering can't make an admin; only the server-side promote command can.
  const admin = await call('/auth/register', { body: { phone: '0599000001', name: 'Admin', password: 'secret1', role: 'admin' } });
  assert.equal(admin.user.role, 'customer');
  const adminId = admin.user.id;
  db.prepare('INSERT INTO firebase_resets (user_id, requested_at) VALUES (?, ?)').run(adminId, Date.now());
  db.prepare('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)').run(adminId, 'https://example.test/admin', 'test', 'test', Date.now());
  await promote('0599000001');
  await call('/me', { token: admin.token, expect: 401 });
  for (const table of ['push_subscriptions', 'firebase_resets'])
    assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?`).get(adminId), undefined);
  admin.token = (await call('/auth/login', { body: { phone: '0599000001', password: 'secret1' } })).token;
  assert.equal((await call('/me', { token: admin.token })).user.role, 'admin');
  assert.deepEqual((await call('/me', { token: admin.token })).capabilities, { enabledServices: ['parcel'], pooling: false, emailVerification: false });
  await assert.rejects(() => promote('0599999999'));
  const customer = await call('/auth/register', { body: { phone: '+970 59 900 0002', name: 'Lina', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0569000003', name: 'Sami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const motorcycle = await call('/auth/register', { body: { phone: '0599000006', name: 'Mona', password: 'secret1', role: 'driver', vehicle: 'motorcycle' } });
  const bicycle = await call('/auth/register', { body: { phone: '0599000007', name: 'Basil', password: 'secret1', role: 'driver', vehicle: 'bicycle' } });
  assert.equal(customer.user.phone, '0599000002');
  assert.equal(driver.user.status, 'pending');
  assert.equal(motorcycle.user.vehicle, 'motorcycle');
  assert.equal(bicycle.user.vehicle, 'bicycle');
  await call('/auth/register', { body: { phone: '0599000008', name: 'Invalid', password: 'secret1', role: 'driver', vehicle: 'scooter' }, expect: 400 });
  await call('/auth/register', { body: { phone: '0599000002', name: 'Dup', password: 'secret1' }, expect: 409 });
  await call('/auth/login', { body: { phone: '٠٥٩٩٠٠٠٠٠٢', password: 'secret1' } }); // Arabic-Indic digits
  await call('/auth/login', { body: { phone: '0599000002', password: 'nope' }, expect: 401 });

  // Driver needs approval before seeing jobs
  await call('/jobs', { token: driver.token, expect: 403 });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  await call('/admin/stats', { token: customer.token, expect: 403 });

  // Customer books a shared parcel; price is computed server-side
  const orderInput = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Al-Manara', dropoffNote: 'Hospital', contact: '0599000002', detail: 'Box', price: 1 };
  const order = await call('/orders', { token: customer.token, body: { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) } });
  assert.equal(order.price, quote(defaultSettings, orderInput));
  assert.equal(order.status, 'searching');
  assert.match(order.handoverCode, /^\d{4}$/);
  await call('/orders', { token: customer.token, body: { ...orderInput, quotedPrice: order.price + 1 }, expect: 409 }); // stale quote
  await call('/orders', { token: customer.token, body: { ...orderInput, contact: '123' }, expect: 400 });
  await call('/orders', { token: driver.token, body: orderInput, expect: 403 });
  await call('/orders', { token: customer.token, body: { ...orderInput, shared: true }, expect: 409 });
  const requestId = '12345678-1234-1234-1234-123456789abc';
  const retryInput = { ...orderInput, requestId };
  const duplicate = await Promise.all([call('/orders', { token: customer.token, body: retryInput }), call('/orders', { token: customer.token, body: retryInput })]);
  assert.equal(duplicate[0].id, duplicate[1].id);
  assert.equal((await call('/orders', { token: customer.token, body: Object.fromEntries(Object.entries(retryInput).reverse()) })).id, duplicate[0].id);
  await call('/orders', { token: customer.token, body: { ...retryInput, detail: 'Other parcel' }, expect: 409 });
  await call(`/orders/${duplicate[0].id}/cancel`, { token: customer.token, body: {} });
  // T20: identity is optional; a client without requestId keeps per-call creation until a transition is agreed.
  const fresh = { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) };
  const historicalCities = ['gaza', 'deir_albalah', 'khan_younis', 'rafah'];
  for (const historicalCity of historicalCities) {
    for (const field of ['pickupCity', 'dropoffCity']) {
      const body = { ...fresh, [field]: historicalCity };
      assert.equal((await call('/price', { token: customer.token, body, expect: 400 })).error, 'invalid_city');
      assert.equal((await call('/orders', { token: customer.token, body, expect: 400 })).error, 'invalid_city');
    }
  }
  assert.equal((await call('/orders', { token: customer.token, body: { ...fresh, pickupPoint: city('gaza') }, expect: 400 })).error, 'outside_area');
  const oldInput = { ...fresh, dropoffCity: 'rafah', pricing: 'smart' };
  const oldHash = createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.keys(oldInput).sort().map(key => [key, oldInput[key]])))).digest('hex');
  const oldRequestId = randomUUID();
  db.prepare("UPDATE orders SET dropoff_city = 'rafah' WHERE id = ?").run(duplicate[0].id);
  db.prepare('INSERT INTO order_commands (user_id, request_id, payload_hash, order_id) VALUES (?, ?, ?, ?)')
    .run(customer.user.id, oldRequestId, oldHash, duplicate[0].id);
  const replay = await call('/orders', { token: customer.token, body: { ...oldInput, requestId: oldRequestId } });
  assert.equal(replay.id, duplicate[0].id);
  assert.equal(replay.dropoffCity, 'rafah');
  assert.equal((await call('/orders', { token: customer.token, body: { ...oldInput, requestId: randomUUID() }, expect: 400 })).error, 'invalid_city');
  const plain = await Promise.all([call('/orders', { token: customer.token, body: fresh }), call('/orders', { token: customer.token, body: fresh })]);
  assert.notEqual(plain[0].id, plain[1].id);
  for (const extra of plain) await call(`/orders/${extra.id}/cancel`, { token: customer.token, body: {} });
  const commitOutcomeFailure = async work => {
    const exec = persistence.exec;
    persistence.exec = async (...args) => {
      const result = await exec.apply(persistence, args);
      if (args[0] === 'COMMIT') throw new Error('synthetic post-commit outcome failure');
      return result;
    };
    try { return await work(); } finally { persistence.exec = exec; }
  };
  const commitRequestId = randomUUID();
  const uncertain = await commitOutcomeFailure(() => call('/orders', { token: customer.token, body: { ...fresh, requestId: commitRequestId }, expect: 500 }));
  assert.equal(uncertain.error, 'server_error');
  assert.match(uncertain.reference, /^[0-9a-f-]{36}$/);
  const committedReceipt = await call(`/orders/commands/${commitRequestId}`, { token: customer.token });
  await call(`/orders/${committedReceipt.orderId}/cancel`, { token: customer.token, body: {} });

  // Souqna's server can book once and safely retry; the partner key never grants access to ordinary orders.
  const partnerKey = process.env.SOUQ_PARTNER_KEY;
  await call('/partner/config', { expect: 401 });
  const partnerCities = (await call('/partner/config', { partnerKey })).cities;
  assert.equal(partnerCities.find(c => c.id === 'tulkarm').ar, 'طولكرم');
  assert.equal(partnerCities.length, 12);
  assert.ok(historicalCities.every(id => !partnerCities.some(c => c.id === id)));
  const delivery = { ...orderInput, externalRef: 'listing:buyer:request', pickupContact: '0599000001',
    quotedPrice: (await call('/partner/quotes', { partnerKey, body: orderInput })).price };
  const partnerOrder = await call('/partner/orders', { partnerKey, body: delivery });
  const historicalDelivery = { ...delivery, externalRef: 'historic:listing', pickupCity: 'gaza' };
  assert.equal((await call('/partner/quotes', { partnerKey, body: historicalDelivery, expect: 400 })).error, 'invalid_input');
  assert.equal((await call('/partner/orders', { partnerKey, body: historicalDelivery, expect: 400 })).error, 'invalid_city');
  const oldPartnerOrder = await call('/partner/orders', { partnerKey, body: { ...historicalDelivery, pickupCity: 'ramallah' } });
  db.prepare("UPDATE orders SET pickup_city = 'gaza' WHERE id = ?").run(oldPartnerOrder.id);
  db.prepare('UPDATE partner_orders SET payload_hash = ? WHERE external_ref = ?')
    .run(createHash('sha256').update(JSON.stringify(historicalDelivery)).digest('hex'), historicalDelivery.externalRef);
  assert.equal((await call('/partner/orders', { partnerKey, body: historicalDelivery })).pickupCity, 'gaza');
  await call(`/partner/orders/${oldPartnerOrder.id}/cancel`, { partnerKey, body: {} });
  db.prepare('UPDATE partner_orders SET payload_hash = ? WHERE external_ref = ?').run(createHash('sha256').update(JSON.stringify(delivery)).digest('hex'), delivery.externalRef);
  assert.equal((await call('/partner/orders', { partnerKey, body: delivery })).id, partnerOrder.id); // exact pre-upgrade replay migrates safely
  assert.equal(partnerOrder.pickupContact, '0599000001');
  assert.equal((await call('/partner/orders', { partnerKey, body: delivery })).id, partnerOrder.id);
  assert.equal((await call('/partner/orders', { partnerKey, body: Object.fromEntries(Object.entries(delivery).reverse()) })).id, partnerOrder.id);
  await call('/partner/orders', { partnerKey, body: { ...delivery, pickupNote: 'changed' }, expect: 409 });
  const partnerRace = { ...delivery, externalRef: 'listing:buyer:race' };
  const partnerCount = () => db.prepare("SELECT count(*) n FROM orders WHERE customer_id=(SELECT id FROM users WHERE phone='partner:souq')").get().n;
  const beforePartnerRace = partnerCount();
  const partnerRaced = await Promise.all(Array.from({ length: 4 }, () => call('/partner/orders', { partnerKey, body: partnerRace })));
  assert.equal(new Set(partnerRaced.map(o => o.id)).size, 1, 'concurrent partner retry maps to one order');
  assert.equal(partnerCount(), beforePartnerRace + 1, 'partner retries must not leave unreferenced orders');
  db.exec("CREATE TRIGGER fail_partner_reference BEFORE INSERT ON partner_orders WHEN NEW.external_ref='reference-failure' BEGIN SELECT RAISE(ABORT, 'synthetic reference failure'); END");
  try {
    const failure = await call('/partner/orders', { partnerKey, body: { ...delivery, externalRef: 'reference-failure' }, expect: 500 });
    assert.equal(failure.error, 'server_error');
    assert.match(failure.reference, /^[0-9a-f-]{36}$/, 'unexpected failures keep their support correlation reference');
    assert.equal(partnerCount(), beforePartnerRace + 1, 'reference failure must roll back the order');
  } finally { db.exec('DROP TRIGGER fail_partner_reference'); }
  const partnerCommitRef = 'commit-outcome-failure';
  const partnerUncertain = await commitOutcomeFailure(() => call('/partner/orders', { partnerKey, body: { ...delivery, externalRef: partnerCommitRef }, expect: 500 }));
  assert.equal(partnerUncertain.error, 'server_error');
  assert.match(partnerUncertain.reference, /^[0-9a-f-]{36}$/);
  const partnerCommitted = await call(`/partner/orders/by-reference?externalRef=${partnerCommitRef}`, { partnerKey });
  await call(`/partner/orders/${partnerCommitted.id}/cancel`, { partnerKey, body: {} });
  await call(`/partner/orders/${partnerRaced[0].id}/cancel`, { partnerKey, body: {} });
  await call(`/partner/orders/${order.id}`, { partnerKey, expect: 404 });
  assert.equal((await call(`/partner/orders/${partnerOrder.id}`, { partnerKey })).status, 'searching');
  assert.equal((await call(`/partner/orders/by-reference?externalRef=${encodeURIComponent(delivery.externalRef)}`, { partnerKey })).id, partnerOrder.id);
  await call('/partner/orders/by-reference?externalRef=not-owned', { partnerKey, expect: 404 });
  // Souq's buyer and seller follow the delivery on Wind's public live map (PII-free page).
  await call(`/partner/orders/${partnerOrder.id}/share`, { body: {}, expect: 401 });
  await call(`/partner/orders/${order.id}/share`, { partnerKey, body: {}, expect: 404 }); // not a partner order
  const link = await call(`/partner/orders/${partnerOrder.id}/share`, { partnerKey, body: {} });
  assert.match(link.path, /^\/track\/[a-f0-9]{64}$/);
  assert.equal((await call(link.path)).status, 'searching');
  await call(`/partner/orders/${partnerOrder.id}/cancel`, { partnerKey, body: {} });
  assert.equal((await call(`/partner/orders/${partnerOrder.id}/cancel`, { partnerKey, body: {} })).status, 'cancelled');
  // Souq pins are optional; given, the courier gets the real points like a Wind booking. A pin outside its city fails at quote time.
  const pinned = { ...orderInput, pickupPoint: { latitude: 31.905, longitude: 35.205 }, dropoffPoint: { latitude: 32.222, longitude: 35.255 } };
  await call('/partner/quotes', { partnerKey, body: { ...pinned, dropoffPoint: pinned.pickupPoint }, expect: 400 });
  // Same spot, in a city where neither pin is out of area: a destination pin confirmed unmoved.
  const samePlace = { ...orderInput, dropoffCity: orderInput.pickupCity, pickupPoint: pinned.pickupPoint, dropoffPoint: pinned.pickupPoint };
  assert.equal((await call('/price', { token: customer.token, body: samePlace, expect: 400 })).error, 'same_place');
  assert.equal((await call('/orders', { token: customer.token, body: samePlace, expect: 400 })).error, 'same_place');
  assert.equal((await call('/partner/quotes', { partnerKey, body: samePlace, expect: 400 })).error, 'same_place');
  await call('/partner/quotes', { partnerKey, body: { ...pinned, pickupPoint: { latitude: '31.9', longitude: 35.2 } }, expect: 400 });
  const pinnedOrder = await call('/partner/orders', { partnerKey, body: { ...pinned, externalRef: 'listing:buyer:pinned',
    quotedPrice: (await call('/partner/quotes', { partnerKey, body: pinned })).price } });
  const beforePickup = { latitude: 31.875, longitude: pinned.pickupPoint.longitude };
  // The origin is a validated fix, and an idle captain cannot upload one. Seed it on another parcel, then accept this one.
  const carrier = await call('/orders', { token: customer.token, body: { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) } });
  await call(`/jobs/${carrier.id}/accept`, { token: driver.token, body: {} });
  assert.equal((await call('/location', { token: driver.token, body: { ...beforePickup, accuracy: 5 } })).accepted, true);
  await call(`/jobs/${pinnedOrder.id}/accept`, { token: driver.token, body: { position: { ...beforePickup, at: Date.now(), accuracy: 5 } } });
  const pinnedJob = await call(`/orders/${pinnedOrder.id}`, { token: driver.token });
  assert.deepEqual([pinnedJob.pickupPoint, pinnedJob.dropoffPoint], [pinned.pickupPoint, pinned.dropoffPoint]);
  const realNow = Date.now;
  const partnerCancel = () => call(`/partner/orders/${pinnedOrder.id}/cancel`, { partnerKey, body: {} });
  try {
    Date.now = () => realNow() + 60_000;
    assert.equal((await call('/location', { token: driver.token, body: pinned.pickupPoint })).accepted, true);
    assert.equal((await partnerCancel()).status, 'cancelled');
    assert.equal((await partnerCancel()).status, 'cancelled');
  } finally { Date.now = realNow; }
  await call(`/orders/${carrier.id}/cancel`, { token: customer.token, body: {} });
  await call(`/admin/orders/${carrier.id}/pickup-pay-review`, { token: admin.token, body: { granted: false, km: 0, reason: 'No validated origin' } });
  const partnerKm = crowKm(beforePickup, pinned.pickupPoint);
  const partnerPay = Math.round(Math.round(partnerKm * 100) / 100 * defaultSettings.pickupPayPerKm * 100); // driven km rounded to 2 decimals
  const partnerReview = (await call(`/orders/${pinnedOrder.id}`, { token: admin.token })).pickupPayReview;
  assert.deepEqual([partnerReview.reason, partnerReview.originKm, partnerReview.currentKm, partnerReview.suggestedCents],
    ['partner_cancelled', partnerKm, 0, partnerPay]);
  const partnerActorId = db.prepare("SELECT id FROM users WHERE phone = 'partner:souq'").get().id;
  assert.equal(db.prepare("SELECT actor_id FROM security_events WHERE order_id = ? AND action = 'PICKUP_PAY_REVIEW'").get(pinnedOrder.id).actor_id, partnerActorId);
  const partnerEntries = () => db.prepare('SELECT amount_cents FROM cash_entries WHERE note = ?')
    .all(`DRV-18 pickup pay order ${pinnedOrder.id}`).map(r => r.amount_cents);
  assert.deepEqual(partnerEntries(), []);
  await call(`/admin/orders/${pinnedOrder.id}/pickup-pay-review`, {
    token: admin.token, body: { granted: true, km: partnerKm, reason: 'Confirmed partner pickup distance' },
  });
  assert.deepEqual(partnerEntries(), [-partnerPay]);
  // The partner account owns every Souq delivery: no admin route lists, edits, resets or deletes it.
  const souq = db.prepare("SELECT id FROM users WHERE phone = 'partner:souq'").get();
  assert.ok(!(await call('/admin/users?q=partner', { token: admin.token })).some(u => u.id === souq.id));
  await call(`/admin/users/${souq.id}`, { token: admin.token, body: { phone: '0599000777' }, expect: 404 });
  await call(`/admin/users/${souq.id}/approve`, { token: admin.token, body: {}, expect: 404 });
  await call(`/admin/users/${souq.id}/password`, { token: admin.token, body: {}, expect: 404 });
  assert.equal((await fetch(`${base}/admin/users/${souq.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${admin.token}` } })).status, 404);

  // Driver sees the job without private details, accepts, shares location
  const jobs = await call('/jobs', { token: driver.token });
  const job = jobs.find(j => j.id === order.id);
  assert.equal(job.contact, null);
  assert.equal(job.handoverCode, null);
  assert.equal(job.pickupPoint, null);
  assert.equal(job.pickupNote, '');
  assert.equal(job.dropoffNote, '');
  assert.equal(job.customerName, '');
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  assert.equal((await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} })).driverId, driver.user.id, 'a resend reads back the captain\'s own job');
  // A fix taken more than 15 s before this assignment never shows on this job; a fix inside
  // the grace window is covered positively in map.test and active-gps.mjs.
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 31.9, longitude: 35.2, age: 20_000 } })).accepted, false);
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).driverLocation, null);
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21 } })).accepted, true);
  await call('/location', { token: driver.token, body: { latitude: null, longitude: 35.21 }, expect: 400 });
  await call('/location', { token: driver.token, body: { latitude: 31.9, longitude: 35.2, age: -1 }, expect: 400 });
  // An older fix arriving late never moves the driver backward; a stale one is dropped, not refused.
  db.prepare('UPDATE orders SET assigned_at = ? WHERE id = ?').run(Date.now() - 90_000, order.id);
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 31.9, longitude: 35.2, age: 10_000 } })).accepted, false);
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 31.9, longitude: 35.2, age: 61_000 } })).accepted, false);
  const tracked = await call(`/orders/${order.id}`, { token: customer.token });
  assert.ok(tracked.driverLocation.ageSeconds <= 1);
  assert.equal(tracked.status, 'assigned');
  assert.equal(tracked.driverName, 'Sami');
  assert.equal(tracked.driverLocation.latitude, 31.95);
  db.prepare('UPDATE driver_locations SET updated_at = ? WHERE driver_id = ?').run(Date.now() - 121000, driver.user.id);
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).driverLocation, null);

  // A parcel courier carries more than one parcel at once (SPEC-parcel-standard.md)
  const privateOrder = await call('/orders', { token: customer.token, body: { ...orderInput, shared: false } });
  await call(`/jobs/${privateOrder.id}/accept`, { token: driver.token, body: {} });
  const secondDriver = await call('/auth/register', { body: { phone: '0599000005', name: 'Rami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/orders/${privateOrder.id}`, { token: secondDriver.token, expect: 404 });
  await call(`/orders/${privateOrder.id}/cancel`, { token: customer.token, body: {} });

  // Delivery needs the customer's handover code
  const arrival = { requestId: randomUUID(), expectedStatus: 'assigned', code: '' };
  assert.equal((await call(`/orders/${order.id}/advance`, { token: driver.token, body: arrival })).status, 'at_pickup');
  assert.equal((await call(`/orders/${order.id}/advance`, { token: driver.token, body: arrival })).status, 'at_pickup'); // lost acknowledgement retries once
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: { ...arrival, code: 'changed' }, expect: 409 });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: { ...arrival, requestId: randomUUID() }, expect: 409 }); // another stale command cannot skip pickup
  await call(`/orders/9999999/advance`, { token: driver.token, body: { ...arrival, requestId: randomUUID() }, expect: 404 });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: { expectedStatus: 'at_pickup' }, expect: 400 });
  await call(`/orders/${order.id}/cancel`, { token: driver.token, body: {}, expect: 409 }); // the courier releases instead; sender and support may cancel until pickup (tests/pickup.test.mjs)
  await call('/admin/settings', { token: admin.token, body: { commission: 0.3 } });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: {} });
  const failedProof = { requestId: randomUUID(), expectedStatus: 'in_transit', code: '0000' };
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: failedProof, expect: 400 });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: failedProof, expect: 400 });
  assert.equal(db.prepare('SELECT failures FROM proof_attempts WHERE order_id = ?').get(order.id).failures, 1);
  for (let attempt = 1; attempt < 5; attempt++) await call(`/orders/${order.id}/advance`, { token: driver.token, body: { code: '0000' }, expect: 400 });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: { code: order.handoverCode }, expect: 409 });
  assert.equal(db.prepare('SELECT failures FROM proof_attempts WHERE order_id = ?').get(order.id).failures, 5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'PROOF_FAILED'").get(order.id).n, 5);
  await call(`/admin/orders/${order.id}/proof-reset`, { token: driver.token, body: { reason: 'Recipient confirmed by support' }, expect: 403 });
  await call(`/admin/orders/${order.id}/proof-reset`, { token: admin.token, body: { reason: 'Recipient confirmed by support' } });
  const proofReset = db.prepare("SELECT * FROM security_events WHERE order_id = ? AND action = 'PROOF_RESET'").all(order.id);
  assert.equal(proofReset.length, 1, 'an admin proof reset leaves one audit row');
  assert.equal(proofReset[0].actor_id, admin.user.id);
  assert.deepEqual(JSON.parse(proofReset[0].detail), { reason: 'Recipient confirmed by support' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM proof_attempts WHERE order_id = ?').get(order.id).n, 0);
  // A courier's Arabic keypad sends the same digits in another script: the code still matches.
  const done = await call(`/orders/${order.id}/advance`, { token: driver.token, body: { code: order.handoverCode.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]) } });
  assert.equal((await call(`/orders/${order.id}/advance`, { token: driver.token, body: arrival })).status, 'completed'); // replay never regresses current state
  assert.equal(done.status, 'completed');
  assert.equal(done.commission, Math.round(order.price * defaultSettings.commission * 100) / 100);
  await call('/admin/settings', { token: admin.token, body: { commission: defaultSettings.commission } });
  await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21 }, expect: 409 });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {}, expect: 409 });
  await call(`/orders/${order.id}/rate`, { token: customer.token, body: { rating: 5 } });
  assert.equal((await call('/me', { token: driver.token })).user.rating, 5);

  const earnings = await call('/driver/earnings', { token: driver.token });
  assert.equal(earnings.all.jobs, 1);
  assert.equal(earnings.all.tripPayCents, partnerPay);
  assert.equal(earnings.all.net, Math.round((order.price - done.commission) * 100) / 100);
  assert.equal(earnings.all.earnedNet, (Math.round((order.price - done.commission) * 100) + partnerPay) / 100);

  // Subscriptions: request, admin activates, plan applies
  const pending = await call('/subscriptions', { token: driver.token, body: {} });
  assert.equal(pending.subscription.status, 'pending');
  // T22: a burst of concurrent requests yields exactly one pending record — the envelope serializes the
  // check with the insert on SQLite, and the unique pending index backs the same guarantee on PostgreSQL.
  const spare = await call('/auth/register', { body: { phone: '0599000422', name: 'Spare', password: 'secret1' } });
  const burst = await Promise.all(Array.from({ length: 4 }, () =>
    call('/subscriptions', { token: spare.token, body: {} }).then(() => 'created', e => e.message.includes('already_subscribed') ? 'already_subscribed' : e.message)));
  assert.deepEqual([...burst].sort(), ['already_subscribed', 'already_subscribed', 'already_subscribed', 'created'],
    `concurrent requests produce one pending subscription: ${burst.join()}`);
  const pendingSubs = (await call('/admin/subscriptions', { token: admin.token })).filter(s => s.status === 'pending');
  const target = pendingSubs.find(s => s.userPhone === '0599000422') ?? pendingSubs[0];
  // T22: one concurrent activate/reject race decides once; the loser is refused with its own words.
  const [activated, rejected] = await Promise.all([
    call(`/admin/subscriptions/${target.id}`, { token: admin.token, body: { action: 'activate' } }).then(() => 'activated', e => e.message.includes('subscription_decided') ? 'subscription_decided' : e.message),
    call(`/admin/subscriptions/${target.id}`, { token: admin.token, body: { action: 'reject' } }).then(() => 'rejected', e => e.message.includes('subscription_decided') ? 'subscription_decided' : e.message),
  ]);
  const decided = [activated, rejected].filter(result => result === 'activated' || result === 'rejected');
  const refused = [activated, rejected].filter(result => result !== 'activated' && result !== 'rejected');
  assert.equal(decided.length, 1, `exactly one decision lands: ${activated} / ${rejected}`);
  assert.ok(refused.every(result => result.includes('subscription_decided') || result.includes('not_found')),
    `the loser is refused: ${refused.join(' | ')}`);
  // A pending or active plan still gates a re-request; a rejected applicant may reapply (one live row either way).
  if (decided[0] === 'activated') await call('/subscriptions', { token: spare.token, body: {}, expect: 409 });
  const subs = await call('/admin/subscriptions', { token: admin.token });
  const driverPending = subs.find(s => s.status === 'pending' && s.userId === pending.subscription.userId) ?? subs.find(s => s.status === 'pending' && s.userPhone === pending.subscription.userPhone) ?? subs.find(s => s.status === 'pending');
  assert.ok(driverPending, 'the driver request is still pending');
  await call(`/admin/subscriptions/${driverPending.id}`, { token: admin.token, body: { action: 'activate' } });
  assert.equal((await call('/me', { token: driver.token })).plan, 'pro');

  const plusSub = await call('/subscriptions', { token: customer.token, body: {} });
  await call(`/admin/subscriptions/${plusSub.subscription.id}`, { token: admin.token, body: { action: 'activate' } });
  const plusOrder = await call('/orders', { token: customer.token, body: orderInput });
  assert.equal(plusOrder.price, quote(defaultSettings, { ...orderInput, plus: true }));
  assert.ok(plusOrder.price < order.price);

  // Profits
  const stats = await call('/admin/stats', { token: admin.token });
  // What Wind keeps: the commission less what it paid captains for cancelled pickups (DRV-18).
  const captainPay = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) n FROM cash_entries WHERE source IN ('trip_pay', 'pickup_pay')").get().n;
  assert.equal(captainPay, -334, 'the cancelled partner pickup is the only captain pay in this suite');
  assert.equal(stats.commission, Math.round(done.commission * 100 + captainPay) / 100);
  assert.equal(stats.subscriptions, defaultSettings.proPrice + defaultSettings.plusPrice + (decided[0] === 'activated' ? defaultSettings.plusPrice : 0), 'the spare race decision counts once');
  assert.equal(stats.profit, stats.commission + stats.subscriptions);
  assert.equal(stats.daily.length, 14);
  assert.equal(stats.daily.at(-1).subscriptions, stats.subscriptions);

  // Settings validation
  await call('/admin/settings', { token: admin.token, body: { commission: 1.5 }, expect: 400 });
  await call('/admin/settings', { token: admin.token, body: { hack: 1 }, expect: 400 });
  await call('/admin/settings', { token: admin.token, body: { commission: 0.4, hack: 1 }, expect: 400 });
  assert.equal((await call('/me', { token: admin.token })).settings.commission, defaultSettings.commission);
  assert.equal((await call('/admin/settings', { token: admin.token, body: { commission: 0.2 } })).commission, 0.2);

  // Independent services need explicit operational enablement.
  await call('/orders', { token: customer.token, body: { ...orderInput, service: 'freight', option: 'large', loadingHelp: true }, expect: 409 });
  await call('/orders', { token: customer.token, body: { ...orderInput, service: 'ride', option: '2', detail: '' }, expect: 409 });

  // Passwords: change, forgotten → support reset
  const supportAttestation = 'Called the registered number back; caller named last order';
  const oldSession = await call('/auth/login', { body: { phone: '0599000002', password: 'secret1' } });
  await call('/me/password', { token: customer.token, body: { current: 'wrong1', password: 'newpass1' }, expect: 401 });
  await call('/me/password', { token: customer.token, body: { current: 'secret1', password: 'newpass1' } });
  await call('/me', { token: oldSession.token, expect: 401 });
  await call('/me', { token: customer.token });
  await call('/auth/login', { body: { phone: '0599000002', password: 'newpass1' } });
  await call(`/admin/users/${customer.user.id}/password`, { token: customer.token, body: {}, expect: 403 });
  const passwordBeforeReset = db.prepare('SELECT password FROM users WHERE id=?').get(customer.user.id).password;
  db.exec(`CREATE TRIGGER fail_reset_revoke BEFORE DELETE ON sessions WHEN OLD.user_id=${customer.user.id}
    BEGIN SELECT RAISE(ABORT, 'synthetic session write failure'); END`);
  await call(`/admin/users/${customer.user.id}/password`, { token: admin.token, body: { attestation: supportAttestation }, expect: 500 });
  assert.ok(db.prepare('SELECT password FROM users WHERE id=?').get(customer.user.id).password === passwordBeforeReset, 'failed reset changed credential state');
  await call('/me', { token: customer.token }); // failed reset must preserve the complete previous credential state
  db.exec('DROP TRIGGER fail_reset_revoke');
  // No email path for this account: the admin writes down what they checked, or there is no reset.
  for (const attestation of [undefined, '', 'too short', 'x'.repeat(301), 42, 'Called them back on 0599123456', 'Called them back on ٠٥٩٩١٢٣٤٥٦', 'Called them on 0597/127547', 'Called them on 059,712,7547', 'Called them on ‪+970 597 127 547‬', 'Called them on 059‏7127547'])
    assert.equal((await call(`/admin/users/${customer.user.id}/password`, { token: admin.token, body: { attestation }, expect: 400 })).error, 'attestation_required');
  await call('/me', { token: customer.token }); // a refused reset changes nothing
  const { password: temp } = await call(`/admin/users/${customer.user.id}/password`, { token: admin.token, body: { attestation: ` ${supportAttestation} ` } });
  const resetAudit = db.prepare("SELECT * FROM security_events WHERE action = 'SUPPORT_PASSWORD_RESET' ORDER BY id DESC LIMIT 1").get();
  assert.equal(resetAudit?.order_id, null, 'account-level audit rows have no order');
  assert.equal(resetAudit?.actor_id, admin.user.id);
  assert.match(resetAudit?.detail ?? '', new RegExp(`"targetId":${customer.user.id}`));
  assert.deepEqual(JSON.parse(resetAudit.detail).verification, { method: 'attested', note: supportAttestation }, 'the audit says what was checked');
  assert.ok(!resetAudit.detail.includes(temp), 'the temporary password stays out of the audit');
  await call('/me', { token: customer.token, expect: 401 }); // reset signs out everywhere
  const relogged = await call('/auth/login', { body: { phone: '0599000002', password: temp } });

  // Blocking revokes access, once no open order would be stranded without its customer
  await call(`/admin/users/${customer.user.id}`, { token: admin.token, body: { status: 'blocked' }, expect: 409 });
  await call(`/orders/${plusOrder.id}/cancel`, { token: relogged.token, body: {} });
  let finishSlowBody;
  const slowMutation = new Promise((resolve, reject) => {
    const pending = httpRequest(base + '/me', { method: 'POST', headers: { Authorization: `Bearer ${relogged.token}`, 'Content-Type': 'application/json' } }, response => {
      let raw = ''; response.on('data', chunk => { raw += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(raw) }));
    });
    pending.on('error', reject); pending.write('{"name":');
    finishSlowBody = () => pending.end('"Revoked mutation"}');
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  await call(`/admin/users/${customer.user.id}`, { token: admin.token, body: { status: 'blocked' } });
  const editAudit = db.prepare("SELECT * FROM security_events WHERE action = 'USER_UPDATED' ORDER BY id DESC LIMIT 1").get();
  assert.equal(editAudit?.order_id, null, 'admin identity edits are account-level audit rows');
  assert.equal(editAudit?.actor_id, admin.user.id);
  assert.match(editAudit?.detail ?? '', /"status"/);
  finishSlowBody();
  assert.equal((await slowMutation).status, 401);
  assert.notEqual(db.prepare('SELECT name FROM users WHERE id = ?').get(customer.user.id).name, 'Revoked mutation');
  await call('/me', { token: relogged.token, expect: 401 });
  await call('/auth/login', { body: { phone: '0599000002', password: temp }, expect: 403 });
  await call(`/admin/users/${admin.user.id}`, { token: admin.token, body: { status: 'blocked' }, expect: 409 });

  // Account deletion: refused with a live order, then erases personal data
  const leaver = await call('/auth/register', { body: { phone: '0599000004', name: 'Maya', password: 'secret1' } });
  const open = await call('/orders', { token: leaver.token, body: orderInput });
  await call('/me/delete', { token: leaver.token, body: {}, expect: 401 });
  await call('/me/delete', { token: leaver.token, body: { password: 'wrong' }, expect: 401 });
  await call('/me/delete', { token: leaver.token, body: { password: 'secret1' }, expect: 409 });
  await call(`/orders/${open.id}/cancel`, { token: leaver.token, body: {} });
  await call('/me/delete', { token: leaver.token, body: { password: 'secret1' } });
  await call('/me', { token: leaver.token, expect: 401 });
  await call('/auth/login', { body: { phone: '0599000004', password: 'secret1' }, expect: 401 });
  const erased = await call(`/orders/${open.id}`, { token: admin.token });
  assert.equal(erased.contact, '');
  assert.equal(erased.customerName, '—');
  await call('/auth/register', { body: { phone: '0599000004', name: 'Maya again', password: 'secret1' } }); // number is free again
  await call('/me/delete', { token: admin.token, body: {}, expect: 409 });
  for (const [index, change] of ['password', 'session'].entries()) {
    const target = await call('/auth/register', { body: { phone: `059987000${index}`, name: 'Race fixture', password: 'secret1' } });
    const original = persistence.atomic;
    let intercepted = false;
    persistence.atomic = async function(actor, work) {
      if (actor.id === target.user.id && !intercepted) {
        intercepted = true;
        if (change === 'password') db.prepare('UPDATE users SET password=? WHERE id=?').run('changed', target.user.id);
        else db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.user.id);
      }
      return original.call(this, actor, work);
    };
    try {
      await call('/me/delete', { token: target.token, body: { password: 'secret1' }, expect: 401 });
      assert.equal(intercepted, true);
      assert.equal(db.prepare('SELECT status FROM users WHERE id=?').get(target.user.id).status, 'active', `${change} race prevents deletion`);
    } finally { persistence.atomic = original; }
  }

  const privacy = await fetch(base.replace('/api', '/privacy'));
  assert.equal(privacy.status, 200);
  const privacyHtml = await privacy.text();
  assert.match(privacyHtml, /Delete your account/);
  assert.match(privacyHtml, /<section id="ar" lang="ar"/, 'the app opens /privacy#ar for Arabic readers (privacyUrl)');
  assert.match(privacyHtml, /Synthetic &lt;support&gt; &amp; &quot;contact&quot;/);
  const deletion = await fetch(base.replace('/api', '/account-deletion'));
  assert.equal(deletion.status, 200);
  const deletionHtml = await deletion.text();
  assert.match(deletionHtml, /Delete your Wind account/);
  assert.match(deletionHtml, /حذف حسابك في ويند/);
  assert.match(deletionHtml, /Synthetic &lt;support&gt; &amp; &quot;contact&quot;/);
  assert.doesNotMatch(deletionHtml, /Synthetic <support>/);
  assert.equal((await fetch(base.replace('/api', '/account-deletion'), { method: 'POST', body: '{}' })).status, 404);

  // Failure budgets are persisted rather than reset by restarting the process.
  const blockedPhone = '0599999987';
  for (let attempt = 0; attempt < 5; attempt++) await call('/auth/login', { body: { phone: blockedPhone, password: 'bad' }, expect: 401 });
  await call('/auth/login', { body: { phone: blockedPhone, password: 'bad' }, expect: 429 });
  const reopened = new DatabaseSync(process.env.DB_PATH);
  const key = `login:${createHash('sha256').update(blockedPhone).digest('hex')}`;
  // Attempts are counted when they start (release review, 18 Nov), so the refused sixth is counted too; the window is fixed, not extended.
  // This address is held; the refused try does not fill the account's own ceiling, or a stranger could keep the owner out.
  assert.equal(reopened.prepare('SELECT count FROM request_limits WHERE key LIKE ?').get(`${key}:%`).count, 6);
  assert.equal(reopened.prepare('SELECT count FROM request_limits WHERE key = ?').get(key).count, 5);
  reopened.exec('BEGIN IMMEDIATE');
  db.exec('PRAGMA busy_timeout = 20');
  await call('/me', { token: admin.token, body: { name: 'Locked write' }, expect: 503 });
  await call('/ready', { expect: 503 });
  await call('/health'); // liveness is separate from write readiness
  reopened.exec('ROLLBACK'); reopened.close();
  assert.equal((await call('/ready')).ok, true);
  const snapshot = join(dir, 'snapshot.db').replaceAll("'", "''");
  db.exec(`VACUUM INTO '${snapshot}'`);
  const restored = new DatabaseSync(snapshot, { readOnly: true });
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(restored.prepare('SELECT COUNT(*) count FROM orders').get().count, db.prepare('SELECT COUNT(*) count FROM orders').get().count);
  assert.equal(restored.prepare('SELECT count FROM request_limits WHERE key = ?').get(key).count, 5);
  restored.close();

  console.log('API checks passed');
} finally {
  server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
