import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressExposure, orderViewer } from '../server/domain/order-privacy.ts';
import { apiCaller } from './support/api.mjs';

const day = 86_400_000;
const row = { customer_id: 1, driver_id: 2, status: 'completed', updated_at: day, completed_at: 0,
  contact: '0599741101', pickup_note: 'Side gate', service: 'parcel' };
const captainView = orderViewer(row, { id: 2, role: 'driver', accountMode: 'captain' });
const context = { pairBlocked: false, now: day, driverTrackingEnded: false };
assert.equal(addressExposure(row, captainView, context).fields.contact, row.contact);
assert.equal(addressExposure(row, captainView, { ...context, now: day + 1 }).fields.contact, null);
const active = { ...row, status: 'returning' };
const wrongMode = orderViewer(active, { id: 2, role: 'driver', accountMode: 'personal' });
assert.equal(addressExposure(active, wrongMode, context).precise, false);
assert.equal(addressExposure(active, captainView, context).precise, true);
assert.equal(addressExposure(active, captainView, { ...context, driverTrackingEnded: true }).precise, false);

const postgres = process.argv.includes('--postgres') ? await import('./pg-support.mjs') : null;
const directory = mkdtempSync(join(tmpdir(), 'wind-order-privacy-'));
const target = postgres && await postgres.freshPostgres('privacy');
if (target) {
  await target.database.close();
  postgres.selectRuntime(target.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(directory, 'test.db'), WIND_ENABLED_SERVICES: 'parcel',
  WIND_IDENTITY_MODE: '', WIND_CONTACT_VERIFICATION_REQUIRED: 'false' });
const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const register = (phone, name, extra) => call('/auth/register', { body: { phone, name, password: 'secret1', ...extra } });

const privateFields = ['pickupPoint', 'dropoffPoint', 'pickupNote', 'dropoffNote', 'detail', 'recipientName',
  'contact', 'pickupContact', 'recipientPhone', 'driverPhone', 'pairBlocked', 'exceptionDetail'];
const snapshot = order => Object.fromEntries(privateFields.map(key => [key, order[key]]));
async function readBoth(id, { token }) {
  const list = await call('/orders', { token });
  const listed = list.find(o => o.id === id);
  assert.ok(listed);
  const detail = await call(`/orders/${id}?liveProtocol=1&recoveryProtocol=1`, { token });
  assert.deepEqual(snapshot(detail), snapshot(listed));
  const active = await call('/orders?active=1&journeyProtocol=1', { token });
  const current = active.find(o => o.id === id);
  if (detail.status === 'assigned') assert.deepEqual(snapshot(current), snapshot(detail));
  else assert.equal(current, undefined);
  return detail;
}
function hiddenStops(o) {
  assert.deepEqual([o.pickupPoint, o.dropoffPoint, o.pickupNote, o.dropoffNote, o.detail, o.recipientName,
    o.recipientPhone, o.pickupContact, o.exceptionDetail], [null, null, '', '', '', '', null, null, null]);
  assert.equal(o.handoverCode, null);
}
function noContact(o) {
  assert.deepEqual([o.contact, o.driverPhone, o.pickupContact, o.recipientPhone], [null, undefined, null, null]);
}
function evidence(o) {
  assert.equal(o.pickupPoint.latitude, 31.9);
  assert.equal(o.dropoffPoint.longitude, 35.26);
  assert.deepEqual([o.pickupNote, o.dropoffNote, o.detail, o.recipientName, o.recipientPhone, o.contact],
    ['Side gate', 'Third floor', 'Blue box', 'Lina', '0599741104', row.contact]);
}

try {
  const customer = await register(row.contact, 'Sender');
  const captain = await register('0599741102', 'Captain', { role: 'driver', vehicle: 'van' });
  await register('0599741103', 'Support');
  await promote('0599741103');
  const admin = await call('/auth/login', { body: { phone: '0599741103', password: 'secret1' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });
  const now = Date.now();
  const seed = async status => Number((await persistence.run(`INSERT INTO orders
    (customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,
     loading_help,price,recommended_price,commission,status,handover_code,created_at,updated_at,completed_at,
     pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,recipient_name,recipient_phone,pickup_contact)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Side gate','Third floor',?,'Blue box','small',0,20,20,3,?,'1234',?,?,?,
     31.9,35.2,32.22,35.26,'Lina','0599741104','0599741105')`,
    customer.user.id, captain.user.id, row.contact, status, now, now, status === 'assigned' ? null : now)).lastInsertRowid);
  const id = await seed('assigned');
  const matched = await readBoth(id, captain);
  evidence(matched);
  const cancelled = await call(`/orders/${id}/cancel`, { token: customer.token, body: {} });
  noContact(cancelled);
  const ended = await readBoth(id, captain);
  hiddenStops(ended);
  noContact(ended);
  evidence(await readBoth(id, admin));
  const livePath = `/orders/${id}/live?privacy=1&stateV=2&state=previous&driver=${matched.driverId}`;
  const live = await call(livePath, { token: captain.token });
  assert.equal(live.matchEnded, true, 'a watch can evict a previous session before detail refresh');
  assert.equal(live.driverLocation, null);

  const done = await seed('completed');
  const returned = await seed('returned');
  const concurrent = await seed('assigned');
  for (const finished of [done, returned]) {
    const recent = await readBoth(finished, captain);
    hiddenStops(recent);
    assert.equal(recent.contact, row.contact);
    assert.equal((await readBoth(finished, customer)).driverPhone, captain.user.phone);
  }
  const block = (actor, blocked) => call(`/orders/${done}/pair-block`, { token: actor.token, body: { blocked } });
  noContact(await block(customer, true));
  const blocked = await readBoth(done, captain);
  assert.equal(blocked.pairBlocked, false, 'only the viewer’s own block is disclosed');
  hiddenStops(blocked);
  noContact(blocked);
  const blockedActive = await readBoth(concurrent, captain);
  hiddenStops(blockedActive);
  noContact(blockedActive);
  evidence(await readBoth(concurrent, admin));
  noContact(await readBoth(returned, captain));
  evidence(await readBoth(done, admin));
  await block(captain, true);
  noContact(await block(customer, false));
  noContact(await readBoth(done, customer));
  await block(captain, false);
  assert.equal((await readBoth(done, captain)).contact, row.contact);
  await persistence.run('UPDATE orders SET completed_at = ? WHERE id = ?', now - day - 1, done);
  const expired = await readBoth(done, captain);
  hiddenStops(expired);
  noContact(expired);
  noContact(await readBoth(done, customer));
  evidence(await readBoth(done, admin));
} finally {
  await shutdown();
  if (target) await postgres.dropSchema(target.schema);
  rmSync(directory, { recursive: true, force: true });
}
