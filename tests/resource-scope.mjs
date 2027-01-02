// WP12 resource scope (PG): declared scope, custody, reservation precedence,
// multi-pickup planned load, pickup-mismatch pauses and freight validation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fixture, polygon } from './eligibility-support.mjs';
import { openToDriver } from '../server/domain/eligibility.ts';
import { NON_LEGACY_TABLES } from '../server/migrate.ts';

const parcelScope = (f, over = {}) => ({ itemCount: 2, lengthMm: 100, widthMm: 100, heightMm: 100, massGrams: 2000,
  declaredValueMinor: 5000, pickupPromisedAfter: f.now - 1000, pickupPromisedBefore: f.until - 10000,
  dropoffPromisedBefore: f.until - 1000, ...over });
async function approachDeclared(f, order, vehicleId = f.vehicle.id, seconds = 30) {
  const scope = await f.db.one('SELECT revision FROM order_declared_scope WHERE order_id=?', order.id);
  const measured = scope ? null : await f.db.one('SELECT revision FROM order_requirements WHERE order_id=?', order.id);
  const revision = scope?.revision ?? measured?.revision;
  assert.ok(revision, 'a scope revision exists to attest against');
  const v = await f.db.one('SELECT revision FROM vehicles WHERE id=?', vehicleId);
  const run = await f.db.one('SELECT revision FROM vehicle_runs WHERE vehicle_id=?', vehicleId);
  const last = await f.db.one(`SELECT o.dropoff_lng,o.dropoff_lat FROM capacity_reservations r JOIN orders o ON o.id=r.order_id
    WHERE r.vehicle_id=? AND o.status IN('assigned','at_pickup','in_transit','on_hold','returning') ORDER BY r.planned_end DESC,r.order_id DESC LIMIT 1`, vehicleId);
  const current = await f.db.one('SELECT pickup_lng,pickup_lat FROM orders WHERE id=?', order.id);
  return f.post(`/orders/${order.id}`, { expectedRevision: revision, approach: { vehicleId, expectedVehicleRevision: v.revision,
    expectedRunRevision: run.revision, from: { longitude: last?.dropoff_lng ?? 35.18, latitude: last?.dropoff_lat ?? 31.89 },
    to: { longitude: current.pickup_lng, latitude: current.pickup_lat }, seconds,
    observedAt: Date.now() - 1000, validUntil: Date.now() + 3600000, method: 'operator_attested' } }); // 1 s: the API runs in another process and Windows clock corrections exceed 100 ms
}
const accept = (f, token, order, revision, expect = 200) =>
  f.call(`/jobs/${order.id}/accept`, { token, body: { capacityProtocol: 1, expectedRequirementsRevision: revision }, expect });
const advance = (f, token, id, expectedStatus, extra = {}, expect = 200) =>
  f.call(`/orders/${id}/advance`, { token, body: { requestId: randomUUID(), expectedStatus, ...extra }, expect });

// --- Migration 15, declared CRUD/validation, idempotent source, quote path ---
const f = await fixture('resscope');
try {
  assert.equal((await f.db.one('SELECT version FROM schema_migrations WHERE version=15'))?.version, 15, 'migration 15 is the WP12 migration');
  const tables = (await f.db.all("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('order_declared_scope','custody_records','order_scope_checks','private_objects','private_object_reads') ORDER BY table_name")).map(r => r.table_name);
  assert.deepEqual(tables, ['custody_records', 'order_declared_scope', 'order_scope_checks', 'private_object_reads', 'private_objects']);
  for (const table of tables) assert.ok(NON_LEGACY_TABLES.has(table), `${table} allowlisted for legacy import`);
  await f.setupCoverage(); await f.verify();
  const plain = await f.book();
  assert.equal(plain.declaredScope, undefined, 'orders without a declaration gain no scope object');
  const invalidBodies = [
    parcelScope(f, { massGrams: -5 }), parcelScope(f, { lengthMm: 0 }), parcelScope(f, { widthMm: 100001 }),
    parcelScope(f, { massGrams: 1000000001 }), parcelScope(f, { declaredValueMinor: -1 }),
    parcelScope(f, { volumeCm3: 999 }), parcelScope(f, { itemCount: 201 }), parcelScope(f, { crewCount: 2 }),
    parcelScope(f, { unknownField: 1 }), parcelScope(f, { dropoffPromisedBefore: f.now - 5000 }),
  ];
  for (const body of invalidBodies)
    assert.equal((await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token, body, expect: 400 })).error, 'invalid_input');
  assert.equal((await f.call(`/orders/${plain.id}/scope`, { token: f.d1.token, body: parcelScope(f), expect: 403 })).error, 'forbidden', 'a driver cannot declare scope');
  const declared = await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token, body: parcelScope(f) });
  assert.equal(declared.declaredScope.revision, 1);
  assert.equal(declared.declaredScope.volumeCm3, 2000, 'volume is the summed bounding volume');
  assert.equal(declared.declaredScope.itemCount, 2);
  const revised = await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token, body: parcelScope(f, { sourceRef: 'merchant:scope-1' }) });
  assert.equal(revised.declaredScope.revision, 2);
  const replay = await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token, body: parcelScope(f, { sourceRef: 'merchant:scope-1' }) });
  assert.equal(replay.declaredScope.revision, 2, 'same merchant reference + payload replays without a new revision');
  assert.equal((await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token, body: parcelScope(f, { sourceRef: 'merchant:scope-1', massGrams: 3000 }), expect: 409 })).error,
    'idempotency_conflict', 'same merchant reference with a different payload fails loudly');
  const customerView = await f.call(`/orders/${plain.id}`, { token: f.customer.token });
  assert.equal(customerView.declaredScope.massGrams, 2000, 'the order serializes its declared scope');
  assert.equal(customerView.declaredScope.dropoffPromisedBefore, f.until - 1000, 'the promised window is recorded as data');
  const scopeRead = await f.call(`/orders/${plain.id}/scope`, { token: f.customer.token });
  assert.deepEqual(scopeRead.custody, []);
  const foreign = await f.account();
  await f.call(`/orders/${plain.id}/scope`, { token: foreign.token, expect: 404 });
  // Quote carries the scope; a booking that changes it is refused.
  const priceBody = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    contact: '0598700999', detail: 'Synthetic sealed item', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff',
    pickupPoint: { longitude: 35.19, latitude: 31.9 }, dropoffPoint: { longitude: 35.26, latitude: 32.22 }, declaredScope: parcelScope(f) };
  const priced = await f.call('/price', { token: f.customer.token, body: priceBody });
  assert.ok(priced.quoteId); assert.equal(priced.declaredScope.massGrams, 2000);
  assert.equal((await f.call('/orders', { token: f.customer.token, body: { ...priceBody, quoteId: priced.quoteId, declaredScope: parcelScope(f, { massGrams: 3000 }) }, expect: 409 })).error,
    'itinerary_changed', 'a booking cannot silently change the quoted scope');
  const quotedOrder = await f.call('/orders', { token: f.customer.token, body: { ...priceBody, quoteId: priced.quoteId, requestId: randomUUID() } });
  assert.equal(quotedOrder.declaredScope.massGrams, 2000, 'the quoted scope commits with the order');
  const bookedScoped = await f.book({ declaredScope: parcelScope(f, { sourceRef: 'merchant:booking-1' }) });
  assert.equal(bookedScoped.declaredScope.sourceRef, 'merchant:booking-1');
  console.log('WP12 resource-scope: migration 15, validation, merchant replay, quote/booking scope passed');
} finally { await f.close(); }

// --- Multi-pickup planned load, measured-over-declared, custody append-only ---
const g = await fixture('resmulti');
try {
  await g.setupCoverage(); await g.verify();
  const first = await g.book({ declaredScope: parcelScope(g, { itemCount: 1, massGrams: 6000 }) });
  await approachDeclared(g, first);
  assert.equal((await accept(g, g.d1.token, first, 1)).status, 'assigned');
  const stops = await g.db.all('SELECT * FROM capacity_stops WHERE order_id=? ORDER BY position', first.id);
  assert.equal(stops.length, 2); assert.equal(Number(stops[0].grams_delta), 6000); assert.equal(Number(stops[1].grams_delta), -6000, 'reserved capacity deltas are recorded per stop');
  const second = await g.book({ declaredScope: parcelScope(g, { itemCount: 1, massGrams: 6000 }) });
  await approachDeclared(g, second);
  assert.equal((await accept(g, g.d1.token, second, 1, 409)).error, 'measured_capacity_exceeded',
    'the full planned load (accepted, not yet picked up) is already reserved');
  assert.equal(Number((await g.db.one("SELECT COALESCE(sum(grams),0) total FROM capacity_reservations WHERE order_id=?", first.id)).total), 6000);
  const both = await g.book({ declaredScope: parcelScope(g, { itemCount: 1, massGrams: 9500 }) });
  await g.assess(both, { items: [{ count: 1, gramsEach: 100, lengthMm: 100, widthMm: 100, heightMm: 100 }] });
  const bothAccepted = await accept(g, g.d1.token, both, 1);
  assert.equal(bothAccepted.status, 'assigned');
  assert.equal(Number((await g.db.one('SELECT grams FROM capacity_reservations WHERE order_id=?', both.id)).grams), 100,
    'measured scope wins over declared when both exist');
  assert.equal((await g.call(`/orders/${first.id}/custody`, { token: g.d1.token, body: { kind: 'collected' } })).custody.length, 1);
  assert.equal((await g.call(`/orders/${first.id}/custody`, { token: g.customer.token, body: { kind: 'handed' } })).custody.length, 2);
  const foreign = await g.account();
  await g.call(`/orders/${first.id}/custody`, { token: foreign.token, body: { kind: 'collected' }, expect: 404 });
  await assert.rejects(() => g.db.run("UPDATE custody_records SET kind='handed' WHERE order_id=?", first.id), 'custody rows are append-only');
  await assert.rejects(() => g.db.run('DELETE FROM custody_records WHERE order_id=?', first.id), 'custody rows cannot be deleted');
  await advance(g, g.d1.token, both.id, 'assigned');
  const precedenceCheck = await g.call(`/orders/${both.id}/pickup-check`, { token: g.d1.token, body: { actual: { itemCount: 1, massGrams: 5000, lengthMm: 100, widthMm: 100, heightMm: 100 } } });
  assert.equal(precedenceCheck.scopeSource, 'measured', 'pickup comparison also uses the measured scope first');
  assert.equal(precedenceCheck.outcome, 'mismatch', 'an actual load inside the declaration but beyond the measurement still pauses');
  // A paused measured job resolves only through a support exception: its accepted measurement is immutable, so a
  // declared revision and an inspection are both refused before any write.
  const measuredState = async () => ({
    scope: await g.db.one('SELECT revision,mass_grams FROM order_declared_scope WHERE order_id=?', both.id),
    requirements: await g.db.one('SELECT revision,grams FROM order_requirements WHERE order_id=?', both.id),
    reservation: await g.db.one('SELECT grams,requirements_revision,run_revision FROM capacity_reservations WHERE order_id=?', both.id),
    stops: await g.db.all('SELECT grams_delta FROM capacity_stops WHERE order_id=? ORDER BY position', both.id),
    run: await g.db.one('SELECT revision FROM vehicle_runs WHERE vehicle_id=?', g.vehicle.id),
    status: (await g.db.one('SELECT status,exception_reason FROM orders WHERE id=?', both.id)) });
  const measuredBefore = await measuredState();
  assert.deepEqual(measuredBefore.status, { status: 'on_hold', exception_reason: 'scope_mismatch' });
  assert.equal((await g.call(`/orders/${both.id}/scope`, { token: g.customer.token, body: parcelScope(g, { itemCount: 1, massGrams: 9500 }), expect: 409 })).error,
    'accepted_requirements_immutable', 'a paused measured job takes no declared revision');
  assert.equal((await g.call(`/orders/${both.id}/scope/resolve`, { token: g.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'accepted_requirements_immutable', 'inspection never overrides an accepted measurement');
  assert.deepEqual(await measuredState(), measuredBefore, 'refusals on a paused measured job write nothing');
  console.log('WP12 resource-scope: planned-load reservation, precedence, append-only custody passed');
} finally { await g.close(); }

// --- Pickup mismatch: pause, no driver fee, three resolution paths -----------
const h = await fixture('resmismatch');
const completeOrder = async (f2, order) => {
  const view = await f2.call(`/orders/${order.id}`, { token: f2.customer.token });
  await advance(f2, f2.d1.token, order.id, 'at_pickup');
  await advance(f2, f2.d1.token, order.id, 'in_transit', { code: view.handoverCode });
};
try {
  await h.setupCoverage(); await h.verify();
  const moneyOf = async id => { const o = await h.db.one('SELECT price,commission FROM orders WHERE id=?', id);
    return { price: o.price, commission: o.commission, cash: Number((await h.db.one('SELECT count(*) n FROM cash_entries')).n) }; };
  const first = await h.book({ declaredScope: parcelScope(h, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(h, first); await accept(h, h.d1.token, first, 1);
  await advance(h, h.d1.token, first.id, 'assigned');
  assert.equal((await h.call(`/orders/${first.id}/pickup-check`, { token: h.d1.token, body: { actual: { itemCount: 1, massGrams: 1000, lengthMm: 100, widthMm: 100, heightMm: 100 } } })).outcome, 'matched');
  const beforeMoney = await moneyOf(first.id);
  const paused = await h.call(`/orders/${first.id}/pickup-check`, { token: h.d1.token, body: { actual: { itemCount: 1, massGrams: 5000, lengthMm: 100, widthMm: 100, heightMm: 100 } } });
  assert.equal(paused.outcome, 'mismatch'); assert.equal(paused.status, 'on_hold');
  const held = await h.call(`/orders/${first.id}`, { token: h.customer.token });
  assert.equal(held.status, 'on_hold'); assert.equal(held.exceptionReason, 'scope_mismatch');
  assert.equal((await h.call(`/orders/${first.id}/scope`, { token: h.d1.token, body: parcelScope(h), expect: 403 })).error, 'forbidden');
  assert.equal((await h.call(`/jobs/${first.id}/offer`, { token: h.d1.token, body: { price: 999 }, expect: 409 })).error, 'already_taken', 'a paused job accepts no driver-priced offer');
  assert.deepEqual(await moneyOf(first.id), beforeMoney, 'a mismatch never mutates price, commission or cash');
  const approved = await h.call(`/orders/${first.id}/scope`, { token: h.customer.token, body: parcelScope(h, { itemCount: 1, massGrams: 5000 }) });
  assert.equal(approved.resumed, true, 'a customer-approved scope change resumes the job');
  const approvedReservation = await h.db.one('SELECT grams,requirements_revision FROM capacity_reservations WHERE order_id=?', first.id);
  assert.deepEqual([Number(approvedReservation.grams), Number(approvedReservation.requirements_revision)], [5000, approved.declaredScope.revision],
    'the approved revision re-issues the active reservation in the same transaction');
  assert.equal((await h.call(`/orders/${first.id}`, { token: h.customer.token })).status, 'at_pickup');
  assert.deepEqual(await moneyOf(first.id), beforeMoney, 'an approved scope change still never mutates money');
  // The re-issued certificate is for a parcel: the order (its captain's only active work) can never be relabelled afterwards.
  await assert.rejects(h.db.run("UPDATE orders SET service='freight' WHERE id=?", first.id),
    { code: '23514', message: /cannot change its service/ }, 'a certified order keeps the service its certificate was issued for');
  assert.equal((await h.db.one('SELECT service FROM orders WHERE id=?', first.id)).service, 'parcel');
  await completeOrder(h, first);
  const second = await h.book({ declaredScope: parcelScope(h, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(h, second); await accept(h, h.d1.token, second, 1); await advance(h, h.d1.token, second.id, 'assigned');
  await h.call(`/orders/${second.id}/pickup-check`, { token: h.d1.token, body: { actual: { itemCount: 1, massGrams: 5000, lengthMm: 100, widthMm: 100, heightMm: 100 } } });
  // The pause ends only by its resolution (back at pickup) or in a return. The general resolve refuses a reattempt, and a
  // direct write cannot resume the trip, settle the order or relabel the pause, not even by way of the return.
  assert.equal((await h.call(`/admin/orders/${second.id}/resolve`, { token: h.admin.token, body: { action: 'reattempt', reason: 'Synthetic reattempt' }, expect: 409 })).error,
    'cannot_resolve', 'a scope mismatch never resumes as a reattempt');
  for (const [set, to] of [["status='in_transit'", 'in_transit'], ["status='completed',completed_at=1", 'completed'], ["status='returned',completed_at=1", 'returned'],
    ["status='cancelled'", 'cancelled'], ["exception_reason='support'", 'on_hold'], ["status='at_pickup'", 'at_pickup']]) {
    await assert.rejects(h.db.run(`UPDATE orders SET ${set} WHERE id=?`, second.id), { code: '23514', message: new RegExp(`scope mismatch pause cannot move to ${to}`) },
      `a scope mismatch pause never moves to ${to} directly`);
  }
  await assert.rejects(h.db.run("UPDATE orders SET status='at_pickup',exception_reason=NULL WHERE id=?", second.id),
    { code: '23514', message: /resumes only after a scope resolution/ }, 'a scope mismatch pause never resumes at pickup without a durable SCOPE_RESOLVED record');
  await assert.rejects(h.db.run(`DO $$ BEGIN
    UPDATE orders SET status='at_pickup',exception_reason=NULL WHERE id=${second.id};
    INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(${h.admin.user.id},${second.id},'SCOPE_RESOLVED','{"action":"support_exception"}',1);
    UPDATE orders SET status='in_transit' WHERE id=${second.id};
  END $$`), { code: '23514', message: /resumes only at pickup/ }, 'a scope mismatch pause cannot chain through at_pickup to in_transit in one transaction');
  // Flushing deferred constraints mid-transaction (including with a savepoint-inserted SCOPE_RESOLVED) still refuses
  // moving out of at_pickup in the same transaction, and SCOPE_RESOLVED cannot be pre-seeded while still paused.
  await assert.rejects(h.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'SCOPE_RESOLVED','{}',1)",
    h.admin.user.id, second.id), { code: '23514', message: /requires an order resumed at pickup/ },
  'SCOPE_RESOLVED cannot be pre-seeded while the order is still paused');
  for (const withSavepoint of [false, true]) {
    const flushTx = await h.db.pool.connect();
    try {
      await flushTx.query('BEGIN');
      await flushTx.query("UPDATE orders SET status='at_pickup',exception_reason=NULL WHERE id=$1", [second.id]);
      if (withSavepoint) await flushTx.query('SAVEPOINT sp_resolve');
      await flushTx.query("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES($1,$2,'SCOPE_RESOLVED','{\"action\":\"support_exception\"}',1)",
        [h.admin.user.id, second.id]);
      if (withSavepoint) await flushTx.query('RELEASE SAVEPOINT sp_resolve');
      await flushTx.query('SET CONSTRAINTS ALL IMMEDIATE');
      await assert.rejects(flushTx.query("UPDATE orders SET status='in_transit' WHERE id=$1", [second.id]),
        { code: '23514', message: /resumes only at pickup/ },
        `SET CONSTRAINTS ALL IMMEDIATE${withSavepoint ? ' + SAVEPOINT' : ''} cannot unlock same-transaction transit`);
    } finally { await flushTx.query('ROLLBACK').catch(() => {}); flushTx.release(); }
  }
  const spRollbackTx = await h.db.pool.connect();
  try {
    await spRollbackTx.query('BEGIN');
    await spRollbackTx.query("UPDATE orders SET status='at_pickup',exception_reason=NULL WHERE id=$1", [second.id]);
    await spRollbackTx.query('SAVEPOINT sp_flush');
    await spRollbackTx.query("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES($1,$2,'SCOPE_RESOLVED','{\"action\":\"support_exception\"}',1)",
      [h.admin.user.id, second.id]);
    await spRollbackTx.query('SET CONSTRAINTS ALL IMMEDIATE');
    await spRollbackTx.query('ROLLBACK TO SAVEPOINT sp_flush');
    await assert.rejects(spRollbackTx.query('COMMIT'),
      { code: '23514', message: /resumes only after a scope resolution/ },
      'rolling back a savepoint that flushed SCOPE_RESOLVED still blocks resume at commit');
  } finally { await spRollbackTx.query('ROLLBACK').catch(() => {}); spRollbackTx.release(); }
  const pausedTx = await h.db.pool.connect();
  try {
    await pausedTx.query('BEGIN');
    await pausedTx.query("UPDATE orders SET status='returning',return_code='1234' WHERE id=$1", [second.id]);
    for (const to of ['in_transit', 'on_hold', 'at_pickup', 'cancelled']) {
      await pausedTx.query('SAVEPOINT s');
      await assert.rejects(pausedTx.query(`UPDATE orders SET status='${to}' WHERE id=$1`, [second.id]), { code: '23514' }, `the return a pause starts never reaches ${to}`);
      await pausedTx.query('ROLLBACK TO SAVEPOINT s');
    }
    await pausedTx.query("UPDATE orders SET status='returned',commission=0,completed_at=1 WHERE id=$1", [second.id]);
  } finally { await pausedTx.query('ROLLBACK').catch(() => {}); pausedTx.release(); }
  assert.deepEqual(await h.db.one('SELECT status,exception_reason FROM orders WHERE id=?', second.id), { status: 'on_hold', exception_reason: 'scope_mismatch' });
  assert.equal((await h.call(`/orders/${second.id}/scope/resolve`, { token: h.d1.token, body: { action: 'support', reason: 'Synthetic support exception' }, expect: 403 })).error, 'forbidden');
  assert.equal((await h.call(`/orders/${second.id}/scope/resolve`, { token: h.admin.token, body: { action: 'support', reason: 'Synthetic support exception' } })).resolution, 'support_exception');
  assert.equal((await h.call(`/orders/${second.id}`, { token: h.customer.token })).status, 'at_pickup');
  // After a legitimate resolution, direct SQL cannot enter a repeat scope_mismatch pause without a fresh PICKUP_SCOPE_MISMATCH
  // event (so the old SCOPE_RESOLVED cannot unlock a repeat pause), cannot forge a spurious SCOPE_RESOLVED at pickup without
  // an unresolved mismatch, and scope-pause audit rows stay append-only.
  await assert.rejects(h.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'SCOPE_RESOLVED','{}',1)",
    h.admin.user.id, second.id), { code: '23514', message: /requires an order resumed at pickup/ },
  'a spurious SCOPE_RESOLVED cannot be inserted at pickup without an unresolved mismatch');
  await assert.rejects(h.db.run("UPDATE orders SET status='on_hold',exception_reason='scope_mismatch' WHERE id=?", second.id),
    { code: '23514', message: /requires a pickup mismatch event/ },
    'a repeat scope_mismatch pause without a fresh PICKUP_SCOPE_MISMATCH event cannot commit');
  await assert.rejects(h.db.run("DELETE FROM security_events WHERE order_id=? AND action='PICKUP_SCOPE_MISMATCH'", second.id),
    { code: '23514', message: /append-only/ }, 'PICKUP_SCOPE_MISMATCH audit rows cannot be deleted');
  await assert.rejects(h.db.run("UPDATE security_events SET action='OTHER' WHERE order_id=? AND action='SCOPE_RESOLVED'", second.id),
    { code: '23514', message: /append-only/ }, 'SCOPE_RESOLVED audit rows cannot be updated');
  await completeOrder(h, second);
  const third = await h.book({ declaredScope: parcelScope(h, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(h, third); await accept(h, h.d1.token, third, 1); await advance(h, h.d1.token, third.id, 'assigned');
  await h.call(`/orders/${third.id}/pickup-check`, { token: h.d1.token, body: { actual: { itemCount: 1, massGrams: 9500, lengthMm: 100, widthMm: 100, heightMm: 100 } } });
  assert.equal((await h.call(`/orders/${third.id}/scope/resolve`, { token: h.admin.token, body: { action: 'inspect' } })).resolution, 'inspected_capacity',
    'support inspection against the assigned vehicle resumes the job');
  const inspectedScope = await h.db.one('SELECT revision,mass_grams FROM order_declared_scope WHERE order_id=?', third.id);
  assert.deepEqual([Number(inspectedScope.revision), Number(inspectedScope.mass_grams)], [2, 9500], 'inspection certifies the inspected load as the contract');
  const inspectedReservation = await h.db.one('SELECT grams,requirements_revision FROM capacity_reservations WHERE order_id=?', third.id);
  assert.deepEqual([Number(inspectedReservation.grams), Number(inspectedReservation.requirements_revision)], [9500, 2],
    'the active reservation carries the inspected 9.5 kg, not the declared 1 kg');
  assert.deepEqual((await h.db.all('SELECT grams_delta FROM capacity_stops WHERE order_id=? ORDER BY position', third.id)).map(stop => Number(stop.grams_delta)),
    [9500, -9500], 'the stop deltas move with the reservation');
  await completeOrder(h, third); // 9.5 kg of the 10 kg vehicle stays reserved until the inspected job finishes
  // An order turns active only with its whole certificate. While searching, a reservation and its stops stay mutable,
  // and the assignment guard reads only the reservation. So a direct writer releases an accepted job, stages a canonical
  // reservation at the live run, drops or bends the stops, and assigns the job again in one transaction. That never commits.
  const staged = await h.book({ declaredScope: parcelScope(h, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(h, staged, h.vehicle.id, 600); await accept(h, h.d1.token, staged, 1);
  const stopsOf = async id => (await h.db.all(`SELECT position,kind,not_before,not_after,service_seconds,grams_delta FROM capacity_stops
    WHERE order_id=? ORDER BY position`, id)).map(stop => Object.values(stop).map(String).join('|'));
  const acceptedStops = await stopsOf(staged.id);
  const restage = (tamper, after = '') => `DO $$ DECLARE r capacity_reservations%ROWTYPE; BEGIN
    UPDATE orders SET status='searching',driver_id=NULL WHERE id=${staged.id};
    SELECT * INTO r FROM capacity_reservations WHERE order_id=${staged.id};
    DELETE FROM capacity_reservations WHERE order_id=${staged.id};
    r.run_revision:=(SELECT revision FROM vehicle_runs WHERE vehicle_id=r.vehicle_id);
    INSERT INTO capacity_reservations SELECT (r).*;
    ${tamper}
    UPDATE orders SET status='assigned',driver_id=${h.d1.user.id} WHERE id=${staged.id};
    ${after}
  END $$`;
  // Cancelling (and clearing the captain) in the same transaction does not skip the check.
  const cancelled = `UPDATE orders SET status='cancelled',driver_id=NULL WHERE id=${staged.id};`;
  for (const [tamper, label, after] of [
    [`DELETE FROM capacity_stops WHERE order_id=${staged.id};`, 'without its stops'],
    [`DELETE FROM capacity_stops WHERE order_id=${staged.id} AND position=1;`, 'without its dropoff'],
    [`UPDATE capacity_stops SET service_seconds=600 WHERE order_id=${staged.id};`, 'with service time its declaration never had'],
    [`UPDATE capacity_stops SET not_before=not_before-86400000 WHERE order_id=${staged.id} AND position=1;`, 'with a dropoff opening before its pickup window'],
    [`DELETE FROM capacity_stops WHERE order_id=${staged.id};`, 'without its stops, even when cancelled right after', cancelled],
    [`DELETE FROM capacity_stops WHERE order_id=${staged.id} AND position=1;`, 'without its dropoff, even when cancelled right after', cancelled],
    [`UPDATE capacity_stops SET not_after=not_before-1 WHERE order_id=${staged.id} AND position=1;`, 'with a dropoff closing before it opens'],
  ]) await assert.rejects(h.db.run(restage(tamper, after)), { code: '23514', message: /certificate and its stops diverged/ }, `an order never turns active ${label}`);
  // Nor around the checks through a settled state. Here the staged reservation is canonical at the run the cancellation
  // moves to, so the assignment guard admits the revival; an order holding a certificate never leaves a settled state,
  // and never settles as completed or returned straight from searching.
  const throughCancel = (status, extra = '') => `DO $$ DECLARE r capacity_reservations%ROWTYPE; BEGIN
    UPDATE orders SET status='searching',driver_id=NULL WHERE id=${staged.id};
    SELECT * INTO r FROM capacity_reservations WHERE order_id=${staged.id};
    DELETE FROM capacity_reservations WHERE order_id=${staged.id};
    r.run_revision:=(SELECT revision FROM vehicle_runs WHERE vehicle_id=r.vehicle_id)+1;
    INSERT INTO capacity_reservations SELECT (r).*;
    DELETE FROM capacity_stops WHERE order_id=${staged.id};
    UPDATE orders SET status='cancelled' WHERE id=${staged.id};
    UPDATE orders SET status='${status}',driver_id=${h.d1.user.id}${extra} WHERE id=${staged.id};
  END $$`;
  for (const [status, extra] of [['in_transit'], ['on_hold', ",exception_reason='support'"]])
    await assert.rejects(h.db.run(throughCancel(status, extra)), { code: '23514', message: new RegExp(`cannot move from cancelled to ${status}`) },
      `a cancelled order holding a certificate never returns to ${status}`);
  for (const status of ['completed', 'returned'])
    await assert.rejects(h.db.run(`DO $$ BEGIN
      UPDATE orders SET status='searching',driver_id=NULL WHERE id=${staged.id};
      DELETE FROM capacity_stops WHERE order_id=${staged.id};
      UPDATE orders SET status='${status}',driver_id=${h.d1.user.id},completed_at=1 WHERE id=${staged.id};
    END $$`), { code: '23514', message: new RegExp(`cannot move from searching to ${status}`) }, `a searching order holding a certificate never settles as ${status}`);
  assert.equal((await h.db.one('SELECT status FROM orders WHERE id=?', staged.id)).status, 'assigned');
  assert.deepEqual(await stopsOf(staged.id), acceptedStops, 'and keeps the stops it was accepted with');
  await advance(h, h.d1.token, staged.id, 'assigned'); await completeOrder(h, staged);
  const fourth = await h.book({ declaredScope: parcelScope(h, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(h, fourth);
  await accept(h, h.d1.token, fourth, 1); await advance(h, h.d1.token, fourth.id, 'assigned');
  await h.call(`/orders/${fourth.id}/pickup-check`, { token: h.d1.token, body: { actual: { itemCount: 1, massGrams: 20000, lengthMm: 100, widthMm: 100, heightMm: 100 } } });
  assert.equal((await h.call(`/orders/${fourth.id}/scope/resolve`, { token: h.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'measured_capacity_exceeded', 'inspection cannot certify an overload');
  assert.equal((await h.call(`/orders/${fourth.id}/scope`, { token: h.customer.token, body: parcelScope(h, { itemCount: 1, massGrams: 20000 }), expect: 409 })).error,
    'measured_capacity_exceeded', 'customer scope re-declaration cannot bypass the vehicle-fit gate on an overload');
  assert.equal((await h.call(`/orders/${fourth.id}`, { token: h.customer.token })).status, 'on_hold',
    'an overloaded job remains on_hold after a refused customer scope change');
  const refusedScope = (await h.call(`/orders/${fourth.id}/scope`, { token: h.customer.token })).declaredScope;
  assert.deepEqual([refusedScope.massGrams, refusedScope.revision], [1000, 1], 'a refused scope change stores no revision');
  assert.equal(Number((await h.db.one('SELECT grams FROM capacity_reservations WHERE order_id=?', fourth.id)).grams), 1000, 'nor touches the reservation');
  // A re-issue certifies the order's own service. The paused job is its captain's only active work, so relabelling it as
  // freight passes the driver-commitment guard, but a certified order never changes service; and even an order relabelled
  // before these guards (the guard is switched off here to stand in for one) never has its parcel declaration re-issued as
  // its certificate (the next assignment on the vehicle would trip over it).
  const relabelAndReissue = `DO $$ BEGIN
    UPDATE orders SET service='freight', piece_count=NULL WHERE id=${fourth.id};
    UPDATE order_declared_scope SET mass_grams=1100,revision=revision+1 WHERE order_id=${fourth.id};
    PERFORM wp12_resync_declared_certificate(${fourth.id});
  END $$`;
  await assert.rejects(h.db.run(relabelAndReissue), { code: '23514', message: /cannot change its service/ }, 'a paused certified order keeps its service');
  await h.db.run('ALTER TABLE orders DISABLE TRIGGER wp12_order_rewind_guard');
  try {
    await assert.rejects(h.db.run(relabelAndReissue), { code: '23514', message: /declared certificate is not canonical/ }, 'a re-issue never certifies another service');
  } finally { await h.db.run('ALTER TABLE orders ENABLE TRIGGER wp12_order_rewind_guard'); }
  assert.equal((await h.db.one('SELECT service FROM orders WHERE id=?', fourth.id)).service, 'parcel');
  assert.equal(Number((await h.db.one('SELECT revision FROM order_declared_scope WHERE order_id=?', fourth.id)).revision), 1, 'and nothing moved');
  const unscoped = await h.book();
  await h.call(`/jobs/${unscoped.id}/accept`, { token: h.d2.token, body: {} });
  await advance(h, h.d2.token, unscoped.id, 'assigned');
  assert.equal((await h.call(`/orders/${unscoped.id}/pickup-check`, { token: h.d2.token, body: { actual: { itemCount: 1, massGrams: 1000, lengthMm: 100, widthMm: 100, heightMm: 100 } }, expect: 409 })).error,
    'measured_requirements_missing', 'legacy unknown size keeps the inspection gate and invents no dimensions');
  await assert.rejects(h.db.run(`INSERT INTO order_declared_scope(order_id,service,item_count,length_mm,width_mm,height_mm,mass_grams,volume_cm3,
      declared_value_minor,created_at,updated_at) VALUES(?,'parcel',1,100,100,100,1000,1000,0,0,0)`, unscoped.id),
  { code: '23514', message: /active declared scope is immutable/ }, 'an active order never gains a declared scope');
  assert.ok(!(await h.db.one('SELECT order_id FROM order_declared_scope WHERE order_id=?', unscoped.id)), 'no declared scope was stored');
  console.log('WP12 resource-scope: mismatch pause, no-fee invariant, approve/support/inspect resolutions passed');
} finally { await h.close(); }

// --- Freight: equipment/crew validation at accept, negotiated flow ----------
const q = await fixture('resfreight');
try {
  const common = { ...q.common, vehicleClasses: ['car', 'van'] };
  const from = await q.post('/areas', { ...common, key: 'synthetic_from', expectedVersion: 0, geometry: polygon(35.19, 31.89, 35.21, 31.91) });
  const to = await q.post('/areas', { ...common, key: 'synthetic_to', expectedVersion: 0, geometry: polygon(35.25, 32.21, 35.27, 32.23) });
  await q.post('/routes', { ...common, key: 'synthetic_forward', expectedVersion: 0, fromAreaId: from.id, toAreaId: to.id, corridor: polygon(35.18, 31.88, 35.28, 32.24) });
  await q.activatePolicy();
  const freightDriver = async () => {
    const driver = await q.account('driver', 'van');
    const vehicle = await q.post('/vehicles', { ...q.vehicleBody, plate: `SYN-FR-${driver.user.id}`, class: 'van' });
    await q.verify(driver, vehicle.id);
    return { driver, vehicle };
  };
  const freightScope = (over = {}) => ({ equipment: ['straps'], crewCount: 2, loadingAfter: q.now - 1000, loadingBefore: q.until - 10000,
    accessConstraints: [], itemCount: 1, lengthMm: 100, widthMm: 100, heightMm: 100, massGrams: 500,
    declaredValueMinor: 1000, dropoffPromisedBefore: q.until - 1000, ...over });
  const bad = await freightDriver();
  const badOrder = await q.book({ service: 'freight', option: 'small', declaredScope: freightScope({ equipment: ['refrigeration'], accessConstraints: ['refrigeration'] }) });
  await approachDeclared(q, badOrder, bad.vehicle.id);
  assert.equal((await accept(q, bad.driver.token, badOrder, 1, 409)).error, 'equipment_unavailable', 'freight equipment mismatch is rejected at accept');
  const crew = await freightDriver();
  const crewOrder = await q.book({ service: 'freight', option: 'small', declaredScope: freightScope({ crewCount: 10 }) });
  await approachDeclared(q, crewOrder, crew.vehicle.id);
  assert.equal((await accept(q, crew.driver.token, crewOrder, 1, 409)).error, 'seats_unavailable', 'freight crew beyond the cab is rejected at accept');
  await assert.rejects(() => q.assess(crewOrder, { seats: 0 }), /invalid_input/, 'measurement cannot erase declared crew seats');
  await q.assess(crewOrder, { seats: 10 });
  await q.approach(crewOrder, { vehicleId: crew.vehicle.id });
  assert.equal((await accept(q, crew.driver.token, crewOrder, 1, 409)).error, 'seats_unavailable', 'measured freight still enforces crew capacity');
  await q.db.run('UPDATE order_requirements SET seats=0 WHERE order_id=?', crewOrder.id);
  assert.equal((await accept(q, crew.driver.token, crewOrder, 1, 409)).error, 'seats_unavailable', 'older zero-seat cargo measurements cannot bypass declared crew capacity');
  const good = await freightDriver();
  const negotiated = await q.book({ service: 'freight', option: 'small', pricing: 'smart', declaredScope: freightScope() });
  assert.ok(negotiated.recommendedPrice, 'freight keeps its negotiated recommended price');
  await approachDeclared(q, negotiated, good.vehicle.id);
  await q.call(`/jobs/${negotiated.id}/offer`, { token: good.driver.token, body: { price: negotiated.recommendedPrice, capacityProtocol: 1, expectedRequirementsRevision: 1 } });
  const accepted = await q.call(`/orders/${negotiated.id}/offers/${good.driver.user.id}/accept`, { token: q.customer.token, body: { capacityProtocol: 1, expectedRequirementsRevision: 1 } });
  assert.equal(accepted.status, 'assigned');
  assert.equal(accepted.declaredScope.loadingAfter, q.now - 1000);
  assert.equal(accepted.declaredScope.loadingBefore, q.until - 10000);
  assert.equal(accepted.declaredScope.dropoffPromisedBefore, q.until - 1000, 'freight promised windows are recorded and serialized');
  assert.ok(await q.db.one('SELECT order_id FROM capacity_reservations WHERE order_id=?', negotiated.id), 'the negotiated acceptance reserves the declared load');
  console.log('WP12 resource-scope: freight equipment/crew mismatch and negotiated acceptance passed');
  const inspectedDriver = await freightDriver();
  const inspected = await q.book({ service: 'freight', option: 'small', pricing: 'smart', declaredScope: freightScope({ crewCount: 1 }) });
  await q.db.run('DELETE FROM schema_migrations WHERE version=28');
  await assert.rejects(() => q.assess(inspected, { seats: 1 }), /measured_protocol_unavailable/, 'older schemas fail closed before measured freight crew activation');
  await q.db.run('INSERT INTO schema_migrations(version,applied_at) VALUES(28,?)', Date.now());
  await q.assess(inspected, { seats: 1 });
  await q.approach(inspected, { vehicleId: inspectedDriver.vehicle.id });
  await q.call(`/jobs/${inspected.id}/offer`, { token: inspectedDriver.driver.token, body: { price: inspected.recommendedPrice, capacityProtocol: 1, expectedRequirementsRevision: 1 } });
  assert.equal((await q.call(`/orders/${inspected.id}/offers/${inspectedDriver.driver.user.id}/accept`, { token: q.customer.token, body: { capacityProtocol: 1, expectedRequirementsRevision: 1 } })).status, 'assigned');
  assert.equal(Number((await q.db.one('SELECT seats FROM capacity_reservations WHERE order_id=?', inspected.id)).seats), 1, 'SQL assignment guard and domain reserve inspected freight crew seats');
  // A paused freight revision passes the same crew-seat and fitted-equipment gate as acceptance.
  const pausedFreight = await freightDriver();
  const cargo = await q.book({ service: 'freight', option: 'small', pricing: 'smart', declaredScope: freightScope() });
  await approachDeclared(q, cargo, pausedFreight.vehicle.id, 600);
  await q.call(`/jobs/${cargo.id}/offer`, { token: pausedFreight.driver.token, body: { price: cargo.recommendedPrice, capacityProtocol: 1, expectedRequirementsRevision: 1 } });
  assert.equal((await q.call(`/orders/${cargo.id}/offers/${pausedFreight.driver.user.id}/accept`, { token: q.customer.token, body: { capacityProtocol: 1, expectedRequirementsRevision: 1 } })).status, 'assigned');
  await advance(q, pausedFreight.driver.token, cargo.id, 'assigned');
  assert.equal((await q.call(`/orders/${cargo.id}/pickup-check`, { token: pausedFreight.driver.token,
    body: { actual: { itemCount: 1, massGrams: 600, lengthMm: 100, widthMm: 100, heightMm: 100 } } })).status, 'on_hold');
  for (const [over, error, why] of [[{ crewCount: 10 }, 'seats_unavailable', 'crew beyond the cab'],
    [{ equipment: ['refrigeration'] }, 'equipment_unavailable', 'equipment the vehicle lacks'],
    [{ accessConstraints: ['tail_lift'] }, 'equipment_unavailable', 'an access constraint the vehicle cannot meet'],
    [{ pickupPromisedAfter: q.now - 500 }, 'stop_window_infeasible', 'a promised pickup start over the loading window'],
    [{ dropoffPromisedBefore: null }, 'stop_window_infeasible', 'a cleared dropoff deadline, which falls back to the loading deadline']])
    assert.equal((await q.call(`/orders/${cargo.id}/scope`, { token: q.customer.token, body: freightScope({ massGrams: 600, ...over }), expect: 409 })).error,
      error, `a paused freight revision cannot add ${why}`);
  const keptFreight = await q.db.one('SELECT revision,crew_count,equipment,access_constraints FROM order_declared_scope WHERE order_id=?', cargo.id);
  assert.deepEqual([Number(keptFreight.revision), Number(keptFreight.crew_count), keptFreight.equipment, keptFreight.access_constraints], [1, 2, ['straps'], []],
    'refused freight revisions store nothing');
  // Promised pickup terms that restate the loading window shadow it: the loading window may then move, because the
  // effective stop bounds stay exactly the accepted ones.
  const freightStops = await q.db.all('SELECT position,not_before,not_after FROM capacity_stops WHERE order_id=? ORDER BY position', cargo.id);
  assert.equal((await q.call(`/orders/${cargo.id}/scope`, { token: q.customer.token, body: freightScope({ massGrams: 600, crewCount: 3,
    pickupPromisedAfter: q.now - 1000, pickupPromisedBefore: q.until - 10000, loadingAfter: q.now - 5000, loadingBefore: q.until - 5000 }) })).resumed, true,
  'a revision that moves only shadowed time terms keeps the accepted schedule');
  assert.deepEqual(await q.db.all('SELECT position,not_before,not_after FROM capacity_stops WHERE order_id=? ORDER BY position', cargo.id), freightStops);
  const crewReservation = await q.db.one('SELECT grams,seats,requirements_revision FROM capacity_reservations WHERE order_id=?', cargo.id);
  assert.deepEqual([Number(crewReservation.grams), Number(crewReservation.seats), Number(crewReservation.requirements_revision)], [600, 3, 2],
    'the re-issued freight certificate reserves the approved load and crew seats');
  console.log('WP12 resource-scope: paused freight revisions keep the crew-seat and equipment gates passed');
} finally { await q.close(); }

// --- H4: paused scope revisions re-issue the active certificate ------------
// One 10 kg, 2000 mm car (d1) carries two paused 1 kg parcels; a second car (d2) checks fixed-axes length.
const r = await fixture('resresync');
try {
  await r.setupCoverage(); await r.verify();
  const bed = await r.post('/vehicles', { ...r.vehicleBody, plate: 'SYNTHETIC-RESRESYNC-BED' });
  await r.verify(r.d2, bed.id);
  const scopeOf = async id => { const row = await r.db.one('SELECT revision,mass_grams,length_mm FROM order_declared_scope WHERE order_id=?', id);
    return { revision: Number(row.revision), massGrams: Number(row.mass_grams), lengthMm: Number(row.length_mm) }; };
  const reservedOf = async id => { const row = await r.db.one('SELECT grams,cm3,pieces,seats,requirements_revision,run_revision FROM capacity_reservations WHERE order_id=?', id);
    return { grams: Number(row.grams), cm3: Number(row.cm3), pieces: Number(row.pieces), seats: Number(row.seats),
      requirementsRevision: Number(row.requirements_revision), runRevision: Number(row.run_revision) }; };
  const runOf = async vehicleId => Number((await r.db.one('SELECT revision FROM vehicle_runs WHERE vehicle_id=?', vehicleId)).revision);
  const statusOf = async id => (await r.call(`/orders/${id}`, { token: r.customer.token })).status;
  const take = async (driver, vehicleId, over = {}) => {
    const order = await r.book({ declaredScope: parcelScope(r, { itemCount: 1, massGrams: 1000, ...over }) });
    await approachDeclared(r, order, vehicleId, 600); // a 10-minute approach keeps every reservation ahead of the clock
    assert.equal((await accept(r, driver.token, order, 1)).status, 'assigned');
    return order;
  };
  const pause = async (driver, order, actual) => {
    await advance(r, driver.token, order.id, 'assigned');
    assert.equal((await r.call(`/orders/${order.id}/pickup-check`, { token: driver.token,
      body: { actual: { itemCount: 1, massGrams: 1000, lengthMm: 100, widthMm: 100, heightMm: 100, ...actual } } })).status, 'on_hold');
  };
  const a = await take(r.d1, r.vehicle.id), b = await take(r.d1, r.vehicle.id);
  await pause(r.d1, a, { massGrams: 8000 }); await pause(r.d1, b, { massGrams: 8000 });
  const runBefore = await runOf(r.vehicle.id);
  // (a) A revision that does not cover the reported load, or covers it but overloads the vehicle, is refused and never stored.
  assert.equal((await r.call(`/orders/${a.id}/scope`, { token: r.customer.token,
    body: parcelScope(r, { itemCount: 1, massGrams: 50000, lengthMm: 99 }), expect: 409 })).error, 'scope_mismatch',
  'a paused revision that leaves the reported load uncovered is refused');
  assert.equal((await r.call(`/orders/${a.id}/scope`, { token: r.customer.token,
    body: parcelScope(r, { itemCount: 1, massGrams: 50000 }), expect: 409 })).error, 'measured_capacity_exceeded',
  'a covering revision must still fit the vehicle');
  // A covering, fitting load whose promised windows close before the accepted pickup would leave the kept stops uncertified.
  const stopsBefore = await r.db.all('SELECT position,not_before,not_after FROM capacity_stops WHERE order_id=? ORDER BY position', a.id);
  assert.equal((await r.call(`/orders/${a.id}/scope`, { token: r.customer.token, body: parcelScope(r, { itemCount: 1, massGrams: 8000,
    pickupPromisedAfter: r.now - 3000, pickupPromisedBefore: r.now - 2000, dropoffPromisedBefore: r.now - 1500 }), expect: 409 })).error,
  'stop_window_infeasible', 'a paused revision changes the load, never the accepted schedule');
  // Any change to the effective stop bounds is refused, whichever term moves them, including a cleared term whose fallback differs.
  for (const [over, why] of [[{ pickupPromisedBefore: r.until - 20000 }, 'a shortened pickup window'],
    [{ pickupPromisedAfter: r.now - 500, pickupPromisedBefore: r.until - 9500 }, 'a shifted pickup window'],
    [{ pickupPromisedAfter: r.now - 2000, dropoffPromisedBefore: r.until - 500 }, 'a widened window'],
    [{ pickupPromisedAfter: null }, 'a cleared pickup start, which falls back to no bound'],
    [{ dropoffPromisedBefore: null }, 'a cleared dropoff deadline, which falls back to the pickup deadline']])
    assert.equal((await r.call(`/orders/${a.id}/scope`, { token: r.customer.token, body: parcelScope(r, { itemCount: 1, massGrams: 8000, ...over }), expect: 409 })).error,
      'stop_window_infeasible', `a paused revision cannot carry ${why}`);
  assert.deepEqual(await r.db.all('SELECT position,not_before,not_after FROM capacity_stops WHERE order_id=? ORDER BY position', a.id), stopsBefore);
  assert.deepEqual(await scopeOf(a.id), { revision: 1, massGrams: 1000, lengthMm: 100 }, 'refused revisions store nothing');
  assert.equal(await statusOf(a.id), 'on_hold');
  assert.equal((await reservedOf(a.id)).grams, 1000);
  assert.equal(await runOf(r.vehicle.id), runBefore, 'a refused revision moves nothing on the vehicle');
  const approvedA = await r.call(`/orders/${a.id}/scope`, { token: r.customer.token, body: parcelScope(r, { itemCount: 1, massGrams: 8000 }) });
  assert.equal(approvedA.resumed, true); assert.equal(approvedA.declaredScope.revision, 2);
  const { runRevision: reissuedRun, ...reservedA } = await reservedOf(a.id);
  assert.deepEqual(reservedA, { grams: 8000, cm3: 1000, pieces: 1, seats: 0, requirementsRevision: 2 }, 'the approved revision re-issues the active reservation');
  assert.ok(reissuedRun > runBefore && await runOf(r.vehicle.id) >= reissuedRun, 're-issue moves the vehicle run, staling older offers and approaches');
  assert.deepEqual((await r.db.all('SELECT grams_delta FROM capacity_stops WHERE order_id=? ORDER BY position', a.id)).map(stop => Number(stop.grams_delta)), [8000, -8000]);
  // (b) Two paused jobs on one 10 kg vehicle cannot both grow to 8 kg.
  assert.equal((await r.call(`/orders/${b.id}/scope`, { token: r.customer.token, body: parcelScope(r, { itemCount: 1, massGrams: 8000 }), expect: 409 })).error,
    'measured_capacity_exceeded', 'the second revision counts the re-issued 8 kg of the first');
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.equal(await statusOf(b.id), 'on_hold'); assert.equal((await reservedOf(b.id)).grams, 1000);
  assert.equal((await r.call(`/orders/${b.id}/scope/resolve`, { token: r.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'measured_capacity_exceeded', 'inspection cannot certify the second 8 kg either');
  // (c) A later acceptance on the vehicle passes the canonical SQL assignment guard (no 23514) and counts the 8 kg.
  const c = await take(r.d1, r.vehicle.id);
  assert.equal((await reservedOf(c.id)).grams, 1000, '8 + 1 + 1 kg exactly fills the vehicle');
  const d = await r.book({ declaredScope: parcelScope(r, { itemCount: 1, massGrams: 1000 }) });
  await approachDeclared(r, d, r.vehicle.id, 600);
  assert.equal((await accept(r, r.d1.token, d, 1, 409)).error, 'measured_capacity_exceeded', 'admission counts the approved 8 kg, not the original 1 kg');
  // The re-issued certificate is immutable again; the re-issue flag admits only the canonical declared certificate of a paused job.
  await assert.rejects(r.db.run('UPDATE capacity_reservations SET grams=0 WHERE order_id=?', a.id), { code: '23514' });
  await assert.rejects(r.db.run('DELETE FROM capacity_reservations WHERE order_id=?', a.id), { code: '23514' });
  const flagged = sql => `DO $$ BEGIN PERFORM set_config('wind.scope_resync','${b.id}',true); ${sql} END $$`;
  await assert.rejects(r.db.run(flagged(`UPDATE capacity_reservations SET grams=1 WHERE order_id=${b.id};`)), { code: '23514' },
    'a paused reservation never takes a non-canonical load');
  await assert.rejects(r.db.run(flagged(`DELETE FROM capacity_reservations WHERE order_id=${b.id};`)), { code: '23514' });
  await assert.rejects(r.db.one('SELECT wp12_resync_declared_certificate(?) AS run_revision', c.id), { code: '23514' }, 're-issue is only for a paused job');
  assert.equal((await reservedOf(b.id)).grams, 1000); assert.equal((await reservedOf(c.id)).grams, 1000);
  // The stops are part of the certificate: immutable while active, and the flag admits only deltas equal to the reservation.
  await assert.rejects(r.db.run('UPDATE capacity_stops SET grams_delta=0 WHERE order_id=?', a.id), { code: '23514' });
  await assert.rejects(r.db.run('DELETE FROM capacity_stops WHERE order_id=?', a.id), { code: '23514' });
  await assert.rejects(r.db.run(flagged(`UPDATE capacity_stops SET grams_delta=1 WHERE order_id=${b.id} AND position=0;`)), { code: '23514' },
    'a flagged stop never takes a load other than its reservation');
  await assert.rejects(r.db.run(flagged(`UPDATE capacity_stops SET not_after=not_after+1 WHERE order_id=${b.id} AND position=0;`)), { code: '23514' },
    'a flagged stop never moves its window');
  // A direct caller that revises the declaration, moves the run and sets the flag can write a canonical reservation,
  // but cannot commit it without the matching stops: the deferred certificate check rolls the whole transaction back.
  const runBeforeBypass = await runOf(r.vehicle.id);
  await assert.rejects(r.db.run(`DO $$ DECLARE next_run BIGINT; BEGIN
    UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=${b.id};
    UPDATE vehicle_runs SET revision=revision+1 WHERE vehicle_id=${r.vehicle.id} RETURNING revision INTO next_run;
    PERFORM set_config('wind.scope_resync','${b.id}',true);
    UPDATE capacity_reservations SET grams=900,run_revision=next_run,
      requirements_revision=(SELECT revision FROM order_declared_scope WHERE order_id=${b.id}) WHERE order_id=${b.id};
  END $$`), { code: '23514', message: /stops diverged/ }, 'a flagged canonical re-issue that skips its stops cannot commit');
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.equal((await reservedOf(b.id)).grams, 1000); assert.equal(await runOf(r.vehicle.id), runBeforeBypass);
  assert.deepEqual((await r.db.all('SELECT grams_delta FROM capacity_stops WHERE order_id=? ORDER BY position', b.id)).map(stop => Number(stop.grams_delta)), [1000, -1000]);
  // The declared scope is part of the active certificate: only a paused job revises it, and no active job deletes it.
  await assert.rejects(r.db.run('UPDATE order_declared_scope SET mass_grams=1 WHERE order_id=?', a.id), { code: '23514' },
    'an active job at pickup keeps its declared scope');
  await assert.rejects(r.db.run('UPDATE order_declared_scope SET declared_value_minor=1 WHERE order_id=?', c.id), { code: '23514' },
    'an assigned job keeps even the declared fields that carry no load');
  await assert.rejects(r.db.run('DELETE FROM order_declared_scope WHERE order_id=?', a.id), { code: '23514' }, 'an active declared scope is never deleted');
  await assert.rejects(r.db.run('DELETE FROM order_declared_scope WHERE order_id=?', b.id), { code: '23514' }, 'nor a paused one');
  // At commit the declaration still equals the re-issued certificate, so it cannot be revised again after the re-issue.
  const runBeforeRevision = await runOf(r.vehicle.id);
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=${b.id};
    PERFORM wp12_resync_declared_certificate(${b.id});
    UPDATE order_declared_scope SET mass_grams=950,revision=revision+1 WHERE order_id=${b.id};
  END $$`), { code: '23514', message: /declared certificate is not canonical/ }, 'a declaration revised after its re-issue cannot commit');
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.equal((await reservedOf(b.id)).grams, 1000); assert.equal(await runOf(r.vehicle.id), runBeforeRevision);
  // Terminalizing a paused order in the same transaction (even via the canonical returning -> returned path) does not bypass
  // the commit-time consistency check, neither for an un-resynced declared revision nor for a partial flagged re-issue that skipped its stops.
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=${b.id};
    UPDATE orders SET status='returning',return_code='1234' WHERE id=${b.id};
    UPDATE orders SET status='returned',commission=0,completed_at=1 WHERE id=${b.id};
  END $$`), { code: '23514', message: /declared certificate is not canonical/ }, 'terminalizing a paused order after revising its declaration without re-issue cannot commit');
  await assert.rejects(r.db.run(`DO $$ DECLARE next_run BIGINT; BEGIN
    UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=${b.id};
    UPDATE vehicle_runs SET revision=revision+1 WHERE vehicle_id=${r.vehicle.id} RETURNING revision INTO next_run;
    PERFORM set_config('wind.scope_resync','${b.id}',true);
    UPDATE capacity_reservations SET grams=900,run_revision=next_run,
      requirements_revision=(SELECT revision FROM order_declared_scope WHERE order_id=${b.id}) WHERE order_id=${b.id};
    UPDATE orders SET status='returning',return_code='1234' WHERE id=${b.id};
    UPDATE orders SET status='returned',commission=0,completed_at=1 WHERE id=${b.id};
  END $$`), { code: '23514', message: /stops diverged/ }, 'terminalizing a paused order after a partial flagged re-issue without stops cannot commit');
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.equal(await statusOf(b.id), 'on_hold');
  assert.equal((await reservedOf(b.id)).grams, 1000); assert.equal(await runOf(r.vehicle.id), runBeforeRevision);
  // Every paused revision moves the declared revision, so only a re-issue can make it commit: a same-revision change
  // (here new fixed axes with the same bounding volume and load) is refused at once.
  const reservedBeforeTamper = await reservedOf(b.id);
  await assert.rejects(r.db.run('UPDATE order_declared_scope SET length_mm=200,width_mm=50 WHERE order_id=?', b.id),
    { code: '23514', message: /active declared scope is immutable/ }, 'a same-revision paused declaration change is refused at once');
  // An upsert on an existing active declaration takes the guarded update path.
  await assert.rejects(r.db.run(`INSERT INTO order_declared_scope(order_id,service,item_count,length_mm,width_mm,height_mm,mass_grams,volume_cm3,
      declared_value_minor,created_at,updated_at) VALUES(?,'parcel',1,100,100,100,1,1000,0,0,0)
    ON CONFLICT(order_id) DO UPDATE SET mass_grams=excluded.mass_grams,revision=order_declared_scope.revision+1`, c.id),
  { code: '23514', message: /active declared scope is immutable/ }, 'an assigned job cannot upsert its declared scope');
  // A measurement inserted under the reservation would switch off the commit-time declared check: refused at once.
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE order_declared_scope SET length_mm=200,width_mm=50,revision=revision+1 WHERE order_id=${b.id};
    INSERT INTO order_requirements(order_id,grams,cm3,pieces,seats,items,equipment,rotation_policy,route,route_seconds,service_seconds,
      pickup_after,pickup_before,dropoff_before,reviewer_id,evidence_ref,reason,created_at)
    VALUES(${b.id},1000,1000,1,0,'[{"count":1,"gramsEach":1000,"lengthMm":200,"widthMm":50,"heightMm":100}]'::jsonb,'[]'::jsonb,
      'fixed_axes_no_stacking',ST_SetSRID(ST_GeomFromText('LINESTRING(35.19 31.9,35.26 32.22)'),4326),600,0,0,1,2,
      ${r.admin.user.id},'synthetic:tamper','Synthetic tamper',0);
  END $$`), { code: '23514', message: /active physical certificate is immutable/ }, 'a reserved paused job never gains a measured certificate');
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.ok(!(await r.db.one('SELECT order_id FROM order_requirements WHERE order_id=?', b.id)), 'no measurement was stored');
  assert.deepEqual(await reservedOf(b.id), reservedBeforeTamper, 'nor the reservation changed');
  // A declaration-first direct writer never waits behind an acceptance that holds the driver, vehicle and run (no AB-BA):
  // the guard takes them with NOWAIT. lock_timeout is off, so only NOWAIT yields 55P03; the statement timeout turns a
  // regression into a failure (57014), never a hang.
  const acceptance = await r.db.pool.connect(), writer = await r.db.pool.connect();
  try {
    await acceptance.query('BEGIN');
    await acceptance.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [r.d1.user.id]);
    await acceptance.query('SELECT id FROM vehicles WHERE id=$1 FOR UPDATE', [r.vehicle.id]);
    await acceptance.query('SELECT vehicle_id FROM vehicle_runs WHERE vehicle_id=$1 FOR UPDATE', [r.vehicle.id]);
    await writer.query('BEGIN');
    await writer.query("SET LOCAL statement_timeout='5s'"); await writer.query('SET LOCAL lock_timeout=0');
    await assert.rejects(writer.query('UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=$1', [b.id]),
      { code: '55P03', message: /could not obtain lock/ }, 'a declaration-first writer fails fast beside a concurrent acceptance');
  } finally {
    await writer.query('ROLLBACK').catch(() => {}); writer.release();
    await acceptance.query('ROLLBACK').catch(() => {}); acceptance.release();
  }
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  // Without migration 48 a paused job is never revised or inspected (fail closed, as migration 28 gates freight crew).
  await r.db.run('DELETE FROM schema_migrations WHERE version=48');
  try {
    assert.equal((await r.call(`/orders/${b.id}/scope`, { token: r.customer.token, body: parcelScope(r, { itemCount: 1, massGrams: 8000 }), expect: 409 })).error,
      'scope_unavailable', 'a server without the re-issue migration refuses a paused revision');
    assert.equal((await r.call(`/orders/${b.id}/scope/resolve`, { token: r.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
      'scope_unavailable', 'a server without the re-issue migration refuses an inspection');
  } finally { await r.db.run('INSERT INTO schema_migrations(version,applied_at) VALUES(48,?)', Date.now()); }
  assert.deepEqual(await scopeOf(b.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  assert.equal(await statusOf(b.id), 'on_hold'); assert.equal((await reservedOf(b.id)).grams, 1000);
  // (e) fixed_axes_no_stacking: 2 x 750 mm fits the 2000 mm bed alone, not beside an active 600 mm piece.
  await take(r.d2, bed.id, { lengthMm: 600 });
  const crate = await take(r.d2, bed.id);
  await pause(r.d2, crate, { itemCount: 2, lengthMm: 750 });
  assert.equal((await r.call(`/orders/${crate.id}/scope`, { token: r.customer.token,
    body: parcelScope(r, { itemCount: 2, massGrams: 1000, lengthMm: 750 }), expect: 409 })).error, 'dimensions_unavailable',
  'itemCount x lengthMm is summed with every other active load on the vehicle');
  assert.equal((await r.call(`/orders/${crate.id}/scope/resolve`, { token: r.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'dimensions_unavailable', 'inspection applies the same longitudinal gate');
  assert.deepEqual(await scopeOf(crate.id), { revision: 1, massGrams: 1000, lengthMm: 100 });
  // (f) A valid pickup report beyond what a declaration can state is a capacity refusal on inspection, never invalid input.
  const many = await take(r.d2, bed.id);
  await pause(r.d2, many, { itemCount: 250 });
  assert.equal((await r.call(`/orders/${many.id}/scope/resolve`, { token: r.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'piece_capacity_exceeded', 'inspecting 250 reported pieces is a piece capacity refusal');
  const huge = await take(r.d2, bed.id);
  await pause(r.d2, huge, { itemCount: 2, lengthMm: 10000, widthMm: 10000, heightMm: 10000 });
  assert.equal((await r.call(`/orders/${huge.id}/scope/resolve`, { token: r.admin.token, body: { action: 'inspect' }, expect: 409 })).error,
    'measured_capacity_exceeded', 'inspecting a bounding volume past the declared cap is a capacity refusal');
  assert.deepEqual([await scopeOf(many.id), await scopeOf(huge.id)], [{ revision: 1, massGrams: 1000, lengthMm: 100 }, { revision: 1, massGrams: 1000, lengthMm: 100 }],
    'refused inspections store nothing');
  // (g) Re-issue is only for a paused declared job: a completed or searching order is refused before the vehicle run moves.
  await completeOrder(r, a);
  assert.equal(await statusOf(a.id), 'completed');
  const runBeforeRefusals = await runOf(r.vehicle.id), completedReservation = await reservedOf(a.id);
  for (const order of [a, d])
    await assert.rejects(r.db.one('SELECT wp12_resync_declared_certificate(?) AS run_revision', order.id),
      { code: '23514', message: /paused scope mismatch/ }, `order ${order.id} is not a paused job and is never re-issued`);
  assert.equal(await runOf(r.vehicle.id), runBeforeRefusals, 'a refused re-issue moves no vehicle run');
  assert.deepEqual(await reservedOf(a.id), completedReservation, 'nor the completed reservation');
  for (const sql of [
    'UPDATE order_declared_scope SET mass_grams=900,revision=revision+1 WHERE order_id=?',
    'DELETE FROM order_declared_scope WHERE order_id=?',
    'UPDATE capacity_reservations SET grams=900 WHERE order_id=?',
    'DELETE FROM capacity_reservations WHERE order_id=?',
  ]) await assert.rejects(r.db.run(sql, a.id), { code: '23514' }, 'a completed order keeps its declared scope and reservation immutable');
  assert.deepEqual(await reservedOf(a.id), completedReservation, 'completed reservation stays untouched');
  // A terminal order without a certificate never gains a reservation, stop or measured certificate via direct INSERT.
  await r.call(`/orders/${d.id}/cancel`, { token: r.customer.token, body: {} });
  assert.equal(await statusOf(d.id), 'cancelled');
  await assert.rejects(r.db.run(`INSERT INTO capacity_reservations(order_id,vehicle_id,driver_id,vehicle_revision,driver_revision,
      policy_revision,requirements_revision,run_revision,grams,cm3,pieces,seats,service,planned_end,created_at)
    VALUES(?,?,?,1,1,1,1,1,1000,1000,1,0,'parcel',1,0)`, d.id, r.vehicle.id, r.d1.user.id),
  { code: '23514' }, 'a terminal order without a reservation never gains one via INSERT');
  await assert.rejects(r.db.run(`INSERT INTO capacity_stops(order_id,position,kind,not_before,not_after,service_seconds,
      grams_delta,cm3_delta,pieces_delta) VALUES(?,0,'pickup',0,1,0,1000,1000,1)`, d.id),
  { code: '23514' }, 'a terminal order without stops never gains one via INSERT');
  await assert.rejects(r.db.run(`INSERT INTO order_requirements(order_id,grams,cm3,pieces,seats,items,equipment,rotation_policy,
      route,route_seconds,service_seconds,pickup_after,pickup_before,dropoff_before,reviewer_id,evidence_ref,reason,created_at)
    VALUES(?,1000,1000,1,0,'[{"count":1,"gramsEach":1000,"lengthMm":100,"widthMm":100,"heightMm":100}]'::jsonb,'[]'::jsonb,
      'fixed_axes_no_stacking',ST_SetSRID(ST_GeomFromText('LINESTRING(35.19 31.9,35.26 32.22)'),4326),600,0,0,1,2,
      ?,'synthetic:terminal','Synthetic terminal',0)`, d.id, r.admin.user.id),
  { code: '23514' }, 'a terminal order never gains a measured certificate via INSERT');
  assert.ok(!(await r.db.one('SELECT order_id FROM capacity_reservations WHERE order_id=?', d.id)), 'cancelled order gained no reservation');
  assert.deepEqual(await r.db.all('SELECT position FROM capacity_stops WHERE order_id=?', d.id), [], 'nor any stop');
  assert.ok(!(await r.db.one('SELECT order_id FROM order_requirements WHERE order_id=?', d.id)), 'nor any measurement');
  // A terminal order with an existing measured certificate keeps it immutable against UPDATE and DELETE.
  const measuredTerm = await r.book();
  await r.assess(measuredTerm, { items: [{ count: 1, gramsEach: 500, lengthMm: 100, widthMm: 100, heightMm: 100 }] });
  await r.call(`/orders/${measuredTerm.id}/cancel`, { token: r.customer.token, body: {} });
  assert.equal(await statusOf(measuredTerm.id), 'cancelled');
  await assert.rejects(r.db.run('UPDATE order_requirements SET grams=0 WHERE order_id=?', measuredTerm.id), { code: '23514' },
    'a terminal order keeps its measured certificate immutable against UPDATE');
  await assert.rejects(r.db.run('DELETE FROM order_requirements WHERE order_id=?', measuredTerm.id), { code: '23514' },
    'a terminal order keeps its measured certificate immutable against DELETE');
  assert.equal(Number((await r.db.one('SELECT grams FROM order_requirements WHERE order_id=?', measuredTerm.id)).grams), 500,
    'terminal measured certificate stays untouched');
  // A certificate is mutable only while its order is pre-assignment, so no order holding one rewinds there from custody or a
  // terminal state, and an active pre-pickup job returns to searching only without its driver (a release or a block requeue).
  for (const [id, why] of [[a.id, 'a completed job'], [b.id, 'a paused job'], [d.id, 'a cancelled declared job'], [measuredTerm.id, 'a cancelled measured job']])
    await assert.rejects(r.db.run("UPDATE orders SET status='searching',driver_id=NULL WHERE id=?", id),
      { code: '23514', message: /cannot return to searching/ }, `${why} never returns to searching`);
  await assert.rejects(r.db.run("UPDATE orders SET status='assigned' WHERE id=?", a.id), // the assignment guard may refuse it first
    { code: '23514', message: /cannot return to assigned|canonical measured reservation required/ }, 'a completed job never returns to an active pre-pickup state');
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE orders SET status='searching' WHERE id=${a.id};
    DELETE FROM capacity_reservations WHERE order_id=${a.id};
    UPDATE orders SET status='completed' WHERE id=${a.id};
  END $$`), { code: '23514', message: /cannot return to searching/ }, 'a rewind never makes a settled certificate mutable, even for one transaction');
  await assert.rejects(r.db.run("UPDATE orders SET status='searching' WHERE id=?", c.id),
    { code: '23514', message: /cannot return to searching/ }, 'an assigned job returns to searching only without its driver');
  assert.deepEqual([await statusOf(a.id), await statusOf(b.id), await statusOf(c.id)], ['completed', 'on_hold', 'assigned']);
  assert.deepEqual(await reservedOf(a.id), completedReservation, 'the completed reservation survived every rewind attempt');
  // Custody never reaches pre-pickup by chaining a scope-mismatch pause and its resume: that pause starts only at pickup.
  const e = await take(r.d1, r.vehicle.id);
  await advance(r, r.d1.token, e.id, 'assigned'); await advance(r, r.d1.token, e.id, 'at_pickup');
  assert.equal(await statusOf(e.id), 'in_transit');
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE orders SET status='on_hold',exception_reason='scope_mismatch' WHERE id=${e.id};
    UPDATE orders SET status='at_pickup',exception_reason=NULL WHERE id=${e.id};
    UPDATE orders SET status='searching',driver_id=NULL WHERE id=${e.id};
    DELETE FROM capacity_reservations WHERE order_id=${e.id};
  END $$`), { code: '23514', message: /scope mismatch pause starts only at pickup/ }, 'custody cannot become a scope mismatch, resume at pickup and be released');
  await assert.rejects(r.db.run(`DO $$ BEGIN
    UPDATE orders SET status='on_hold',exception_reason=NULL WHERE id=${e.id};
    UPDATE orders SET exception_reason='scope_mismatch' WHERE id=${e.id};
  END $$`), { code: '23514', message: /scope mismatch pause starts only at pickup/ }, 'nor can a custody hold be relabelled a scope mismatch');
  await assert.rejects(r.db.run("UPDATE orders SET status='at_pickup' WHERE id=?", e.id), { code: '23514', message: /cannot return to at_pickup/ },
    'custody never returns to pickup directly');
  assert.equal(await statusOf(e.id), 'in_transit'); assert.equal((await reservedOf(e.id)).grams, 1000);
  // An active certificate stays with its captain: an active order always has a driver (orders_custody_check), so neither
  // custody nor the scope resume can leave the reservation without the driver capacity counts it beside.
  await assert.rejects(r.db.run('UPDATE orders SET driver_id=NULL WHERE id=?', e.id), { code: '23514', message: /orders_custody_check/ },
    'custody never drops its captain');
  await assert.rejects(r.db.run("UPDATE orders SET status='at_pickup',exception_reason=NULL,driver_id=NULL WHERE id=?", b.id),
    { code: '23514', message: /cannot return to at_pickup/ }, 'a resumed scope mismatch keeps its captain (the resume exception needs the same driver)');
  assert.equal(await statusOf(b.id), 'on_hold');
  assert.equal(Number((await r.db.one('SELECT driver_id FROM orders WHERE id=?', e.id)).driver_id), r.d1.user.id);
  // The re-issue function grants nothing beyond the caller's own table rights, runs on the schema that created it, and PUBLIC cannot run it.
  assert.equal((await r.db.one("SELECT has_function_privilege('public','wp12_resync_declared_certificate(bigint)','EXECUTE') AS ok")).ok, false,
    'PUBLIC cannot execute the re-issue');
  const reissueFn = await r.db.one(`SELECT prosecdef,proconfig FROM pg_proc WHERE proname='wp12_resync_declared_certificate'
    AND pronamespace=current_schema()::regnamespace`);
  assert.equal(reissueFn.prosecdef, false, 'the re-issue runs as its caller');
  assert.ok(reissueFn.proconfig?.some(setting => setting.startsWith('search_path=')), 'the re-issue pins its search_path');
  // Upgrade: paused declarations revised before migration 48 left their certificates stale, here two on one vehicle, neither
  // canonical until both are re-issued. Rerunning the migration (every statement is rerunnable) re-issues them as one batch
  // through the same guards and checks the combined result; one that no longer fits fails the migration, naming the order.
  await pause(r.d1, c, { massGrams: 2000 });
  const migration48 = readFileSync(new URL('../server/db/postgres-scope-resync.sql', import.meta.url), 'utf8');
  const stale = async (order, grams) => {
    await r.db.run('ALTER TABLE order_declared_scope DISABLE TRIGGER wp12_declared_scope_consistent'); // as a pre-48 server wrote it
    try { await r.db.run('UPDATE order_declared_scope SET mass_grams=?,revision=revision+1 WHERE order_id=?', grams, order.id); }
    finally { await r.db.run('ALTER TABLE order_declared_scope ENABLE TRIGGER wp12_declared_scope_consistent'); }
  };
  await stale(b, 1100); await stale(c, 1200);
  assert.deepEqual([(await scopeOf(b.id)).revision, (await reservedOf(b.id)).requirementsRevision, (await scopeOf(c.id)).revision,
    (await reservedOf(c.id)).requirementsRevision], [2, 1, 2, 1], 'two stale paused certificates on one vehicle');
  const runBeforeUpgrade = await runOf(r.vehicle.id);
  await r.db.run(migration48);
  const { runRevision: upgradedRun, ...upgradedB } = await reservedOf(b.id), upgradedC = await reservedOf(c.id);
  delete upgradedC.runRevision;
  assert.deepEqual([upgradedB, upgradedC], [{ grams: 1100, cm3: 1000, pieces: 1, seats: 0, requirementsRevision: 2 },
    { grams: 1200, cm3: 1000, pieces: 1, seats: 0, requirementsRevision: 2 }], 'the upgrade re-issued both paused certificates');
  assert.ok(upgradedRun > runBeforeUpgrade, 'and moved the vehicle run');
  for (const [order, grams] of [[b, 1100], [c, 1200]])
    assert.deepEqual((await r.db.all('SELECT grams_delta FROM capacity_stops WHERE order_id=? ORDER BY position', order.id)).map(stop => Number(stop.grams_delta)), [grams, -grams]);
  const runAfterUpgrade = await runOf(r.vehicle.id);
  await r.db.run(migration48); // nothing stale: a rerun changes nothing
  assert.equal(await runOf(r.vehicle.id), runAfterUpgrade, 'a rerun with nothing stale re-issues nothing');
  await stale(b, 20000);
  await assert.rejects(r.db.run(migration48), { code: '23514', message: new RegExp(`migration 48: paused order ${b.id} cannot re-issue`) },
    'a stale certificate that no longer fits fails the upgrade');
  assert.equal((await reservedOf(b.id)).grams, 1100, 'the failed upgrade rolled back');
  await stale(b, 4600); await stale(c, 4600); // each fits alone; with each other and the 1 kg in transit they exceed the 10 kg vehicle
  await assert.rejects(r.db.run(migration48), { code: '23514', message: /migration 48: paused order \d+ cannot re-issue .*shared physical capacity exceeded/ },
    'stale certificates that fit only one at a time fail the upgrade on the combined vehicle');
  assert.deepEqual([(await reservedOf(b.id)).grams, (await reservedOf(c.id)).grams], [1100, 1200], 'and roll back');
  // The shared fit counts another measured load only as the assignment guard admits it: a measurement whose stated totals
  // understate its own items (here 1 kg stated for a 9 kg item on the in-transit load, as data from before these guards could
  // hold) fails the re-issue closed instead of being summed at its stated size.
  await stale(b, 1300); await stale(c, 1250); // both fit beside the 1 kg in transit
  const inTransit = await reservedOf(e.id);
  const unguarded = async (sql, ...args) => {
    await r.db.run('ALTER TABLE order_requirements DISABLE TRIGGER wp08_requirements_guard');
    await r.db.run('ALTER TABLE order_requirements DISABLE TRIGGER wp12_inspected_requirements_consistent');
    try { await r.db.run(sql, ...args); }
    finally {
      await r.db.run('ALTER TABLE order_requirements ENABLE TRIGGER wp08_requirements_guard');
      await r.db.run('ALTER TABLE order_requirements ENABLE TRIGGER wp12_inspected_requirements_consistent');
    }
  };
  await unguarded(`INSERT INTO order_requirements(order_id,revision,grams,cm3,pieces,seats,items,equipment,rotation_policy,route,route_seconds,service_seconds,
      pickup_after,pickup_before,dropoff_before,reviewer_id,evidence_ref,reason,created_at)
    VALUES(?,?,?,?,?,?,'[{"count":1,"gramsEach":9000,"lengthMm":100,"widthMm":100,"heightMm":100}]'::jsonb,'[]'::jsonb,'fixed_axes_no_stacking',
      ST_SetSRID(ST_GeomFromText('LINESTRING(35.19 31.9,35.26 32.22)'),4326),600,0,0,1,2,?,'synthetic:understated','Synthetic understated measurement',0)`,
    e.id, inTransit.requirementsRevision, inTransit.grams, inTransit.cm3, inTransit.pieces, inTransit.seats, r.admin.user.id);
  await assert.rejects(r.db.run(migration48), { code: '23514', message: /migration 48: paused order \d+ cannot re-issue .*invalid physical scope or unknown prior load/ },
    'an understated measured load beside the re-issue fails the upgrade closed');
  assert.deepEqual([(await reservedOf(b.id)).grams, (await reservedOf(c.id)).grams], [1100, 1200], 'and rolls back');
  await unguarded('DELETE FROM order_requirements WHERE order_id=?', e.id);
  await r.db.run(migration48);
  assert.deepEqual([(await reservedOf(b.id)).grams, (await reservedOf(c.id)).grams], [1300, 1250], 'without it the same upgrade re-issues both');
  assert.equal(Number((await r.db.one(`SELECT count(*) AS n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='order_requirements' AND c.relnamespace=current_schema()::regnamespace AND t.tgenabled='D'`)).n), 0, 'every measurement guard is enabled again');
  assert.ok(await r.db.one(`SELECT 1 AS ok FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE t.tgname='wp12_order_rewind_guard' AND c.relnamespace=current_schema()::regnamespace`), 'and kept the installed guards');
  // A first upgrade beside a live order transaction. Before migration 48 the orders table has none of its triggers, and
  // CREATE TRIGGER alone still admits row locks. A live transaction holds a stale paused order and then writes it. The
  // upgrade waits for it without holding any of the tables, so neither side deadlocks, and then re-issues both.
  await stale(b, 1350); await stale(c, 1260);
  for (const { tgname } of await r.db.all(`SELECT tgname FROM pg_trigger WHERE tgrelid='orders'::regclass AND tgname LIKE 'wp12%'`))
    await r.db.run(`DROP TRIGGER ${tgname} ON orders`); // as a database at migration 47
  const live = await r.db.pool.connect();
  let upgrade;
  try {
    await live.query('BEGIN');
    await live.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [c.id]);
    upgrade = r.db.run(migration48).then(() => 'upgraded', error => error);
    let waiting = false;
    for (let tries = 0; tries < 200 && !waiting; tries++) {
      waiting = !!(await r.db.one(`SELECT 1 AS ok FROM pg_stat_activity WHERE datname=current_database() AND state='active'
        AND query LIKE '-- Migration 48%' AND wait_event_type IN ('Lock','Timeout')`));
      if (!waiting) await new Promise(done => setTimeout(done, 50));
    }
    assert.ok(waiting, 'the upgrade waits for the live order transaction');
    await live.query('UPDATE orders SET updated_at=updated_at WHERE id=$1', [c.id]);
    await live.query('COMMIT');
  } finally { await live.query('ROLLBACK').catch(() => {}); live.release(); }
  assert.equal(await upgrade, 'upgraded', 'the upgrade completes after the live transaction commits, without a deadlock');
  assert.deepEqual([(await reservedOf(b.id)).grams, (await reservedOf(c.id)).grams], [1350, 1260], 'and re-issues both');
  assert.deepEqual((await r.db.all(`SELECT tgname FROM pg_trigger WHERE tgrelid='orders'::regclass AND tgname LIKE 'wp12%' ORDER BY tgname`))
    .map(row => row.tgname), ['wp12_order_activation_consistent', 'wp12_order_rewind_guard', 'wp12_scope_pause_enter_consistent', 'wp12_scope_pause_resume_consistent'], 'and installs the order guards');
  // The fence's bound decides, not a caller's shorter statement timeout: the upgrade raises its own transaction's to 60 s.
  const caller = await r.db.pool.connect();
  try {
    await caller.query('BEGIN'); await caller.query("SET LOCAL statement_timeout='5s'"); await caller.query("SET LOCAL lock_timeout='7s'");
    await caller.query(migration48);
    assert.deepEqual((await caller.query("SELECT current_setting('statement_timeout') AS s,current_setting('lock_timeout') AS l")).rows[0],
      { s: '1min', l: '7s' }, 'the upgrade runs under at least a 60 s statement timeout and restores the caller lock timeout');
  } finally { await caller.query('ROLLBACK').catch(() => {}); caller.release(); }
  // A table that never frees: the fence gives up on its own clock, about 30 s, with its own message, inside that timeout,
  // whatever the caller's timeout and however many of the eight locks each attempt waits on.
  const holder = await r.db.pool.connect(), blocked = await r.db.pool.connect();
  try {
    await holder.query('BEGIN'); await holder.query("SET LOCAL idle_in_transaction_session_timeout=0"); // the pool ends idle transactions at 10 s
    await holder.query('LOCK TABLE capacity_stops IN ACCESS SHARE MODE');
    await blocked.query('BEGIN'); await blocked.query("SET LOCAL statement_timeout='5s'");
    const started = Date.now();
    const failure = await blocked.query(migration48).then(() => null, error => error);
    const seconds = (Date.now() - started) / 1000;
    assert.ok(failure && failure.code === '55P03' && /could not take all the order and capacity tables at once within 30 s/.test(failure.message),
      `a busy table ends the fence with its own message: ${failure?.code} ${failure?.message}`);
    assert.ok(seconds >= 29 && seconds < 40, `the fence gives up after about 30 s of clock time (${seconds.toFixed(1)} s)`);
  } finally {
    await blocked.query('ROLLBACK').catch(() => {}); blocked.release();
    await holder.query('ROLLBACK').catch(() => {}); holder.release();
  }
  console.log('WP12 resource-scope: paused revisions re-issue the active certificate, fit-gated across the vehicle, immutable otherwise passed');
} finally { await r.close(); }

// --- Browsing drivers see the load, never the value, reference or custody ----
const v = await fixture('resview');
try {
  await v.setupCoverage(); await v.verify();
  const open = await v.book({ declaredScope: parcelScope(v, { sourceRef: 'merchant:preassignment-1' }) });
  const browseDriver = await v.account('driver', 'car');
  const browseVehicle = await v.post('/vehicles', { ...v.vehicleBody, plate: 'SYNTHETIC-RESVIEW-CAR' });
  await v.verify(browseDriver, browseVehicle.id);
  const truckDriver = await v.account('driver', 'truck');
  const openRow = await v.db.one('SELECT * FROM orders WHERE id=?', open.id);
  process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight'; // what the test server runs with; the direct check reads this same variable
  assert.equal(await openToDriver(v.db, { id: v.d1.user.id, role: 'driver', status: 'blocked', vehicle: 'car' }, openRow), false,
    'a driver who is not active is not shown an open load');
  assert.equal(await openToDriver(v.db, { id: v.d1.user.id, role: 'driver', status: 'active', vehicle: null }, openRow), false,
    'no vehicle on file serves nothing');
  assert.equal(await openToDriver(v.db, { id: v.d1.user.id, role: 'driver', status: 'active', vehicle: 'car' }, openRow), true,
    'an active driver whose vehicle serves the service browses the order');
  const browsed = await v.call(`/orders/${open.id}/scope`, { token: browseDriver.token });
  assert.equal(browsed.declaredScope.massGrams, 2000, 'an eligible browsing driver sees the declared load');
  assert.equal(browsed.declaredScope.declaredValueMinor, null, 'the insured value stays with the parties');
  assert.equal(browsed.declaredScope.sourceRef, null, 'the merchant reference stays with the parties');
  assert.deepEqual(browsed.custody, [], 'no custody is exposed before assignment');
  const card = await v.call(`/orders/${open.id}`, { token: browseDriver.token });
  assert.equal(card.declaredScope.declaredValueMinor, null, 'the job card redacts the insured value too');
  assert.equal(card.declaredScope.sourceRef, null);
  assert.equal((await v.call('/jobs', { token: browseDriver.token })).find(j => j.id === open.id)?.declaredScope?.sourceRef, null,
    'the browsing list redacts the merchant reference too');
  await v.call(`/orders/${open.id}/scope`, { token: truckDriver.token, expect: 404 });
  assert.equal((await v.call(`/orders/${open.id}`, { token: truckDriver.token, expect: 404 })).error, 'not_found',
    'the order itself was already hidden from a vehicle that does not serve its service');
  const owner = await v.call(`/orders/${open.id}/scope`, { token: v.customer.token });
  assert.equal(owner.declaredScope.declaredValueMinor, 5000, 'the customer keeps the full record');
  assert.equal(owner.declaredScope.sourceRef, 'merchant:preassignment-1');
  assert.equal((await v.call(`/orders/${open.id}/scope`, { token: v.admin.token })).declaredScope.sourceRef, 'merchant:preassignment-1',
    'the admin keeps the full record');
  await approachDeclared(v, open, browseVehicle.id);
  assert.equal((await accept(v, browseDriver.token, open, 1)).status, 'assigned');
  const assigned = await v.call(`/orders/${open.id}/scope`, { token: browseDriver.token });
  assert.equal(assigned.declaredScope.declaredValueMinor, 5000, 'the assigned driver keeps the full record');
  assert.equal(assigned.declaredScope.sourceRef, 'merchant:preassignment-1');
  await v.call(`/orders/${open.id}/release`, { token: browseDriver.token, body: {} });
  assert.equal((await v.call(`/orders/${open.id}`, { token: v.customer.token })).status, 'searching');
  await v.call(`/orders/${open.id}/scope`, { token: browseDriver.token, expect: 404 });
  assert.equal((await v.call(`/orders/${open.id}/scope`, { token: v.d1.token })).declaredScope.massGrams, 2000,
    'another eligible driver still browses the released load');
  const later = await v.book({ scheduledFor: v.now + 3600000, declaredScope: parcelScope(v) });
  await v.call(`/orders/${later.id}/scope`, { token: browseDriver.token, expect: 404 });
  assert.equal((await v.call(`/orders/${later.id}/scope`, { token: v.customer.token })).declaredScope.massGrams, 2000,
    'the customer sees their own scheduled declaration');
  console.log('WP12 resource-scope: browsing-driver scope is active, vehicle-bound, release-aware and redacted');
} finally { await v.close(); }
