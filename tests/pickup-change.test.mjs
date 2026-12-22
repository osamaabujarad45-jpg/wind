// G-U-03: run the same HTTP scenarios on SQLite and in an isolated PostgreSQL schema.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { orderLiveStateTag } from '../src/order-live-state.ts';
import { readOrder } from '../src/wire-contracts.ts';
import { pushChannelFor } from '../src/push-channels.ts';
import { PUSH_KINDS } from '../server/domain/native-push.ts';
import { apiCaller } from './support/api.mjs';

const directory = mkdtempSync(join(tmpdir(), 'wind-pickup-'));
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(directory, 'test.db'), WIND_ENABLED_SERVICES: 'parcel,ride', WIND_SQLITE_QUOTES: '1' });
delete process.env.WIND_DATABASE_URL;
if (process.argv.includes('--postgres')) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const target = await freshPostgres('pickup');
  await target.database.close();
  selectRuntime(target.schema);
}
const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const pin = latitude => ({ latitude, longitude: 35.205 });
const booked = pin(31.905), near = pin(31.9059);
try {
  const customer = await call('/auth/register', { body: { phone: '0599771201', name: 'Customer', password: 'secret1' } });
  const token = customer.token;
  const input = { service: 'parcel', pickupCity: 'ramallah', pickupPoint: booked, dropoffCity: 'nablus',
    option: 'small', shared: false, pickupNote: 'Gate', dropoffNote: 'Door', contact: customer.user.phone, detail: 'Box' };
  const quote = await call('/price', { token, body: input });
  const order = await call('/orders', { token, body: { ...input, quoteId: quote.quoteId, requestId: randomUUID() } });
  const path = `/orders/${order.id}/pickup`;
  const move = (point, expect = 200, note) => call(path, { token, body: { point, note }, expect });
  const fare = () => persistence.one(`SELECT o.price, o.discount, o.commission, o.commission_rate, o.recommended_price,
    o.quote_id, q.tariff_snapshot, q.tariff_version FROM orders o JOIN quotes q ON q.id = o.quote_id WHERE o.id = ?`, order.id);
  const initial = await fare();
  assert.ok(initial.tariff_snapshot);
  assert.equal(order.status, 'searching');
  assert.equal((await move(booked, 400)).error, 'pickup_unchanged');
  const moved = await move(near, 200, 'Side gate');
  assert.deepEqual(moved.pickupPoint, near);
  assert.deepEqual(moved.bookedPickupPoint, booked);
  assert.equal(moved.pickupNote, 'Side gate');
  assert.deepEqual(await fare(), initial);
  // Each leg is ~100 m. Moving another block would put the pickup ~200 m from booking.
  assert.equal((await move(pin(31.9068), 409)).error, 'pickup_too_far');
  assert.equal((await move(pin(31.9036), 409)).error, 'pickup_too_far');
  const again = await move(near, 200, 'Side gate');
  assert.deepEqual([again.pickupPoint, again.bookedPickupPoint, again.updatedAt], [near, booked, moved.updatedAt], 'a resend changes nothing');
  assert.equal((await move(null, 400)).error, 'invalid_location');
  assert.equal((await move(pin(32.22), 400)).error, 'outside_area');
  const other = await call('/auth/register', { body: { phone: '0599771202', name: 'Other', password: 'secret1' } });
  await call(path, { token: other.token, body: { point: booked }, expect: 404 });
  const current = await call(`/orders/${order.id}`, { token });
  assert.deepEqual(current.pickupPoint, near);
  assert.equal(current.pickupNote, 'Side gate');
  assert.deepEqual(await fare(), initial);

  await promote(other.user.phone);
  const admin = await call('/auth/login', { body: { phone: other.user.phone, password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599771203', name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  const assignedFare = await fare();
  assert.ok(assignedFare.commission > 0);
  assert.equal((await move(near, 400)).error, 'pickup_unchanged');
  const proposal = await move(booked);
  assert.deepEqual(proposal.pickupPoint, near);
  assert.deepEqual(proposal.pendingPickup.point, booked);
  assert.equal((await move(booked)).pendingPickup.id, proposal.pendingPickup.id, 'a resend keeps the request the captain already has');
  assert.equal(proposal.pendingPickup.note, 'Side gate');
  const captainView = () => call(`/orders/${order.id}`, { token: driver.token });
  assert.deepEqual((await captainView()).pendingPickup, proposal.pendingPickup);
  const replacement = await move(pin(31.904), 200, 'South gate');
  assert.notEqual(replacement.pendingPickup.id, proposal.pendingPickup.id);
  assert.notEqual(orderLiveStateTag(proposal), orderLiveStateTag(replacement), 'replacement wakes live clients without changing the fare or order');
  assert.throws(() => readOrder({ ...proposal, pendingPickup: { ...proposal.pendingPickup, point: null } }), /invalid_response/);
  assert.throws(() => readOrder({ ...proposal, bookedPickupPoint: pin(91) }), /invalid_response/);
  for (const kind of ['pickup_request', 'pickup_accepted', 'pickup_declined']) {
    assert.ok(PUSH_KINDS.includes(kind));
    assert.equal(pushChannelFor(kind), kind === 'pickup_request' ? 'jobs.v1' : 'status.v1');
  }
  assert.equal(Number((await persistence.one("SELECT COUNT(*) AS n FROM pickup_changes WHERE order_id = ? AND state = 'pending'", order.id)).n), 1);
  assert.deepEqual(await fare(), assignedFare);

  const decide = (p, decision, expect = 200) => call(`${path}/decision`, { token: driver.token, body: { id: p.id, decision }, expect });
  assert.equal((await decide(proposal.pendingPickup, 'accept', 409)).error, 'pickup_expired');
  const declined = await decide(replacement.pendingPickup, 'decline');
  assert.deepEqual(declined.pickupPoint, near);
  assert.equal(declined.pendingPickup, undefined);
  await decide(replacement.pendingPickup, 'decline');
  const acceptedProposal = (await move(pin(31.904), 200, 'South gate')).pendingPickup;
  const accepted = await decide(acceptedProposal, 'accept');
  assert.deepEqual(accepted.pickupPoint, pin(31.904));
  assert.equal(accepted.pickupNote, 'South gate');
  assert.equal(accepted.pendingPickup, undefined);
  await decide(acceptedProposal, 'accept');
  assert.deepEqual((await call(`/orders/${order.id}`, { token })).bookedPickupPoint, booked);
  assert.equal((await move(pin(31.9035), 409)).error, 'pickup_too_far');
  assert.deepEqual(await fare(), assignedFare);
  const actions = await persistence.all("SELECT action FROM security_events WHERE order_id = ? AND action IN ('PICKUP_ACCEPTED','PICKUP_DECLINED') ORDER BY id", order.id);
  assert.deepEqual(actions.map(row => row.action), ['PICKUP_DECLINED', 'PICKUP_ACCEPTED']);
  if (persistence.backend === 'postgres') {
    const notifications = await persistence.all(`SELECT payload FROM domain_events WHERE order_id = ? AND type = 'notification.requested' ORDER BY sequence`, order.id);
    assert.deepEqual(notifications.map(row => row.payload.kind).filter(kind => kind.startsWith('pickup_')),
      ['pickup_request', 'pickup_request', 'pickup_declined', 'pickup_request', 'pickup_accepted']);
  }

  const stale = (await move(near)).pendingPickup;
  await persistence.run("UPDATE orders SET dropoff_note = 'Other door' WHERE id = ?", order.id);
  assert.equal((await captainView()).pendingPickup, undefined);
  assert.equal((await decide(stale, 'accept', 409)).error, 'order_changed');
  const expired = (await move(near)).pendingPickup;
  await persistence.run('UPDATE pickup_changes SET expires_at = 1 WHERE id = ?', expired.id);
  assert.equal((await decide(expired, 'accept', 409)).error, 'pickup_expired');
  const waiting = (await move(near)).pendingPickup;
  await persistence.run(`INSERT INTO safety_incidents (order_id, reporter_id, reporter_role, kind, created_at)
    VALUES (?, ?, 'customer', 'other', ?)`, order.id, customer.user.id, Date.now());
  assert.equal((await move(near, 409)).error, 'safety_hold');
  assert.equal((await decide(waiting, 'accept', 409)).error, 'safety_hold');
  await persistence.run("UPDATE safety_incidents SET status = 'resolved', resolved_at = ?, resolved_by = ?, resolution = 'Resolved' WHERE order_id = ?",
    Date.now(), admin.user.id, order.id);
  for (const status of ['at_pickup', 'in_transit', 'completed', 'cancelled', 'returning', 'returned', 'on_hold']) {
    await persistence.run('UPDATE orders SET status = ?, completed_at = ? WHERE id = ?', status, ['completed', 'returned'].includes(status) ? Date.now() : null, order.id);
    assert.equal((await move(near, 409)).error, 'pickup_change_unavailable', status);
    assert.equal((await decide(waiting, 'accept', 409)).error, 'order_changed', status);
  }
  await persistence.run("UPDATE orders SET status = 'assigned', picked_up_at = ? WHERE id = ?", Date.now(), order.id);
  assert.equal((await move(near, 409)).error, 'pickup_change_unavailable');
  await persistence.run("UPDATE orders SET picked_up_at = NULL, service = 'shop', cash_payer = NULL, pickup_code = NULL, piece_count = NULL WHERE id = ?", order.id);
  assert.equal((await move(near, 409)).error, 'pickup_change_unavailable');
  if (persistence.backend === 'postgres') {
    // GPS arrival starts the grace clock while the order still reads assigned.
    await persistence.run("UPDATE orders SET service = 'ride' WHERE id = ?", order.id);
    const beforeArrival = (await move(near)).pendingPickup;
    await persistence.run(`INSERT INTO ride_lifecycle (order_id, driver_id, assignment_epoch, arrived_at, arrival_source, created_at, updated_at)
      SELECT id, driver_id, assignment_epoch, ?, 'gps', created_at, updated_at FROM orders WHERE id = ?`, Date.now(), order.id);
    assert.equal((await captainView()).pendingPickup, undefined);
    assert.equal((await move(near, 409)).error, 'pickup_change_unavailable');
    assert.equal((await decide(beforeArrival, 'accept', 409)).error, 'order_changed');
  }
  await persistence.run("UPDATE orders SET service = 'parcel', status = 'cancelled' WHERE id = ?", order.id);
  await call('/me/delete', { token, body: { password: 'secret1' } });
  const scrubbed = await persistence.one('SELECT booked_pickup_lat, booked_pickup_lng FROM orders WHERE id = ?', order.id);
  assert.equal(scrubbed.booked_pickup_lat, null);
  assert.equal(scrubbed.booked_pickup_lng, null);
  assert.equal(await persistence.one('SELECT id FROM pickup_changes WHERE order_id = ?', order.id), undefined);
  console.log(`pickup correction (${persistence.backend}): ok`);
} finally {
  await shutdown();
  rmSync(directory, { recursive: true, force: true });
}
