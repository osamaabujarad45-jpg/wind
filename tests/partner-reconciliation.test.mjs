// Ticket #43: reconcile external partner parcels with internal orders, custody history, financial effects, and zero-PII hygiene.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { evaluatePartnerMapping, isValidPartnerOrderId, partnerPayloadHashes } from '../server/domain/partner.ts';
import { normalizeRouteGroup } from '../server/domain/telemetry.ts';
import { apiCaller } from './support/api.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

// 1. Pure unit checks for server/domain/partner.ts
{
  const bodyA = { externalRef: 'ref-unit-1', pickupCity: 'ramallah', dropoffCity: 'nablus', detail: 'Box' };
  const bodyB = { detail: 'Box', dropoffCity: 'nablus', pickupCity: 'ramallah', externalRef: 'ref-unit-1' };
  const hashesA = partnerPayloadHashes(bodyA);
  const hashesB = partnerPayloadHashes(bodyB);
  assert.equal(hashesA.canonicalHash, hashesB.canonicalHash, 'canonical hash is key-order independent');
  assert.notEqual(hashesA.legacyHash, hashesB.legacyHash, 'legacy hash depends on key order');

  assert.deepEqual(evaluatePartnerMapping(undefined, hashesA), { kind: 'missing' });
  assert.deepEqual(
    evaluatePartnerMapping({ order_id: 42, payload_hash: hashesA.canonicalHash }, hashesB),
    { kind: 'matched', orderId: 42 },
  );
  assert.deepEqual(
    evaluatePartnerMapping({ order_id: 42, payload_hash: hashesA.legacyHash }, hashesA),
    { kind: 'matched', orderId: 42, upgradeFrom: hashesA.legacyHash },
  );
  assert.deepEqual(
    evaluatePartnerMapping({ order_id: 42, payload_hash: sha('other-payload') }, hashesA),
    { kind: 'conflict' },
  );

  assert.equal(isValidPartnerOrderId(1), true);
  assert.equal(isValidPartnerOrderId(0), false);
  assert.equal(isValidPartnerOrderId(-5), false);
  assert.equal(isValidPartnerOrderId(1.5), false);
  assert.equal(isValidPartnerOrderId(Number.MAX_SAFE_INTEGER + 1), false);
  assert.equal(isValidPartnerOrderId(Number('999999999999999999999')), false);
}

// 2. End-to-end partner API reconciliation, custody chain, financial effects, and zero-PII checks
const dir = mkdtempSync(join(tmpdir(), 'wind-partner-reconcile-'));
const partnerKey = 'synthetic-partner-reconcile-key-32-chars-min';
const secretPhone = '0599887766';
const secretRecipient = '0599776655';
const secretName = 'Synthetic Recipient Nadia';
const secretAddress = 'Al-Manara Building 14 Floor 3';

process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
process.env.SOUQ_PARTNER_KEY = partnerKey;

const { shutdown, server, promote, db } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

const assertNoPrivateData = (value, label) => {
  const serialized = JSON.stringify(value);
  for (const needle of [partnerKey, secretPhone, secretRecipient, secretName, secretAddress]) {
    assert.ok(!serialized.includes(needle), `${label} must not leak ${needle}`);
  }
};

try {
  const admin = await call('/auth/register', { body: { phone: '0599220001', name: 'Ops Admin', password: 'secret1' } });
  await promote('0599220001');
  admin.token = (await call('/auth/login', { body: { phone: '0599220001', password: 'secret1' } })).token;

  const driver = await call('/auth/register', { body: { phone: '0599220002', name: 'Captain Tariq', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  const baseInput = {
    pickupCity: 'ramallah',
    dropoffCity: 'nablus',
    option: 'small',
    shared: false,
    pickupNote: secretAddress,
    dropoffNote: 'Hospital Gate',
    contact: secretPhone,
    recipientPhone: secretRecipient,
    recipientName: secretName,
    detail: 'Sealed Parcel Box',
  };
  const price = quote(defaultSettings, { service: 'parcel', ...baseInput });

  // 2a. Idempotent placement & dropped-reply retry (reordered JSON keys)
  const ref = `souq-ext-${randomUUID()}`;
  const payload = { ...baseInput, externalRef: ref, quotedPrice: price };
  const created = await call('/partner/orders', { partnerKey, body: payload });
  const replayed = await call('/partner/orders', {
    partnerKey,
    body: Object.fromEntries(Object.entries(payload).reverse()),
  });
  assert.equal(replayed.id, created.id, 'dropped-reply retry returns original order id');
  assert.equal(replayed.status, 'searching');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM partner_orders WHERE external_ref = ?').get(ref).n, 1);

  // 2b. Changed payload on retry returns 409 without mutating order, custody, or financial books
  const beforeRow = db.prepare('SELECT price, commission, discount, status, detail, dropoff_note FROM orders WHERE id = ?').get(created.id);
  for (const mutation of [
    { detail: 'Altered Box' },
    { dropoffNote: 'Different Street' },
    { contact: '0599001122' },
    { quotedPrice: price + 5 },
    { priority: 'same_day' },
    { promoCode: 'FAKEPROMO' },
  ]) {
    const conflict = await call('/partner/orders', { partnerKey, body: { ...payload, ...mutation }, expect: 409 });
    assert.equal(conflict.error, 'idempotency_conflict');
    assertNoPrivateData(conflict, '409 conflict body');
  }
  const afterRow = db.prepare('SELECT price, commission, discount, status, detail, dropoff_note FROM orders WHERE id = ?').get(created.id);
  assert.deepEqual(afterRow, beforeRow, '409 conflicts never mutate order or financial columns');

  // 2c. Legacy un-canonicalized hash replays cleanly and upgrades to canonical hash
  const legacyRef = `souq-legacy-${randomUUID()}`;
  const legacyPayload = { ...baseInput, externalRef: legacyRef, quotedPrice: price };
  const legacyCreated = await call('/partner/orders', { partnerKey, body: legacyPayload });
  const legacyHash = partnerPayloadHashes(legacyPayload).legacyHash;
  const canonicalHash = partnerPayloadHashes(legacyPayload).canonicalHash;
  db.prepare('UPDATE partner_orders SET payload_hash = ? WHERE external_ref = ?').run(legacyHash, legacyRef);
  const legacyReplay = await call('/partner/orders', { partnerKey, body: legacyPayload });
  assert.equal(legacyReplay.id, legacyCreated.id);
  assert.equal(
    db.prepare('SELECT payload_hash FROM partner_orders WHERE external_ref = ?').get(legacyRef).payload_hash,
    canonicalHash,
    'legacy hash is upgraded to canonical hash on replay',
  );

  // 2d. Overflow / invalid partner order IDs return 404 (never 500)
  for (const badId of ['0', '999999999999999999999']) {
    const res = await call(`/partner/orders/${badId}`, { partnerKey, expect: 404 });
    assert.equal(res.error, 'not_found');
    const cancelRes = await call(`/partner/orders/${badId}/cancel`, { partnerKey, body: {}, expect: 404 });
    assert.equal(cancelRes.error, 'not_found');
  }

  // 2e. Cancellation while searching preserves custody chain, clears commission, and is idempotent
  const cancelled = await call(`/partner/orders/${created.id}/cancel`, { partnerKey, body: {} });
  assert.equal(cancelled.status, 'cancelled');
  const cancelRetry = await call(`/partner/orders/${created.id}/cancel`, { partnerKey, body: {} });
  assert.equal(cancelRetry.status, 'cancelled');
  assert.equal(cancelRetry.id, created.id);
  assert.equal(db.prepare('SELECT commission FROM orders WHERE id = ?').get(created.id).commission, null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'ORDER_CANCELLED_BY_PARTNER'").get(created.id).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cash_entries WHERE order_id = ?").get(created.id).n, 0);

  const chainSearching = await call(`/orders/${created.id}/custody`, { token: admin.token });
  assert.deepEqual(chainSearching.steps.map(s => [s.kind, s.by]), [['booked', 'sender'], ['cancelled', 'sender']]);
  assertNoPrivateData(chainSearching, 'custody chain (searching cancel)');

  // 2f. Cancellation after driver accept records one PICKUP_PAY_REVIEW and one ORDER_CANCELLED_BY_PARTNER, no duplicate charge
  const assignedRef = `souq-assigned-${randomUUID()}`;
  const assignedOrder = await call('/partner/orders', { partnerKey, body: { ...baseInput, externalRef: assignedRef, quotedPrice: price } });
  await call(`/jobs/${assignedOrder.id}/accept`, { token: driver.token, body: {} });
  const assignedCancelled = await call(`/partner/orders/${assignedOrder.id}/cancel`, { partnerKey, body: {} });
  assert.equal(assignedCancelled.status, 'cancelled');
  const assignedRetry = await call(`/partner/orders/${assignedOrder.id}/cancel`, { partnerKey, body: {} });
  assert.equal(assignedRetry.status, 'cancelled');

  assert.equal(db.prepare('SELECT commission FROM orders WHERE id = ?').get(assignedOrder.id).commission, null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'PICKUP_PAY_REVIEW'").get(assignedOrder.id).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'ORDER_CANCELLED_BY_PARTNER'").get(assignedOrder.id).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cash_entries WHERE order_id = ?").get(assignedOrder.id).n, 0);
  const chainAssigned = await call(`/orders/${assignedOrder.id}/custody`, { token: admin.token });
  assert.deepEqual(chainAssigned.steps.map(s => [s.kind, s.by]), [['booked', 'sender'], ['assigned', 'driver'], ['cancelled', 'sender']]);
  assertNoPrivateData(chainAssigned, 'custody chain (assigned cancel)');

  // 2g. Cancel legacy order so clean state remains; verify partner auth/error bodies and telemetry leak no secrets
  await call(`/partner/orders/${legacyCreated.id}/cancel`, { partnerKey, body: {} });
  const unauth = await call('/partner/orders/by-reference?externalRef=' + encodeURIComponent(ref), { partnerKey: 'wrong-key', expect: 401 });
  assert.equal(unauth.error, 'unauthorized');
  assertNoPrivateData(unauth, '401 error body');
  assert.equal(normalizeRouteGroup(`/api/partner/orders/by-reference?externalRef=${encodeURIComponent(ref)}`), '/api/partner');
  assert.equal(normalizeRouteGroup(`/api/partner/orders/${created.id}/cancel`), '/api/partner');

  const storedCancelEvents = db.prepare("SELECT detail FROM security_events WHERE action = 'ORDER_CANCELLED_BY_PARTNER'").all();
  for (const ev of storedCancelEvents) assert.equal(ev.detail, '{}', 'partner cancel audit event stores zero PII');

  console.log('partner-reconciliation: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
