// TRK-11: a lost-item support message is limited to a finished own order, tags the staff thread,
// and sends the assigned captain one support push.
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
const { shutdown, server, db, persistence, promote } = await import('../server/main.ts');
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
  const now = Date.now();
  db.prepare("UPDATE orders SET driver_id = ?, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?")
    .run(captain.user.id, now, now, finished.id);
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

  const first = await call('/support/messages', { token: customer.token, body: {
    body: 'I left my keys in the car', requestId, topic: 'lost_item', orderId: finished.id,
  } });
  assert.equal(first.thread.orderId, finished.id);
  const stored = db.prepare('SELECT tags FROM support_threads WHERE id = ?').get(first.thread.id);
  assert.equal(stored.tags, 'lost_item');
  db.prepare("UPDATE support_threads SET tags = 'payment,lost_item' WHERE id = ?").run(first.thread.id); // a staff tag kept below
  assert.equal((await call('/admin/support?tag=lost_item', { token: admin.token })).length, 1);
  const counts = Object.fromEntries((await call('/admin/support/tags', { token: admin.token })).map(row => [row.tag, row.count]));
  assert.equal(counts.lost_item, 1);

  await settle();
  assert.equal(sent.length, 1);
  const push = sent[0][0];
  assert.equal(push.to, 'ExpoPushToken[synthetic-lost-item]');
  assert.equal(push.data.kind, 'support');
  assert.equal(push.data.order, finished.id);
  assert.equal(push.data.url, `/order/${finished.id}`);
  assert.equal(JSON.stringify(push).includes('0599160002'), false);

  await call('/support/messages', { token: customer.token, body: {
    body: 'I left my keys in the car', requestId, topic: 'lost_item', orderId: finished.id,
  } });
  await settle();
  assert.equal(sent.length, 1, 'replaying the request must not send another captain push');

  // A follow-up about the same lost item is a message, not a new case: no second captain push; staff tags are kept.
  await call('/support/messages', { token: customer.token, body: {
    body: 'They are on a blue keyring', requestId: randomUUID(), topic: 'lost_item', orderId: finished.id,
  } });
  await settle();
  assert.equal(sent.length, 1, 'a follow-up on the same case must not push the captain again');
  assert.equal(db.prepare('SELECT tags FROM support_threads WHERE id = ?').get(first.thread.id).tags, 'payment,lost_item');

  // A returned parcel is finished too; a second order in the same conversation is its own case and tells its captain.
  const back = await call('/orders', { token: customer.token, body: { ...input, detail: 'Came back', quotedPrice: quote(defaultSettings, input) } });
  db.prepare("UPDATE orders SET driver_id = ?, status = 'returned', updated_at = ? WHERE id = ?").run(captain.user.id, Date.now(), back.id);
  await call('/support/messages', { token: customer.token, body: {
    body: 'My charger was in the returned parcel', requestId: randomUUID(), topic: 'lost_item', orderId: back.id,
  } });
  await settle();
  const support = sent.flat().filter(message => message.data?.kind === 'support'); // the new booking also offers the job
  assert.deepEqual(support.map(message => message.data.order), [finished.id, back.id]);
  console.log('support lost item: ownership, finished status, staff tag, captain push and replay passed');
} finally {
  await shutdown();
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
}
