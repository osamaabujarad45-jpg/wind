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

  // Cancelled trip is refused (409 not_finished).
  const cancelled = await call('/orders', { token: customer.token, body: { ...input, detail: 'Cancelled trip', quotedPrice: quote(defaultSettings, input) } });
  await finish(cancelled.id, captain.user.id, 'cancelled');
  const cancelledResp = await call('/support/messages', { token: customer.token, body: {
    body: 'Lost item on cancelled trip', requestId: randomUUID(), topic: 'lost_item', orderId: cancelled.id,
  }, expect: 409 });
  assert.equal(cancelledResp.error, 'not_finished');

  // Removing the lost_item tag + closing the thread + re-reporting the same order must NOT push the captain again.
  await call(`/admin/support/${first.thread.id}/tags`, { token: admin.token, body: { tags: ['payment'] } });
  const beforeClose = await call(`/admin/support/${first.thread.id}`, { token: admin.token });
  const latestMsgId = Math.max(...beforeClose.messages.map(m => m.id));
  await call(`/admin/support/${first.thread.id}/close`, { token: admin.token, body: { seen: latestMsgId } });
  const reopened = await call('/support/messages', { token: customer.token, body: {
    body: 'Still looking for my keys', requestId: randomUUID(), topic: 'lost_item', orderId: finished.id,
  } });
  assert.notEqual(reopened.thread.id, first.thread.id, 'new thread opens after staff closed the old one');
  assert.equal(await tagsOf(reopened.thread.id), 'lost_item');
  await settle();
  assert.deepEqual((await supportPushes(captain.user.id)).map(data => data.order), [finished.id, back.id],
    're-reporting after tag removal and close must not push the captain a second time');

  // An ordinary message about Order B inside a thread already tagged lost_item for Order A must NOT suppress
  // Order B's first genuine lost-item captain push.
  const orderB = await call('/orders', { token: customer.token, body: { ...input, detail: 'Order B after ordinary msg', quotedPrice: quote(defaultSettings, input) } });
  await finish(orderB.id, captain.user.id, 'completed');
  await call('/support/messages', { token: customer.token, body: {
    body: 'Quick question about delivery time on Order B', requestId: randomUUID(), orderId: orderB.id,
  } });
  await settle();
  assert.deepEqual((await supportPushes(captain.user.id)).map(data => data.order), [finished.id, back.id],
    'ordinary message about Order B must not push the captain');
  await call('/support/messages', { token: customer.token, body: {
    body: 'Actually left my glasses on Order B', requestId: randomUUID(), topic: 'lost_item', orderId: orderB.id,
  } });
  await settle();
  assert.deepEqual((await supportPushes(captain.user.id)).map(data => data.order), [finished.id, back.id, orderB.id],
    'first genuine lost-item report for Order B must still push its captain once');

  // Time boundary: just inside 24h succeeds; just past 24h refuses new lost-item reports, while receipt stays readable,
  // extra contact rights expire independently, and replay/follow-up still work.
  const DAY = 24 * 3_600_000;
  const now = Date.now();
  const nearEnd = await call('/orders', { token: customer.token, body: { ...input, detail: 'Inside window', quotedPrice: quote(defaultSettings, input) } });
  await persistence.run('UPDATE orders SET driver_id = ?, status = ?, completed_at = ?, updated_at = ? WHERE id = ?',
    captain.user.id, 'completed', now - (DAY - 60_000), now - (DAY - 60_000), nearEnd.id);
  const nearReqId = randomUUID();
  await call('/support/messages', { token: customer.token, body: {
    body: 'Left umbrella just inside 24h', requestId: nearReqId, topic: 'lost_item', orderId: nearEnd.id,
  } });
  await settle();
  assert.deepEqual((await supportPushes(captain.user.id)).map(data => data.order), [finished.id, back.id, orderB.id, nearEnd.id]);

  // Share token created before finishing: verify it never leaks contact info or reopens tracking past 24h.
  const tracked = await call('/orders', { token: customer.token, body: { ...input, detail: 'Tracked lost item', quotedPrice: quote(defaultSettings, input) } });
  const shared = await call(`/orders/${tracked.id}/share`, { token: customer.token, body: {} });
  const shareToken = shared.path.split('/').pop();
  await persistence.run('UPDATE orders SET driver_id = ?, status = ?, completed_at = ?, updated_at = ? WHERE id = ?',
    captain.user.id, 'completed', now - (DAY - 60_000), now - (DAY - 60_000), tracked.id);
  const trackInside = await call(`/track/${shareToken}`, { method: 'GET' });
  assert.equal(trackInside.driver, null, 'finished share link exposes no driver');
  assert.equal(trackInside.driverLocation, null, 'finished share link exposes no live location');
  assert.equal(JSON.stringify(trackInside).includes('0599160002'), false, 'no customer phone on share link');
  assert.equal(JSON.stringify(trackInside).includes('0599160004'), false, 'no captain phone on share link');
  await call('/support/messages', { token: customer.token, body: {
    body: 'Left jacket in tracked trip', requestId: randomUUID(), topic: 'lost_item', orderId: tracked.id,
  } });
  await settle();

  // Push completed_at just past 24h and bump updated_at forward (simulating a later dispute tick).
  const expired = now - (DAY + 60_000);
  await persistence.run('UPDATE orders SET completed_at = ?, updated_at = ? WHERE id = ?', expired, now, tracked.id);
  await persistence.run('UPDATE orders SET completed_at = ?, updated_at = ? WHERE id = ?', expired, expired, nearEnd.id);
  const lateResp = await call('/support/messages', { token: customer.token, body: {
    body: 'Too late for new lost-item push', requestId: randomUUID(), topic: 'lost_item', orderId: nearEnd.id,
  }, expect: 409 });
  assert.equal(lateResp.error, 'lost_item_window_closed');

  // Replay of the inside-window requestId still succeeds without pushing again.
  await call('/support/messages', { token: customer.token, body: {
    body: 'Left umbrella just inside 24h', requestId: nearReqId, topic: 'lost_item', orderId: nearEnd.id,
  } });
  await settle();
  assert.equal((await supportPushes(captain.user.id)).length, 5, 'expired replay must not send another push');

  // Receipt stays readable, extra contact rights expire independently, and live location stays absent.
  const custReceipt = await call(`/orders/${tracked.id}`, { token: customer.token });
  assert.equal(custReceipt.status, 'completed');
  assert.equal(custReceipt.driverLocation, null);
  assert.equal(custReceipt.driverPhone, undefined);
  assert.equal(custReceipt.contact, null);
  assert.equal(custReceipt.pickupContact, null);
  assert.equal(custReceipt.recipientPhone, null);
  const capReceipt = await call(`/orders/${tracked.id}`, { token: captain.token });
  assert.equal(capReceipt.status, 'completed');
  assert.equal(capReceipt.driverLocation, null);
  assert.equal(capReceipt.contact, null);
  assert.equal(capReceipt.pickupContact, null);
  assert.equal(capReceipt.recipientPhone, null);
  const adminReceipt = await call(`/orders/${tracked.id}`, { token: admin.token });
  assert.equal(adminReceipt.contact, '0599160002', 'support retains contact visibility after window expires');

  // Public share link is expired past 24h from completed_at even when updated_at was bumped.
  await call(`/track/${shareToken}`, { method: 'GET', expect: 404 });
  if (postgres) {
    await call(`/track/${shareToken}/realtime`, { method: 'GET', expect: 404 });
  }

  // Ordinary follow-up to Wind support without topic:'lost_item' still works after 24h so customer can follow their case.
  await call('/support/messages', { token: customer.token, body: {
    body: 'Checking in with support on the jacket case', requestId: randomUUID(), orderId: tracked.id,
  } });

  // Pair-blocked customer/driver: lost-item case still opens for support, pushes NO captain, and withholds post-trip phones.
  const blockedOrder = await call('/orders', { token: customer.token, body: { ...input, detail: 'Pair blocked', quotedPrice: quote(defaultSettings, input) } });
  await finish(blockedOrder.id, captain.user.id, 'completed');
  await call(`/orders/${blockedOrder.id}/pair-block`, { token: customer.token, body: { blocked: true } });
  const blockedMsg = await call('/support/messages', { token: customer.token, body: {
    body: 'Left notebook in pair-blocked trip', requestId: randomUUID(), topic: 'lost_item', orderId: blockedOrder.id,
  } });
  assert.equal(await tagsOf(blockedMsg.thread.id), 'lost_item');
  await settle();
  assert.equal((await supportPushes(captain.user.id)).length, 5, 'pair-blocked captain must NOT receive a push');
  const blockedCustView = await call(`/orders/${blockedOrder.id}`, { token: customer.token });
  assert.equal(blockedCustView.status, 'completed');
  assert.equal(blockedCustView.driverPhone, undefined, 'pair-blocked customer receipt hides captain phone');
  assert.equal(blockedCustView.contact, null);
  const blockedCapView = await call(`/orders/${blockedOrder.id}`, { token: captain.token });
  assert.equal(blockedCapView.status, 'completed');
  assert.equal(blockedCapView.contact, null, 'pair-blocked captain receipt hides customer phone');
  const blockedAdminView = await call(`/orders/${blockedOrder.id}`, { token: admin.token });
  assert.equal(blockedAdminView.contact, '0599160002', 'admin retains contact info to mediate pair-blocked lost item');

  console.log(`${postgres ? 'PostgreSQL' : 'SQLite'} support lost item: ownership, finished status, window boundary, pair-block, close/re-report, track expiry, staff tag, captain push and replay passed`);
} finally {
  await shutdown();
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
}
