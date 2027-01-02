// What the owner must be able to put right alone in production: a mistaken captain charge, and whose phone rings for safety.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { productionServer } from './support/production.mjs';

const wind = await productionServer('owner-corrections');
const { call, persistence, sqliteOutbox } = wind;
try {
  const owner = await wind.owner();
  const customer = await wind.register('0599690009', 'Synthetic Customer');
  const driver = await wind.captain(owner, '0599690002');
  const other = await wind.captain(owner, '0599690003');
  await wind.deliver(driver, await wind.book(customer, 'parcel'));
  const owed = async () => (await call('/driver/cash', driver)).owedCents;
  const start = await owed();
  assert.ok(start > 0);

  // ---- a charge typed for the wrong captain ----
  const charge = await call('/admin/cash/adjustment', owner, { driverId: driver.id, amountCents: 50_000, reason: 'Typed for the wrong captain', intent: 'charge', requestId: randomUUID() });
  assert.equal(await owed(), start + 50_000);
  // A credit typed on its own still needs a second person.
  await call('/admin/cash/adjustment', owner, { driverId: driver.id, amountCents: -50_000, reason: 'Forgive it', requestId: randomUUID() }, { expect: 409, error: 'approval_required' });
  const undo = { reason: 'Wrong captain', requestId: randomUUID() };
  const reverse = (id, body = undo, options) => call(`/admin/cash/${id}/reverse`, owner, body, options);
  await reverse(charge.id, { ...undo, reason: 'no' }, { expect: 400, error: 'invalid_input' });
  await reverse(charge.id, { reason: 'Wrong captain' }, { expect: 400, error: 'invalid_request_id' });
  await call(`/admin/cash/${charge.id}/reverse`, driver, undo, { expect: 403 });
  // Two presses at once, then the same press again after a lost reply: one correction.
  const [first, second] = await Promise.all([reverse(charge.id), reverse(charge.id)]);
  assert.equal(first.amountCents, -50_000);
  assert.equal(second.id, first.id);
  assert.equal((await reverse(charge.id)).id, first.id);
  assert.equal(await owed(), start, 'the captain owes exactly what they owed before the mistake');
  await reverse(charge.id, { ...undo, requestId: randomUUID() }, { expect: 409, error: 'cash_already_reversed' });
  // The correction itself, commission and another entry's request number are not something this can undo.
  await reverse(first.id, { ...undo, requestId: randomUUID() }, { expect: 404 });
  const later = await call('/admin/cash/adjustment', owner, { driverId: driver.id, amountCents: 700, reason: 'Lost office bag', intent: 'charge', requestId: randomUUID() });
  await reverse(later.id, undo, { expect: 409, error: 'idempotency_conflict' });
  assert.deepEqual((await call(`/admin/cash/${driver.id}/adjustments`, owner)).map(e => [e.id, e.amountCents, e.reversedBy]), [[later.id, 700, null], [charge.id, 50_000, first.id]]);
  assert.deepEqual(await call(`/admin/cash/${other.id}/adjustments`, owner), []);
  assert.equal((await call('/driver/cash', driver)).entries.length, 3, 'the captain sees the charge and its correction');

  // ---- a payout recorded but never handed over ----
  const { id: credit } = await call(`/admin/cash/${later.id}/reverse`, owner, { reason: 'Bag was found', requestId: randomUUID() });
  assert.ok(credit);
  const paid = await call('/admin/cash/remittance', owner, { driverId: driver.id, amountCents: start, requestId: randomUUID() });
  await call(`/driver/cash/${paid.id}/confirm`, driver, { decision: 'confirm' });
  const late = await call('/admin/cash/adjustment', owner, { driverId: driver.id, amountCents: 900, reason: 'Charge paid by mistake', intent: 'charge', requestId: randomUUID() });
  const handed = await call('/admin/cash/remittance', owner, { driverId: driver.id, amountCents: 900, requestId: randomUUID() });
  await call(`/driver/cash/${handed.id}/confirm`, driver, { decision: 'confirm' });
  await reverse(late.id, { reason: 'Never owed this', requestId: randomUUID() });
  assert.equal(await owed(), -900, 'a mistaken charge the captain already paid becomes money Wind owes them');
  const payout = await call('/admin/cash/adjustment', owner, { driverId: driver.id, amountCents: 900, reason: 'Paid back at the office', intent: 'payout', requestId: randomUUID() });
  assert.equal(await owed(), 0);
  await reverse(payout.id, { reason: 'Cash was not handed over', requestId: randomUUID() });
  assert.equal(await owed(), -900);

  // ---- the phone that rings for a safety report ----
  const alert = () => call('/admin/alert-account', owner);
  assert.equal((await alert()).problem, 'not_set');
  assert.equal((await call('/admin/stats', owner)).alertProblem, 'not_set', 'the Dashboard says no phone rings');
  const name = async (phone, options) => {
    const current = await alert();
    return call('/admin/alert-account', owner, { phone, expectedAccountId: current.accountId, expectedSource: current.source }, options);
  };
  await name('123', { expect: 400, error: 'invalid_phone' });
  await name('0599690777', { expect: 404, error: 'alert_account_missing' });
  await name(owner.phone, { expect: 409, error: 'alert_account_admin' });
  await call('/admin/alert-account', customer, { phone: customer.phone }, { expect: 403 });
  const guard = await wind.register('0599690005', 'Synthetic Duty Phone');
  assert.equal((await name(guard.phone)).problem, 'no_notifications');
  await call('/admin/alert-account', owner, { phone: null, expectedAccountId: null, expectedSource: null }, { expect: 409, error: 'settings_changed' });
  await call('/admin/alert-account/test', owner, {}, { expect: 409, error: 'alert_account_unreachable' });
  const { x, y } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  sqliteOutbox.setPaused(true); // nothing leaves this machine: the queue is what is checked
  await call('/push/subscribe', guard, { endpoint: 'https://fcm.googleapis.com/fcm/send/duty', bindSession: true, lang: 'en',
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'), auth: Buffer.alloc(16, 9).toString('base64url') });
  assert.equal((await alert()).problem, null);
  assert.equal((await call('/admin/stats', owner)).alertProblem, null);
  const queued = async kind => (await persistence.all('SELECT * FROM push_outbox WHERE user_id = ? AND kind = ?', guard.id, kind)).length;
  await call('/admin/alert-account/test', owner, {});
  assert.equal(await queued('attention'), 1);
  const ride = await wind.book(customer, 'ride');
  await wind.drive(driver, ride);
  await call(`/orders/${ride.id}/sos`, customer, { kind: 'threat', note: 'Synthetic report' });
  assert.equal(await queued('safety'), 1, 'a safety report rings the named phone with no server setting');
  assert.equal((await name(null)).problem, 'not_set');
  console.log('owner corrections: ok');
} finally { await wind.close(); }
