// P63.3 (PR-P0-B): persisted SQLite captain document expiry, append-only revocation, vehicle revision mismatch,
// customer offer-accept TOCTOU privacy-safe refusal, and WIND_SQLITE_DRIVER_DOCS=required fail-closed behavior.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-p0b-docs-'));
process.env.DB_PATH = join(dir, 'docs.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_SQLITE_DRIVER_DOCS = 'required';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-p0b-suite@example.invalid';

const { shutdown, server, promote, db, eligibility } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

const parcelBody = {
  service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
  pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599590002', detail: 'Box', pricing: 'smart',
};
const advance = (token, order, extra = {}) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

try {
  // 1. Setup admin, customer, and two captains.
  await call('/auth/register', { body: { phone: '0599590001', name: 'Admin', password: 'secret1' } });
  await promote('0599590001');
  const admin = await call('/auth/login', { body: { phone: '0599590001', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599590002', name: 'Lina', password: 'secret1' } });
  const registerDriver = async (phone, name, vehicle = 'car') => {
    const d = await call('/auth/register', { body: { phone, name, password: 'secret1', role: 'driver', vehicle } });
    await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
    return d;
  };
  const d1 = await registerDriver('0599590010', 'Unverified Captain', 'car');
  const d2 = await registerDriver('0599590011', 'Verified Captain', 'car');
  const order1 = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });

  // 2. Authz boundary: customer, captain owner, and non-admin callers fail closed (403) before validation.
  await call(`/admin/driver-docs/${d1.user.id}`, { token: customer.token, expect: 403 });
  await call(`/admin/driver-docs/${d1.user.id}`, { token: d1.token, expect: 403 });
  await call(`/admin/driver-docs/${d1.user.id}`, { token: d1.token, body: { plate: '' }, expect: 403 });
  await call(`/admin/driver-docs/${d1.user.id}`, { token: customer.token, body: { plate: '' }, expect: 403 });
  await call(`/admin/driver-docs/${d1.user.id}/revoke`, { token: d1.token, body: {}, expect: 403 });
  await call(`/admin/driver-docs/${d1.user.id}/revoke`, { token: customer.token, body: {}, expect: 403 });

  // 3. Fail-closed under WIND_SQLITE_DRIVER_DOCS=required: captain without persisted docs is refused everywhere.
  assert.equal(await eligibility.documentRefusal(d1.user.id), 'driver_document_invalid');
  assert.deepEqual(await call('/jobs', { token: d1.token }), []);
  assert.equal((await call(`/jobs/${order1.id}/accept`, { token: d1.token, body: {}, expect: 409 })).error, 'driver_document_invalid');
  assert.equal((await call(`/jobs/${order1.id}/offer`, { token: d1.token, body: { price: order1.recommendedPrice }, expect: 409 })).error, 'driver_document_invalid');
  assert.equal((await call(`/admin/orders/${order1.id}/assign`, { token: admin.token, body: { driverId: d1.user.id, reason: 'Try unverified' }, expect: 409 })).error, 'driver_document_invalid');

  // 4. Record valid license + registration + inspection (NO insurance blocker required!).
  const now = Date.now();
  const validPayload = {
    plate: 'P0B-CAR-100',
    vehicleClass: 'car',
    validUntil: now + 7 * 86_400_000,
    evidenceRef: 'DOC-P0B-100',
    reason: 'Verified pilot captain license and car papers',
    checks: [
      { kind: 'driver_license', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
      { kind: 'vehicle_registration', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
      { kind: 'vehicle_inspection', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
    ],
  };
  const saved = await call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token, body: validPayload });
  assert.equal(saved.refusal, null);
  const latest = async () => (await call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token })).latest;
  assert.deepEqual((await latest()).map(c => [c.kind, c.outcome]), validPayload.checks.map(c => [c.kind, c.outcome]), 'the deciding record of each paper');
  assert.equal(await eligibility.documentRefusal(d2.user.id), null);
  // The Dashboard names a captain before a paper ends, by the earliest date among the records that decide.
  const ending = async () => { const stats = await call('/admin/stats', { token: admin.token }); assert.equal(stats.papersEndingCount, stats.papersEnding.length); return stats.papersEnding; };
  assert.deepEqual(await ending(), [{ driverId: d2.user.id, name: 'Verified Captain', endsAt: now + 7 * 86_400_000 }], 'ends within 30 days; a captain with no papers has no date');
  const renew = days => call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token, body: { ...validPayload, validUntil: now + 400 * 86_400_000,
    checks: validPayload.checks.map((c, i) => ({ ...c, expiresAt: now + days[i] * 86_400_000 })) } });
  await renew([400, 400, 400]);
  assert.deepEqual(await ending(), [], 'renewed for more than 30 days');
  await renew([400, 400, 12]);
  assert.equal((await ending())[0].endsAt, now + 12 * 86_400_000, 'the earliest paper decides, not the account date');
  await call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token, body: { ...validPayload, checks: validPayload.checks.map(c => ({ ...c, validFrom: now - 9_000, expiresAt: now - 1_000 })) } });
  assert.equal((await ending())[0].endsAt, now - 1_000, 'an ended paper stays listed until it is renewed');
  await call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token, body: { ...validPayload, checks: validPayload.checks.map(c => ({ ...c, validFrom: now + 86_400_000 })) } });
  assert.deepEqual(await ending(), [], 'a paper that starts tomorrow has not started, so it is not one that ends soon');
  await call(`/admin/driver-docs/${d2.user.id}`, { token: admin.token, body: validPayload });
  assert.ok((await call('/jobs', { token: d2.token })).some(j => j.id === order1.id), 'verified captain sees open parcel');

  // 5. Captain posts a valid offer AND carries a separate order, then is revoked mid-flight.
  const offered = await call(`/jobs/${order1.id}/offer`, { token: d2.token, body: { price: order1.recommendedPrice } });
  assert.equal(offered.id, order1.id);
  const carried = await call('/orders', { token: customer.token, body: { ...parcelBody, quotedPrice: quote(defaultSettings, parcelBody) } });
  const assigned = await call(`/jobs/${carried.id}/accept`, { token: d2.token, body: {} });
  assert.equal(assigned.status, 'assigned');
  const nearby = async () => (await call('/drivers/nearby?service=parcel&near=32.31,35.02', { token: customer.token })).count;
  await call('/jobs?near=32.31,35.02', { token: d2.token });
  assert.equal(await nearby(), 1);

  // Re-insert an offer directly to test the customer offer-accept TOCTOU guard even if a stale offer row still exists.
  const revoked = await call(`/admin/driver-docs/${d2.user.id}/revoke`, {
    token: admin.token,
    body: { kind: 'driver_license', evidenceRef: 'REV-P0B-1', reason: 'License suspended by pilot ops' },
  });
  assert.equal(revoked.refusal, 'driver_document_invalid');
  assert.equal(await nearby(), 0, 'revocation hides the remembered vehicle immediately');
  assert.equal((await latest()).find(c => c.kind === 'driver_license').outcome, 'suspended');
  assert.deepEqual(await ending(), [], 'papers an admin stopped are not a renewal to chase');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_offers WHERE driver_id = ?').get(d2.user.id).n, 0, 'revoke clears open offers');

  // Even if a raced offer row is present, customer sees 0 offers and offer-accept fails privacy-safely with offer_expired (never driver_document_invalid).
  db.prepare('INSERT INTO order_offers (order_id, driver_id, price, created_at, revision) VALUES (?, ?, ?, ?, ?)').run(order1.id, d2.user.id, order1.recommendedPrice, Date.now(), randomUUID());
  const customerView = await call(`/orders/${order1.id}`, { token: customer.token });
  assert.equal(customerView.offers.length, 0, 'lapsed captain offer is hidden from customer');
  assert.equal((await call(`/orders/${order1.id}/offers/${d2.user.id}/accept`, { token: customer.token, body: {}, expect: 409 })).error, 'offer_expired', 'privacy-safe offer_expired refusal');

  // Carried parcel still completes normally despite revocation!
  const picked = await advance(d2.token, await advance(d2.token, assigned));
  assert.equal(picked.status, 'in_transit');
  assert.equal((await advance(d2.token, picked, { code: carried.handoverCode })).status, 'completed');

  // 6. Append-only guard on driver_doc_checks rejects UPDATE and DELETE.
  assert.throws(() => db.prepare("UPDATE driver_doc_checks SET outcome = 'approved'").run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM driver_doc_checks').run(), /append-only/);

  // 7. Re-approve d2, then verify:
  // (a) insurance_or_waiver revocation appends a check WITHOUT suspending eligibility/vehicle or clearing offers;
  // (b) plate already linked to d2 cannot be hijacked by unverified d1 (409 plate_in_use);
  // (c) isolated driver_license check without eligibility row still fails closed under WIND_SQLITE_DRIVER_DOCS=required;
  // (d) changing d2's plate automatically bumps vehicle revision and invalidates prior vehicle checks;
  // (e) demoted admin cannot mutate driver docs (403 inside BEGIN IMMEDIATE).
  await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: { ...validPayload, state: 'approved', evidenceRef: 'DOC-P0B-REINSTATE', reason: 'Reinstated valid captain papers' },
  });
  assert.equal(await eligibility.documentRefusal(d2.user.id), null);

  await call(`/jobs/${order1.id}/offer`, { token: d2.token, body: { price: order1.recommendedPrice } });
  const insRev = await call(`/admin/driver-docs/${d2.user.id}/revoke`, {
    token: admin.token,
    body: { kind: 'insurance_or_waiver', evidenceRef: 'REV-INS-OPT', reason: 'Optional insurance record updated' },
  });
  assert.equal(insRev.refusal, null, 'insurance_or_waiver revocation never blocks pilot captain');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_offers WHERE driver_id = ?').get(d2.user.id).n, 1, 'insurance_or_waiver revocation preserves open offers');

  // Plate conflict for a captain with no eligibility row yet.
  assert.equal((await call(`/admin/driver-docs/${d1.user.id}`, {
    token: admin.token,
    body: { ...validPayload, evidenceRef: 'DOC-HIJACK', reason: 'Attempt to attach another captain plate' },
    expect: 409,
  })).error, 'plate_in_use');

  // Isolated valid license row without eligibility row still fails closed when required.
  db.prepare(`INSERT INTO driver_doc_checks (driver_id, vehicle_id, vehicle_revision, kind, outcome, valid_from, expires_at, evidence_ref, reviewer_id, reason, created_at)
    VALUES (?, NULL, NULL, 'driver_license', 'approved', ?, ?, 'DOC-ISOLATED-1', ?, 'Isolated license without eligibility', ?)`).run(
    d1.user.id, now - 10_000, now + 86_400_000, admin.user.id, now,
  );
  assert.equal(await eligibility.documentRefusal(d1.user.id), 'driver_document_invalid', 'required mode refuses missing eligibility even with valid license row');

  // Changing plate without bumpRevision automatically increments revision and invalidates old vehicle checks.
  const plateChanged = await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0B-CAR-200',
      vehicleClass: 'car',
      validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0B-NEW-PLATE',
      reason: 'Switched to a new plate without new inspection',
    },
  });
  assert.equal(plateChanged.refusal, 'vehicle_document_invalid');
  assert.equal((await call(`/jobs/${order1.id}/accept`, { token: d2.token, body: {}, expect: 409 })).error, 'vehicle_document_invalid');

  // 8. Rejected document correction & selective unlock: approving one check never clears another rejected check.
  const rejectedReg = await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0B-CAR-200',
      vehicleClass: 'car',
      validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0B-REJ-REG',
      reason: 'Registration photo unreadable; license and inspection ok',
      checks: [
        { kind: 'driver_license', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
        { kind: 'vehicle_registration', outcome: 'rejected', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
        { kind: 'vehicle_inspection', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
      ],
    },
  });
  assert.equal(rejectedReg.refusal, 'vehicle_document_invalid', 'rejected registration blocks captain');
  assert.deepEqual(await call('/jobs', { token: d2.token }), [], 'captain with rejected registration sees no jobs');
  // Re-approving only driver_license must NOT unlock the rejected vehicle_registration.
  const partialFix = await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0B-CAR-200',
      vehicleClass: 'car',
      validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0B-PARTIAL-FIX',
      reason: 'Re-checked license only; registration still rejected',
      checks: [
        { kind: 'driver_license', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
      ],
    },
  });
  assert.equal(partialFix.refusal, 'vehicle_document_invalid', 'approving one doc line must not unlock rejected registration');
  // Correcting and resubmitting the rejected registration unlocks cleanly.
  const fullFix = await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0B-CAR-200',
      vehicleClass: 'car',
      validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0B-FIXED-REG',
      reason: 'Corrected registration verified by reviewer',
      checks: [
        { kind: 'vehicle_registration', outcome: 'approved', validFrom: now - 60_000, expiresAt: now + 7 * 86_400_000 },
      ],
    },
  });
  assert.equal(fullFix.refusal, null, 'corrected registration unlocks captain');
  assert.ok((await call('/jobs', { token: d2.token })).some(j => j.id === order1.id), 'unlocked captain sees open parcel');
  // Changing vehicle class bumps revision and refuses until vehicle papers are re-verified for the new class.
  const classChanged = await call(`/admin/driver-docs/${d2.user.id}`, {
    token: admin.token,
    body: {
      plate: 'P0B-CAR-200',
      vehicleClass: 'truck',
      validUntil: now + 7 * 86_400_000,
      evidenceRef: 'DOC-P0B-CLASS-TRUCK',
      reason: 'Requested class change to truck before inspection',
    },
  });
  assert.equal(classChanged.refusal, 'vehicle_document_invalid', 'class change invalidates prior vehicle checks');

  // Demoted admin loses driver-doc mutation rights cleanly.
  const tempAdmin = await call('/auth/register', { body: { phone: '0599590099', name: 'Temp Admin', password: 'secret1' } });
  await promote('0599590099');
  const tempLogin = await call('/auth/login', { body: { phone: '0599590099', password: 'secret1' } });
  db.prepare("UPDATE users SET role = 'customer' WHERE id = ?").run(tempAdmin.user.id);
  await call(`/admin/driver-docs/${d2.user.id}/revoke`, {
    token: tempLogin.token,
    body: { kind: 'driver_license', evidenceRef: 'REV-DEMOTED', reason: 'Demoted admin attempt' },
    expect: 403,
  });
  // SQLite does not load scoped staff_role (see ops.ts); this verifies blocked-admin 403 before validation. PG tests active support staff in tests/private-objects.mjs.
  db.prepare("UPDATE users SET role = 'admin', status = 'blocked' WHERE id = ?").run(tempAdmin.user.id);
  await call(`/admin/driver-docs/${d2.user.id}`, {
    token: tempLogin.token,
    body: { plate: '' },
    expect: 403,
  });

  // Verify user_version stays 3 for rollback safety.
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
  console.log('sqlite-driver-docs: ok (persisted expiry, append-only revoke, vehicle revision, class change, rejected doc correction, plate lock, insurance non-blocking, TOCTOU privacy, fail-closed)');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
