import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createProtectedRecovery } from '../src/protected-recovery.ts';
import { offlineSummary, readOfflineSummary } from '../src/offline-summary.ts';
const data = new Map(); let token = 'session-one', revision = 1, now = 1000, pauseSeal;
const key = (token, slot) => createHash('sha256').update(token + slot).digest();
const io = { read: async k => data.get(k) ?? null, write: async (k, v) => { if (v === null) data.delete(k); else data.set(k, v); },
  credential: async () => token, revision: () => revision, now: () => now,
  namespace: async token => createHash('sha256').update(token).digest('hex'),
  seal: async (text, token, slot) => { if (pauseSeal) await pauseSeal; const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(token, slot), iv);
    return Buffer.concat([iv, c.update(text), c.final(), c.getAuthTag()]).toString('base64'); },
  open: async (text, token, slot) => { const bytes = Buffer.from(text, 'base64'), d = createDecipheriv('aes-256-gcm', key(token, slot), bytes.subarray(0,12));
    d.setAuthTag(bytes.subarray(-16)); return Buffer.concat([d.update(bytes.subarray(12,-16)), d.final()]).toString(); } };
let store = createProtectedRecovery(io);
await store.write('command', { requestId: 'same', code: '1234' }, 1000);
assert.equal([...data.values()].some(v => v.includes('1234')), false);
store = createProtectedRecovery(io);
assert.deepEqual(await store.read('command'), { requestId: 'same', code: '1234' }, 'process replacement reopens exact encrypted pending payload');
const delivery = { requestId: 'shop-request', dropoffNote: 'مَعلم'.repeat(40), contact: '0599100017' };
await store.write('shop-checkout', delivery, 1000);
assert.ok([...data.values()].every(value => !value.includes(delivery.dropoffNote) && !value.includes(delivery.contact)), 'delivery details are encrypted');
assert.deepEqual(await createProtectedRecovery(io).read('shop-checkout'), delivery, 'checkout details survive a restart');
let reads = 0;
const temporaryCredentialFailure = createProtectedRecovery({ ...io, currentCredential: async () => {
  if (++reads === 2) throw new Error('temporary credential read failure');
  return true;
} });
await assert.rejects(temporaryCredentialFailure.read('shop-checkout'), /temporary credential read failure/);
assert.deepEqual(await temporaryCredentialFailure.read('shop-checkout'), delivery, 'credential errors do not remove a valid draft');
let opens = 0;
const temporaryDecryptFailure = createProtectedRecovery({ ...io, open: async (...args) => {
  if (++opens === 1) throw new Error('temporary crypto failure');
  return io.open(...args);
} });
await assert.rejects(temporaryDecryptFailure.read('shop-checkout'), /temporary crypto failure/);
assert.deepEqual(await temporaryDecryptFailure.read('shop-checkout'), delivery, 'decrypt errors do not remove a valid draft');
assert.deepEqual(await store.read('command'), { requestId: 'same', code: '1234' }, 'shop and driver commands use separate slots');
token = 'session-two'; revision++;
assert.equal(await store.read('command'), null, 'another login cannot read or overwrite an earlier session');
assert.equal(await store.read('shop-checkout'), null, 'another session cannot read encrypted delivery details');
token = 'session-one'; revision++; await store.clear('session-one'); token = 'session-two'; revision++;
assert.ok([...data.keys()].every(key => !key.endsWith('.shop-checkout')), 'logout removes the encrypted delivery details');
await store.write('summary', { safe: true }, 1000); now = 2000;
await assert.rejects(store.read('summary'), /recovery_record_unavailable/);
now = 1000; let finish; pauseSeal = new Promise(r => { finish = r; });
const pending = store.write('command', { code: '9999' }, 1000);
await new Promise(r => setImmediate(r)); revision++;
const logout = store.clear('session-two'); pauseSeal = null; finish();
await assert.rejects(pending, /session_changed/); await logout; assert.equal([...data.keys()].filter(key => !key.endsWith('.index')).length, 0, 'logout cannot race an old writer');
await store.write('command', { kept: true }, 1000);
await store.clear('session-one'); // a cleanup for a session that has since been replaced
assert.deepEqual(await store.read('command'), { kept: true }, 'clearing an ended session leaves the session that took over');
await store.clear('session-two');
await assert.rejects(store.write('command', { oversized: 'x'.repeat(3000) }, 1000), /too_large/);
const summary = offlineSummary(7, 'driver', [{ id: 4, driverId: 7, service: 'parcel', status: 'assigned', pickupCity: 'ramallah', dropoffCity: 'nablus',
  handoverCode: 'secret-proof', driverPhone: 'private-phone', pickupNote: 'private-address', price: 999 }], 1000);
assert.equal(JSON.stringify(summary).includes('private'), false); assert.equal(JSON.stringify(summary).includes('secret'), false);
assert.deepEqual(readOfflineSummary(summary, 1001, 60000), summary);
assert.equal(readOfflineSummary(summary, 61000, 60000), null);
assert.equal(offlineSummary(8, 'driver', [{ ...summary.orders[0], driverId: 7 }], 1000).orders.length, 0);
const requestedShop = { id: 34, customerId: 7, driverId: 8, service: 'shop', status: 'requested', pickupCity: 'tulkarm', dropoffCity: 'tulkarm' };
const privateOrder = { ...requestedShop, pickupPoint: { latitude: 32, longitude: 35 }, dropoffNote: 'private doorstep',
  contact: 'private phone', price: 999, handoverCode: 'secret code', shop: { state: 'accepted' } };
const customerPending = offlineSummary(7, 'customer', [
  privateOrder, { ...requestedShop, id: 35, customerId: 8 }, { ...requestedShop, id: 36, service: 'parcel' },
  { ...requestedShop, id: 37, status: 'cancelled' },
], 1000);
const minimalRequested = [{ id: 34, service: 'shop', status: 'requested', pickupCity: 'tulkarm', dropoffCity: 'tulkarm', scheduledFor: null }];
assert.deepEqual(customerPending.orders, minimalRequested, 'only this customer’s acknowledged Shop order and no new private fields');
assert.deepEqual(readOfflineSummary({ ...customerPending, orders: [privateOrder] }, 1001, 60000)?.orders, minimalRequested, 'reader also strips injected fields');
assert.equal(readOfflineSummary(customerPending, 61000, 60000), null);
for (const role of ['driver', 'admin']) {
  assert.deepEqual(offlineSummary(8, role, [privateOrder], 1000).orders, []);
  assert.equal(readOfflineSummary({ ...customerPending, role }, 1001, 60000), null);
}
for (const patch of [{ service: 'parcel' }, { status: 'cancelled' }, { status: 'completed' }]) {
  assert.equal(readOfflineSummary({ ...customerPending, orders: [{ ...minimalRequested[0], ...patch }] }, 1001, 60000), null);
}
assert.equal(offlineSummary(7, 'customer', Array.from({ length: 4 }, (_, i) => ({ ...requestedShop, id: 34 + i })), 1000).orders.length, 3);
assert.equal(readOfflineSummary({ ...customerPending, orders: Array(4).fill(minimalRequested[0]) }, 1001, 60000), null);

console.log('Protected recovery encryption, process replacement, session isolation, TTL, logout races, size bounds and minimal offline fields passed');
