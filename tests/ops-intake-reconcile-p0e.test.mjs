// P0-E (E49, E31-E32): 1-click runtime intake pause/resume, lost-reply replay & active-custody continuity,
// and zero-agorot read-only shift reconciliation CLI verification.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { reconcileShift } from '../scripts/shift-reconcile.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-p0e-'));
const dbPath = join(dir, 'wind.db');
const partnerKey = 'p0e-partner-key-0123456789abcdef0123456789abcdef';
process.env.DB_PATH = dbPath;
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.SOUQ_PARTNER_KEY = partnerKey;

const { server, shutdown, db, promote } = await import('../server/main.ts');

let base = '';
const req = async (method, path, body, token, headers = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, json };
};

const register = async (phone, name, role = 'customer', vehicle = undefined) => {
  const r = await req('POST', '/api/auth/register', { phone, name, password: 'Password123!', role, ...(vehicle ? { vehicle } : {}) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  base = `http://127.0.0.1:${addr.port}`;

  const shiftStart = Date.now() - 1_000;
  const adminReg = await register('0599100001', 'Owner Admin', 'customer');
  await promote('0599100001');
  const adminLogin = await req('POST', '/api/auth/login', { phone: '0599100001', password: 'Password123!' });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.json.token;

  const customer = await register('0599100002', 'Sender One', 'customer');
  const driver = await register('0599100003', 'Captain One', 'driver', 'car');
  const approve = await req('PATCH', `/api/admin/users/${driver.user.id}`, { status: 'active' }, adminToken);
  assert.equal(approve.status, 200);
  const driverLogin = await req('POST', '/api/auth/login', { phone: '0599100003', password: 'Password123!' });
  const driverToken = driverLogin.json.token;

  // 1. Default intake state is open and capabilities omits intakePaused (backwards-compatible with vc77/fixtures).
  assert.equal(customer.capabilities.intakePaused, undefined);
  const initial = await req('GET', '/api/admin/intake', undefined, adminToken);
  assert.equal(initial.status, 200);
  assert.equal(initial.json.paused, false);
  // Customer cannot read or mutate intake.
  assert.equal((await req('GET', '/api/admin/intake', undefined, customer.token)).status, 403);
  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: 'weather stop' }, customer.token)).status, 403);

  // 2. Book one parcel before pause (with requestId) and one partner order (with externalRef) to prove replays & active work stay live.
  const price = await req('POST', '/api/price', { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, customer.token);
  assert.equal(price.status, 200);
  const reqId = randomUUID();
  const parcelPayload = {
    requestId: reqId,
    service: 'parcel',
    pickupCity: 'ramallah',
    dropoffCity: 'nablus',
    option: 'small',
    pickupNote: 'Main square',
    dropoffNote: 'Clock tower',
    detail: 'Envelope',
    contact: '0599100002',
    recipientName: 'Receiver',
    recipientPhone: '0599100099',
    quotedPrice: price.json.price,
  };
  const booked = await req('POST', '/api/orders', parcelPayload, customer.token);
  assert.equal(booked.status, 200, JSON.stringify(booked.json));
  const orderId = booked.json.id;

  const partnerQuote = await req('POST', '/api/partner/quotes', { pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, undefined, { 'x-partner-key': partnerKey });
  assert.equal(partnerQuote.status, 200);
  const partnerPayload = {
    externalRef: 'souq-p0e-001',
    pickupCity: 'ramallah',
    dropoffCity: 'nablus',
    option: 'small',
    pickupNote: 'Store 1',
    dropoffNote: 'Buyer 1',
    detail: 'Box',
    contact: '0599100002',
    recipientName: 'Buyer',
    recipientPhone: '0599100088',
    quotedPrice: partnerQuote.json.price,
  };
  const partnerOrder = await req('POST', '/api/partner/orders', partnerPayload, undefined, { 'x-partner-key': partnerKey });
  assert.equal(partnerOrder.status, 200, JSON.stringify(partnerOrder.json));

  // 3. Validation on POST /api/admin/intake: short reason, control chars (even leading/trailing), phone number in reason, and CAS mismatch rejected.
  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: 'no' }, adminToken)).status, 400);
  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: '\nCheckpoint closure' }, adminToken)).status, 400);
  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: 'Call 0599123456 now' }, adminToken)).status, 400);
  assert.equal((await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: true, reason: 'Checkpoint closure' }, adminToken)).status, 409);

  // 4. Pause intake in 1 click without restart.
  const paused = await req('POST', '/api/admin/intake', { action: 'pause', expectedPaused: false, reason: 'Checkpoint closure across Ramallah-Nablus' }, adminToken);
  assert.equal(paused.status, 200, JSON.stringify(paused.json));
  assert.equal(paused.json.paused, true);
  assert.equal(paused.json.openSearching, 2);
  assert.equal(paused.json.reason, 'Checkpoint closure across Ramallah-Nablus');

  // /api/me now advertises capabilities.intakePaused = true.
  const mePaused = await req('GET', '/api/me', undefined, customer.token);
  assert.equal(mePaused.status, 200);
  assert.equal(mePaused.json.capabilities.intakePaused, true);

  // 5. Fresh bookings & quotes return 503 intake_paused with Retry-After: 300.
  const freshPrice = await req('POST', '/api/price', { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, customer.token);
  assert.equal(freshPrice.status, 503);
  assert.equal(freshPrice.json.error, 'intake_paused');
  assert.equal(freshPrice.headers.get('retry-after'), '300');

  const freshOrder = await req('POST', '/api/orders', { ...parcelPayload, requestId: randomUUID() }, customer.token);
  assert.equal(freshOrder.status, 503);
  assert.equal(freshOrder.json.error, 'intake_paused');

  const freshPartnerQuote = await req('POST', '/api/partner/quotes', { pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, undefined, { 'x-partner-key': partnerKey });
  assert.equal(freshPartnerQuote.status, 503);
  assert.equal(freshPartnerQuote.json.error, 'intake_paused');

  const freshPartnerOrder = await req('POST', '/api/partner/orders', { ...partnerPayload, externalRef: 'souq-p0e-002' }, undefined, { 'x-partner-key': partnerKey });
  assert.equal(freshPartnerOrder.status, 503);
  assert.equal(freshPartnerOrder.json.error, 'intake_paused');

  // 6. Lost-reply replays STILL SUCCEED while intake is paused!
  const replayed = await req('POST', '/api/orders', parcelPayload, customer.token);
  assert.equal(replayed.status, 200, JSON.stringify(replayed.json));
  assert.equal(replayed.json.id, orderId);

  const partnerReplayed = await req('POST', '/api/partner/orders', partnerPayload, undefined, { 'x-partner-key': partnerKey });
  assert.equal(partnerReplayed.status, 200, JSON.stringify(partnerReplayed.json));
  assert.equal(partnerReplayed.json.id, partnerOrder.json.id);

  // 7. Active custody (job board, accept, advance, completion, cash) stays 100% LIVE while intake is paused.
  const jobs = await req('GET', '/api/jobs', undefined, driverToken);
  assert.equal(jobs.status, 200);
  assert.ok(jobs.json.some(j => j.id === orderId), 'already-booked parcel remains visible to captains');

  const accepted = await req('POST', `/api/jobs/${orderId}/accept`, {}, driverToken);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
  const atPickup = await req('POST', `/api/orders/${orderId}/advance`, { requestId: randomUUID(), expectedStatus: 'assigned' }, driverToken);
  assert.equal(atPickup.status, 200, JSON.stringify(atPickup.json));
  const senderView = await req('GET', `/api/orders/${orderId}`, undefined, customer.token);
  const inTransit = await req('POST', `/api/orders/${orderId}/advance`, { requestId: randomUUID(), expectedStatus: 'at_pickup', code: senderView.json.pickupCode }, driverToken);
  assert.equal(inTransit.status, 200, JSON.stringify(inTransit.json));
  const completed = await req('POST', `/api/orders/${orderId}/advance`, { requestId: randomUUID(), expectedStatus: 'in_transit', code: senderView.json.handoverCode, collectedCents: Math.round(price.json.price * 100) }, driverToken);
  assert.equal(completed.status, 200, JSON.stringify(completed.json));
  assert.equal(completed.json.status, 'completed');

  // 8. Resume intake and confirm fresh bookings work again.
  const resumed = await req('POST', '/api/admin/intake', { action: 'resume', expectedPaused: true, reason: 'Roads cleared and shift reconciled' }, adminToken);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.paused, false);
  assert.equal((await req('GET', '/api/me', undefined, customer.token)).json.capabilities.intakePaused, undefined);
  assert.equal((await req('POST', '/api/price', { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, customer.token)).status, 200);

  // 9. Zero-agorot shift reconciliation CLI (clean shift -> exit 0; drawer mismatch -> exit 1; stranded sender cash -> exit 1).
  const shiftEnd = Date.now() + 5_000;
  const cli = fileURLToPath(new URL('../scripts/shift-reconcile.mjs', import.meta.url));
  const clean = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, '--db', dbPath, '--from', String(shiftStart), '--to', String(shiftEnd), '--drawer-delta-cents', '0', '--json'], { encoding: 'utf8' });
  assert.equal(clean.status, 0, clean.stderr + clean.stdout);
  const cleanReport = JSON.parse(clean.stdout);
  assert.equal(cleanReport.ok, true);
  assert.equal(cleanReport.totals.ledgerUnexplainedAgorot, 0);
  assert.ok(cleanReport.totals.shiftCommCents > 0, 'completed parcel commission accounted for');

  const drawerBad = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, '--db', dbPath, '--from', String(shiftStart), '--to', String(shiftEnd), '--drawer-delta-cents', '500', '--json'], { encoding: 'utf8' });
  assert.equal(drawerBad.status, 1);
  assert.equal(JSON.parse(drawerBad.stdout).drawerVarianceCents, 500);

  // The app counts a finished order without a completion time, so a report that cannot place it in a shift must fail.
  // A database from before shops has no shop tables and still reconciles; half of the pair is refused.
  const copyPath = join(dir, 'reconcile-copy.db');
  db.exec(`VACUUM INTO '${copyPath.replaceAll("'", "''")}'`);
  const copy = new DatabaseSync(copyPath);
  copy.exec("PRAGMA foreign_keys = OFF; DROP TABLE shop_ledger");
  assert.throws(() => reconcileShift(copyPath, shiftStart, shiftEnd), /Only one of/);
  copy.exec('DROP TABLE shop_orders');
  assert.deepEqual(reconcileShift(copyPath, shiftStart, shiftEnd).totals, cleanReport.totals);
  // Only an entry that undoes the payout exactly is drawer cash: an event that names another amount, or nothing readable, moves none.
  const book = copy.prepare("INSERT INTO cash_entries (driver_id, kind, amount_cents, note, status, recorded_by, created_at, source, request_id) VALUES (?, 'adjustment', ?, 'Office', 'confirmed', ?, ?, ?, ?)");
  const enter = (cents, source) => Number(book.run(driver.user.id, cents, driver.user.id, shiftStart + 1, source, randomUUID()).lastInsertRowid);
  const link = detail => copy.prepare("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'CASH_REVERSED', ?, ?)").run(driver.user.id, detail, shiftStart + 1);
  const payout = enter(300, 'payout'), other = enter(-200, null), undo = enter(-300, null);
  const drawerBooks = () => { const { totals } = reconcileShift(copyPath, shiftStart, shiftEnd); return [totals.shiftPayoutsCents, totals.shiftManualAdjCents]; };
  link('not json'); link(JSON.stringify({ entryId: payout, reversalId: other }));
  assert.deepEqual(drawerBooks(), [300, -500]);
  link(JSON.stringify({ entryId: payout, reversalId: undo, reason: 'Never handed over' }));
  assert.deepEqual(drawerBooks(), [0, -200]);
  copy.prepare('UPDATE orders SET completed_at = NULL WHERE id = ?').run(orderId);
  const undated = reconcileShift(copyPath, shiftStart, shiftEnd);
  copy.close();
  assert.deepEqual([undated.ok, undated.totals.undatedFinishedOrders], [false, 1]);

  // Simulate stranded sender-paid pickup cash on a non-completed order -> CLI MUST flag it and exit 1.
  db.prepare(`UPDATE orders SET driver_id = ?, status = 'on_hold', cash_payer = 'sender', collected_cents = 2500 WHERE id = ?`)
    .run(driver.user.id, partnerOrder.json.id);
  const stranded = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, '--db', dbPath, '--from', String(shiftStart), '--to', String(shiftEnd), '--json'], { encoding: 'utf8' });
  assert.equal(stranded.status, 1);
  assert.equal(JSON.parse(stranded.stdout).totals.strandedSenderCashCents, 2500);
  // A settlement event clears it only once the parcel is returned.
  db.prepare("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'RETURN_CASH', '{}', ?)").run(driver.user.id, partnerOrder.json.id, Date.now());
  assert.equal(reconcileShift(dbPath, shiftStart, shiftEnd).totals.strandedSenderCashCents, 2500);

  console.log('ops-intake-reconcile-p0e: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
