// G-U-03: a pickup-pin correction moves the pin up to 150 m from the BOOKED pin and never changes the fare.
// tests/pg-pickup-change.mjs runs this same file against PostgreSQL (WIND_PICKUP_TEST_POSTGRES=1).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-pickup-change-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-pickup-change@example.invalid';
delete process.env.WIND_PROFILE_SWITCHING;
const postgres = process.env.WIND_PICKUP_TEST_POSTGRES === '1';
if (postgres) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const { initializePostgres } = await import('../server/db/postgres-schema.ts');
  const fresh = await freshPostgres('pickup');
  // An existing database from before migration 60 receives the table (and the ledger row) on the next start.
  await fresh.database.run('DROP TABLE pickup_changes');
  await fresh.database.run('DELETE FROM schema_migrations WHERE version = 60');
  await initializePostgres(fresh.database, fresh.schema);
  assert.ok(await fresh.database.one("SELECT to_regclass('pickup_changes') AS t"), 'migration 60 recreates the table');
  assert.ok(await fresh.database.one('SELECT 1 FROM schema_migrations WHERE version = 60'), 'migration 60 is recorded');
  await fresh.database.close();
  selectRuntime(fresh.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
const { shutdown, server, persistence, promote } = await import('../server/main.ts');
const realFetch = globalThis.fetch;

const P0 = { latitude: 31.9038, longitude: 35.2034 }; // Ramallah centre
const at = km => ({ latitude: P0.latitude + km / 111.19, longitude: P0.longitude });

try {
  await new Promise(resolve => server.listen(0, resolve));
  const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, realFetch);
  const admin = await call('/auth/register', { body: { phone: '0599800101', name: 'Admin', password: 'secret1' } });
  await promote('0599800101');
  admin.token = (await call('/auth/login', { body: { phone: '0599800101', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599800102', name: 'Customer', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599800103', name: 'Stranger', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599800104', name: 'Driver', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const other = await call('/auth/register', { body: { phone: '0599800105', name: 'Other', password: 'secret1', role: 'driver', vehicle: 'car' } });
  for (const d of [driver, other]) await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });

  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Pickup', dropoffNote: 'Drop', contact: '0599800102', detail: 'Box', pickupPoint: P0 };
  const book = (extra = {}) => call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), ...extra } });
  const row = id => persistence.one('SELECT * FROM orders WHERE id = ?', id);
  const change = (id, action, token, body, expect) => call(`/orders/${id}/pickup${action ? `/${action}` : ''}`, { token, body, ...(expect && { expect }) });
  const money = r => [r.price, r.discount, r.commission, r.commission_rate, r.recommended_price, r.route_km];

  // No captain yet: the pin moves at once, and the fare stays exactly as booked.
  let order = await book();
  const booked = await row(order.id);
  let moved = await change(order.id, '', customer.token, { city: 'ramallah', point: at(0.10) });
  assert.deepEqual(moved.pickupPoint, at(0.10));
  assert.deepEqual(money(await row(order.id)), money(booked), 'moving the pin never reprices');
  // The 150 m is measured from the BOOKED pin: this point is 240 m from the first correction but 140 m from booking.
  moved = await change(order.id, '', customer.token, { city: 'ramallah', point: at(-0.14) });
  assert.deepEqual(moved.pickupPoint, at(-0.14));
  assert.equal((await change(order.id, '', customer.token, { city: 'ramallah', point: at(0.20) }, 409)).error, 'pickup_too_far');
  assert.equal((await change(order.id, '', customer.token, { city: 'bireh', point: at(0.05) }, 400)).error, 'invalid_city');
  assert.equal((await change(order.id, '', stranger.token, { city: 'ramallah', point: at(0.05) }, 404)).error, 'not_found');
  assert.equal((await change(order.id, '', driver.token, { city: 'ramallah', point: at(0.05) }, 403)).error, 'forbidden');

  // At pickup or later the pin is fixed.
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  await call(`/orders/${order.id}/advance`, { token: driver.token, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
  assert.equal((await change(order.id, '', customer.token, { city: 'ramallah', point: at(0.05) }, 409)).error, 'pickup_unavailable');

  // Assigned: a proposal the captain accepts; price, discount, commission and rate never move.
  await call('/admin/promos', { token: admin.token, body: { code: 'KEEP5', amount: 5, maxUses: 5, days: 7 } });
  order = await book({ promoCode: 'KEEP5', expectedDiscount: 5 });
  order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  const agreed = await row(order.id);
  assert.deepEqual([agreed.price, agreed.discount, agreed.commission, agreed.commission_rate], [20, 5, 3, 0.15]);
  const proposal = await change(order.id, '', customer.token, { city: 'ramallah', point: at(0.08) });
  assert.deepEqual(proposal.pickupChange.point, at(0.08), 'the pending proposal rides on the order');
  assert.equal((await row(order.id)).pickup_lat, P0.latitude, 'a proposal does not move the pin yet');
  assert.equal((await change(order.id, 'decision', other.token, { id: proposal.pickupChange.id, decision: 'accept' }, 404)).error, 'not_found');
  const accepted = await change(order.id, 'decision', driver.token, { id: proposal.pickupChange.id, decision: 'accept' });
  assert.deepEqual(accepted.pickupPoint, at(0.08));
  assert.deepEqual(money(await row(order.id)), money(agreed), 'accepting the pin keeps the agreed fare');
  assert.deepEqual((await change(order.id, 'decision', driver.token, { id: proposal.pickupChange.id, decision: 'accept' })).pickupPoint, at(0.08), 'a replayed decision is harmless');

  // Declined: the pin stays; a new proposal replaces the old one.
  let second = await book();
  second = await call(`/jobs/${second.id}/accept`, { token: other.token, body: {} });
  const declined = await change(second.id, '', customer.token, { city: 'ramallah', point: at(0.05) });
  await change(second.id, 'decision', other.token, { id: declined.pickupChange.id, decision: 'decline' });
  assert.equal((await row(second.id)).pickup_lat, P0.latitude, 'a decline leaves the pin');
  const withdrawn = await change(second.id, '', customer.token, { city: 'ramallah', point: at(0.04) });
  await change(second.id, 'withdraw', customer.token, { id: withdrawn.pickupChange.id });
  assert.equal((await persistence.one('SELECT state FROM pickup_changes WHERE id = ?', withdrawn.pickupChange.id)).state, 'withdrawn');
  assert.equal((await change(second.id, 'decision', other.token, { id: withdrawn.pickupChange.id, decision: 'accept' }, 409)).error, 'pickup_expired');
  const first = await change(second.id, '', customer.token, { city: 'ramallah', point: at(0.06) });
  const replacement = await change(second.id, '', customer.token, { city: 'ramallah', point: at(0.07) });
  assert.equal((await persistence.one('SELECT state FROM pickup_changes WHERE id = ?', first.pickupChange.id)).state, 'replaced');
  assert.equal((await persistence.one("SELECT COUNT(*) AS n FROM pickup_changes WHERE order_id = ? AND state = 'pending'", second.id)).n, 1,
    'one open proposal per order');
  await change(second.id, 'decision', other.token, { id: replacement.pickupChange.id, decision: 'accept' });

  // A stale proposal (the agreement changed after it was made) is refused at decision.
  const stale = await book();
  await call(`/jobs/${stale.id}/accept`, { token: driver.token, body: {} });
  const staleProposal = await change(stale.id, '', customer.token, { city: 'ramallah', point: at(0.09) });
  const stalePin = (await row(stale.id)).pickup_lat;
  await persistence.run('UPDATE orders SET price = price + 1, updated_at = ? WHERE id = ?', Date.now(), stale.id);
  assert.equal((await change(stale.id, 'decision', driver.token, { id: staleProposal.pickupChange.id, decision: 'accept' }, 409)).error, 'order_changed');
  assert.equal((await row(stale.id)).pickup_lat, stalePin, 'a stale accept never moves the pin');

  // A shop order, and a finished one, are outside the correction.
  const shopOrder = Number((await persistence.one(`INSERT INTO orders
    (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option, loading_help,
     price, status, created_at, updated_at, pickup_lat, pickup_lng)
    VALUES (?, 'shop', 0, 'ramallah', 'ramallah', 'Shop', 'Door', '0599800102', 'Shop', 'small', 0, 20, 'requested', ?, ?, ?, ?) RETURNING id`,
  customer.user.id, Date.now(), Date.now(), P0.latitude, P0.longitude)).id);
  assert.equal((await change(shopOrder, '', customer.token, { city: 'ramallah', point: at(0.05) }, 409)).error, 'pickup_unavailable');
  await persistence.run("UPDATE orders SET status = 'completed' WHERE id = ?", stale.id);
  assert.equal((await change(stale.id, '', customer.token, { city: 'ramallah', point: at(0.05) }, 409)).error, 'pickup_unavailable');
  console.log(`${postgres ? 'PostgreSQL' : 'SQLite'} pickup correction: radius, booked pin, states, consent and fare passed`);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
  globalThis.fetch = realFetch;
}
