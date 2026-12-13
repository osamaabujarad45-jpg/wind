// TRK-11: a lost-item support message is limited to a finished own order, tags the staff thread,
// and sends the assigned captain one support push.
// tests/pg-support-lost-item.mjs runs this same file against PostgreSQL (WIND_LOST_ITEM_TEST_POSTGRES=1).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-support-lost-item-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_EXPO_PUSH_ENABLED = '1';
const postgres = process.env.WIND_LOST_ITEM_TEST_POSTGRES === '1';
if (postgres) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const fresh = await freshPostgres('lostitem');
  await fresh.database.close();
  selectRuntime(fresh.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
const { shutdown, server, persistence, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://exp.host/--/api/v2/push/send')) return realFetch(url, init);
  sent.push(JSON.parse(init.body));
  return Promise.resolve(new Response(JSON.stringify({ data: [{ status: 'ok' }] }), { status: 200 }));
};
const inFlight = new Set();
const detached = persistence.detached.bind(persistence);
persistence.detached = work => {
  const running = detached(work);
  inFlight.add(running);
  void running.then(() => inFlight.delete(running), () => inFlight.delete(running));
  return running;
};
const settle = async () => { while (inFlight.size) await Promise.allSettled([...inFlight]); };
const call = apiCaller(() => base, realFetch);
const tagsOf = async id => (await persistence.one('SELECT tags FROM support_threads WHERE id = ?', id)).tags;
const finish = (id, driverId, status) => persistence.run('UPDATE orders SET driver_id = ?, status = ?, completed_at = ?, updated_at = ? WHERE id = ?',
  driverId, status, Date.now(), Date.now(), id);
// The captain's support pushes, in order: SQLite sends them to Expo in-process; PostgreSQL records a durable event and an
// outbox row per captain device, which the worker delivers.
const supportPushes = async captainId => postgres
  ? (await persistence.all(`SELECT e.payload FROM domain_events e JOIN outbox o ON o.event_id = e.id
      WHERE e.type = 'notification.requested' AND e.payload->>'kind' = 'support' AND o.destination LIKE ?
      ORDER BY e.occurred_at, e.id`, `expon:${captainId}:%`)).map(row => typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload)
  : sent.flat().filter(message => message.data?.kind === 'support').map(message => message.data);

try {
  const admin = await call('/auth/register', { body: { phone: '0599160001', name: 'Admin', password: 'secret1' } });
  await promote('0599160001');
  admin.token = (await call('/auth/login', { body: { phone: '0599160001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599160002', name: 'Laila', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599160003', name: 'Other', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599160004', name: 'Omar', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599160002', detail: 'Box' };
  const finished = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  await finish(finished.id, captain.user.id, 'completed');
  const active = await call('/orders', { token: customer.token, body: { ...input, detail: 'Still moving', quotedPrice: quote(defaultSettings, input) } });

  await call('/push/native/register', { token: captain.token, body: {
    expoPushToken: 'ExpoPushToken[synthetic-lost-item]', deviceId: randomUUID(), platform: 'android', lang: 'en',
  } });
  sent.length = 0;

  const requestId = randomUUID();
  await call('/support/messages', { token: stranger.token, body: {
    body: 'This is not my order', requestId: randomUUID(), topic: 'lost_item', orderId: finished.id,
  }, expect: 404 });
  // The captain is the one told, never the reporter (TRK-11).
  await call('/support/messages', { token: captain.token, body: {
    body: 'A passenger left a bag', requestId: randomUUID(), topic: 'lost_item', orderId: finished.id,
  }, expect: 404 });
  const activeResponse = await call('/support/messages', { token: customer.token, body: {
    body: 'I lost something', requestId: randomUUID(), topic: 'lost_item', orderId: active.id,
  }, expect: 409 });
  assert.equal(activeResponse.error, 'not_finished');
  await call('/support/messages', { token: customer.token, body: {
    body: 'Unknown topic', requestId: randomUUID(), topic: 'other_case', orderId: finished.id,
  }, expect: 400 });
  await call('/support/messages', { token: customer.token, body: {
    body: 'Missing order for lost item', requestId: randomUUID(), topic: 'lost_item',
  }, expect: 400 });
  await call('/support/messages', { token: customer.token, body: {
    body: 'Invalid order for lost item', requestId: randomUUID(), topic: 'lost_item', orderId: 0,
  }, expect: 400 });

  const first = await call('/support/messages', { token: customer.token, body: {
    body: 'I left my keys in the car', requestId, topic: 'lost_item', orderId: finished.id,
  } });
  assert.equal(first.thread.orderId, finished.id);
  assert.equal(await tagsOf(first.thread.id), 'lost_item');
  await persistence.run("UPDATE support_threads SET tags = 'payment,lost_item' WHERE id = ?", first.thread.id); // a staff tag kept below
  assert.equal((await call('/admin/support?tag=lost_item', { token: admin.token })).length, 1);
  const counts = Object.fromEntries((await call('/admin/support/tags', { token: admin.token })).map(row => [row.tag, row.count]));
  assert.equal(counts.lost_item, 1);

  await settle();
  const pushed = await supportPushes(captain.user.id);
  assert.deepEqual(pushed.map(data => data.order), [finished.id], 'one captain push for the case');
  const pushedJson = JSON.stringify(pushed);
  assert.equal(pushedJson.includes('0599160002'), false, 'no customer phone number in the push');
  assert.equal(pushedJson.includes('0599160004'), false, 'no captain phone number in the push');
  if (!postgres) {
    const push = sent.flat().find(message => message.data?.kind === 'support');
    assert.equal(push.to, 'ExpoPushToken[synthetic-lost-item]');
    assert.equal(push.data.url, `/order/${finished.id}`);
    assert.equal(JSON.stringify(push).includes('0599160002'), false, 'no customer phone in Expo push');
    assert.equal(JSON.stringify(push).includes('0599160004'), false, 'no captain phone in Expo push');
  }

  await call('/support/messages', { token: customer.token, body: {
    body: 'I left my keys in the car', requestId, topic: 'lost_item', orderId: finished.id,
  } });
  await settle();
  assert.equal((await supportPushes(captain.user.id)).length, 1, 'replaying the request must not send another captain push');

  // A follow-up about the same lost item is a message, not a new case: no second captain push; staff tags are kept.
  await call('/support/messages', { token: customer.token, body: {
    body: 'They are on a blue keyring', requestId: randomUUID(), topic: 'lost_item', orderId: finished.id,
  } });
  await settle();
  assert.equal((await supportPushes(captain.user.id)).length, 1, 'a follow-up on the same case must not push the captain again');
  assert.equal(await tagsOf(first.thread.id), 'payment,lost_item');

  // A returned parcel is finished too; a second order in the same conversation is its own case and tells its captain.
  const back = await call('/orders', { token: customer.token, body: { ...input, detail: 'Came back', quotedPrice: quote(defaultSettings, input) } });
  await finish(back.id, captain.user.id, 'returned');
  await call('/support/messages', { token: customer.token, body: {
    body: 'My charger was in the returned parcel', requestId: randomUUID(), topic: 'lost_item', orderId: back.id,
  } });
  await settle();
  assert.deepEqual((await supportPushes(captain.user.id)).map(data => data.order), [finished.id, back.id]);
  console.log(`${postgres ? 'PostgreSQL' : 'SQLite'} support lost item: ownership, finished status, staff tag, captain push and replay passed`);
} finally {
  await shutdown();
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
}
