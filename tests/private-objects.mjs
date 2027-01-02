// WP12 private objects (PG + unit): coded-but-off Blob adapter with fake
// scanner/store in tests; custody is never changed by an upload.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { fixture } from './eligibility-support.mjs';
import { fakeObjectScanner, InMemoryObjectStore, objectsConfig, PRIVATE_OBJECT_MAX_BYTES, PrivateObjects } from '../server/domain/private-objects.ts';

assert.deepEqual(objectsConfig({}), { testFake: false, blobConfigured: false }, 'no configuration means honestly off');
assert.equal(objectsConfig({ NODE_ENV: 'test', WIND_OBJECTS_TEST_ONLY: '1' }).testFake, true);
assert.equal(objectsConfig({ WIND_BLOB_ENABLED: '1', WIND_BLOB_CONNECTION_STRING: 'synthetic', WIND_BLOB_CONTAINER: 'synthetic' }).blobConfigured, true);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const payload = (bytes, over = {}) => ({ purpose: 'condition-photo', contentType: 'image/jpeg',
  sizeBytes: bytes.length, sha256: sha256(bytes), contentBase64: bytes.toString('base64'), ...over });

const f = await fixture('privobj', { WIND_OBJECTS_TEST_ONLY: '1' });
try {
  const order = await f.book();
  await f.call(`/jobs/${order.id}/accept`, { token: f.d1.token, body: {} });
  const goodBytes = Buffer.from('synthetic condition photo bytes');
  const foreign = await f.account();
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: foreign.token, body: payload(goodBytes), expect: 403 })).error, 'forbidden', 'a wrong account cannot upload');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d2.token, body: payload(goodBytes), expect: 403 })).error, 'forbidden', 'an unassigned driver cannot upload');
  await f.call('/orders/999999999/objects', { token: f.customer.token, body: payload(goodBytes), expect: 404 });
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { purpose: 'driver-id-scan' }), expect: 400 })).error, 'invalid_input', 'driver ID scans are never collected');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { contentType: 'text/html' }), expect: 400 })).error, 'invalid_content_type');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { sizeBytes: goodBytes.length + 1 }), expect: 400 })).error, 'invalid_input');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { sizeBytes: PRIVATE_OBJECT_MAX_BYTES + 1 }), expect: 400 })).error, 'object_too_large');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { sha256: sha256(Buffer.from('other bytes')) }), expect: 400 })).error, 'checksum_mismatch');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes, { sha256: 'not-a-hash' }), expect: 400 })).error, 'invalid_checksum');
  const custodyBefore = Number((await f.db.one('SELECT count(*) n FROM custody_records WHERE order_id=?', order.id)).n);
  const uploaded = await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(goodBytes) });
  assert.equal(uploaded.scanState, 'clean', 'the fake scanner passes clean bytes from quarantine');
  assert.equal(uploaded.sha256, sha256(goodBytes));
  assert.equal(uploaded.retentionUntil - uploaded.createdAt, 90 * 86400000, 'purpose-based retention is recorded');
  assert.equal((await f.db.one('SELECT status FROM orders WHERE id=?', order.id)).status, 'assigned', 'an upload alone never changes custody or status');
  assert.equal(Number((await f.db.one('SELECT count(*) n FROM custody_records WHERE order_id=?', order.id)).n), custodyBefore, 'an upload writes no custody record');
  const rejected = await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(Buffer.from('MALICIOUS synthetic payload')) });
  assert.equal(rejected.scanState, 'rejected');
  assert.equal((await f.call(`/orders/${order.id}/objects/${rejected.id}/read`, { token: f.customer.token, body: {}, expect: 409 })).error, 'object_rejected', 'rejected objects are never readable');
  const listed = await f.call(`/orders/${order.id}/objects`, { token: f.customer.token });
  assert.equal(listed.length, 2);
  await f.call(`/orders/${order.id}/objects`, { token: foreign.token, expect: 403 });
  const grant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: f.customer.token, body: {} });
  assert.ok(grant.token); assert.ok(grant.expiresAt > Date.now());
  const content = await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${grant.token}`, { token: f.customer.token });
  assert.equal(Buffer.from(content.contentBase64, 'base64').toString(), goodBytes.toString(), 'a participant reads the clean object back');
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content`, { token: f.customer.token, expect: 401 })).error, 'read_invalid', 'a guessed object id without a grant is denied');
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${grant.token}`, { token: f.d1.token, expect: 403 })).error, 'forbidden', 'a grant is bound to its subject');
  const adminGrant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: f.admin.token, body: {} });
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${adminGrant.token}`, { token: f.admin.token })).sha256, sha256(goodBytes), 'a scoped admin reads through the same expiring grant');
  const driverGrant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: f.d1.token, body: {} });
  await f.db.run('UPDATE private_object_reads SET expires_at=? WHERE token_hash=?', Date.now() - 1000, sha256(driverGrant.token));
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${driverGrant.token}`, { token: f.d1.token, expect: 401 })).error, 'read_expired', 'an expired grant is denied');
  // Document proofs: strict reviewer/admin scope vs unrelated staff + expiry enforcement before purge.
  const docBytes = Buffer.from('synthetic driver license proof');
  const doc = await f.call(`/orders/${order.id}/objects`, { token: f.d1.token, body: payload(docBytes, { purpose: 'document', contentType: 'application/pdf' }) });
  const supportStaff = await f.account('admin');
  await f.db.run("UPDATE users SET staff_role='support' WHERE id=?", supportStaff.user.id);
  const reviewerStaff = await f.account('admin');
  await f.db.run("UPDATE users SET staff_role='driver_reviewer' WHERE id=?", reviewerStaff.user.id);
  const supportList = await f.call(`/orders/${order.id}/objects`, { token: supportStaff.token });
  assert.ok(!supportList.some(item => item.id === doc.id), 'unrelated support staff cannot list document proofs');
  assert.equal((await f.call(`/orders/${order.id}/objects/${doc.id}/read`, { token: supportStaff.token, body: {}, expect: 403 })).error, 'forbidden', 'unrelated support staff cannot mint document read grant');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: supportStaff.token, body: payload(docBytes, { purpose: 'document', contentType: 'application/pdf' }), expect: 403 })).error, 'forbidden', 'unrelated support staff cannot upload document proofs');
  assert.equal((await f.call(`/admin/driver-docs/${f.d1.user.id}`, { token: supportStaff.token, body: { plate: '' }, expect: 403 })).error, 'forbidden', 'unrelated support admin fails closed 403 before validation or backend gate');
  assert.equal((await f.call(`/admin/driver-docs/${f.d1.user.id}/revoke`, { token: supportStaff.token, body: { reason: 'x' }, expect: 403 })).error, 'forbidden', 'unrelated support admin fails closed 403 on revoke before validation or backend gate');
  const reviewerUpload = await f.call(`/orders/${order.id}/objects`, { token: reviewerStaff.token, body: payload(docBytes, { purpose: 'document', contentType: 'application/pdf' }) });
  assert.equal(reviewerUpload.purpose, 'document', 'driver_reviewer can upload document proof');
  const reviewerGrant = await f.call(`/orders/${order.id}/objects/${doc.id}/read`, { token: reviewerStaff.token, body: {} });
  assert.equal((await f.call(`/orders/${order.id}/objects/${doc.id}/content?readToken=${reviewerGrant.token}`, { token: reviewerStaff.token })).sha256, sha256(docBytes), 'assigned driver_reviewer reads document proof');
  const reviewerList = await f.call(`/orders/${order.id}/objects`, { token: reviewerStaff.token });
  assert.ok(reviewerList.some(item => item.id === doc.id) && reviewerList.some(item => item.id === reviewerUpload.id), 'driver_reviewer sees both uploaded document proofs');
  assert.ok(!reviewerList.some(item => item.id === uploaded.id) && reviewerList.every(item => item.purpose === 'document'), 'driver_reviewer excludes non-document proofs');
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: reviewerStaff.token, body: {}, expect: 403 })).error, 'forbidden', 'driver_reviewer cannot read condition-photo');
  const supportPhotoGrant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: supportStaff.token, body: {} });
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${supportPhotoGrant.token}`, { token: supportStaff.token })).sha256, sha256(goodBytes), 'support reads condition-photo proof');
  const financeStaff = await f.account('admin');
  await f.db.run("UPDATE users SET staff_role='finance' WHERE id=?", financeStaff.user.id);
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: financeStaff.token, expect: 403 })).error, 'forbidden', 'unrelated finance staff cannot list order proofs');
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: financeStaff.token, body: {}, expect: 403 })).error, 'forbidden', 'unrelated finance staff cannot read condition-photo');
  const blockedAdmin = await f.account('admin');
  await f.db.run("UPDATE users SET staff_role='support' WHERE id=?", blockedAdmin.user.id);
  const preBlockGrant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: blockedAdmin.token, body: {} });
  await f.db.run("UPDATE users SET status='blocked' WHERE id=?", blockedAdmin.user.id);
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${preBlockGrant.token}`, { token: blockedAdmin.token, expect: 401 })).error, 'unauthorized', 'blocked admin session is rejected before object authorization');
  const demotedAdmin = await f.account('admin');
  await f.db.run("UPDATE users SET staff_role='support' WHERE id=?", demotedAdmin.user.id);
  const preDemoteGrant = await f.call(`/orders/${order.id}/objects/${uploaded.id}/read`, { token: demotedAdmin.token, body: {} });
  await f.db.run("UPDATE users SET staff_role='finance' WHERE id=?", demotedAdmin.user.id);
  assert.equal((await f.call(`/orders/${order.id}/objects/${uploaded.id}/content?readToken=${preDemoteGrant.token}`, { token: demotedAdmin.token, expect: 403 })).error, 'forbidden', 'active admin downgraded to unrelated role loses existing read grant');
  assert.equal((await f.call(`/orders/${order.id}/objects`, { token: demotedAdmin.token, expect: 403 })).error, 'forbidden', 'active admin downgraded to unrelated role cannot list proofs');
  // Released captain loses proof access immediately, including pre-release read tokens.
  const relOrder = await f.book();
  await f.call(`/jobs/${relOrder.id}/accept`, { token: f.d2.token, body: {} });
  const relPhoto = await f.call(`/orders/${relOrder.id}/objects`, { token: f.d2.token, body: payload(goodBytes) });
  const relGrant = await f.call(`/orders/${relOrder.id}/objects/${relPhoto.id}/read`, { token: f.d2.token, body: {} });
  await f.call(`/orders/${relOrder.id}/release`, { token: f.d2.token, body: {} });
  assert.equal((await f.call(`/orders/${relOrder.id}/objects`, { token: f.d2.token, expect: 403 })).error, 'forbidden', 'released captain cannot list proofs');
  assert.equal((await f.call(`/orders/${relOrder.id}/objects/${relPhoto.id}/read`, { token: f.d2.token, body: {}, expect: 403 })).error, 'forbidden', 'released captain cannot mint proof read grant');
  assert.equal((await f.call(`/orders/${relOrder.id}/objects/${relPhoto.id}/content?readToken=${relGrant.token}`, { token: f.d2.token, expect: 403 })).error, 'forbidden', 'released captain loses pre-release read token access');
  // After retention expiry: hidden from list, mintRead and existing valid token fail closed (404).
  const liveDocGrant = await f.call(`/orders/${order.id}/objects/${doc.id}/read`, { token: f.customer.token, body: {} });
  await f.db.run('UPDATE private_objects SET retention_until=? WHERE id=?::uuid', Date.now() - 1000, doc.id);
  assert.ok(!(await f.call(`/orders/${order.id}/objects`, { token: f.customer.token })).some(item => item.id === doc.id), 'expired document is hidden from list');
  assert.equal((await f.call(`/orders/${order.id}/objects/${doc.id}/read`, { token: f.customer.token, body: {}, expect: 404 })).error, 'not_found', 'expired document cannot mint read token');
  assert.equal((await f.call(`/orders/${order.id}/objects/${doc.id}/content?readToken=${liveDocGrant.token}`, { token: f.customer.token, expect: 404 })).error, 'not_found', 'expired document fails closed even with live grant');

  // Actual retention purge: removes expired bytes from ObjectStore and rows from DB while keeping live objects.
  const store = new InMemoryObjectStore();
  const purgeSvc = new PrivateObjects(f.db, (status, message) => { throw Object.assign(new Error(message), { status }); }, { store, scanner: fakeObjectScanner });
  const expiringBytes = Buffer.from('synthetic expiring doc');
  const expiringDoc = await purgeSvc.upload(f.d1.user, order.id, payload(expiringBytes, { purpose: 'document', contentType: 'application/pdf' }));
  const liveBytes = Buffer.from('synthetic live doc');
  const liveDoc = await purgeSvc.upload(f.d1.user, order.id, payload(liveBytes, { purpose: 'document', contentType: 'application/pdf' }));
  const expiringRow = await f.db.one('SELECT storage_key FROM private_objects WHERE id=?::uuid', expiringDoc.id);
  const liveRow = await f.db.one('SELECT storage_key FROM private_objects WHERE id=?::uuid', liveDoc.id);
  await purgeSvc.mintRead(f.customer.user, order.id, expiringDoc.id);
  await f.db.run('UPDATE private_objects SET retention_until=? WHERE id=?::uuid', Date.now() - 1000, expiringDoc.id);
  const purged = await purgeSvc.purgeExpired();
  assert.ok(purged.purgedObjects >= 1, 'purgeExpired deletes expired objects');
  assert.ok(purged.purgedGrants >= 1, 'purgeExpired deletes expired grants');
  assert.equal(await store.get(String(expiringRow.storage_key)), null, 'expired bytes removed from storage');
  assert.equal(await f.db.one('SELECT 1 FROM private_objects WHERE id=?::uuid', expiringDoc.id), undefined, 'expired DB row deleted');
  assert.ok(await store.get(String(liveRow.storage_key)), 'live object bytes preserved');
  assert.ok(await f.db.one('SELECT 1 FROM private_objects WHERE id=?::uuid', liveDoc.id), 'live DB row preserved');

  // Failure-isolated purge: one failing storage delete must not block purging remaining expired objects, and retry is idempotent.
  const flakyStore = new InMemoryObjectStore();
  const baseDelete = flakyStore.delete.bind(flakyStore);
  let failKey = null;
  flakyStore.delete = async key => {
    if (key === failKey) throw new Error('simulated_storage_fault');
    return baseDelete(key);
  };
  const flakySvc = new PrivateObjects(f.db, (status, message) => { throw Object.assign(new Error(message), { status }); }, { store: flakyStore, scanner: fakeObjectScanner });
  const failDoc = await flakySvc.upload(f.d1.user, order.id, payload(Buffer.from('synthetic fail-first doc'), { purpose: 'document', contentType: 'application/pdf' }));
  const okDoc = await flakySvc.upload(f.d1.user, order.id, payload(Buffer.from('synthetic second doc'), { purpose: 'document', contentType: 'application/pdf' }));
  const failKeyRow = await f.db.one('SELECT storage_key FROM private_objects WHERE id=?::uuid', failDoc.id);
  const okKeyRow = await f.db.one('SELECT storage_key FROM private_objects WHERE id=?::uuid', okDoc.id);
  failKey = String(failKeyRow.storage_key);
  await f.db.run('UPDATE private_objects SET retention_until=? WHERE id IN (?::uuid, ?::uuid)', Date.now() - 1000, failDoc.id, okDoc.id);
  const partial = await flakySvc.purgeExpired();
  assert.equal(partial.failedObjects, 1, 'failed object counted without aborting batch');
  assert.ok(partial.purgedObjects >= 1, 'second expired object still purged despite first failure');
  assert.equal(await flakyStore.get(String(okKeyRow.storage_key)), null, 'second expired object bytes deleted');
  assert.equal(await f.db.one('SELECT 1 FROM private_objects WHERE id=?::uuid', okDoc.id), undefined, 'second expired DB row deleted');
  assert.ok(await f.db.one('SELECT 1 FROM private_objects WHERE id=?::uuid', failDoc.id), 'failed expired DB row retained for retry');
  // Simulate DB delete failing after storage bytes were already deleted: retry must succeed idempotently.
  failKey = null;
  await baseDelete(String(failKeyRow.storage_key));
  const retry = await flakySvc.purgeExpired();
  assert.equal(retry.failedObjects, 0, 'idempotent retry succeeds when bytes are already gone');
  assert.equal(await f.db.one('SELECT 1 FROM private_objects WHERE id=?::uuid', failDoc.id), undefined, 'retried DB row deleted');
  console.log('WP12 private-objects: authorization matrix, reviewer scoping, upload authz, expiry fail-closed, isolated idempotent retention purge, checksum/scan states, expiring reads, custody invariant passed');
} finally { await f.close(); }

const g = await fixture('privoff');
try {
  const order = await g.book();
  await g.call(`/jobs/${order.id}/accept`, { token: g.d1.token, body: {} });
  const bytes = Buffer.from('synthetic bytes');
  assert.equal((await g.call(`/orders/${order.id}/objects`, { token: g.d1.token, body: payload(bytes), expect: 409 })).error, 'objects_unavailable', 'unconfigured upload is unavailable');
  assert.equal((await g.call(`/orders/${order.id}/objects`, { token: g.customer.token, expect: 409 })).error, 'objects_unavailable', 'unconfigured list is unavailable');
  assert.equal((await g.call(`/orders/${order.id}/objects/${randomUUID()}/read`, { token: g.customer.token, body: {}, expect: 409 })).error, 'objects_unavailable', 'unconfigured read grant is unavailable');
  assert.equal((await g.call(`/orders/${order.id}/objects/${randomUUID()}/content?readToken=synthetic`, { token: g.customer.token, expect: 409 })).error, 'objects_unavailable', 'unconfigured content is unavailable');
  console.log('WP12 private-objects: unconfigured backend returns objects_unavailable everywhere');
} finally { await g.close(); }
