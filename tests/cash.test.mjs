// Driver cash settlement (SPEC-cash-settlement.md): commission owed, confirmed handovers, adjustments.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings as standard, quote } from '../src/model.ts';
import { cashLines } from '../src/cash-lines.ts';
import { copy } from '../src/copy.ts';
import { apiCaller, assertDamageCaught, assertShiftMatchesApp } from './support/api.mjs';
import { checkCompletedReattempt, checkPickupPay } from './support/shipping-pay.mjs';
import { reconcileShift } from '../scripts/shift-reconcile.mjs';
import { checkUnpaidFare } from './support/unpaid-fare.mjs';
// The ledger maths below were written for a ₪49 parcel; the admin tariff is set to match (SPEC-parcel-standard.md).
const defaultSettings = { ...standard, parcelPrice: 49 };

const dir = mkdtempSync(join(tmpdir(), 'wind-cash-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, promote, liveWatcherCount } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const call = apiCaller(() => base);
const advance = (token, order, extra = {}) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

try {
  const admin = await call('/auth/register', { body: { phone: '0599300001', name: 'Cashier', password: 'secret1' } });
  await promote('0599300001');
  admin.token = (await call('/auth/login', { body: { phone: '0599300001', password: 'secret1' } })).token;
  const secondCashier = await call('/auth/register', { body: { phone: '0599300005', name: 'Second cashier', password: 'secret1' } });
  await promote('0599300005');
  secondCashier.token = (await call('/auth/login', { body: { phone: '0599300005', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599300002', name: 'Lina', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599300003', name: 'Sami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const other = await call('/auth/register', { body: { phone: '0599300004', name: 'Omar', password: 'secret1', role: 'driver', vehicle: 'car' } });
  for (const d of [driver, other]) await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 49 } });

  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'A', dropoffNote: 'B', contact: '0599300002', detail: 'Box' };
  async function deliver() {
    let order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
    order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
    order = await advance(driver.token, await advance(driver.token, order));
    const { handoverCode } = await call(`/orders/${order.id}`, { token: customer.token });
    return advance(driver.token, order, { code: handoverCode });
  }

  // ---- C1: balance = commission on finished jobs ----
  assert.deepEqual((await call('/driver/cash', { token: driver.token })), { owedCents: 0, pendingCents: 0, commissionCents: 0, discountsCents: 0, remittedCents: 0, adjustmentsCents: 0, capCents: 15000, exposureCents: 0, entries: [] });
  const a = await deliver(), b = await deliver();
  const commissionCents = Math.round(a.commission * 100) + Math.round(b.commission * 100);
  let cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.commissionCents, commissionCents);
  assert.equal(cash.owedCents, commissionCents);
  await call('/driver/cash', { token: customer.token, expect: 403 });
  await call('/driver/cash', { token: admin.token, expect: 403 });

  // ---- C2: admin records handovers and adjustments; driver confirms ----
  await call('/admin/cash', { token: driver.token, expect: 403 });
  await call('/admin/cash/remittance', { token: driver.token, body: { driverId: driver.user.id, amountCents: 100 }, expect: 403 });
  for (const amountCents of [0, -5, 1.5, commissionCents + 1, '100'])
    await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents }, expect: 400 });
  await call('/admin/cash/remittance', { token: admin.token, body: { driverId: customer.user.id, amountCents: 100 }, expect: 404 });
  const first = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents: 500, note: 'Office handover' } });
  assert.match(first.reference, /^R-\d{6}$/);
  assert.equal(first.status, 'pending');
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.owedCents, commissionCents); // pending does not count yet
  assert.equal(cash.pendingCents, 500);
  await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents: commissionCents - 499 }, expect: 400 }); // pending + new > owed
  await call(`/driver/cash/${first.id}/confirm`, { token: other.token, body: { decision: 'confirm' }, expect: 404 });
  await call(`/driver/cash/${first.id}/confirm`, { token: driver.token, body: { decision: 'maybe' }, expect: 400 });
  await call(`/driver/cash/${first.id}/confirm`, { token: driver.token, body: { decision: 'confirm' } });
  await call(`/driver/cash/${first.id}/confirm`, { token: driver.token, body: { decision: 'dispute' }, expect: 409 });
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.owedCents, commissionCents - 500);
  assert.equal(cash.remittedCents, 500);

  // A retried handover replays the first entry; the same id for a different handover is refused.
  const retry = { driverId: driver.user.id, amountCents: 300, requestId: randomUUID() };
  const wrong = await call('/admin/cash/remittance', { token: admin.token, body: retry });
  assert.equal((await call('/admin/cash/remittance', { token: admin.token, body: retry })).id, wrong.id);
  await call('/admin/cash/remittance', { token: admin.token, body: { ...retry, amountCents: 301 }, expect: 409 });
  // Haiku r7 N-7: a remittance resent under its id with another note is a different request too.
  assert.equal((await call('/admin/cash/remittance', { token: admin.token, body: { ...retry, note: 'Changed note' }, expect: 409 })).error, 'idempotency_conflict');
  await call('/admin/cash/adjustment', { token: admin.token, body: { ...retry, reason: 'Same id, other form' }, expect: 409 });
  await call('/admin/cash/remittance', { token: admin.token, body: { ...retry, requestId: 'not-a-uuid' }, expect: 400 });
  // A-01: a lost reply is recovered from the recording admin's command receipt, never by recording again.
  assert.deepEqual((await call(`/admin/cash/commands/${retry.requestId}`, { token: admin.token, method: 'GET' })).entry?.id, wrong.id);
  assert.deepEqual(await call(`/admin/cash/commands/${randomUUID()}`, { token: admin.token, method: 'GET' }), { entry: null }); // unknown, not refused
  await call('/admin/cash/commands/not-a-uuid', { token: admin.token, method: 'GET', expect: 400 });
  await call(`/admin/cash/commands/${retry.requestId}`, { token: driver.token, method: 'GET', expect: 403 });
  const auditor = await call('/auth/register', { body: { phone: '0599300009', name: 'Second cashier', password: 'secret1' } });
  await promote('0599300009');
  const auditorToken = (await call('/auth/login', { body: { identifier: '0599300009', password: 'secret1' } })).token;
  assert.deepEqual(await call(`/admin/cash/commands/${retry.requestId}`, { token: auditorToken, method: 'GET' }), { entry: null }); // another admin's receipt stays unread
  await call('/admin/cash/remittance', { token: auditorToken, body: retry, expect: 409 }); // and cannot be replayed by them
  // A double tap sends both at once: one entry, and both replies name it.
  const tapped = { driverId: driver.user.id, amountCents: 1, requestId: randomUUID() };
  const taps = await Promise.all([1, 2, 3].map(() => call('/admin/cash/remittance', { token: admin.token, body: tapped })));
  assert.equal(new Set(taps.map(entry => entry.id)).size, 1);
  await call(`/driver/cash/${taps[0].id}/confirm`, { token: driver.token, body: { decision: 'dispute' } });
  await call(`/driver/cash/${wrong.id}/confirm`, { token: driver.token, body: { decision: 'dispute' } });
  assert.equal((await call(`/driver/cash/${wrong.id}/confirm`, { token: driver.token, body: { decision: 'dispute' } })).status, 'disputed', 'a repeated dispute reads back');
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.owedCents, commissionCents - 500); // disputed never counts
  assert.equal(cash.pendingCents, 0);

  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: 200, intent: 'charge', reason: 'x' }, expect: 400 });
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: 0, reason: 'Nothing at all' }, expect: 400 });
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: 1_000_001, reason: 'Too much money' }, expect: 400 });
  await call('/admin/approvals', { token: admin.token, body: { subjectType: 'cash_adjustment', subjectId: String(driver.user.id), amountMinor: 200, reason: 'Forgive test debt' }, expect: 409 }); // SQLite cannot host the protocol
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: -200, reason: 'Customer paid by mistake to office' }, expect: 409 }); // no approval: refused, not forgiven
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: -200, approvalId: 999, reason: 'Customer paid by mistake to office' }, expect: 503 }); // SQLite has no approval table: capability refusal
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.adjustmentsCents, 0);
  assert.equal(cash.owedCents, commissionCents - 500);
  assert.deepEqual(cash.entries.map(e => [e.kind, e.status]), [['remittance', 'disputed'], ['remittance', 'disputed'], ['remittance', 'confirmed']]);
  // The driver's breakdown (research #9) is built from these server totals and adds up to the balance the server computed.
  const breakdown = cashLines(copy.en, cash);
  assert.ok(breakdown.length >= 2, 'commission and the confirmed handover are listed');
  assert.equal(breakdown.reduce((sum, [, cents]) => sum + cents, 0), cash.owedCents);

  const list = await call('/admin/cash', { token: admin.token });
  assert.deepEqual(list.map(r => r.driverId), [driver.user.id, other.user.id]); // highest debt first
  assert.equal(list[0].owedCents, commissionCents - 500);
  assert.ok(list[0].lastRemittanceAt > 0);
  assert.equal(list[1].owedCents, 0);

  // An older handover stays confirmable however many newer entries follow it.
  const handover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents: 1 } });
  for (let i = 0; i < 50; i++) await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: 1, intent: 'charge', reason: 'Fuel card top-up' } });
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.entries.filter(e => e.status !== 'pending').length, 50); // the history stays one page
  assert.deepEqual(cash.entries.filter(e => e.status === 'pending').map(e => e.id), [handover.id]);
  await call(`/driver/cash/${handover.id}/confirm`, { token: driver.token, body: { decision: 'confirm' } });
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: -49, reason: 'Undo the fuel top-ups' }, expect: 409 }); // forgiveness stays approval-bound on every backend

  // Exact rounding, no manual payouts, no leaving with debt, append-only.
  assert.equal(Math.round(a.commission * 100), 735); // ₪49 × 15%, independent of the server formula
  let open = cash.owedCents;
  await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: -(open + 1), reason: 'Would become a payout' }, expect: 400 });
  await call('/me/delete', { token: driver.token, body: { password: 'secret1' }, expect: 409 });
  await call(`/admin/users/${driver.user.id}`, { token: admin.token, body: { role: 'customer' }, expect: 409 });
  const { db, persistence } = await import('../server/main.ts');
  assert.throws(() => db.prepare('DELETE FROM cash_entries').run(), /append-only/);
  assert.throws(() => db.prepare("UPDATE cash_entries SET amount_cents = 1 WHERE kind = 'adjustment'").run(), /append-only/);
  // T25: a handover its driver can never confirm (blocked, gone) is resolved by an administrator with a
  // recorded reason and evidence reference; the CAS shares the driver's own predicate, so exactly one move.
  const stuck = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents: 120, note: 'Blocked driver handover' } });
  await call(`/admin/users/${driver.user.id}`, { token: admin.token, body: { status: 'blocked' } });
  // Blocking revokes the driver's sessions: the driver cannot even reach the decision route.
  await call(`/driver/cash/${stuck.id}/confirm`, { token: driver.token, body: { decision: 'confirm' }, expect: 401 });
  await call(`/admin/cash/${stuck.id}/resolve`, { token: driver.token, body: { decision: 'confirm', reason: 'Driver cannot act' }, expect: 401 });
  await call(`/admin/cash/${stuck.id}/resolve`, { token: admin.token, body: { decision: 'confirm', reason: 'no' }, expect: 400 });
  await call(`/admin/cash/${stuck.id}/resolve`, { token: admin.token, body: { decision: 'reinstate', reason: 'Not a decision' }, expect: 400 });
  const resolved = await call(`/admin/cash/${stuck.id}/resolve`, { token: admin.token, body: { decision: 'confirm', reason: 'Driver blocked; office counted the envelope', evidenceRef: 'SAFE-2026-114' } });
  assert.equal(resolved.status, 'confirmed');
  await call(`/admin/cash/${stuck.id}/resolve`, { token: admin.token, body: { decision: 'dispute', reason: 'Double tap must not repeat' }, expect: 409 });
  // (The driver-side double-move guard shares this CAS predicate; the blocked driver cannot call at all.)
  const row = db.prepare('SELECT resolved_by, resolution_note FROM cash_entries WHERE id = ?').get(stuck.id);
  assert.equal(row.resolved_by, admin.user.id, 'the resolution records its actor');
  assert.ok(row.resolution_note.includes('Driver blocked; office counted the envelope') && row.resolution_note.includes('SAFE-2026-114'), 'the resolution records its reason and evidence');
  await call(`/admin/users/${driver.user.id}`, { token: admin.token, body: { status: 'active' } });
  driver.token = (await call('/auth/login', { body: { phone: '0599300003', password: 'secret1' } })).token; // the block killed the session
  open = (await call('/driver/cash', { token: driver.token })).owedCents; // the resolved handover already settled its share

  const settle = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: driver.user.id, amountCents: open } });
  await call(`/driver/cash/${settle.id}/confirm`, { token: driver.token, body: { decision: 'confirm' } });
  assert.equal((await call('/driver/cash', { token: driver.token })).owedCents, 0);
  const charge = await call('/admin/cash/adjustment', { token: admin.token, body: {
    driverId: driver.user.id, amountCents: 100, intent: 'charge', reason: 'Office fuel charge', requestId: randomUUID(),
  } });
  assert.equal(charge.source, undefined, 'the explicit charge is recorded as a charge');
  const handovers = [];
  for (let i = 0; i < 2; i++) handovers.push(await call('/admin/cash/remittance', {
    token: admin.token, body: { driverId: driver.user.id, amountCents: 50 },
  }));
  // DRV-17: Wind pays two legs for a captain's return, including an office handback.
  let returned = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  returned = await call(`/jobs/${returned.id}/accept`, { token: driver.token, body: {} });
  returned = await advance(driver.token, await advance(driver.token, returned));
  await call(`/orders/${returned.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent' } });
  await call(`/admin/orders/${returned.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient not home' } });
  const { returnCode } = await call(`/orders/${returned.id}`, { token: customer.token });
  const returnProof = { expectedStatus: 'returning', requestId: randomUUID(), code: returnCode };
  const returnPath = `/orders/${returned.id}/advance`;
  assert.equal((await call(returnPath, { token: driver.token, body: returnProof })).status, 'returned');
  assert.equal((await call(returnPath, { token: driver.token, body: returnProof })).status, 'returned');
  await call(returnPath, { token: driver.token, body: { ...returnProof, requestId: randomUUID() }, expect: 409 });
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.commissionCents, 735 * 2, 'a return collected no fare, so it adds no commission (SRS DRV-17)');
  const returnPay = 2 * Math.round(returned.price * 100);
  assert.equal(cash.owedCents, 100 - returnPay);
  assert.equal(cash.pendingCents, 100);
  const blockedPayout = { driverId: driver.user.id, amountCents: 100 - cash.owedCents, intent: 'payout', reason: 'Office paid driver', requestId: randomUUID() };
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: blockedPayout, expect: 409 })).error, 'remittance_pending');
  await call(`/driver/cash/${handovers[0].id}/confirm`, { token: driver.token, body: { decision: 'dispute' } });
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: { ...blockedPayout, amountCents: 1 }, expect: 409 })).error, 'remittance_pending');
  await call(`/driver/cash/${handovers[1].id}/confirm`, { token: driver.token, body: { decision: 'confirm' } });
  cash = await call('/driver/cash', { token: driver.token });
  assert.deepEqual([cash.owedCents, cash.pendingCents], [50 - returnPay, 0]);
  const tripEntries = (balance, order) => balance.entries.filter(e => e.note === `Trip pay · أجر الرحلة · order ${order.id}`);
  const codePay = tripEntries(cash, returned);
  assert.deepEqual(codePay.map(e => [e.kind, e.amountCents, e.status]), [['adjustment', -returnPay, 'confirmed']]);
  let supportReturn = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  supportReturn = await call(`/jobs/${supportReturn.id}/accept`, { token: driver.token, body: {} });
  supportReturn = await advance(driver.token, await advance(driver.token, supportReturn));
  // An unknown failure type is refused; the new typed ones are accepted (PROD-06).
  await call(`/orders/${supportReturn.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'lost_in_space' }, expect: 400 });
  await call(`/orders/${supportReturn.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'access_blocked' } });
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: { action: 'reattempt', reason: 'Recipient asked to try again' } });
  await call(`/orders/${supportReturn.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'access_blocked' } });
  assert.equal((await call(`/orders/${supportReturn.id}`, { token: driver.token })).exceptionReason, 'access_blocked');
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient absent again' } });
  // The office leg follows who carried the goods: a missing carrier is refused before anything changes.
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', reason: 'Received at office' }, expect: 400 });
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_sender_return', carrier: 'captain', reason: 'Sender has it' }, expect: 400 });
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'driver', reason: 'Received at office' }, expect: 400 });
  assert.equal((await call(`/orders/${supportReturn.id}`, { token: admin.token })).status, 'returning', 'a refused confirmation changes nothing');
  const officeReturn = { action: 'confirm_office_return', carrier: 'captain', reason: 'Received at office' };
  const confirmedReturn = await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: officeReturn });
  assert.equal(Number(confirmedReturn.commission), 0, 'support-confirmed returns owe no commission, as code-confirmed returns (SRS DRV-17)');
  await call(`/admin/orders/${supportReturn.id}/resolve`, { token: admin.token, body: officeReturn, expect: 409 });
  cash = await call('/driver/cash', { token: driver.token });
  assert.equal(cash.commissionCents, 735 * 2);
  const officePay = 4 * Math.round(supportReturn.price * 100); // two attempts, return endpoint, then office
  assert.equal(cash.owedCents, 50 - returnPay - officePay);
  assert.deepEqual(tripEntries(cash, supportReturn).map(e => e.amountCents), [-officePay]);
  const earnings = await call('/driver/earnings', { token: driver.token });
  assert.equal(earnings.all.jobs, 4);
  assert.equal(earnings.all.tripPayCents, returnPay + officePay);
  // Staff, not the captain, brought an ordinary return to the office: the captain is paid the trip and the return leg only.
  let staffReturn = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  staffReturn = await call(`/jobs/${staffReturn.id}/accept`, { token: driver.token, body: {} });
  staffReturn = await advance(driver.token, await advance(driver.token, staffReturn));
  await call(`/orders/${staffReturn.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'access_blocked' } });
  await call(`/admin/orders/${staffReturn.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient unreachable' } });
  // Sol full review 21 Nov, item 1: a plain confirmation from a build older than this release gets the update screen, before any
  // change, as cash writes do (production fences a missing build too; tests elsewhere send none).
  const oldBuildConfirm = await fetch(`${base}/admin/orders/${staffReturn.id}/resolve`, { method: 'POST',
    headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json', 'X-Wind-Client': '10104' },
    body: JSON.stringify({ action: 'confirm_return', reason: 'Office received it' }) });
  assert.deepEqual([oldBuildConfirm.status, (await oldBuildConfirm.json()).error], [426, 'client_update_required']);
  assert.equal((await call(`/orders/${staffReturn.id}`, { token: admin.token })).status, 'returning');
  await call(`/admin/orders/${staffReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'staff', reason: 'Staff brought it to the office' } });
  const staffPay = 2 * Math.round(staffReturn.price * 100); // one attempt and the return leg, no office leg
  const carriers = await persistence.all("SELECT order_id, detail FROM security_events WHERE action = 'EXCEPTION_RESOLVED' AND order_id IN (?, ?) ORDER BY id", supportReturn.id, staffReturn.id);
  assert.deepEqual(carriers.map(r => JSON.parse(r.detail)).filter(d => d.handoff === 'office').map(d => d.carrier), ['captain', 'staff'], 'the audit records who carried the goods');
  assert.deepEqual(tripEntries(await call('/driver/cash', { token: driver.token }), staffReturn).map(e => e.amountCents), [-staffPay]);
  // Sol full review 21 Nov, item 2: support took the goods from the captain before the return, on SQLite. The captain is paid the
  // trip so far (one fare for one attempt), with no return leg, and the transfer is recorded as custody taken for this assignment.
  let supportTook = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  supportTook = await call(`/jobs/${supportTook.id}/accept`, { token: driver.token, body: {} });
  supportTook = await advance(driver.token, await advance(driver.token, supportTook));
  await call(`/orders/${supportTook.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'access_blocked' } });
  await call(`/admin/orders/${supportTook.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Support collects it' } });
  await call(`/admin/orders/${supportTook.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'support', reason: 'Support took it from the captain' } });
  assert.deepEqual(tripEntries(await call('/driver/cash', { token: driver.token }), supportTook).map(e => e.amountCents), [-Math.round(supportTook.price * 100)]);
  assert.ok(await persistence.one("SELECT 1 n FROM security_events WHERE order_id = ? AND action = 'CUSTODY_TAKEN'", supportTook.id), 'the transfer is recorded');
  // Sol recheck of PR #101, HIGH 1: support takes the goods from the captain mid-return and the office receives them later. Between
  // the two, the captain's valid return code no longer closes the order, the captain cannot be named as the office carrier, and the
  // captain is paid the trip so far once support closes it.
  let midReturn = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  midReturn = await call(`/jobs/${midReturn.id}/accept`, { token: driver.token, body: {} });
  midReturn = await advance(driver.token, await advance(driver.token, midReturn));
  await call(`/orders/${midReturn.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'access_blocked' } });
  await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient unreachable' } });
  assert.equal((await call(`/orders/${midReturn.id}`, { token: driver.token })).supportHasGoods, false);
  const { returnCode: midCode } = await call(`/orders/${midReturn.id}`, { token: customer.token });
  assert.match(midCode, /^\d{4}$/, 'the sender can read the code while the captain carries the return');
  const tookOver = await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token, body: { action: 'support_takeover', reason: 'Support met the captain at the checkpoint' } });
  assert.deepEqual([tookOver.status, tookOver.supportHasGoods], ['returning', true], 'the order keeps returning, with support holding it');
  assert.equal((await call(`/orders/${midReturn.id}`, { token: driver.token })).supportHasGoods, true, 'the captain sees support has the goods');
  const senderAfterTakeover = await call(`/orders/${midReturn.id}`, { token: customer.token });
  assert.equal(senderAfterTakeover.supportHasGoods, undefined, 'the sender sees no custody detail');
  assert.equal(senderAfterTakeover.returnCode, null, 'support now has the goods, so the sender no longer needs the code');
  assert.equal((await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token, body: { action: 'support_takeover', reason: 'Double submit' }, expect: 409 })).error, 'cannot_resolve');
  assert.equal((await call(`/orders/${midReturn.id}/advance`, { token: driver.token, body: { expectedStatus: 'returning', requestId: randomUUID(), code: midCode }, expect: 409 })).error, 'cannot_advance',
    'a valid captain code no longer closes the return');
  for (const carrier of ['captain', 'staff']) // neither carried it after support took it
    assert.equal((await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier, reason: 'Wrong carrier' }, expect: 409 })).error, 'cannot_resolve');
  assert.equal((await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token,
    body: { action: 'confirm_sender_return', reason: 'Wrong handoff' }, expect: 409 })).error, 'cannot_resolve');
  const chain = await call(`/orders/${midReturn.id}/custody`, { token: customer.token });
  assert.deepEqual(chain.steps.filter(s => s.kind === 'support_took_custody').map(({ kind, by, reason }) => ({ kind, by, reason })),
    [{ kind: 'support_took_custody', by: 'support', reason: undefined }], 'the sender sees the transfer without its private note');
  assert.deepEqual(tripEntries(await call('/driver/cash', { token: driver.token }), midReturn), [], 'nothing is paid before the office closes it');
  const intake = await call(`/admin/orders/${midReturn.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'support', reason: 'Support brought it to the office' } });
  assert.equal(intake.status, 'returned');
  assert.deepEqual(tripEntries(await call('/driver/cash', { token: driver.token }), midReturn).map(e => e.amountCents), [-Math.round(midReturn.price * 100)], 'the trip so far, no return leg');
  const custody = await persistence.all("SELECT actor_id, detail FROM security_events WHERE order_id = ? AND action = 'CUSTODY_TAKEN'", midReturn.id);
  assert.equal(custody.length, 1, 'one custody record, from the takeover');
  assert.deepEqual([custody[0].actor_id, JSON.parse(custody[0].detail).driverId, JSON.parse(custody[0].detail).reason], [admin.user.id, driver.user.id, 'Support met the captain at the checkpoint']);
  const takeoverAudit = await persistence.all("SELECT detail FROM security_events WHERE order_id = ? AND action = 'EXCEPTION_RESOLVED'", midReturn.id);
  assert.ok(takeoverAudit.some(r => JSON.parse(r.detail).action === 'support_takeover'), 'the takeover is audited');

  await checkCompletedReattempt({ call, persistence, input, driver, customer, admin });
  await checkPickupPay({ call, persistence, input, driver, other, customer, admin, liveWatcherCount });
  const creditBeforeCharge = (await call('/driver/cash', { token: driver.token })).owedCents;
  assert.ok(creditBeforeCharge < -100);
  const chargeInCredit = { driverId: driver.user.id, amountCents: 100, reason: 'Office fuel charge', intent: 'charge', requestId: randomUUID() };
  const charged = await call('/admin/cash/adjustment', { token: admin.token, body: chargeInCredit });
  assert.equal(charged.source, undefined);
  assert.deepEqual(await call('/admin/cash/adjustment', { token: admin.token, body: chargeInCredit }), charged);
  // Haiku r6 F3: the same request id with another reason is a conflict, not a replay of the old note.
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: { ...chargeInCredit, reason: 'Office fuel charge, corrected' }, expect: 409 })).error, 'idempotency_conflict');
  assert.equal((await call('/driver/cash', { token: driver.token })).owedCents, creditBeforeCharge + 100);
  // Sol R10-H2: a cashier bundle older than the cash protocol (build 10105) cannot see this build's pending request ids,
  // so its fresh writes get the update screen; the current build writes; same-id replay still answers the old bundle.
  const withBuild = (build, body) => fetch(`${base}/admin/cash/adjustment`, { method: 'POST',
    headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json', 'X-Wind-Client': build }, body: JSON.stringify(body) });
  const oldBundle = await withBuild('10104', { ...chargeInCredit, requestId: randomUUID() });
  assert.deepEqual([oldBundle.status, (await oldBundle.json()).error], [426, 'client_update_required']);
  assert.equal((await withBuild('10104', chargeInCredit)).status, 200, 'same-id replay answers an old bundle');
  const current = await withBuild('10105', { ...chargeInCredit, amountCents: 1, requestId: randomUUID() });
  assert.equal(current.status, 200);
  const remitOld = await fetch(`${base}/admin/cash/remittance`, { method: 'POST', headers: { Authorization: `Bearer ${admin.token}`,
    'Content-Type': 'application/json', 'X-Wind-Client': '10104' }, body: JSON.stringify({ driverId: driver.user.id, amountCents: 1, requestId: randomUUID() }) });
  assert.equal(remitOld.status, 426, 'remittances too: an old bundle cannot re-enter a pending handover under a new id');
  // Sol R25-M4: a current build cannot write a fresh handover or charge without a request id (a retry would write it twice).
  const unkeyedRemit = await fetch(`${base}/admin/cash/remittance`, { method: 'POST', headers: { Authorization: `Bearer ${admin.token}`,
    'Content-Type': 'application/json', 'X-Wind-Client': '10105' }, body: JSON.stringify({ driverId: driver.user.id, amountCents: 1 }) });
  assert.deepEqual([unkeyedRemit.status, (await unkeyedRemit.json()).error], [400, 'invalid_request_id']);
  const { requestId: _chargeId, ...unkeyedCharge } = chargeInCredit;
  const unkeyedChargeReply = await withBuild('10105', unkeyedCharge);
  assert.deepEqual([unkeyedChargeReply.status, (await unkeyedChargeReply.json()).error], [400, 'invalid_request_id']);
  assert.equal((await withBuild('10105', chargeInCredit)).status, 200, 'a keyed replay still answers the current build');
  // Haiku r6 F2: a payout names its reason like every adjustment.
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: driver.user.id, amountCents: 50, intent: 'payout', reason: '', requestId: randomUUID() }, expect: 400 })).error, 'invalid_input');
  const oldForm = { driverId: driver.user.id, amountCents: 100, reason: 'Payout for receipt 12', requestId: randomUUID() };
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: oldForm, expect: 426 })).error, 'client_update_required');
  const { requestId: _id, ...noRequestId } = oldForm;
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: { ...noRequestId, intent: 'payout' }, expect: 400 })).error, 'payout_request_id_required');
  for (const language of ['ar', 'en']) {
    assert.ok(copy[language].err_payout_request_id_required);
    assert.ok(copy[language].err_client_update_required);
  }
  // A receipt saved without a source can still replay after the admin app update.
  const retained = { ...oldForm, amountCents: 1, requestId: randomUUID() };
  const retainedId = Number((await persistence.run(`INSERT INTO cash_entries
    (driver_id, kind, amount_cents, note, status, recorded_by, created_at, request_id)
    VALUES (?, 'adjustment', ?, ?, 'confirmed', ?, ?, ?)`, retained.driverId, retained.amountCents, retained.reason,
    admin.user.id, Date.now(), retained.requestId)).lastInsertRowid);
  const replay = await call('/admin/cash/adjustment', { token: admin.token, body: retained });
  assert.equal(replay.id, retainedId);
  assert.equal(replay.source, undefined);
  assert.deepEqual(await call(`/admin/cash/commands/${retained.requestId}`, { token: admin.token }), { entry: replay });

  const credit = (await call('/driver/cash', { token: driver.token })).owedCents;
  const payoutBody = { driverId: driver.user.id, intent: 'payout', amountCents: -credit, reason: 'Office paid trip earnings' };
  await call('/admin/cash/adjustment', { token: admin.token, body: { ...payoutBody, amountCents: -credit + 1, requestId: randomUUID() }, expect: 400 });
  const bodies = [admin, secondCashier].map(actor => ({ actor, body: { ...payoutBody, requestId: randomUUID() } }));
  const results = await Promise.all(bodies.map(({ actor, body }) => fetch(`${base}/admin/cash/adjustment`, {
    method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
  const winner = results.findIndex(result => result.status === 200);
  const payout = await results[winner].json();
  assert.equal(payout.source, 'payout');
  assert.equal(payout.note, payoutBody.reason);
  assert.match(payout.reference, /^P-/);
  assert.deepEqual(await call('/admin/cash/adjustment', { token: bodies[winner].actor.token, body: bodies[winner].body }), payout);
  // Haiku r8 N7: a payout resent under its id with another reason is a different request too.
  assert.equal((await call('/admin/cash/adjustment', { token: bodies[winner].actor.token, body: { ...bodies[winner].body, reason: 'Office paid trip earnings, corrected' }, expect: 409 })).error, 'idempotency_conflict');
  assert.equal((await call('/driver/cash', { token: driver.token })).owedCents, 0);
  const stale = { ...payoutBody, requestId: randomUUID() };
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: stale, expect: 400 })).error, 'invalid_amount');
  assert.equal((await call('/admin/cash/adjustment', { token: admin.token, body: { ...oldForm, requestId: randomUUID() }, expect: 426 })).error, 'client_update_required');
  const { intent: _intent, ...withAlias } = bodies[winner].body;
  assert.deepEqual(await call('/admin/cash/adjustment', { token: bodies[winner].actor.token, body: { ...withAlias, source: 'payout' } }), payout);
  await call('/me/delete', { token: driver.token, body: { password: 'secret1' } }); // settled drivers may leave

  // ---- Cash cap: a driver who would owe Wind more than driverCashCap (₪) cannot take another job until a handover ----
  // Counts what is owed plus the commission on jobs in hand (Wolt, Careem and Cedar GO cap courier cash the same way).
  let otherCash = await call('/driver/cash', { token: other.token });
  assert.equal(otherCash.capCents, Math.round(standard.driverCashCap * 100), 'the default cap is reported');
  const startExposure = otherCash.exposureCents;
  await call('/admin/settings', { token: admin.token, body: { driverCashCap: (startExposure + 735 + 100) / 100 } }); // room for exactly one job
  await call('/admin/settings', { token: other.token, body: { driverCashCap: 5000 }, expect: 403 });
  await call('/admin/settings', { token: admin.token, body: { driverCashCap: 5001 }, expect: 400 });
  const newOrder = () => call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  let held = await call(`/jobs/${(await newOrder()).id}/accept`, { token: other.token, body: {} });
  otherCash = await call('/driver/cash', { token: other.token });
  assert.equal(otherCash.exposureCents, startExposure + 735, 'a job in hand counts before it is finished');
  const waiting = await newOrder();
  const refused = await call(`/jobs/${waiting.id}/accept`, { token: other.token, body: {}, expect: 409 });
  assert.equal(refused.error, 'cash_cap_exceeded');
  const second = await call('/auth/register', { body: { phone: '0599300029', name: 'Nour', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${second.user.id}/approve`, { token: admin.token, body: {} });
  // The captain lost the reply to the accept and taps again: the job is still theirs, even at the cash limit, and nothing is counted twice.
  // Two at once behave the same. Another captain still cannot take it.
  for (const again of await Promise.all([1, 2].map(() => call(`/jobs/${held.id}/accept`, { token: other.token, body: {} }))))
    assert.deepEqual([again.id, again.driverId, again.status, again.price], [held.id, other.user.id, 'assigned', held.price]);
  assert.equal((await call('/driver/cash', { token: other.token })).exposureCents, startExposure + 735);
  await call(`/jobs/${held.id}/accept`, { token: second.token, body: {}, expect: 404 });
  const doubleTap = await newOrder();
  await call('/admin/settings', { token: admin.token, body: { driverCashCap: 1000 } });
  for (const taken of await Promise.all([1, 2].map(() => call(`/jobs/${doubleTap.id}/accept`, { token: second.token, body: {} }))))
    assert.equal(taken.driverId, second.user.id, 'a double tap on a new job takes it once and both replies say so');
  await call(`/orders/${doubleTap.id}/release`, { token: second.token, body: {} });
  await call(`/jobs/${doubleTap.id}/accept`, { token: second.token, body: {}, expect: 404 });
  await call(`/orders/${doubleTap.id}/cancel`, { token: customer.token, body: {} });
  await call('/admin/settings', { token: admin.token, body: { driverCashCap: (startExposure + 735 + 100) / 100 } });
  assert.equal((await call(`/orders/${waiting.id}`, { token: customer.token })).status, 'searching', 'a refused accept leaves the job for others');
  held = await advance(other.token, await advance(other.token, held));
  held = await advance(other.token, held, { code: (await call(`/orders/${held.id}`, { token: customer.token })).handoverCode });
  otherCash = await call('/driver/cash', { token: other.token });
  assert.equal(otherCash.exposureCents, startExposure + 735, 'finishing moves the commission from in hand to owed, not away');
  assert.equal((await call(`/jobs/${waiting.id}/accept`, { token: other.token, body: {}, expect: 409 })).error, 'cash_cap_exceeded');
  const capHandover = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: other.user.id, amountCents: otherCash.owedCents } });
  assert.equal((await call(`/jobs/${waiting.id}/accept`, { token: other.token, body: {}, expect: 409 })).error, 'cash_cap_exceeded'); // pending: only a confirmed handover counts
  await call(`/driver/cash/${capHandover.id}/confirm`, { token: other.token, body: { decision: 'confirm' } });
  assert.equal((await call(`/jobs/${waiting.id}/accept`, { token: other.token, body: {} })).status, 'assigned', 'after the handover the driver works again');

  // ---- WP-01: door cash and typed variance are evidence only; commission and the owed maths do not move ----
  await call('/admin/settings', { token: admin.token, body: { driverCashCap: 5000 } });
  const dueCents = 4900; // the ₪49 parcel, no discount
  const toTransit = async () => {
    const o = await call(`/jobs/${(await newOrder()).id}/accept`, { token: other.token, body: {} });
    return advance(other.token, await advance(other.token, o));
  };
  const finish = async (extra, expect) => {
    const o = await toTransit();
    const { handoverCode } = await call(`/orders/${o.id}`, { token: customer.token });
    const done = await call(`/orders/${o.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: handoverCode, ...extra }, expect });
    return { o, handoverCode, done };
  };
  const adminView = id => call(`/orders/${id}`, { token: admin.token });
  const owedNow = async () => (await call('/driver/cash', { token: other.token })).owedCents;
  let owed = await owedNow();
  const exact = await finish({ collectedCents: dueCents });
  assert.equal(exact.done.status, 'completed');
  assert.deepEqual((await adminView(exact.o.id)).collected, { cents: dueCents, reason: null });
  const owedExact = await owedNow() - owed;
  assert.equal(owedExact, Math.round(exact.done.commission * 100), 'owed rises by the commission only');
  owed = await owedNow();
  const short = await finish({ collectedCents: 4000, varianceReason: 'PARTIAL_PAYMENT' });
  assert.deepEqual((await adminView(short.o.id)).collected, { cents: 4000, reason: 'PARTIAL_PAYMENT' });
  assert.deepEqual(short.done.collected, { cents: 4000, reason: 'PARTIAL_PAYMENT' }, 'the driver sees what they recorded');
  assert.equal(await owedNow() - owed, owedExact, 'a short payment changes neither commission nor owed');
  assert.equal(short.done.commission, exact.done.commission);
  owed = await owedNow();
  const over = await finish({ collectedCents: 5200, varianceReason: 'INCORRECT_CASH' });
  assert.deepEqual((await adminView(over.o.id)).collected, { cents: 5200, reason: 'INCORRECT_CASH' });
  assert.equal(await owedNow() - owed, owedExact, 'an overpayment changes neither commission nor owed');
  assert.equal(over.done.commission, exact.done.commission);
  assert.equal('collected' in await call(`/orders/${over.o.id}`, { token: customer.token }), false, 'the customer never receives the door-cash record');
  // Refusals: a difference needs a listed reason; amounts are non-negative integers; the order stays in transit.
  const blocked = await toTransit();
  const blockedCode = (await call(`/orders/${blocked.id}`, { token: customer.token })).handoverCode;
  for (const extra of [{ collectedCents: 4000 }, { collectedCents: 4000, varianceReason: 'nope' }, { collectedCents: dueCents, varianceReason: 'OTHER_ADMIN_REVIEW' },
    { collectedCents: -1, varianceReason: 'OTHER_ADMIN_REVIEW' }, { collectedCents: 40.5, varianceReason: 'OTHER_ADMIN_REVIEW' }, { collectedCents: '4000', varianceReason: 'OTHER_ADMIN_REVIEW' },
    { varianceReason: 'OTHER_ADMIN_REVIEW' }, { collectedCents: 100_000_001, varianceReason: 'OTHER_ADMIN_REVIEW' },
    // A11 direction rule: over-collection takes only INCORRECT_CASH/OTHER_ADMIN_REVIEW; did-not-pay means 0; partial means > 0.
    { collectedCents: 5200, varianceReason: 'PARTIAL_PAYMENT' }, { collectedCents: 5200, varianceReason: 'APPROVED_DISCOUNT' },
    { collectedCents: 4000, varianceReason: 'CUSTOMER_DID_NOT_PAY' }, { collectedCents: 0, varianceReason: 'PARTIAL_PAYMENT' },
    { collectedCents: 4000, varianceReason: 'customer_short' }])
    assert.equal((await call(`/orders/${blocked.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: blockedCode, ...extra }, expect: 400 })).error, 'invalid_input', JSON.stringify(extra));
  assert.equal((await call(`/orders/${blocked.id}`, { token: other.token })).status, 'in_transit');
  const unpaid = await finish({ collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' });
  assert.deepEqual((await adminView(unpaid.o.id)).collected, { cents: 0, reason: 'CUSTOMER_DID_NOT_PAY' }, 'nothing taken is recorded, not refused');
  const unpaidLeft = await checkUnpaidFare({ call, admin, captain: other, customer, persistence, finish, paid: exact.o.id, short: short.o.id, fareCents: dueCents, commissionCents: owedExact });
  const restoredAt = db.prepare("SELECT created_at FROM security_events WHERE action = 'FARE_PAID_LATER'").get().created_at;
  const paidShift = reconcileShift(process.env.DB_PATH, restoredAt, restoredAt + 1);
  assert.equal(paidShift.totals.shiftCommCents, owedExact, 'commission belongs to the shift recording payment');
  // The fields mean nothing before delivery.
  const early = await call(`/jobs/${(await newOrder()).id}/accept`, { token: other.token, body: {} });
  assert.equal((await call(`/orders/${early.id}/advance`, { token: other.token, body: { expectedStatus: 'assigned', requestId: randomUUID(), collectedCents: dueCents }, expect: 400 })).error, 'invalid_input');
  // Replay: the same request id returns the stored outcome and never applies twice.
  const replayId = randomUUID(), replayBody = { expectedStatus: 'in_transit', requestId: replayId, code: blockedCode, collectedCents: 4500, varianceReason: 'PARTIAL_PAYMENT' };
  const replayFirst = await call(`/orders/${blocked.id}/advance`, { token: other.token, body: replayBody });
  const again = await call(`/orders/${blocked.id}/advance`, { token: other.token, body: replayBody });
  assert.equal(again.completedAt, replayFirst.completedAt);
  assert.deepEqual(again.collected, { cents: 4500, reason: 'PARTIAL_PAYMENT' });
  await call(`/orders/${blocked.id}/advance`, { token: other.token, body: { ...replayBody, collectedCents: 4600 }, expect: 409 }); // same id, other payload
  // Only the assigned driver may record it.
  const roleOrder = await toTransit();
  const roleBody = { expectedStatus: 'in_transit', requestId: randomUUID(), collectedCents: dueCents };
  await call(`/orders/${roleOrder.id}/advance`, { token: customer.token, body: roleBody, expect: 403 });
  await call(`/orders/${roleOrder.id}/advance`, { token: admin.token, body: roleBody, expect: 403 });
  const third = await call('/auth/register', { body: { phone: '0599300006', name: 'Rami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${third.user.id}/approve`, { token: admin.token, body: {} });
  await call(`/orders/${roleOrder.id}/advance`, { token: third.token, body: { ...roleBody, requestId: randomUUID() }, expect: 404 }); // another driver cannot even see the order
  // Orders completed without the fields (older apps) stay valid and carry no record.
  const legacy = await finish({});
  assert.equal('collected' in await adminView(legacy.o.id), false);
  // A11 boundaries: the largest amount is accepted with a reason, and an exact amount may state no reason (null is absent).
  const ceiling = await finish({ collectedCents: 100_000_000, varianceReason: 'INCORRECT_CASH' });
  assert.deepEqual((await adminView(ceiling.o.id)).collected, { cents: 100_000_000, reason: 'INCORRECT_CASH' });
  const nullReason = await finish({ collectedCents: dueCents, varianceReason: null });
  assert.deepEqual((await adminView(nullReason.o.id)).collected, { cents: dueCents, reason: null });
  // A11 discounted parcel: the expected amount is the fare minus the recorded promo, so the exact payment is ₪44, not ₪49.
  await call('/admin/promos', { token: admin.token, body: { code: 'DOOR5', amount: 5, maxUses: 5, days: 7 } });
  let promoted = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), promoCode: 'DOOR5', expectedDiscount: 5 } });
  promoted = await call(`/jobs/${promoted.id}/accept`, { token: other.token, body: {} });
  promoted = await advance(other.token, await advance(other.token, promoted));
  const promotedCode = (await call(`/orders/${promoted.id}`, { token: customer.token })).handoverCode;
  const promotedAdvance = (extra, expect, requestId = randomUUID()) => call(`/orders/${promoted.id}/advance`, { token: other.token,
    body: { expectedStatus: 'in_transit', requestId, code: promotedCode, ...extra }, expect });
  await promotedAdvance({ collectedCents: dueCents }, 400); // the undiscounted ₪49 is not what is due
  await promotedAdvance({ collectedCents: 4900, varianceReason: 'PARTIAL_PAYMENT' }, 400); // over the due amount is never a partial payment
  await promotedAdvance({ collectedCents: 4400, varianceReason: 'tip' }, 400); // exact takes no reason, and 'tip' is not on the list
  assert.equal((await call(`/orders/${promoted.id}`, { token: other.token })).status, 'in_transit');
  const doneRequest = randomUUID();
  const promotedDone = await promotedAdvance({ collectedCents: 4400 }, 200, doneRequest);
  assert.equal(promotedDone.status, 'completed');
  assert.deepEqual((await adminView(promoted.id)).collected, { cents: 4400, reason: null });
  const door = db.prepare('SELECT door_expected_cents, door_collected_by, door_request_id FROM orders WHERE id = ?').get(promoted.id);
  assert.equal(door.door_expected_cents, 4400, 'the record names the expected amount after the discount');
  assert.equal(door.door_collected_by, other.user.id, 'the record names the collecting driver');
  assert.equal(door.door_request_id, doneRequest, 'the record names the replay identity of the advance');
  // A11 write-once: after collection none of the five door columns can change, on any path.
  for (const [column, value] of [['collected_cents', 1], ['variance_reason', 'INCORRECT_CASH'], ['door_expected_cents', 1],
    ['door_collected_by', customer.user.id], ['door_request_id', randomUUID()]])
    assert.throws(() => db.prepare(`UPDATE orders SET ${column} = ? WHERE id = ?`).run(value, promoted.id), /door cash is write-once/, column);
  db.prepare('UPDATE orders SET updated_at = updated_at WHERE id = ?').run(promoted.id); // other columns stay writable

  // ---- SHIP-04 & 7 Dec cashPayer: parcel pickup code + sender-paid cash at pickup + recipient-paid cash at delivery ----
  const senderParcel = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'sender' } });
  assert.match(senderParcel.pickupCode, /^\d{4}$/, 'sender sees the 4-digit parcel pickup code');
  assert.notEqual(senderParcel.pickupCode, senderParcel.handoverCode, 'pickup code is distinct from delivery handover code');
  assert.equal('pickupCode' in await adminView(senderParcel.id), false, 'admin never sees the sender pickup code');
  const senderAccepted = await call(`/jobs/${senderParcel.id}/accept`, { token: other.token, body: {} });
  assert.equal('pickupCode' in senderAccepted, false, 'driver never sees the sender pickup code');
  assert.equal(senderAccepted.pickupCodeRequired, true, 'assigned captain knows a pickup code is required');
  const shareSender = await call(`/orders/${senderParcel.id}/share`, { token: customer.token, body: {} });
  const trackedSender = await call(shareSender.path);
  assert.equal('pickupCode' in trackedSender, false, 'public tracking never leaks pickup code');
  await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'assigned', requestId: randomUUID(), collectedCents: dueCents }, expect: 400 });
  const senderAtPickup = await advance(other.token, senderAccepted);
  assert.equal(senderAtPickup.status, 'at_pickup');
  const wrongPickup = senderParcel.pickupCode === '0000' ? '0001' : '0000';
  for (let i = 0; i < 5; i++)
    assert.equal((await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: i === 0 ? senderParcel.handoverCode : wrongPickup, collectedCents: dueCents }, expect: 400 })).error, 'wrong_code');
  assert.equal((await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: senderParcel.pickupCode, collectedCents: dueCents }, expect: 409 })).error, 'proof_locked', '5 wrong pickup codes lock the order');
  await call(`/admin/orders/${senderParcel.id}/proof-reset`, { token: admin.token, body: { reason: 'Sender confirmed pickup code with support' } });
  const elsewhere = { city: 'jenin', note: 'Another door', point: null };
  assert.equal((await call(`/orders/${senderParcel.id}`, { token: customer.token })).canChangeDestination, true);
  const earlyQuote = await call(`/orders/${senderParcel.id}/destination/quote`, { token: customer.token, body: elsewhere });
  const pickupReqId = randomUUID();
  const senderInTransit = await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: pickupReqId, code: senderParcel.pickupCode.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]), collectedCents: dueCents } });
  assert.equal(senderInTransit.status, 'in_transit');
  assert.deepEqual(senderInTransit.collected, { cents: dueCents, reason: null }, 'sender-paid parcel records door cash at pickup');
  // The fare is already paid and nothing is collected at the door, so the destination and its fare can no longer change in the app.
  assert.equal((await call(`/orders/${senderParcel.id}`, { token: customer.token })).canChangeDestination, false);
  assert.equal((await call(`/orders/${senderParcel.id}/destination/quote`, { token: customer.token, body: elsewhere, expect: 409 })).error, 'destination_unavailable');
  assert.equal((await call(`/orders/${senderParcel.id}/destination/propose`, { token: customer.token, body: { id: earlyQuote.id }, expect: 409 })).error, 'order_changed');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM proof_attempts WHERE order_id = ?').get(senderParcel.id).n, 0, 'pickup clears proof_attempts before delivery');
  // Replay of pickup advance stays idempotent; delivery rejects duplicate door cash and preserves pickup cash under write-once trigger.
  assert.equal((await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: pickupReqId, code: senderParcel.pickupCode.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]), collectedCents: dueCents } })).status, 'in_transit');
  assert.equal((await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: senderParcel.handoverCode, collectedCents: dueCents }, expect: 400 })).error, 'invalid_input', 'sender-paid parcel rejects cash fields at delivery');
  const senderCompleted = await call(`/orders/${senderParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: senderParcel.handoverCode } });
  assert.equal(senderCompleted.status, 'completed');
  assert.deepEqual((await adminView(senderParcel.id)).collected, { cents: dueCents, reason: null }, 'pickup door cash survives completion untouched');
  // A sender who paid nothing at pickup: the parcel is delivered all the same, and Wind drops its commission then.
  await call('/admin/promos', { token: admin.token, body: { code: 'SEND5', amount: 5, maxUses: 5, days: 7 } });
  const senderNone = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'sender', promoCode: 'SEND5', expectedDiscount: 5 } });
  const promoOwed = await owedNow(), promoEarned = (await call('/driver/earnings', { token: other.token })).all.net;
  await advance(other.token, await call(`/jobs/${senderNone.id}/accept`, { token: other.token, body: {} }));
  await call(`/orders/${senderNone.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: senderNone.pickupCode, collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' } });
  assert.equal('fareUnpaid' in await adminView(senderNone.id), false, 'nothing is dropped before the delivery');
  const senderNoneDone = await call(`/orders/${senderNone.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: senderNone.handoverCode } });
  assert.deepEqual([senderNoneDone.commission, senderNoneDone.fareUnpaid], [0, { commissionCents: owedExact }]);
  assert.equal(await owedNow() - promoOwed, -500, "Wind's promo is still the captain's");
  assert.equal(Math.round(((await call('/driver/earnings', { token: other.token })).all.net - promoEarned) * 100), 500, 'and it is all they earned');

  // Sender-paid parcel that later returns also preserves its write-once pickup door cash without tripping the trigger.
  const senderRet = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'sender' } });
  const senderRetAtPickup = await advance(other.token, await call(`/jobs/${senderRet.id}/accept`, { token: other.token, body: {} }));
  await call(`/orders/${senderRet.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: senderRet.pickupCode, collectedCents: dueCents } });
  await call(`/orders/${senderRet.id}/exception`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'No answer' } });
  await call(`/admin/orders/${senderRet.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Return to sender' } });
  const returningView = await call(`/orders/${senderRet.id}`, { token: customer.token });
  assert.deepEqual(returningView.returnCash, { cents: dueCents, from: 'captain' }, 'the sender sees the cash that comes back with the parcel');
  assert.equal(returningView.collected, undefined, 'the door-cash record itself stays with the captain and support');
  assert.deepEqual((await call(`/orders/${senderRet.id}`, { token: other.token })).returnCash, { cents: dueCents, from: 'captain' });
  const owedBefore = (await call('/driver/cash', { token: other.token })).owedCents;
  const senderRetCode = returningView.returnCode;
  const senderReturned = await call(`/orders/${senderRet.id}/advance`, { token: other.token, body: { expectedStatus: 'returning', requestId: randomUUID(), code: senderRetCode } });
  assert.equal(senderReturned.status, 'returned');
  assert.deepEqual((await adminView(senderRet.id)).collected, { cents: dueCents, reason: null }, 'pickup door cash survives return untouched');
  // The captain gives the fare back with the parcel, so Wind's books carry only his pay for the trip and the return leg.
  const fareCents = Math.round(senderRet.price * 100);
  assert.equal((await call('/driver/cash', { token: other.token })).owedCents, owedBefore - 2 * fareCents, 'a handback adds no debt');
  assert.deepEqual((await call(`/orders/${senderRet.id}`, { token: customer.token })).returnCash, { cents: dueCents, from: 'captain' });

  // The same parcel left at the office: the captain still holds the fare, so he owes it, and the office pays the sender.
  const officeRet = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'sender' } });
  await advance(other.token, await call(`/jobs/${officeRet.id}/accept`, { token: other.token, body: {} }));
  await call(`/orders/${officeRet.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: officeRet.pickupCode, collectedCents: dueCents } });
  await call(`/orders/${officeRet.id}/exception`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'No answer' } });
  await call(`/admin/orders/${officeRet.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Return to sender' } });
  const beforeOffice = (await call('/driver/cash', { token: other.token })).owedCents;
  await call(`/admin/orders/${officeRet.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'captain', reason: 'Received at office' } });
  assert.equal((await call('/driver/cash', { token: other.token })).owedCents, beforeOffice - 3 * fareCents + dueCents, 'the fare he still holds is owed to Wind');
  await call(`/admin/orders/${officeRet.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'captain', reason: 'Received at office' }, expect: 409 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cash_entries WHERE order_id = ? AND source IS NULL').get(officeRet.id).n, 1, 'the fare is charged once');
  for (const token of [customer.token, admin.token])
    assert.deepEqual((await call(`/orders/${officeRet.id}`, { token })).returnCash, { cents: dueCents, from: 'office' });

  // A sender who paid nothing at pickup: the return is recorded at zero, and nobody owes anybody the fare.
  const unpaidRet = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'sender' } });
  await advance(other.token, await call(`/jobs/${unpaidRet.id}/accept`, { token: other.token, body: {} }));
  await call(`/orders/${unpaidRet.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: unpaidRet.pickupCode, collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' } });
  await call(`/orders/${unpaidRet.id}/exception`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'absent', note: 'No answer' } });
  await call(`/admin/orders/${unpaidRet.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Return to sender' } });
  await call(`/admin/orders/${unpaidRet.id}/resolve`, { token: admin.token, body: { action: 'confirm_office_return', carrier: 'captain', reason: 'Received at office' } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cash_entries WHERE order_id = ? AND source IS NULL').get(unpaidRet.id).n, 0, 'no fare, no charge');
  assert.deepEqual(db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'RETURN_CASH'").all(unpaidRet.id).map(row => JSON.parse(row.detail)), [{ cents: 0, from: 'office' }]);
  assert.equal((await call(`/orders/${unpaidRet.id}`, { token: customer.token })).returnCash, undefined);

  // Recipient-paid parcel requires pickup code at pickup, refuses cash at pickup, and collects door cash at delivery.
  const recipParcel = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), cashPayer: 'recipient' } });
  assert.match(recipParcel.pickupCode, /^\d{4}$/);
  const recipAtPickup = await advance(other.token, await call(`/jobs/${recipParcel.id}/accept`, { token: other.token, body: {} }));
  assert.equal((await call(`/orders/${recipParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: recipParcel.pickupCode, collectedCents: dueCents }, expect: 400 })).error, 'invalid_input', 'recipient-paid parcel rejects cash at pickup');
  const recipInTransit = await call(`/orders/${recipParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: recipParcel.pickupCode } });
  assert.equal(recipInTransit.status, 'in_transit');
  const recipDone = await call(`/orders/${recipParcel.id}/advance`, { token: other.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: recipParcel.handoverCode, collectedCents: dueCents } });
  assert.equal(recipDone.status, 'completed');
  assert.deepEqual((await adminView(recipParcel.id)).collected, { cents: dueCents, reason: null });

  // An adjustment has no reference; its receipt still names the entry for the admin who recorded it.
  const fresh = await call('/auth/register', { body: { phone: '0599300019', name: 'Nour', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${fresh.user.id}/approve`, { token: admin.token, body: {} });
  const adjusted = { driverId: fresh.user.id, amountCents: 200, intent: 'charge', reason: 'Fuel advance correction', requestId: randomUUID() };
  const adjustment = await call('/admin/cash/adjustment', { token: admin.token, body: adjusted });
  const adjustmentReceipt = (await call(`/admin/cash/commands/${adjusted.requestId}`, { token: admin.token, method: 'GET' })).entry;
  assert.deepEqual([adjustmentReceipt.id, adjustmentReceipt.kind, adjustmentReceipt.reference], [adjustment.id, 'adjustment', null]);
  // Settled returns are not stranded cash, and the shift report agrees with the app for every captain.
  assert.ok(db.prepare("SELECT 1 FROM security_events WHERE action = 'RETURN_CASH'").get());
  const settled = db.prepare("SELECT id, driver_id FROM orders WHERE cash_payer = 'sender' AND collected_cents > 0 AND status = 'returned' AND id IN (SELECT order_id FROM security_events WHERE action = 'RETURN_CASH')").all();
  assert.ok(settled.length > 0);
  const shift = await assertShiftMatchesApp(call, admin.token, process.env.DB_PATH);
  const inHand = db.prepare("SELECT COALESCE(SUM(collected_cents), 0) n FROM orders WHERE driver_id IS NOT NULL AND cash_payer = 'sender' AND status NOT IN ('completed', 'returned')").get().n;
  assert.equal(shift.totals.strandedSenderCashCents, inHand);
  const heldFare = db.prepare("SELECT order_id AS id FROM cash_entries WHERE note LIKE 'Sender fare held order %'").get().id;
  assertDamageCaught(process.env.DB_PATH, [
    ['commission', senderParcel.id, 'UPDATE orders SET commission = commission + 0.01 WHERE id = ?'],
    ['door_expected', senderParcel.id, 'UPDATE orders SET door_expected_cents = door_expected_cents + 1 WHERE id = ?'],
    ['door_reason', senderParcel.id, 'UPDATE orders SET collected_cents = collected_cents - 1 WHERE id = ?'],
    ['door_reason', senderParcel.id, "UPDATE orders SET collected_cents = 1000, variance_reason = 'CUSTOMER_DID_NOT_PAY' WHERE id = ?"],
    ['unpaid_commission', unpaidLeft, 'UPDATE orders SET commission = 7.35 WHERE id = ?'],
    ['unpaid_commission', unpaidLeft, 'UPDATE orders SET commission = NULL WHERE id = ?'],
    ['return_commission', heldFare, 'UPDATE orders SET commission = 1 WHERE id = ?'],
    ['return_cash', heldFare, "UPDATE security_events SET detail = 'broken' WHERE action = 'RETURN_CASH' AND order_id = ?"],
    ['return_cash_held', heldFare, "UPDATE cash_entries SET amount_cents = amount_cents - 1 WHERE note LIKE 'Sender fare held%' AND order_id = ?"],
  ]);
  console.log('cash: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
