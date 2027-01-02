// RIDE-12: a scheduled ride gets one no-captain-yet push in the ten-minute window.
// tests/pg-scheduled-unaccepted.mjs runs this same file against PostgreSQL (WIND_UNACCEPTED_TEST_POSTGRES=1).
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';
import { commissionOn, defaultSettings } from '../src/model.ts';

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

  // Ticket #15 (BOOK-05, RIDE-12): zero eligible captains/offers never count as scheduled alert delivery.
  const jobAlertedAt = async id => {
    const value = (await persistence.one('SELECT job_alerted_at FROM orders WHERE id = ?', id)).job_alerted_at;
    return value == null ? null : Number(value);
  };
  const jobAlerts = async id => postgres
    ? Number((await persistence.one("SELECT count(*) AS n FROM domain_events WHERE type = 'notification.requested' AND payload->>'kind' = 'job' AND order_id = ?", id)).n)
    : Number((await persistence.one("SELECT count(*) AS n FROM push_outbox WHERE kind = 'job' AND order_id = ?", id)).n);
  const t30Base = Date.now() + 30 * 60_000;
  const scheduled15 = await addOrder('ride', t30Base + 30 * 60_000);
  const pastPickup = await addOrder('ride', t30Base - 60_000);
  // Six empty sweeps exceed the 5-per-10-min job-push limit; empty draws must neither stamp nor burn quota.
  for (let i = 0; i < 6; i++) {
    await alertReleasedJobs(t30Base);
    await settle();
  }
  assert.equal(await jobAlertedAt(scheduled15), null, 'T-30 with 0 eligible captains leaves job_alerted_at NULL');
  assert.equal(await jobAlerts(scheduled15), 0, 'T-30 with 0 eligible captains queues 0 alerts');
  assert.equal(await jobAlertedAt(pastPickup), null, 'past-pickup order is never stamped');
  assert.equal(await jobAlerts(pastPickup), 0, 'past-pickup order queues 0 alerts');

  const driver15 = await call('/auth/register', { body: { phone: '0599700103', name: 'Noor', password: 'secret1' } });
  await persistence.run("UPDATE users SET role = 'driver', status = 'active', vehicle = 'car', approved_at = ? WHERE id = ?", Date.now(), driver15.user.id);
  const ecdh15 = createECDH('prime256v1');
  ecdh15.generateKeys();
  await call('/push/subscribe', { token: driver15.token, body: {
    endpoint: 'https://fcm.googleapis.com/send/scheduled-15-driver',
    p256dh: ecdh15.getPublicKey().toString('base64url'),
    auth: Buffer.alloc(16, 11).toString('base64url'),
    bindSession: true,
  } });
  // A bound web push subscription whose session is expired/revoked must NOT enqueue or stamp job_alerted_at.
  await persistence.run('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?', Date.now() - 31 * 86_400_000, driver15.user.id);
  await alertReleasedJobs(t30Base + 500);
  await settle();
  assert.equal(await jobAlertedAt(scheduled15), null, 'expired web push session leaves job_alerted_at NULL');
  assert.equal(await jobAlerts(scheduled15), 0, 'expired web push session queues 0 alerts');
  await persistence.run('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?', Date.now(), driver15.user.id);
  await alertReleasedJobs(t30Base + 1_000);
  await settle();
  assert.equal(await jobAlertedAt(scheduled15), t30Base + 1_000, 'first eligible captain online stamps job_alerted_at');
  assert.equal(await jobAlerts(scheduled15), 1, 'exactly 1 job alert is queued when a captain comes online');
  assert.equal(await jobAlertedAt(pastPickup), null, 'past-pickup negative control stays unstamped with a captain online');
  assert.equal(await jobAlerts(pastPickup), 0, 'past-pickup negative control queues 0 alerts with a captain online');
  await alertReleasedJobs(t30Base + 2_000);
  await settle();
  assert.equal(await jobAlertedAt(scheduled15), t30Base + 1_000, 're-sweep does not restamp job_alerted_at');
  assert.equal(await jobAlerts(scheduled15), 1, 're-sweep does not duplicate the job alert');
  await setStatus(scheduled15, 'cancelled');
  await setStatus(pastPickup, 'cancelled');

  // Dispatch.startRound() returns null when no eligible offer is issued (0 eligible offers must not read as alerted).
  const { Dispatch } = await import('../server/domain/dispatch.ts');
  const { Eligibility, openToDriver, setTownPaused } = await import('../server/domain/eligibility.ts');
  const prevEnv = process.env.NODE_ENV;
  const prevFlag = process.env.WIND_DISPATCH_TEST_ONLY;
  process.env.NODE_ENV = 'test';
  process.env.WIND_DISPATCH_TEST_ONLY = '1';
  try {
    let roundState = null;
    const orderRow = { id: 99, service: 'ride', status: 'searching', version: 1, assignment_epoch: 0, pickup_lat: null, pickup_lng: null };
    const oneMatchers = [
      ['to_regclass', () => ({ rounds: 'dispatch_rounds', offers: 'dispatch_offers', migrations: 'schema_migrations' })],
      ['schema_migrations', () => ({ version: 13 })],
      ['pg_advisory_xact_lock', () => ({})],
      ['FROM orders WHERE id=?', () => orderRow],
      ['SELECT order_id FROM dispatch_rounds', () => (roundState ? { order_id: orderRow.id } : undefined)],
      ['COALESCE(MAX(round_number),0)', () => ({ n: roundState ? 1 : 0 })],
      ["FROM dispatch_rounds WHERE order_id=? AND state='open'", () => (roundState?.state === 'open' ? roundState : undefined)],
      ['FROM dispatch_rounds WHERE id=?::uuid', () => roundState ?? undefined],
      ['FROM order_requirements WHERE order_id=?', () => undefined],
      ['FROM settings', () => undefined],
    ];
    const fakeDb = {
      backend: 'postgres',
      async memo(_key, fn) { return fn(); },
      async savepoint(fn) { return fn(); },
      async all() { return []; },
      async one(sql) {
        const hit = oneMatchers.find(([needle]) => sql.includes(needle));
        if (hit) return hit[1]();
        throw new Error(`unexpected dispatch fake one(): ${sql}`);
      },
      async run(sql, ...args) {
        if (sql.startsWith('INSERT INTO dispatch_rounds')) {
          roundState = { id: args[0], order_id: args[1], round_number: args[2], state: 'open', deadline_at: args[4], offers_issued: 0 };
          return { changes: 1 };
        }
        if (sql.startsWith("UPDATE dispatch_rounds SET state='exhausted'")) {
          if (roundState) roundState = { ...roundState, state: 'exhausted', close_reason: args[0] };
          return { changes: 1 };
        }
        throw new Error(`unexpected dispatch fake run(): ${sql}`);
      },
    };
    const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
    const fakeDispatch = new Dispatch(fakeDb, new Eligibility(fakeDb, fail), fail);
    assert.equal(await fakeDispatch.startRound(orderRow.id, t30Base), null, 'startRound returns null when 0 eligible offers exist');
    assert.equal(roundState?.state, 'exhausted', 'round without requirements or supply is exhausted, not left open');

    // Reused open offer matches only its own offerId in outbox so prior rounds never stamp job_alerted_at.
    let notifiedOfferId = randomUUID();
    const openRound = { id: randomUUID(), order_id: 99, round_number: 2, state: 'open', deadline_at: t30Base + 90_000, offers_issued: 1 };
    const openOffer = {
      id: randomUUID(), round_id: openRound.id, order_id: 99, driver_id: 77, vehicle_id: 88, selected_vehicle_id: 88,
      state: 'open', order_revision: 1, assignment_epoch: 0, driver_vehicle: 'car', vehicle_class: 'car', approved_seats: 4, assessed_seats: 1,
    };
    const reusedOrderRow = { ...orderRow, option: '1', shared: 0 };
    const reusedDb = {
      ...fakeDb,
      async one(sql, ...args) {
        if (sql.includes('FROM orders WHERE id=?')) return reusedOrderRow;
        if (sql.includes("FROM dispatch_rounds WHERE order_id=? AND state='open'")) return openRound;
        if (sql.includes('FROM dispatch_offers o')) return openOffer;
        if (sql.includes('FROM outbox o JOIN domain_events e')) return args[1] === notifiedOfferId ? { '?column?': 1 } : undefined;
        return fakeDb.one(sql);
      },
    };
    const reusedDispatch = new Dispatch(reusedDb, new Eligibility(reusedDb, fail), fail);
    const silentStart = await reusedDispatch.startRound(reusedOrderRow.id, t30Base);
    assert.equal(silentStart?.notified, false, 'open offer without its own offerId in outbox reports notified=false');
    notifiedOfferId = openOffer.id;
    const alertedStart = await reusedDispatch.startRound(reusedOrderRow.id, t30Base);
    assert.equal(alertedStart?.notified, true, 'open offer with its own offerId in outbox reports notified=true');
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    if (prevFlag === undefined) delete process.env.WIND_DISPATCH_TEST_ONLY; else process.env.WIND_DISPATCH_TEST_ONLY = prevFlag;
  }
  // Ticket #16: pause one town without pausing neighbouring towns or losing in-transit custody.
  const admin16 = await call('/auth/register', { body: { phone: '0599700104', name: 'Rami', password: 'secret1' } });
  await persistence.run("UPDATE users SET role = 'admin', status = 'active' WHERE id = ?", admin16.user.id);
  const addParcel = async (pickupCity, dropoffCity, scheduledFor = null, extra = {}) => Number((await persistence.one(`INSERT INTO orders
    (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option,
     loading_help, price, recommended_price, handover_code, pickup_code, status, created_at, updated_at, scheduled_for)
    VALUES (?, 'parcel', 0, ?, ?, 'Gate', 'Door', '0599700101', 'Test parcel', 'small', 0, 20, 20, ?, ?, 'searching', ?, ?, ?)
    RETURNING id`, customer.user.id, pickupCity, dropoffCity, extra.handoverCode ?? '1234', extra.pickupCode ?? '5678', Date.now(), Date.now(), scheduledFor)).id);
  const t16 = Date.now() + 60 * 60_000;
  const heldA = await addParcel('ramallah', 'bireh', null, { handoverCode: '1234', pickupCode: '5678' });
  const staleA = await addParcel('ramallah', 'bireh', null);
  const schedA = await addParcel('ramallah', 'bireh', t16 + 20 * 60_000);
  const jobB = await addParcel('nablus', 'jenin', null);
  const schedB = await addParcel('nablus', 'jenin', t16 + 20 * 60_000);
  const staleOfferRev = randomUUID();
  await persistence.run('INSERT INTO order_offers (order_id, driver_id, price, created_at, revision) VALUES (?, ?, 20, ?, ?)',
    staleA, driver15.user.id, Date.now(), staleOfferRev);
  await call(`/jobs/${heldA}/accept`, { token: driver15.token, body: {} });
  await call(`/orders/${heldA}/advance`, { token: driver15.token, body: { requestId: randomUUID(), expectedStatus: 'assigned' } });
  await call(`/orders/${heldA}/advance`, { token: driver15.token, body: { requestId: randomUUID(), expectedStatus: 'at_pickup', code: '5678' } });
  const driver15Actor = { id: driver15.user.id, role: 'driver', status: 'active', vehicle: 'car' };
  assert.equal(await openToDriver(persistence, driver15Actor, await persistence.one('SELECT * FROM orders WHERE id = ?', staleA), t16), true, 'town A open before pause');
  assert.equal((await setTownPaused(persistence, 'ramallah', true, admin16.user.id, 'Temporary safety closure', t16)).changed, true);
  assert.equal(await openToDriver(persistence, driver15Actor, await persistence.one('SELECT * FROM orders WHERE id = ?', staleA), t16), false, 'paused town A hidden in openToDriver');
  assert.equal(await openToDriver(persistence, driver15Actor, await persistence.one('SELECT * FROM orders WHERE id = ?', jobB), t16), true, 'neighbouring town B stays open in openToDriver');
  const pausedJobs = (await call('/jobs', { token: driver15.token })).map(j => j.id);
  assert.ok(!pausedJobs.includes(staleA) && !pausedJobs.includes(schedA), 'paused town A excluded from GET /api/jobs');
  assert.ok(pausedJobs.includes(jobB), 'neighbouring town B stays visible in GET /api/jobs');
  await call(`/orders/${staleA}`, { token: driver15.token, expect: 404 });
  assert.equal((await call(`/jobs/${staleA}/accept`, { token: driver15.token, body: {}, expect: 409 })).error, 'route_not_permitted', 'stale direct accept refused in paused town A');
  assert.equal((await call(`/orders/${staleA}/offers/${driver15.user.id}/accept`, { token: customer.token, body: { expectedPrice: 20, expectedRevision: staleOfferRev }, expect: 409 })).error, 'offer_expired', 'stale offer accept refused in paused town A');
  await alertReleasedJobs(t16);
  await settle();
  assert.equal(await jobAlertedAt(schedA), null, 'paused town A scheduled job stays unalerted');
  assert.equal(await jobAlerts(schedA), 0, 'paused town A queues 0 alerts');
  assert.equal(await jobAlertedAt(schedB), t16, 'neighbouring town B scheduled job releases normally');
  assert.equal(await jobAlerts(schedB), 1, 'neighbouring town B queues 1 alert');
  assert.equal((await call(`/jobs/${jobB}/accept`, { token: driver15.token, body: {} })).status, 'assigned', 'neighbouring town B accepts normally');
  const completedA = await call(`/orders/${heldA}/advance`, { token: driver15.token, body: { requestId: randomUUID(), expectedStatus: 'in_transit', code: '1234' } });
  assert.equal(completedA.status, 'completed', 'held parcel in paused town A completes normally');
  assert.equal(completedA.commission, commissionOn(20, defaultSettings.commission), 'held parcel keeps exact commission');
  if (postgres) {
    const ledger = await persistence.one(`SELECT count(DISTINCT j.id) AS journals,
      COALESCE(SUM(e.debit_minor), 0) AS debits, COALESCE(SUM(e.credit_minor), 0) AS credits
      FROM ledger_journals j JOIN ledger_entries e ON e.journal_id = j.id WHERE j.order_id = ?`, heldA);
    assert.ok(Number(ledger.journals) >= 1, 'completed held parcel posts balanced ledger journal');
    assert.equal(Number(ledger.debits), Number(ledger.credits), 'ledger journal debits equal credits');
  }
  // Reopen twice: idempotent, no duplicate TOWN_RESUMED event, alert or offer anomaly.
  assert.equal((await setTownPaused(persistence, 'ramallah', false, admin16.user.id, 'Closure lifted', t16 + 500)).changed, true);
  assert.equal((await setTownPaused(persistence, 'ramallah', false, admin16.user.id, 'Closure lifted', t16 + 600)).changed, false);
  const resumedEvents = Number((await persistence.one("SELECT count(*) AS n FROM security_events WHERE action = 'TOWN_RESUMED'")).n);
  assert.equal(resumedEvents, 1, 'reopening town A twice writes one TOWN_RESUMED event');
  await alertReleasedJobs(t16 + 1_000);
  await alertReleasedJobs(t16 + 2_000);
  await settle();
  assert.equal(await jobAlertedAt(schedA), t16 + 1_000, 'reopened town A scheduled job releases once');
  assert.equal(await jobAlerts(schedA), 1, 'reopened town A queues exactly 1 alert');
  assert.equal(await jobAlerts(schedB), 1, 'town B alert count unchanged across reopen');
  assert.equal(Number((await persistence.one('SELECT count(*) AS n FROM order_offers WHERE order_id = ?', staleA)).n), 1, 'reopen creates no duplicate offers');
  assert.ok((await call('/jobs', { token: driver15.token })).some(j => j.id === staleA), 'reopened town A job returns to GET /api/jobs');
  console.log(`${postgres ? 'PostgreSQL' : 'SQLite'} scheduled unaccepted: ok`);
} finally {
  globalThis.fetch = realFetch;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
