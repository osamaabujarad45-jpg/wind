// RIDE-12: a scheduled ride gets one no-captain-yet push in the ten-minute window.
// tests/pg-scheduled-unaccepted.mjs runs this same file against PostgreSQL (WIND_UNACCEPTED_TEST_POSTGRES=1).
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
const postgres = process.env.WIND_UNACCEPTED_TEST_POSTGRES === '1';
if (postgres) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const { initializePostgres } = await import('../server/db/postgres-schema.ts');
  const fresh = await freshPostgres('unaccepted');
  // An existing database from before migration 58 receives the column (and the ledger row) on the next start.
  await fresh.database.run('ALTER TABLE orders DROP COLUMN unaccepted_notified_at');
  await fresh.database.run('DELETE FROM schema_migrations WHERE version = 58');
  await initializePostgres(fresh.database, fresh.schema);
  assert.ok(await fresh.database.one("SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = 'orders' AND column_name = 'unaccepted_notified_at'", fresh.schema),
    'migration 58 adds the RIDE-12 marker to an existing database');
  assert.ok(await fresh.database.one('SELECT 1 FROM schema_migrations WHERE version = 58'), 'migration 58 is recorded');
  await fresh.database.close();
  selectRuntime(fresh.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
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
  if (!postgres) assert.ok((db.prepare('PRAGMA table_info(orders)').all()).some(row => row.name === 'unaccepted_notified_at'),
    'SQLite fresh schema has the RIDE-12 marker');

  const addOrder = async (service, scheduledFor) => Number((await persistence.one(`INSERT INTO orders
    (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option,
     loading_help, price, status, created_at, updated_at, scheduled_for)
    VALUES (?, ?, 0, 'ramallah', 'nablus', 'Gate', 'Door', ?, 'Test order', '1', 0, 10, 'searching', ?, ?, ?)
    RETURNING id`, customer.user.id, service, '0599700101', Date.now(), Date.now(), scheduledFor)).id);
  const marker = async id => {
    const value = (await persistence.one('SELECT unaccepted_notified_at FROM orders WHERE id = ?', id)).unaccepted_notified_at;
    return value == null ? null : Number(value);
  };
  // An assigned order holds a captain (PostgreSQL orders_custody_check), so the accepted case gets a real one.
  const captain = await call('/auth/register', { body: { phone: '0599700102', name: 'Sami', password: 'secret1' } });
  await persistence.run("UPDATE users SET role = 'driver', status = 'active' WHERE id = ?", captain.user.id);
  const setStatus = (id, status) => status === 'assigned'
    ? persistence.run('UPDATE orders SET status = ?, driver_id = ?, assigned_at = ? WHERE id = ?', status, captain.user.id, Date.now(), id)
    : persistence.run('UPDATE orders SET status = ? WHERE id = ?', status, id);
  // SQLite delivers web pushes in-process; PostgreSQL records a durable notification event for the outbox worker.
  const notices = async () => postgres
    ? Number((await persistence.one("SELECT count(*) AS n FROM domain_events WHERE type = 'notification.requested' AND payload->>'kind' = 'unaccepted'")).n)
    : sent.length;

  // Before the ten-minute boundary, no marker is written and no push is queued.
  const pickup = Date.now() + UNACCEPTED_NOTICE_BEFORE;
  const ride = await addOrder('ride', pickup);
  await alertReleasedJobs(pickup - UNACCEPTED_NOTICE_BEFORE - 1);
  await settle();
  assert.equal(await marker(ride), null, 'before T-M the ride is not marked');
  assert.equal(await notices(), 0, 'before T-M no push is sent');

  // At T-M the compare-and-set marks it and queues exactly one unaccepted push.
  const noticeAt = pickup - UNACCEPTED_NOTICE_BEFORE;
  await alertReleasedJobs(noticeAt);
  await settle();
  assert.equal(await marker(ride), noticeAt, 'the marker stores the sweep time');
  assert.equal(await notices(), 1, 'one rider push is queued at T-M');
  if (!postgres) assert.equal(browser.read(sent[0]).kind, 'unaccepted', 'the queued push has the unaccepted kind');
  await alertReleasedJobs(noticeAt);
  await settle();
  assert.equal(await notices(), 1, 'a second sweep does not repeat the push');

  // A ride accepted or cancelled before T-M never receives this notice (both inside the window at this sweep).
  const accepted = await addOrder('ride', pickup + 1_000);
  await setStatus(accepted, 'assigned');
  const cancelled = await addOrder('ride', pickup + 2_000);
  await setStatus(cancelled, 'cancelled');
  await alertReleasedJobs(pickup + 2_000 - UNACCEPTED_NOTICE_BEFORE);
  await settle();
  assert.equal(await marker(accepted), null, 'accepted ride is not marked');
  assert.equal(await marker(cancelled), null, 'cancelled ride is not marked');
  assert.equal(await notices(), 1, 'accepted and cancelled rides add no push');

  // Parcels, shop orders, and immediate rides stay outside the ride-only scheduled predicate (all inside the window).
  const parcel = await addOrder('parcel', pickup + 3_000);
  const shop = await addOrder('shop', pickup + 4_000);
  const immediate = await addOrder('ride', null);
  await alertReleasedJobs(pickup + 4_000 - UNACCEPTED_NOTICE_BEFORE);
  await settle();
  assert.equal(await marker(parcel), null, 'parcel is not marked');
  assert.equal(await marker(shop), null, 'shop order is not marked');
  assert.equal(await marker(immediate), null, 'immediate ride is not marked');
  assert.equal(await notices(), 1, 'other services add no unaccepted push');

  // The durable worker (PostgreSQL outbox) delivers up to an hour after the sweep, so it re-reads the order at
  // delivery: a notice queued while searching is dropped once the ride is accepted or cancelled, even when the
  // assignment epoch has not moved, and still goes out while the ride waits. "released" follows the same rule.
  // Driven through the worker's one authority check (validate, shared by web and native push) on a persistence double.
  const { DurableWorker } = await import('../server/worker.ts');
  const rider = { id: 71, role: 'customer', status: 'active' };
  let current;
  const worker = new DurableWorker({ backend: 'postgres', async one(sql, ...args) {
    if (sql.startsWith('SELECT * FROM users WHERE id=?')) return args[0] === rider.id ? rider : undefined;
    if (sql.startsWith('SELECT * FROM orders WHERE id=?')) return args[0] === current.id ? current : undefined;
    throw new Error(`unexpected query: ${sql}`);
  } }, { payments: {} });
  const deliverable = async (kind, status, driverId = null) => {
    current = { id: 72, service: 'ride', customer_id: rider.id, driver_id: driverId, assignment_epoch: 0, status, scheduled_for: Date.now() + 60_000 };
    const work = { order_id: current.id, occurred_at: Date.now() - 60_000, payload: { kind, order: current.id, assignmentEpoch: 0 } };
    return Boolean(await worker.validate(work, rider.id));
  };
  for (const kind of ['unaccepted', 'released']) {
    assert.equal(await deliverable(kind, 'searching'), true, `${kind} is delivered while the ride still waits`);
    assert.equal(await deliverable(kind, 'assigned', captain.user.id), false, `${kind} is stale once a captain accepted`);
    assert.equal(await deliverable(kind, 'cancelled'), false, `${kind} is stale once the ride was cancelled`);
  }
  assert.equal(await deliverable('message', 'assigned', captain.user.id), true, 'other order kinds keep their own rules');
  console.log(`${postgres ? 'PostgreSQL' : 'SQLite'} scheduled unaccepted: ok`);
} finally {
  globalThis.fetch = realFetch;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
