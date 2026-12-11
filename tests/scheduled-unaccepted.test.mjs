// RIDE-12: a scheduled ride gets one no-captain-yet push in the ten-minute window.
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-scheduled-unaccepted-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-scheduled-unaccepted@example.invalid';
delete process.env.WIND_PROFILE_SWITCHING;
const { shutdown, server, db, persistence, alertReleasedJobs, UNACCEPTED_NOTICE_BEFORE } = await import('../server/main.ts');
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
  sent.push(init.body);
  return Promise.resolve(new Response(null, { status: 201 }));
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
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const auth = Buffer.alloc(16, 7);
const browser = (() => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
    read(body) {
      const asPublic = body.subarray(21, 21 + body[20]);
      const ikm = hmac(hmac(auth, ecdh.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
      const prk = hmac(body.subarray(0, 16), ikm);
      const decipher = createDecipheriv('aes-128-gcm',
        hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16),
        hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
      const sealed = body.subarray(21 + body[20]);
      decipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
})();

try {
  await new Promise(resolve => server.listen(0, resolve));
  const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, realFetch);
  const customer = await call('/auth/register', { body: { phone: '0599700101', name: 'Maha', password: 'secret1' } });
  await call('/push/subscribe', { token: customer.token, body: {
    endpoint: 'https://fcm.googleapis.com/send/scheduled-unaccepted', ...browser, bindSession: true,
  } });
  assert.ok((db.prepare('PRAGMA table_info(orders)').all()).some(row => row.name === 'unaccepted_notified_at'),
    'SQLite fresh schema has the RIDE-12 marker');

  const addOrder = (service, scheduledFor) => db.prepare(`INSERT INTO orders
    (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option,
     loading_help, price, status, created_at, updated_at, scheduled_for)
    VALUES (?, ?, 0, 'ramallah', 'nablus', 'Gate', 'Door', ?, 'Test order', '1', 0, 10, 'searching', ?, ?, ?)
    RETURNING id`).get(customer.user.id, service, '0599700101', Date.now(), Date.now(), scheduledFor).id;
  const marker = id => db.prepare('SELECT unaccepted_notified_at FROM orders WHERE id = ?').get(id).unaccepted_notified_at;

  // Before the ten-minute boundary, no marker is written and no push is queued.
  const pickup = Date.now() + UNACCEPTED_NOTICE_BEFORE;
  const ride = addOrder('ride', pickup);
  await alertReleasedJobs(pickup - UNACCEPTED_NOTICE_BEFORE - 1);
  await settle();
  assert.equal(marker(ride), null, 'before T-M the ride is not marked');
  assert.equal(sent.length, 0, 'before T-M no push is sent');

  // At T-M the compare-and-set marks it and queues exactly one unaccepted push.
  const noticeAt = pickup - UNACCEPTED_NOTICE_BEFORE;
  await alertReleasedJobs(noticeAt);
  await settle();
  assert.equal(marker(ride), noticeAt, 'the marker stores the sweep time');
  assert.equal(sent.length, 1, 'one rider push is sent at T-M');
  assert.equal(browser.read(sent[0]).kind, 'unaccepted', 'the queued push has the unaccepted kind');
  await alertReleasedJobs(noticeAt);
  await settle();
  assert.equal(sent.length, 1, 'a second sweep does not repeat the push');

  // A ride accepted or cancelled before T-M never receives this notice.
  const accepted = addOrder('ride', pickup + 1_000);
  db.prepare("UPDATE orders SET status = 'assigned' WHERE id = ?").run(accepted);
  const cancelled = addOrder('ride', pickup + 2_000);
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(cancelled);
  await alertReleasedJobs(pickup + 1_000 - UNACCEPTED_NOTICE_BEFORE);
  await settle();
  assert.equal(marker(accepted), null, 'accepted ride is not marked');
  assert.equal(marker(cancelled), null, 'cancelled ride is not marked');
  assert.equal(sent.length, 1, 'accepted and cancelled rides add no push');

  // Parcels, shop orders, and immediate rides stay outside the ride-only scheduled predicate.
  const parcel = addOrder('parcel', pickup + 3_000);
  const shop = addOrder('shop', pickup + 4_000);
  const immediate = addOrder('ride', null);
  await alertReleasedJobs(pickup + 3_000 - UNACCEPTED_NOTICE_BEFORE);
  await settle();
  assert.equal(marker(parcel), null, 'parcel is not marked');
  assert.equal(marker(shop), null, 'shop order is not marked');
  assert.equal(marker(immediate), null, 'immediate ride is not marked');
  assert.equal(sent.length, 1, 'other services add no unaccepted push');
  console.log('scheduled unaccepted: ok');
} finally {
  globalThis.fetch = realFetch;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
