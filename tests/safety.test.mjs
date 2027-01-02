// Safety reports during a live trip (SPEC-safety-sos.md): parties only, freeze the order, admin resolves, reporter stays anonymous.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-safety-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, db, promote, remindOpenIncidents } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const call = apiCaller(() => base);
const proof = (order, extra = {}) => ({ expectedStatus: order.status, expectedProofVersion: order.proofVersion ?? null, requestId: randomUUID(), ...extra });
const advance = (token, order, extra = {}, expect = 200) =>
  call(`/orders/${order.id}/advance`, { token, body: proof(order, extra), expect });

try {
  const admin = await call('/auth/register', { body: { phone: '0599500001', name: 'Admin', password: 'secret1' } });
  await promote('0599500001');
  admin.token = (await call('/auth/login', { body: { phone: '0599500001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599500002', name: 'Rana Saleh', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599500005', name: 'Other', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599500003', name: 'Omar Nasser', password: 'secret1', role: 'driver', vehicle: 'van' } });
  const driver2 = await call('/auth/register', { body: { phone: '0599500004', name: 'Second', password: 'secret1', role: 'driver', vehicle: 'van' } });
  for (const d of [driver, driver2]) await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599500002', detail: 'Box' };
  let order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });

  // Searching orders have no trip to be unsafe on yet.
  await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'threat' }, expect: 409 });
  order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  await call('/location', { token: driver.token, body: { latitude: 32.01, longitude: 35.22 } });

  for (const [token, expect] of [[stranger.token, 404], [driver2.token, 404], [admin.token, 409]])
    await call(`/orders/${order.id}/sos`, { token, body: { kind: 'threat' }, expect });
  for (const body of [{ kind: 'nope' }, { kind: 'other', note: 'x'.repeat(301) }, {}])
    await call(`/orders/${order.id}/sos`, { token: customer.token, body, expect: 400 });

  const captainView = () => call(`/orders/${order.id}?recoveryProtocol=1`, { token: driver.token });
  const beforeHold = await captainView(), createdAt = Date.now();
  const pending = proof(beforeHold, { recoveryProtocol: 1, expectedAssignedAt: beforeHold.assignedAt,
    expectedVersion: beforeHold.recovery.version, expectedAssignmentEpoch: beforeHold.recovery.assignmentEpoch,
    attemptCreatedAt: createdAt, attemptExpiresAt: createdAt + 60_000 });
  const reported = await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'harassment', note: ' Rude messages ' } });
  const opened = await captainView();
  assert.equal(reported.safetyHold, true);
  const customerFiledAt = db.prepare('SELECT created_at FROM safety_incidents WHERE order_id = ? AND reporter_id = ?')
    .get(order.id, customer.user.id).created_at;
  assert.deepEqual(reported.safetyReport, { status: 'open', kind: 'harassment', resolution: null, filedAt: customerFiledAt });
  const again = await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'threat' } });
  assert.equal(again.safetyReport.kind, 'harassment'); // repeat returns the open report
  assert.equal(db.prepare('SELECT COUNT(*) n FROM safety_incidents').get().n, 1);
  assert.equal((await captainView()).recovery.version, opened.recovery.version, 'a duplicate report leaves the revision alone');

  // The other party sees a neutral hold, never the report.
  const driverView = await call(`/orders/${order.id}`, { token: driver.token });
  assert.equal(driverView.safetyHold, true);
  assert.equal(driverView.safetyReport, null);
  assert.equal((await call(`/orders/${order.id}`, { token: admin.token })).safetyReport, null);
  const shared = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  assert.equal(Object.hasOwn(await call(shared.path), 'safetyReport'), false, 'anonymous tracking never exposes a report');
  assert.ok(!JSON.stringify(driverView).includes('Rude'));
  const held = await advance(driver.token, order, {}, 409);
  assert.equal(held.error, 'safety_hold');
  assert.equal((await call(`/orders/${order.id}/release`, { token: driver.token, body: {}, expect: 409 })).error, 'safety_hold');

  // Admin sees who, how to reach both sides, and where.
  await call('/admin/incidents', { token: customer.token, expect: 403 });
  const [incident] = await call('/admin/incidents', { token: admin.token });
  assert.equal(incident.orderId, order.id);
  assert.equal(incident.kind, 'harassment');
  assert.equal(incident.note, 'Rude messages');
  assert.equal(incident.reporterRole, 'customer');
  assert.equal(incident.reporterPhone, '0599500002');
  assert.equal(incident.driverPhone, '0599500003');
  assert.equal(incident.customerPhone, '0599500002'); // the account phone, not the editable order contact
  assert.equal(incident.latitude, 32.01);
  assert.equal(incident.status, 'open');
  assert.equal((await call('/admin/stats', { token: admin.token })).openIncidents, 1);

  // The driver can report too, separately.
  const byDriver = await call(`/orders/${order.id}/sos`, { token: driver.token, body: { kind: 'threat' } });
  const captainFiledAt = db.prepare('SELECT created_at FROM safety_incidents WHERE order_id = ? AND reporter_id = ?')
    .get(order.id, driver.user.id).created_at;
  assert.deepEqual(byDriver.safetyReport, { status: 'open', kind: 'threat', resolution: null, filedAt: captainFiledAt });
  assert.deepEqual((await captainView()).safetyReport, byDriver.safetyReport);
  assert.deepEqual((await call(`/orders/${order.id}`, { token: customer.token })).safetyReport, reported.safetyReport);
  assert.equal(Object.hasOwn(await call(shared.path), 'safetyReport'), false);

  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'no' }, expect: 400 });
  await call(`/admin/incidents/${incident.id}/resolve`, { token: driver.token, body: { resolution: 'Called both' }, expect: 403 });
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Called both sides' } });
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Called both sides' } }); // sent again after a lost reply
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Called nobody' }, expect: 409 });
  const after = await call(`/orders/${order.id}`, { token: customer.token });
  assert.deepEqual(after.safetyReport, { status: 'resolved', kind: 'harassment', resolution: 'Called both sides', filedAt: customerFiledAt });
  assert.equal(after.safetyHold, true); // the driver's report is still open
  const list = await call('/admin/incidents', { token: admin.token });
  assert.equal(list[0].status, 'open'); // open first
  await call(`/admin/incidents/${list[0].id}/resolve`, { token: admin.token, body: { resolution: 'Driver safe' } });
  const resumed = await captainView();
  assert.equal(resumed.safetyHold, false);
  assert.equal((await advance(driver.token, beforeHold, {}, 409)).error, 'order_changed', 'the plain advance still carries the pre-hold snapshot');
  const send = (body, expect = 200) => call(`/orders/${order.id}/advance`, { token: driver.token, body, expect });
  assert.equal((await send(pending, 409)).error, 'order_changed', 'a queued advance expires across the pause');
  assert.equal((await send({ ...pending, requestId: randomUUID(), expectedVersion: resumed.recovery.version }, 409)).error,
    'order_changed', 'refreshing only the recovery envelope cannot make captured proof current');
  const legacyPending = { ...pending, requestId: randomUUID() };
  delete legacyPending.expectedProofVersion;
  assert.equal((await send(legacyPending, 426)).error, 'client_update_required', 'an installed recovery request also receives the upgrade prompt');
  assert.equal((await send({ requestId: randomUUID(), expectedStatus: resumed.status }, 426)).error, 'client_update_required');
  assert.ok(opened.recovery.version > beforeHold.recovery.version);
  assert.ok(resumed.recovery.version > opened.recovery.version);
  assert.ok(Number.isSafeInteger(resumed.proofVersion));
  assert.equal(opened.proofVersion, undefined, 'proof is unavailable during a hold');
  assert.equal(after.proofVersion, undefined, 'the rider does not receive the Captain proof version');
  order = await advance(driver.token, resumed);
  assert.equal(order.status, 'at_pickup');

  const audit = db.prepare("SELECT action FROM security_events WHERE order_id = ? AND action LIKE 'SAFETY_%' ORDER BY id").all(order.id).map(r => r.action);
  assert.deepEqual(audit, ['SAFETY_REPORTED', 'SAFETY_REPORTED', 'SAFETY_RESOLVED', 'SAFETY_RESOLVED']);
  assert.equal((await call('/admin/stats', { token: admin.token })).openIncidents, 0);

  // A frozen in-transit order cannot be put on hold either; resolving lifts it.
  const pickedUp = proof(order);
  order = await send(pickedUp);
  const { handoverCode } = await call(`/orders/${order.id}`, { token: customer.token });
  const cash = { code: handoverCode, collectedCents: Math.round((order.price - order.discount) * 100) };
  const oldDoor = proof(order, cash);
  await call(`/orders/${order.id}/sos`, { token: driver.token, body: { kind: 'accident' } });
  const exception = await call(`/orders/${order.id}/exception`, { token: driver.token, body: { reason: 'absent', expectedStatus: 'in_transit', requestId: randomUUID() }, expect: 409 });
  assert.equal(exception.error, 'safety_hold');
  const [open] = (await call('/admin/incidents', { token: admin.token })).filter(i => i.status === 'open');
  await call(`/admin/incidents/${open.id}/resolve`, { token: admin.token, body: { resolution: 'Minor, all fine' } });

  // Finished orders cannot be reported on; the dispute flow covers them.
  assert.equal((await send(oldDoor, 409)).error, 'order_changed', 'pre-hold door cash and code cannot finish the order');
  assert.equal((await send(pickedUp)).status, 'in_transit', 'a committed pre-hold receipt still acknowledges the original action');
  const beforeResolution = order;
  order = await captainView();
  assert.ok(order.proofVersion > beforeResolution.proofVersion, 'a second hold invalidates the previous proof version');
  assert.equal(order.collected, undefined);
  const completed = await advance(driver.token, order, cash);
  assert.equal(completed.collected.cents, cash.collectedCents);
  await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'other' }, expect: 409 });

  // Ticket #49 (TRK-05, DRV-16, SUP-02): fallback escalation, race-guarded operator ownership/takeover,
  // and reopening the same incident while retaining timeline and protecting private location.
  const admin2 = await call('/auth/register', { body: { phone: '0599500009', name: 'Support Two', password: 'secret1' } });
  await promote('0599500009');
  admin2.token = (await call('/auth/login', { body: { phone: '0599500009', password: 'secret1' } })).token;
  let trip2 = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  trip2 = await call(`/jobs/${trip2.id}/accept`, { token: driver.token, body: {} });
  await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.25 } });
  const shared2 = await call(`/orders/${trip2.id}/share`, { token: customer.token, body: {} });
  await call(`/orders/${trip2.id}/sos`, { token: customer.token, body: { kind: 'threat', note: 'Need urgent help' } });
  const inc2 = (await call('/admin/incidents', { token: admin.token })).find(i => i.orderId === trip2.id);
  assert.ok(inc2, 'second incident created');
  assert.equal(inc2.latitude, 31.95);
  assert.equal(inc2.ownerId, null);

  // Non-staff and public tracking links never see timelines or private incident location.
  await call(`/admin/incidents/${inc2.id}/timeline`, { token: customer.token, expect: 403 });
  await call(`/admin/incidents/${inc2.id}/timeline`, { token: driver.token, expect: 403 });
  await call(`/admin/incidents/${inc2.id}/timeline`, { token: stranger.token, expect: 403 });
  const public2 = await call(shared2.path);
  assert.equal(Object.hasOwn(public2, 'safetyReport'), false);
  assert.equal(Object.hasOwn(public2, 'safetyHold'), false);
  assert.ok(!JSON.stringify(public2).includes('Need urgent help'));

  // Escalation works when push is denied / primary operator is offline and records timestamp + audit entry.
  const esc = await call(`/admin/incidents/${inc2.id}/escalate`, { token: admin.token, body: { reason: 'push_denied', channel: 'fallback_operators' } });
  assert.equal(esc.ok, true);
  assert.ok(Number.isSafeInteger(esc.escalatedAt) && esc.escalatedAt > 0);
  assert.ok(esc.escalationCount === 1);
  assert.ok(esc.fallbackIds.includes(admin2.user.id));

  // Unanswered timeout reminder also records SAFETY_ESCALATED.
  db.prepare('DELETE FROM request_limits').run();
  const filed2 = db.prepare('SELECT created_at FROM safety_incidents WHERE id = ?').get(inc2.id).created_at;
  assert.equal(await remindOpenIncidents(filed2 + 15 * 60_000), true);

  // Operator ownership & race-guarded competing takeover (no silent overwrite).
  const ack1 = await call(`/admin/incidents/${inc2.id}/acknowledge`, { token: admin.token, body: {} });
  assert.equal(ack1.ownerId, admin.user.id);
  assert.equal((await call(`/admin/incidents/${inc2.id}/acknowledge`, { token: admin.token, body: {} })).ownerId, admin.user.id); // idempotent replay
  assert.equal((await call(`/admin/incidents/${inc2.id}/acknowledge`, { token: admin2.token, body: {}, expect: 409 })).error, 'incident_owned');
  assert.equal((await call(`/admin/incidents/${inc2.id}/resolve`, { token: admin2.token, body: { resolution: 'Silent overwrite attempt' }, expect: 409 })).error, 'incident_owned');
  await call(`/admin/incidents/${inc2.id}/takeover`, { token: admin2.token, body: { expectedOwnerId: admin.user.id, reason: 'no' }, expect: 400 });
  assert.equal((await call(`/admin/incidents/${inc2.id}/takeover`, { token: admin2.token, body: { expectedOwnerId: null, reason: 'Stale expected owner' }, expect: 409 })).error, 'incident_owned');
  const taken = await call(`/admin/incidents/${inc2.id}/takeover`, { token: admin2.token, body: { expectedOwnerId: admin.user.id, reason: 'Primary operator offline' } });
  assert.equal(taken.ownerId, admin2.user.id);
  assert.equal((await call(`/admin/incidents/${inc2.id}/resolve`, { token: admin.token, body: { resolution: 'Old owner resolve' }, expect: 409 })).error, 'incident_owned');
  await call(`/admin/incidents/${inc2.id}/resolve`, { token: admin2.token, body: { resolution: 'Verified rider is safe' } });

  // Reopening the same incident retains full timeline, assigns visible owner, freezes trip, and protects private location.
  const reopened = await call(`/admin/incidents/${inc2.id}/reopen`, { token: admin.token, body: { reason: 'Follow-up threat reported' } });
  assert.equal(reopened.incidentId, inc2.id);
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.ownerId, admin.user.id);
  assert.equal(reopened.reopenCount, 1);
  assert.equal((await call(`/orders/${trip2.id}`, { token: driver.token })).safetyHold, true);
  assert.equal((await advance(driver.token, trip2, {}, 409)).error, 'safety_hold');
  const timeline = await call(`/admin/incidents/${inc2.id}/timeline`, { token: admin2.token });
  assert.deepEqual(timeline.timeline.map(e => e.action), [
    'SAFETY_REPORTED',
    'SAFETY_ESCALATED',
    'SAFETY_ESCALATED',
    'SAFETY_ACKNOWLEDGED',
    'SAFETY_TAKEOVER',
    'SAFETY_RESOLVED',
    'SAFETY_REOPENED',
  ]);
  assert.equal(timeline.timeline.at(-1).previousResolution, 'Verified rider is safe');
  const autoEscalation = timeline.timeline[2];
  assert.equal(autoEscalation.action, 'SAFETY_ESCALATED');
  assert.equal(autoEscalation.system, true, 'timer escalation is marked as system, never a human actor');
  assert.equal(autoEscalation.actorId, null);
  assert.equal(autoEscalation.actorName, null);

  // An incident originally created > 24h ago still escalates after being reopened.
  db.prepare('DELETE FROM request_limits').run();
  db.prepare('UPDATE safety_incidents SET created_at = ? WHERE id = ?').run(Date.now() - 26 * 3_600_000, inc2.id);
  const reopenedAt = timeline.timeline.at(-1).at;
  assert.equal(await remindOpenIncidents(reopenedAt + 15 * 60_000), true, 'reopened incident reminds from its reopen time');

  const inc2Reopened = (await call('/admin/incidents', { token: admin2.token })).find(i => i.id === inc2.id);
  assert.equal(inc2Reopened.latitude, 31.95);
  assert.equal(inc2Reopened.ownerId, admin.user.id);
  assert.equal(Object.hasOwn(await call(shared2.path), 'safetyReport'), false);
  await call(`/admin/incidents/${inc2.id}/resolve`, { token: admin.token, body: { resolution: 'Second review closed' } });

  console.log('safety: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
