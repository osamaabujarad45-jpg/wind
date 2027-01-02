// Ticket #46 (ACC-08, NFR-04): PostgreSQL account erasure holds, revocations, in-flight quote race, crash retry, and restore replay.
import { closeAndDropSchema, freshPostgres, selectRuntime } from './pg-support.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordDeletionEntry } from '../server/domain/account-erasure.ts';
import { orderCode } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const pg = await freshPostgres('account_erasure');
await pg.database.close();
selectRuntime(pg.schema);

const dir = mkdtempSync(join(tmpdir(), 'wind-erasure-pg-'));
const ledgerPath = join(dir, 'deletions.jsonl');
process.env.DB_PATH = join(dir, 'unused.db');
process.env.WIND_DELETION_LEDGER_PATH = ledgerPath;
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight';
process.env.SOUQ_PARTNER_KEY = 'ticket46-erasure-pg-partner-key-32-chars';

const { deleteAccount, server, persistence, promote, replayDeletions, shutdown } = await import('../server/main.ts');
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const base = () => `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(base);

async function postRaw(path, { token, body }) {
  const res = await fetch(base() + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

function assertScrubbedPgQuote(row, expectedPriceMinor) {
  assert.deepEqual({ ...row, price_minor: Number(row.price_minor) }, {
    contact: '', pickup_note: '', dropoff_note: '', detail: '',
    pickup_lat: null, pickup_lng: null, dropoff_lat: null, dropoff_lng: null,
    recipient_name: null, recipient_phone: null, itinerary_hash: '',
    price_minor: expectedPriceMinor,
  });
}

const register = (phone, name, extra = {}) =>
  call('/auth/register', { body: { phone, name, password: 'Synthetic-password', ...extra } });

const login = (phone) =>
  call('/auth/login', { body: { phone, password: 'Synthetic-password' } });

const parcelInput = (contact) => ({
  service: 'parcel',
  pickupCity: 'ramallah',
  dropoffCity: 'nablus',
  option: 'small',
  shared: false,
  pickupNote: 'Private PG Gate',
  dropoffNote: 'Apartment 8',
  contact,
  recipientName: 'Mona',
  recipientPhone: '0599922233',
  detail: 'Sealed parcel',
  pickupPoint: { latitude: 31.905, longitude: 35.205 },
  dropoffPoint: { latitude: 32.221, longitude: 35.254 },
});

async function makeCancelledOrder(customer, contact) {
  const input = parcelInput(contact);
  const quoted = await call('/price', { token: customer.token, body: input });
  const order = await call('/orders', { token: customer.token, body: { ...input, quoteId: quoted.quoteId, commandId: randomUUID() } });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });
  return { order, quoted };
}

try {
  const now = Date.now();
  const admin = await register('0599470001', 'Admin');
  await promote('0599470001');
  admin.token = (await login('0599470001')).token;
  const driver = await register('0599470002', 'Driver', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  // 1. PostgreSQL-specific exact hold reasons: cash_receipts, merchant_cod, payment_intents, refunds, financial_approvals.
  const cashUser = await register('0599470003', 'Cash Receipt Hold');
  const { order: cashOrder } = await makeCancelledOrder(cashUser, '0599470003');
  await persistence.run(
    "INSERT INTO cash_receipts (order_id, driver_id, customer_id, due_minor, receipt_ref, status, created_at) VALUES (?, ?, ?, 2000, ?, 'due', ?)",
    cashOrder.id, driver.user.id, cashUser.user.id, `CR-T46-${cashOrder.id}`, now,
  );
  assert.equal((await call('/me/delete', { token: cashUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');
  await persistence.run("UPDATE cash_receipts SET status = 'settled', collected_minor = 2000, collector_id = ?, collected_at = ? WHERE order_id = ?", driver.user.id, now, cashOrder.id);

  const codUser = await register('0599470004', 'COD Hold');
  const { order: codOrder } = await makeCancelledOrder(codUser, '0599470004');
  await persistence.run(
    "INSERT INTO merchant_cod (id, order_id, beneficiary, goods_minor, collected_minor, remitted_minor, collector_id, status, remittance_due_at, created_at) VALUES (?::uuid, ?, 'Shop 46', 1500, 1500, 0, ?, 'collected', ?, ?)",
    randomUUID(), codOrder.id, driver.user.id, now + 86_400_000, now,
  );
  assert.equal((await call('/me/delete', { token: codUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');
  await persistence.run("UPDATE merchant_cod SET status = 'remitted', remitted_minor = 1500 WHERE order_id = ?", codOrder.id);

  // Merchant owner COD hold (even when shop_ledger balance is zero).
  const merchantOwner = await register('0599470005', 'Merchant Owner');
  const merchantRow = await persistence.one(
    `INSERT INTO merchants (owner_user_id, name, category, city, lat, lng, phone, status, min_order_agorot, delivery_fee_agorot, service_fee_agorot, commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at)
     VALUES (?, 'PG Shop 46', 'grocery', 'ramallah', 31.9, 35.2, '0599470005', 'active', 0, 0, 0, 0, 20, 'LIC-PG-46', ?, ?, ?) RETURNING id`,
    merchantOwner.user.id, now + 86_400_000, now, now,
  );
  const { order: shopCodOrder } = await makeCancelledOrder(codUser, '0599470004');
  await persistence.run(
    `INSERT INTO shop_orders (order_id, merchant_id, accept_deadline, goods_estimate_agorot, goods_cap_agorot, delivery_fee_agorot, service_fee_agorot, agree_limit, pickup_code)
     VALUES (?, ?, ?, 1000, 1000, 0, 0, 0, '4646')`,
    shopCodOrder.id, merchantRow.id, now + 600_000,
  );
  await persistence.run(
    "INSERT INTO merchant_cod (id, order_id, beneficiary, goods_minor, collected_minor, remitted_minor, collector_id, status, remittance_due_at, created_at) VALUES (?::uuid, ?, 'PG Shop 46', 1000, 0, 0, NULL, 'expected', ?, ?)",
    randomUUID(), shopCodOrder.id, now + 86_400_000, now,
  );
  assert.equal((await call('/me/delete', { token: merchantOwner.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');
  await persistence.run("UPDATE merchant_cod SET status = 'returned' WHERE order_id = ?", shopCodOrder.id);

  const intentUser = await register('0599470006', 'Intent Hold');
  const { order: intentOrder } = await makeCancelledOrder(intentUser, '0599470006');
  const intentId = randomUUID();
  await persistence.run(
    "INSERT INTO payment_intents (id, business_ref, order_id, amount_minor, currency, status, provider, actor_id, created_at, updated_at) VALUES (?::uuid, ?, ?, 2000, 'ILS', 'pending', 'fake', ?, ?, ?)",
    intentId, `pi-t46-${intentId}`, intentOrder.id, intentUser.user.id, now, now,
  );
  assert.equal((await call('/me/delete', { token: intentUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');
  await persistence.run("UPDATE payment_intents SET status = 'captured' WHERE id = ?::uuid", intentId);

  const refundId = randomUUID();
  await persistence.run(
    "INSERT INTO refunds (id, intent_id, business_ref, amount_minor, reason, status, actor_id, created_at) VALUES (?::uuid, ?::uuid, ?, 500, 'Partial refund', 'requested', ?, ?)",
    refundId, intentId, `rf-t46-${refundId}`, intentUser.user.id, now,
  );
  assert.equal((await call('/me/delete', { token: intentUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'cash_outstanding');
  await persistence.run("UPDATE refunds SET status = 'completed' WHERE id = ?::uuid", refundId);

  const approvalUser = await register('0599470007', 'Approval Hold');
  await persistence.run(
    "INSERT INTO financial_approvals (subject_type, subject_id, amount_minor, requested_by, status, reason, created_at) VALUES ('user', ?, 5000, ?, 'pending', 'Manual settlement', ?)",
    String(approvalUser.user.id), admin.user.id, now,
  );
  assert.equal((await call('/me/delete', { token: approvalUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'review_pending');
  await persistence.run("UPDATE financial_approvals SET status = 'rejected', decided_by = ?, decided_at = ? WHERE subject_type = 'user' AND subject_id = ?", admin.user.id, now, String(approvalUser.user.id));

  // Real driver debt-forgiveness approval type consumed by server/main.ts recordCash().
  await persistence.run(
    "INSERT INTO financial_approvals (subject_type, subject_id, amount_minor, requested_by, status, reason, created_at) VALUES ('cash_adjustment', ?, 1200, ?, 'pending', 'Driver debt forgiveness', ?)",
    String(approvalUser.user.id), admin.user.id, now,
  );
  assert.equal((await call('/me/delete', { token: approvalUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'review_pending');
  await persistence.run("UPDATE financial_approvals SET status = 'rejected', decided_by = ?, decided_at = ? WHERE subject_type = 'cash_adjustment' AND subject_id = ?", admin.user.id, now, String(approvalUser.user.id));

  // Unrelated entity approvals (e.g. subject_type='order' with an ID equal to userId) must not falsely hold erasure.
  const orderApprovalUser = await register('0599470014', 'Unrelated Order Approval');
  await persistence.run(
    "INSERT INTO financial_approvals (subject_type, subject_id, amount_minor, requested_by, status, reason, created_at) VALUES ('order', ?, 900, ?, 'pending', 'Unrelated order approval', ?)",
    String(orderApprovalUser.user.id), admin.user.id, now,
  );
  await call('/me/delete', { token: orderApprovalUser.token, body: { password: 'Synthetic-password' } });
  await persistence.run("UPDATE financial_approvals SET status = 'rejected', decided_by = ?, decided_at = ? WHERE subject_type = 'order' AND subject_id = ?", admin.user.id, now, String(orderApprovalUser.user.id));

  // Open support_cases row blocks deletion until resolved/closed.
  const supportCase = await persistence.one(
    "INSERT INTO support_cases (reporter_id, category, severity, status, created_at, updated_at) VALUES (?, 'billing', 'normal', 'open', ?, ?) RETURNING id",
    approvalUser.user.id, now, now,
  );
  assert.equal((await call('/me/delete', { token: approvalUser.token, body: { password: 'Synthetic-password' }, expect: 409 })).error, 'review_pending');
  await persistence.run("UPDATE support_cases SET status = 'closed', resolved_at = ?, updated_at = ? WHERE id = ?", now, now, supportCase.id);

  // 2. Eligible deletion revokes sessions, dispatch_offers, private_object_reads, share links, command_results, and quotes.
  const leaver = await register('0599470008', 'PG Leaver');
  const device2 = await login('0599470008');
  const leaveInput = parcelInput('0599470008');
  const leaveQuote = await call('/price', { token: leaver.token, body: leaveInput });
  const leaveOrder = await call('/orders', { token: leaver.token, body: { ...leaveInput, quoteId: leaveQuote.quoteId, commandId: randomUUID() } });
  const share = await call(`/orders/${leaveOrder.id}/share`, { token: leaver.token, body: {} });
  await call(`/orders/${leaveOrder.id}/cancel`, { token: leaver.token, body: {} });
  assert.equal((await call(`/track/${share.token}`)).orderCode, orderCode(leaveOrder.id));

  // Seed private_object_reads for the leaving customer's order and an admin command_results reply containing order JSON.
  const objId = randomUUID();
  await persistence.run(
    `INSERT INTO private_objects (id, order_id, uploader_id, purpose, content_type, size_bytes, sha256, storage_key, scan_state, retention_until, created_at, updated_at)
     VALUES (?::uuid, ?, ?, 'condition-photo', 'image/jpeg', 120, ?, ?, 'clean', ?, ?, ?)`,
    objId, leaveOrder.id, leaver.user.id, 'a'.repeat(64), `t46/${objId}`, now + 86_400_000, now, now,
  );
  await persistence.run(
    'INSERT INTO private_object_reads (token_hash, object_id, order_id, subject_id, expires_at, created_at) VALUES (?, ?::uuid, ?, ?, ?, ?)',
    'b'.repeat(64), objId, leaveOrder.id, leaver.user.id, now + 600_000, now,
  );
  const adminReplyCmd = randomUUID();
  await persistence.run(
    'INSERT INTO command_results (actor_id, command_id, payload_hash, http_status, response, created_at) VALUES (?, ?, ?, 200, ?, ?)',
    admin.user.id, adminReplyCmd, 'hash-46', JSON.stringify({ id: leaveOrder.id, pickupCity: 'ramallah', contact: '0599470008' }), now,
  );

  // Race deletion against an in-flight quote on PostgreSQL: only 200 (fully scrubbed) or 401/403 (rejected) are allowed.
  const [delResult, quoteRace] = await Promise.all([
    call('/me/delete', { token: leaver.token, body: { password: 'Synthetic-password' } }),
    postRaw('/price', { token: device2.token, body: leaveInput }),
  ]);
  assert.deepEqual(delResult, { ok: true });
  assert.ok([200, 401, 403].includes(quoteRace.status), `unexpected quote race status ${quoteRace.status}: ${JSON.stringify(quoteRace.data)}`);
  if (quoteRace.status === 200) {
    assert.ok(quoteRace.data.quoteId, 'accepted racing quote must include quoteId');
    const racedQuote = await persistence.one('SELECT contact, pickup_note, dropoff_note, detail, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, recipient_name, recipient_phone, itinerary_hash, price_minor FROM quotes WHERE id = ?::uuid', quoteRace.data.quoteId);
    assert.ok(racedQuote, 'accepted racing quote must exist before scrub');
    assertScrubbedPgQuote(racedQuote, quoteRace.data.priceMinor);
  } else {
    assert.ok(['unauthorized', 'forbidden', 'account_pending'].includes(quoteRace.data.error), `unexpected quote race error: ${JSON.stringify(quoteRace.data)}`);
  }

  await call('/me', { token: leaver.token, expect: 401 });
  await call('/me', { token: device2.token, expect: 401 });
  await call(`/track/${share.token}`, { expect: 404 });
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM private_object_reads WHERE order_id = ?', leaveOrder.id)).n), 0);
  const expiredObj = await persistence.one('SELECT retention_until FROM private_objects WHERE id = ?::uuid', objId);
  assert.ok(Number(expiredObj.retention_until) <= Date.now(), 'finished order private object retention expired on erasure');
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM command_results WHERE actor_id = ?', leaver.user.id)).n), 0);
  const redactedReply = JSON.parse((await persistence.one('SELECT response FROM command_results WHERE actor_id = ? AND command_id = ?', admin.user.id, adminReplyCmd)).response);
  assert.deepEqual(redactedReply, { redactedOrderId: leaveOrder.id });
  const scrubbedQuote = await persistence.one('SELECT contact, pickup_note, dropoff_note, detail, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, recipient_name, recipient_phone, itinerary_hash, price_minor FROM quotes WHERE id = ?::uuid', leaveQuote.quoteId);
  assertScrubbedPgQuote(scrubbedQuote, leaveQuote.priceMinor);

  // 3. Driver deletion revokes open dispatch_offers.
  const departingDriver = await register('0599470009', 'Departing Driver', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${departingDriver.user.id}/approve`, { token: admin.token, body: {} });
  const vehicle = await persistence.one(
    `INSERT INTO vehicles (plate, class, state, seats, usable_grams, usable_cm3, length_mm, width_mm, height_mm, max_pieces, equipment, valid_until, reviewer_id, evidence_ref, reason, updated_at)
     VALUES ('T46-DRV-1', 'car', 'approved', 4, 100000, 100000, 2000, 1500, 1200, 5, '{}'::jsonb, ?, ?, 'ev-t46', 'Approved', ?) RETURNING id`,
    now + 86_400_000, admin.user.id, now,
  );
  const roundId = randomUUID();
  const offerId = randomUUID();
  await persistence.run(
    "INSERT INTO dispatch_rounds (id, order_id, round_number, state, started_at, deadline_at) VALUES (?::uuid, ?, 1, 'open', ?, ?)",
    roundId, codOrder.id, now, now + 60_000,
  );
  await persistence.run(
    `INSERT INTO dispatch_offers (id, round_id, order_id, driver_id, state, nonce_hash, issued_at, expires_at, order_revision, assignment_epoch, presence_session_id, vehicle_id, driver_revision, vehicle_revision, policy_revision, requirements_revision, run_revision, pickup_eta_seconds, idle_seconds, idle_credit_seconds, rank_score, eta_estimated)
     VALUES (?::uuid, ?::uuid, ?, ?, 'open', ?, ?, ?, 1, 0, ?::uuid, ?, 1, 1, 1, 1, 1, 60, 0, 0, 100, 1)`,
    offerId, roundId, codOrder.id, departingDriver.user.id, 'c'.repeat(64), now, now + 60_000, randomUUID(), vehicle.id,
  );
  await call('/me/delete', { token: departingDriver.token, body: { password: 'Synthetic-password' } });
  assert.equal((await persistence.one('SELECT state FROM dispatch_offers WHERE id = ?::uuid', offerId)).state, 'revoked');

  // 4. Crash-retry idempotency on PostgreSQL (partial deleted-* with skipped quote and missing ledger entry).
  const partial = await register('0599470010', 'PG Partial');
  const partialQuote = await call('/price', { token: partial.token, body: parcelInput('0599470010') });
  await persistence.run("UPDATE users SET phone = ?, status = 'blocked' WHERE id = ?", `deleted-${partial.user.id}`, partial.user.id);
  await call(`/admin/users/${partial.user.id}`, { token: admin.token, method: 'DELETE' });
  assert.equal((await persistence.one('SELECT contact FROM quotes WHERE id = ?::uuid', partialQuote.quoteId)).contact, '');
  const partialLedger = readFileSync(ledgerPath, 'utf8').split('\n').filter(l => l.includes(`"userId":${partial.user.id}`)).map(l => JSON.parse(l));
  assert.equal(partialLedger.at(-1)?.reason, 'recorded_later');

  // 5. PostgreSQL backup-restore non-revival via deletion_replay + WIND_DELETION_LEDGER_PATH.
  const living = await register('0599470011', 'PG Living');
  recordDeletionEntry({ ledgerPath, entry: { userId: living.user.id, createdAt: 456, reason: 'self' } });
  await persistence.run("UPDATE users SET phone = '0599470008', name = 'Revived PG', status = 'active' WHERE id = ?", leaver.user.id);
  await persistence.run("UPDATE orders SET contact = '0599470008', share_token_hash = 'revived-pg-hash', share_created_at = ? WHERE id = ?", now, leaveOrder.id);
  await persistence.run('CREATE TABLE deletion_replay (id INTEGER)');
  const replayed = await persistence.scope(replayDeletions);
  assert.equal(replayed, 1);
  assert.equal((await persistence.one('SELECT phone FROM users WHERE id = ?', leaver.user.id)).phone, `deleted-${leaver.user.id}`);
  assert.equal((await persistence.one('SELECT phone FROM users WHERE id = ?', living.user.id)).phone, '0599470011');
  assert.equal((await persistence.one('SELECT share_token_hash FROM orders WHERE id = ?', leaveOrder.id)).share_token_hash, null);
  assert.equal((await persistence.one("SELECT to_regclass('deletion_replay') AS t")).t, null);

  // 6a. Real deleteAccount inside outer PG atomic() rollback: writes pending then not_deleted, restore preserves user.
  const rollbackUser = await register('0599470012', 'PG Rollback');
  await assert.rejects(() => persistence.atomic({ id: rollbackUser.user.id }, async () => {
    assert.equal(persistence.inEnvelope, true);
    await deleteAccount(rollbackUser.user, rollbackUser.user.id);
    throw new Error('outer_atomic_rollback');
  }), /outer_atomic_rollback/);
  const rollbackLines = readFileSync(ledgerPath, 'utf8').split('\n')
    .filter(line => line.trim() && line.includes(`"userId":${rollbackUser.user.id}`))
    .map(line => JSON.parse(line));
  assert.equal(rollbackLines.length, 2, 'outer rollback records pending intent and matching not_deleted');
  assert.equal(rollbackLines[0].type, 'pending');
  assert.ok(rollbackLines[0].attemptId, 'pending entry includes attemptId');
  assert.equal(rollbackLines[1].type, 'not_deleted');
  assert.equal(rollbackLines[1].reason, 'not_deleted');
  assert.equal(rollbackLines[1].attemptId, rollbackLines[0].attemptId);
  assert.equal((await persistence.one('SELECT phone FROM users WHERE id = ?', rollbackUser.user.id)).phone, '0599470012');
  await persistence.run('CREATE TABLE deletion_replay (id INTEGER)');
  assert.equal(await persistence.scope(replayDeletions), 0, 'cancelled pending intent must not erase user on restore');
  assert.equal((await persistence.one('SELECT phone FROM users WHERE id = ?', rollbackUser.user.id)).phone, '0599470012');
  assert.equal((await persistence.one("SELECT to_regclass('deletion_replay') AS t")).t, null);

  // 6b. Real deleteAccount with post-commit confirm failure: unresolved pending intent makes restore fail closed.
  const pendingUser = await register('0599470013', 'PG Pending Unresolved');
  const pendingRow = await persistence.one('SELECT created_at FROM users WHERE id = ?', pendingUser.user.id);
  const movedPending = join(dir, 'deletions.pending-backup.jsonl');
  await persistence.scope(async () => {
    await persistence.atomic({ id: pendingUser.user.id }, () => deleteAccount(pendingUser.user, pendingUser.user.id));
    // Replace ledger path with a directory so post-commit confirmPendingDeletion fails before flush.
    renameSync(ledgerPath, movedPending);
    mkdirSync(ledgerPath);
    try {
      await persistence.flushEffects();
    } finally {
      rmdirSync(ledgerPath);
      renameSync(movedPending, ledgerPath);
    }
  });
  const pendingLines = readFileSync(ledgerPath, 'utf8').split('\n')
    .filter(line => line.trim() && line.includes(`"userId":${pendingUser.user.id}`))
    .map(line => JSON.parse(line));
  assert.equal(pendingLines.length, 1);
  assert.equal(pendingLines[0].type, 'pending');
  assert.ok(pendingLines[0].attemptId);
  await persistence.run('CREATE TABLE deletion_replay (id INTEGER)');
  await assert.rejects(() => persistence.scope(replayDeletions), /deletion_ledger_pending_unresolved/);
  assert.ok((await persistence.one("SELECT to_regclass('deletion_replay') AS t")).t, 'restore marker must remain after unresolved pending error');
  // Resolve the pending intent explicitly and confirm restore completes cleanly.
  recordDeletionEntry({
    ledgerPath,
    entry: { type: 'deleted', userId: pendingUser.user.id, createdAt: Number(pendingRow.created_at), reason: 'self', attemptId: pendingLines[0].attemptId },
  });
  assert.equal(await persistence.scope(replayDeletions), 0);
  assert.equal((await persistence.one("SELECT to_regclass('deletion_replay') AS t")).t, null);

  // 7. Restore must fail closed when the deletion ledger file is missing, leaving deletion_replay intact.
  const movedLedger = join(dir, 'deletions.moved.jsonl');
  renameSync(ledgerPath, movedLedger);
  await persistence.run('CREATE TABLE deletion_replay (id INTEGER)');
  try {
    await assert.rejects(() => persistence.scope(replayDeletions), /Deletion ledger missing/);
    assert.ok((await persistence.one("SELECT to_regclass('deletion_replay') AS t")).t);
  } finally {
    await persistence.run('DROP TABLE IF EXISTS deletion_replay');
    renameSync(movedLedger, ledgerPath);
  }

  console.log('Account erasure (PostgreSQL): financial holds, revocations, quote race, crash retry, and restore replay passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
  const dropError = await closeAndDropSchema(pg.schema);
  if (dropError) throw dropError;
}
