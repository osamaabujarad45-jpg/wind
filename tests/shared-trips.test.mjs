// W6-02: shared seats on published intercity trips. Every case carries its number from docs/requirements/W6-SHARED-SEATS.md.
// Default: SQLite in production mode with profiles, as the live server. `--postgres` runs the same cases on PostgreSQL.
// `--off` runs only the switched-off checks (A47, A48).
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { apiCaller } from './support/api.mjs';

const postgres = process.argv.includes('--postgres'), minute = 60_000, hour = 60 * minute;
const env = { WIND_ENABLED_SERVICES: 'parcel,ride,shop', WIND_SHARED_TRIPS: process.argv.includes('--off') ? '0' : '1', WIND_SCHEDULED_LIMIT: '100', WIND_SEARCHING_LIMIT: '100' };
const realNow = Date.now; let shift = 0;
Date.now = () => realNow() + shift;
/** Moves the clock. The captains keep their app open meanwhile: half an hour without a sign of life takes one off the board. */
const awake = async () => { if (!postgres) await main.persistence.run('UPDATE sessions SET last_activity_at = ? WHERE captain_online_at IS NOT NULL', Date.now()); };
const at = async time => { shift = Math.round(time) - realNow(); await awake(); };

let main, call, close, newCaptain, owner;
const sha = value => createHash('sha256').update(value).digest('hex');
let serial = 0;
async function person(role, vehicle = null, status = 'active') {
  const now = Date.now(), token = randomBytes(32).toString('hex'), phone = `05998${String(++serial).padStart(5, '0')}`;
  const { id } = await main.persistence.one('INSERT INTO users(phone,name,password,role,status,vehicle,plate,created_at,approved_at) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id',
    phone, `Rider${serial} Family${serial}`, '', role, status, vehicle, vehicle && '1-2345-67', now, role === 'driver' ? now : null);
  await main.persistence.run(postgres ? 'INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)'
    : "INSERT INTO sessions(token_hash,user_id,created_at,active_mode,mode_revision) VALUES(?,?,?,'personal',0)", sha(token), id, now);
  return { id: Number(id), token, phone, revision: postgres ? undefined : 0, name: `Rider${serial}` };
}
if (postgres) {
  const { closeAndDropSchema, freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const target = await freshPostgres('shared_trips');
  await target.database.close();
  selectRuntime(target.schema);
  Object.assign(process.env, env, { WIND_PROFILE_SWITCHING: '0' });
  main = await import('../server/main.ts');
  await new Promise(resolve => main.server.listen(0, '127.0.0.1', resolve));
  const http = apiCaller(() => `http://127.0.0.1:${main.server.address().port}/api`);
  call = async (path, who, body, { expect = 200, error, method } = {}) => {
    const value = await http(path, { token: who.token, body, expect, method });
    if (error) assert.equal(value.error, error, path);
    return value;
  };
  newCaptain = (vehicle = 'car') => person('driver', vehicle);
  owner = await person('admin');
  close = async () => { await main.shutdown(); await closeAndDropSchema(target.schema); };
} else {
  const { productionServer } = await import('./support/production.mjs');
  main = await productionServer('shared-trips', process.argv.includes('--off') ? { ...env, WIND_SHARED_TRIPS: '' } : env);
  main.sqliteOutbox.setPaused(true);
  call = main.call; owner = await main.owner(); close = main.close;
  let n = 1;
  newCaptain = async (vehicle = 'car') => {
    const captain = await main.captain(owner, `05996901${String(++n).padStart(2, '0')}`, vehicle);
    await main.persistence.run("UPDATE users SET plate = '1-2345-67' WHERE id = ?", captain.id);
    return captain;
  };
}
const { persistence: db, sweepTrips } = main;
const refused = (error, expect = 409) => ({ expect, error });
/** The code a request ends with, for races where some must lose. PostgreSQL answers 503 when a row lock takes too long; the app sends the
 *  same request again, and so does this. */
let busy = 0;
const attempt = async (path, who, body) => {
  for (;;) {
    const result = await call(path, who, body).then(value => ({ ok: value }), error => ({ code: /"error":"(\w+)"/.exec(String(error.message))?.[1] ?? String(error), status: error.actual }));
    if (result.status !== 503) return result;
    busy++;
  }
};

const [c1, c2, c3, c4] = [await newCaptain(), await newCaptain(), await newCaptain(), await newCaptain()];
const riders = []; for (let i = 0; i < 100; i++) riders.push(await person('customer'));
let base = realNow();
const meet = { latitude: 32.3115, longitude: 35.0285 }, drop = { latitude: 32.2211, longitude: 35.2544 };
const plan = (extra = {}) => ({ requestId: randomUUID(), fromCity: 'tulkarm', toCity: 'nablus', meetPoint: meet, dropPoint: drop, meetNote: 'Bus station gate', dropNote: 'City square',
  seats: 4, departFrom: base + 5 * hour, departTo: base + 5 * hour + 15 * minute, seatPriceAgorot: 1300, ...extra });
const publish = (captain, extra) => call('/trips', captain, plan(extra));
const ticket = (trip, rider, seats = 1, extra = {}) => ({ requestId: randomUUID(), seats, seatPriceAgorot: trip.seatPriceAgorot, departFrom: trip.departFrom, contact: rider.phone, ...extra });
const book = (trip, rider, seats, extra) => call(`/trips/${trip.id}/book`, rider, ticket(trip, rider, seats, extra));
const seen = (trip, who) => call(`/trips/${trip.id}`, who);
/** The captain's own edit, made from what the trip shows now. */
const edit = async (trip, captain, verb, body, options) => { const now = await seen(trip, captain);
  return call(`/trips/${trip.id}/${verb}`, captain, { ...body, expectedSeats: now.seats, expectedDepartFrom: now.departFrom }, options); };
const freeSeats = async trip => (await seen(trip, riders[99])).free;
const row = id => db.one('SELECT * FROM orders WHERE id = ?', id);
const seatsInDb = async trip => Number((await db.one(`SELECT COALESCE(SUM(CAST(o.option AS INTEGER)), 0) AS n FROM trip_bookings b JOIN orders o ON o.id = b.order_id
  WHERE b.trip_id = ? AND o.status NOT IN ('cancelled','searching')`, trip.id)).n);
const step = (captain, id, expectedStatus, extra = {}) => call(`/orders/${id}/advance`, captain, { expectedStatus, requestId: randomUUID(), ...extra });
const confirm = async (trip, captain) => { await at(trip.departFrom - 30 * minute); return call(`/trips/${trip.id}/confirm`, captain, { partyProtocol: 1 }); };
/** An on-demand shared or private ride from another rider, taken by this captain. */
const ride = (rider, extra = {}) => { const body = { service: 'ride', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupNote: 'West door', dropoffNote: 'East door', detail: '', option: '1',
  shared: true, contact: rider.phone, requestId: randomUUID(), pricing: 'smart', ...extra }; return call('/orders', rider, body); };
async function reset() {
  await db.run("UPDATE orders SET status = 'cancelled' WHERE status IN ('requested','searching','assigned','at_pickup','in_transit')");
  await db.run("UPDATE trips SET state = 'ended' WHERE state IN ('published','confirmed')");
  await db.run('DELETE FROM seat_holds'); await db.run('DELETE FROM request_limits');
  shift = 0; base = realNow(); await awake();
}
let ran = 0;
async function check(id, name, work) {
  try { await work(); } catch (error) { error.message = `${id} ${name}: ${error.message}`; throw error; }
  await reset(); ran++; console.log(`ok ${id} ${name}`);
}

try {
  if (process.argv.includes('--off')) {
    await check('A47', 'nothing answers while the switch is off', async () => {
      const unknown = await call('/no-such-route', riders[0], undefined, { expect: 404 });
      for (const [path, who, body] of [['/trips?from=tulkarm&to=nablus', riders[0]], ['/trips/1', riders[0]], ['/trips/mine', c1], ['/trips', c1, plan()], ['/trips/1/hold', riders[0], { seats: 1 }],
        ['/trips/1/book', riders[0], {}], ['/trips/1/confirm', c1, {}], ['/trips/1/withdraw', c1, {}], ['/trips/1/seats', c1, {}], ['/trips/1/delay', c1, {}], ['/orders/1/seats', riders[0], {}]])
        assert.deepEqual(await call(path, who, body, { expect: 404 }), unknown, path);
      assert.equal('sharedTrips' in (await call('/me', riders[0])).capabilities, false);
      assert.equal(await sweepTrips(), 0);
    });
    /** A trip that was published before the switch, with one rider or none. */
    const leftBehind = async (depart, rider) => {
      const now = Date.now();
      const { id } = await db.one(`INSERT INTO trips(captain_id,request_id,payload_hash,from_city,to_city,meet_lat,meet_lng,meet_note,drop_lat,drop_lng,drop_note,depart_from,depart_to,first_depart_from,minutes,seats,seat_price_agorot,state,created_at,updated_at)
        VALUES(?,?,'x','tulkarm','nablus',32.3,35.0,'a',32.2,35.2,'b',?,?,?,60,4,1300,'published',?,?) RETURNING id`, c1.id, randomUUID(), depart, depart, depart, now, now);
      if (!rider) return null;
      const order = await db.one(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at,scheduled_for,recommended_price)
        VALUES(?,'ride',1,'tulkarm','nablus','a','b','0599800001','','1',0,13,'requested',?,?,?,13) RETURNING id`, rider.id, now, now, depart);
      await db.run('INSERT INTO trip_bookings(order_id,trip_id,seats_booked,seat_price_agorot,created_at) VALUES(?,?,1,1300,?)', order.id, id, now);
      return order;
    };
    await check('A48', 'a trip left behind by the switch gives its riders back in one sweep', async () => {
      const order = await leftBehind(Date.now() + 5 * hour, riders[0]);
      assert.equal(await sweepTrips(), 1);
      assert.equal((await row(order.id)).status, 'searching');
      assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM orders WHERE service = 'ride' AND status = 'requested'")).n), 0);
    });
    await check('A57', 'more trips than one pass can give back', async () => {
      const { waitingSeatsSql } = await import('../server/domain/trips-rollback.ts'), waiting = async () => Number((await db.one(waitingSeatsSql)).n);
      for (let i = 0; i < 54; i++) await leftBehind(Date.now() + 5 * hour + i);
      const last = await leftBehind(Date.now() + 6 * hour, riders[0]);
      assert.equal(await sweepTrips(), 50);
      assert.deepEqual([(await row(last.id)).status, await waiting()], ['requested', 1], 'not yet: an older server must wait');
      assert.equal(await sweepTrips(), 5);
      assert.deepEqual([(await row(last.id)).status, await waiting(), await sweepTrips()], ['searching', 0, 0]);
    });
  } else {
  await check('A01', 'publish', async () => {
    const trip = await publish(c1);
    assert.deepEqual([trip.state, trip.free, trip.seats, trip.seatPriceAgorot], ['published', 4, 4, 1300]);
    assert.equal((await call('/me', riders[0])).capabilities.sharedTrips, true);
  });
  await check('A02 A03', 'a resent publish is one trip, other contents are refused', async () => {
    const body = plan(), [a, b, c] = await Promise.all([1, 2, 3].map(() => call('/trips', c1, body)));
    assert.deepEqual([b.id, c.id], [a.id, a.id]);
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM trips WHERE request_id = ?', body.requestId)).n), 1);
    await call('/trips', c1, { ...body, seatPriceAgorot: 1200 }, refused('idempotency_conflict'));
  });
  await check('A04', 'every refusal at publishing', async () => {
    const before = Number((await db.one('SELECT COUNT(*) AS n FROM trips')).n), moto = await newCaptain('motorcycle');
    await call('/trips', moto, plan({ seats: 2 }), refused('wrong_vehicle'));
    for (const [path, who, body] of [['/trips', riders[0], plan()], ['/trips/mine', riders[0]], ['/trips/1/confirm', riders[0], { partyProtocol: 1 }], ['/trips/1/withdraw', riders[0], {}],
      ['/trips/1/hold', c1, { seats: 1 }], ['/trips/1/book', c1, {}]]) await call(path, who, body, refused('forbidden', 403)); // each side's commands are its own
    await call('/trips', riders[0], plan(), { expect: 403 });
    await call('/trips', c2, plan({ toCity: 'ramallah', dropPoint: { latitude: 31.9038, longitude: 35.2034 } }), refused('pooling_unavailable'));
    await call('/trips', c2, plan({ departFrom: base + 29 * minute, departTo: base + 29 * minute }), refused('invalid_schedule', 400));
    await call('/trips', c2, plan({ departFrom: base + 8 * 24 * hour, departTo: base + 8 * 24 * hour }), refused('invalid_schedule', 400));
    await call('/trips', c2, plan({ departTo: base + 5 * hour + 31 * minute }), refused('invalid_schedule', 400));
    await call('/trips', c2, plan({ seats: 5 }), refused('invalid_option', 400));
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM trips')).n), before);
    await publish(c2);
    await call('/trips', c2, plan({ departFrom: base + 6 * hour, departTo: base + 6 * hour }), refused('trip_overlap'));
    for (let i = 1; i < 6; i++) await publish(c2, { departFrom: base + (5 + 6 * i) * hour, departTo: base + (5 + 6 * i) * hour, seats: 1 });
    await call('/trips', c2, plan({ departFrom: base + 60 * hour, departTo: base + 60 * hour }), refused('too_many_trips'));
  });
  await check('A05', 'the price band and whole shekels', async () => {
    for (const price of [1000, 1700, 1350, 0, 12.5]) await call('/trips', c1, plan({ seatPriceAgorot: price }), refused('invalid_offer', 400));
    await publish(c1, { seatPriceAgorot: 1100 });
    await publish(c1, { seatPriceAgorot: 1600, departFrom: base + 12 * hour, departTo: base + 12 * hour });
  });
  await check('A06', 'the trip reserves its commission in the cash cap', async () => {
    const saved = (await main.persistence.one("SELECT value FROM settings WHERE key = 'driverCashCap'"))?.value;
    const cap = value => db.run("INSERT INTO settings(key, value) VALUES('driverCashCap', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", value);
    await cap(6); // 3 seats: 5.85, 4 seats: 7.80
    await call('/trips', c1, plan(), refused('cash_cap_exceeded'));
    const trip = await publish(c1, { seats: 3 }), order = await ride(riders[0]);
    await call(`/jobs/${order.id}/accept`, c1, {}, refused('cash_cap_exceeded'));
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'other' });
    await call(`/jobs/${order.id}/accept`, c1, {});
    if (saved === undefined) await db.run("DELETE FROM settings WHERE key = 'driverCashCap'"); else await cap(saved);
  });
  await check('A06b', 'an accepted seat keeps its rate, an open seat takes today\'s', async () => {
    const captain = await newCaptain(), set = (key, value) => db.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
    const saved = await db.all("SELECT key, value FROM settings WHERE key IN ('driverCashCap','commission')");
    const trip = await publish(captain); await book(trip, riders[0], 3);
    await confirm(trip, captain); // 39 shekels at 15%: 5.85
    const other = await ride(riders[1]);
    await set('commission', 0.5);
    // A car at its cash cap is not shown nearby; the open seat's ₪6.50 counts there too.
    const { sawDriver } = await import('../server/domain/nearby.ts'), town = { latitude: 32.3104, longitude: 35.0286 };
    const near = async cap => { await set('driverCashCap', cap); sawDriver(captain.id, town, 'car', Date.now()); return (await call(`/drivers/nearby?near=${town.latitude},${town.longitude}&service=ride`, riders[2])).count; };
    assert.deepEqual([await near(13), await near(12)], [1, 0]);
    const total = 5.85 + 6.5 + other.recommendedPrice * 0.5; // the open seat at 50%, and the new ride
    await set('driverCashCap', Math.floor(total));
    await call(`/jobs/${other.id}/accept`, captain, {}, refused('cash_cap_exceeded'));
    await set('driverCashCap', Math.ceil(total));
    await call(`/jobs/${other.id}/accept`, captain, {});
    await db.run("DELETE FROM settings WHERE key IN ('driverCashCap','commission')");
    for (const { key, value } of saved) await set(key, value);
  });
  await check('A07', '100 riders after the last seat', async () => {
    const trip = await publish(c1, { seats: 1 });
    const results = await Promise.all(riders.map(rider => attempt(`/trips/${trip.id}/book`, rider, ticket(trip, rider))));
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.equal(results.filter(r => r.code === 'seats_unavailable').length, 99, JSON.stringify([...new Set(results.map(r => r.code))]));
    assert.equal(await seatsInDb(trip), 1);
  });
  await check('A08', '100 parties of 1 to 3 after four seats', async () => {
    const trip = await publish(c1), results = await Promise.all(riders.map((rider, i) => attempt(`/trips/${trip.id}/book`, rider, ticket(trip, rider, 1 + i % 3))));
    const taken = await seatsInDb(trip);
    assert.equal(results.reduce((n, r) => n + (r.ok ? Number(r.ok.option) : 0), 0), taken);
    assert.equal(taken, 4, 'single riders kept coming, so the car fills');
    assert.ok(results.every(r => r.ok || r.code === 'seats_unavailable'));
  });
  await check('A09', 'a lost reply is one booking', async () => {
    const trip = await publish(c1), body = ticket(trip, riders[0], 2);
    const [a, b] = await Promise.all([call(`/trips/${trip.id}/book`, riders[0], body), call(`/trips/${trip.id}/book`, riders[0], body)]);
    const again = await call(`/trips/${trip.id}/book`, riders[0], body);
    assert.deepEqual([b.id, again.id], [a.id, a.id]);
    assert.equal(await freeSeats(trip), 2);
    assert.equal((await call(`/orders/commands/${body.requestId}`, riders[0])).orderId, a.id);
    await call(`/trips/${trip.id}/book`, riders[0], { ...body, seats: 1 }, refused('idempotency_conflict'));
  });
  await check('A10', 'book, cancel, book again', async () => {
    const trip = await publish(c1), first = await book(trip, riders[0], 2);
    assert.equal((await call(`/orders/${first.id}/cancel`, riders[0], {})).status, 'cancelled');
    assert.equal(await freeSeats(trip), 4);
    await book(trip, riders[0], 2);
    assert.equal(await freeSeats(trip), 2);
  });
  await check('A11 A12', 'one count with today\'s shared rides', async () => {
    const trip = await publish(c1);
    const on = await ride(riders[1], { option: '2' });
    await call(`/jobs/${on.id}/accept`, c1, {});
    await at(trip.departFrom - 110 * minute); assert.equal(await freeSeats(trip), 4); // 40 minutes of road: over before the last hour
    await at(trip.departFrom - 90 * minute); assert.equal(await freeSeats(trip), 2); // A11b: it would still run then
    await at(trip.departFrom - 59 * minute); assert.equal(await freeSeats(trip), 2);
    await db.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", on.id);
    await book(trip, riders[2], 3);
    const [one, two] = [await ride(riders[3]), await ride(riders[4])];
    await call(`/jobs/${one.id}/accept`, c1, {});
    assert.equal(await freeSeats(trip), 0);
    await call(`/jobs/${two.id}/accept`, c1, {}, refused('vehicle_busy'));
    await call(`/trips/${trip.id}/book`, riders[5], ticket(trip, riders[5]), refused('seats_unavailable'));
  });
  await check('A13 A14', 'near departure the trip\'s seats limit every way to take work', async () => {
    const trip = await publish(c1);
    const priv = await ride(riders[1], { shared: false }), early = await ride(riders[2], { option: '2' });
    await call(`/jobs/${early.id}/offer`, c1, { price: early.recommendedPrice });
    await book(trip, riders[3], 3);
    await at(trip.departFrom - 50 * minute);
    await db.run('UPDATE order_offers SET created_at = ? WHERE order_id = ?', Date.now(), early.id);
    await call(`/jobs/${priv.id}/accept`, c1, {}, refused('vehicle_busy'));
    await call(`/jobs/${priv.id}/offer`, c1, { price: priv.recommendedPrice }, refused('vehicle_busy'));
    await call(`/jobs/${early.id}/accept`, c1, {}, refused('vehicle_busy'));
    await call(`/orders/${early.id}/offers/${c1.id}/accept`, riders[2], {}, refused('offer_expired'));
    assert.deepEqual((await call(`/orders/${early.id}`, riders[2])).offers, [], 'the offer is not shown either');
    await call(`/admin/orders/${early.id}/assign`, owner, { driverId: c1.id, reason: 'synthetic check' }, refused('vehicle_busy'));
    if (!postgres) { // PostgreSQL has the same choice of captains and another outbox
      await db.run("INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES('https://127.0.0.1/none',?,'x','x',?)", c1.id, Date.now());
      const rings = async order => Number((await db.one("SELECT COUNT(*) AS n FROM push_outbox WHERE kind = 'job' AND user_id = ? AND order_id = ?", c1.id, order.id)).n);
      const alone = await ride(riders[5], { shared: false }), one = await ride(riders[6]);
      assert.deepEqual([await rings(alone), await rings(one)], [0, 1], 'only the ride that still fits rings');
      await db.run('DELETE FROM push_subscriptions WHERE user_id = ?', c1.id);
      for (const order of [alone, one]) await call(`/orders/${order.id}/cancel`, order === one ? riders[6] : riders[5], {});
    }
    const parcel = await call('/orders', riders[4], { service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupNote: 'West door', dropoffNote: 'East door', detail: 'Small box', option: 'small',
      shared: false, contact: riders[4].phone, requestId: randomUUID(), pricing: 'smart' });
    await call(`/jobs/${parcel.id}/accept`, c1, {});
    // With nobody booked the same hour changes nothing.
    await db.run("UPDATE orders SET status = 'cancelled' WHERE status IN ('requested','assigned')");
    await call(`/jobs/${priv.id}/accept`, c1, {});
  });
  await check('A11b', 'a job that would run into the trip', async () => {
    const trip = await publish(c1, { departFrom: base + 2 * hour, departTo: base + 2 * hour });
    const long = { shared: false, dropoffCity: 'hebron' }, order = await ride(riders[1], long), offered = await ride(riders[2], long);
    const shows = async () => (await call(`/orders/${offered.id}`, riders[2])).offers.length;
    // With nobody booked a long job is the captain's own business, and an offer for one is shown.
    await call(`/jobs/${offered.id}/offer`, c1, { price: offered.recommendedPrice });
    assert.equal(await shows(), 1);
    await book(trip, riders[0], 2);
    assert.equal(await shows(), 0, 'an offer the captain could no longer keep is not shown');
    await call(`/jobs/${order.id}/accept`, c1, {}, refused('vehicle_busy'));
    await call(`/admin/orders/${order.id}/assign`, owner, { driverId: c1.id, reason: 'synthetic check' }, refused('vehicle_busy'));
    // It may be over in time, or share the car.
    const short = await ride(riders[4], { shared: false });
    await call(`/jobs/${short.id}/accept`, c1, {});
    assert.equal(await freeSeats(trip), 2, 'a job that ends in time takes no seat');
    await db.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", short.id);
    await at(trip.departFrom - 65 * minute); // now the same road runs into the last hour
    const alone = await ride(riders[4], { shared: false }), pooled = await ride(riders[3], { option: '2' });
    await call(`/jobs/${alone.id}/accept`, c1, {}, refused('vehicle_busy'));
    await call(`/jobs/${pooled.id}/accept`, c1, {});
    await db.run("UPDATE orders SET status = 'cancelled' WHERE id IN (?,?)", pooled.id, alone.id);
    // The other way round: the long job came first, so the trip has no seat to sell.
    const later = await publish(c2, { departFrom: base + 2 * hour, departTo: base + 2 * hour });
    await call(`/jobs/${order.id}/accept`, c2, {});
    assert.equal(await freeSeats(later), 0);
    await call(`/trips/${later.id}/book`, riders[5], ticket(later, riders[5]), refused('seats_unavailable'));
  });
  await check('A15', 'the last seat against the captain\'s own accept', async () => {
    for (let round = 0; round < (postgres ? 25 : 25); round++) {
      const captain = [c1, c2, c3, c4][round % 4], trip = await publish(captain, { departFrom: base + 60 * minute, departTo: base + 60 * minute });
      await book(trip, riders[10], 3);
      const order = await ride(riders[11]);
      await at(base + 5 * minute);
      const [seat, job] = await Promise.all([attempt(`/trips/${trip.id}/book`, riders[12], ticket(trip, riders[12])), attempt(`/jobs/${order.id}/accept`, captain, {})]);
      assert.equal([seat, job].filter(r => r.ok).length, 1, JSON.stringify([seat.code, job.code]));
      assert.ok(['seats_unavailable', 'vehicle_busy', undefined].includes(seat.code ?? job.code));
      await reset();
    }
  });
  await check('A16', 'the captain changes the number of seats', async () => {
    const trip = await publish(c3);
    await book(trip, riders[0], 2);
    assert.equal((await edit(trip, c3, 'seats', { seats: 2 })).free, 0);
    await edit(trip, c3, 'seats', { seats: 1 }, refused('seats_unavailable'));
    assert.equal((await edit(trip, c3, 'seats', { seats: 4 })).free, 2);
    await call(`/trips/${trip.id}/seats`, c4, { seats: 4, expectedSeats: 4, expectedDepartFrom: trip.departFrom }, { expect: 404 });
  });
  await check('A16b', 'a late edit changes nothing', async () => {
    const trip = await publish(c3), first = { seats: 3, expectedSeats: 4, expectedDepartFrom: trip.departFrom }, path = `/trips/${trip.id}`;
    assert.equal((await call(path + '/seats', c3, first)).seats, 3);
    assert.equal((await call(path + '/seats', c3, first)).seats, 3, 'a resend finds it done');
    await edit(trip, c3, 'seats', { seats: 2 });
    await call(path + '/seats', c3, first, refused('trip_changed')); // the lost first one arrives now
    const delay = { departFrom: trip.departFrom + 20 * minute, expectedSeats: 2, expectedDepartFrom: trip.departFrom };
    await call(path + '/delay', c3, delay); await call(path + '/delay', c3, delay);
    await edit(trip, c3, 'delay', { departFrom: trip.departFrom + 10 * minute }, refused('invalid_schedule', 400));
    await call(path + '/delay', c3, { ...delay, departFrom: trip.departFrom + 40 * minute }, refused('trip_changed'));
    await call(path + '/seats', c3, { seats: 1, expectedSeats: 2, expectedDepartFrom: trip.departFrom }, refused('trip_changed')); // made before the delay
    const now = await seen(trip, c3);
    assert.deepEqual([now.seats, now.departFrom], [2, trip.departFrom + 20 * minute]);
    await call(path + '/seats', c3, { seats: 1 }, refused('invalid_option', 400));
  });
  await check('A17 A18 A19 A20 A21 A22', 'holds', async () => {
    const trip = await publish(c3, { seats: 1 }), other = await publish(c4);
    const held = await call(`/trips/${trip.id}/hold`, riders[0], { seats: 1 });
    await call(`/trips/${trip.id}/book`, riders[1], ticket(trip, riders[1]), refused('seats_unavailable'));
    await at(held.expiresAt - 2 * minute);
    assert.equal((await call(`/trips/${trip.id}/hold`, riders[0], { seats: 1 })).expiresAt, held.expiresAt, 'asking again makes it no longer');
    const frozen = Date.now;
    Date.now = () => held.expiresAt - 1; await awake(); assert.equal(await freeSeats(trip), 0);
    Date.now = () => held.expiresAt; await awake(); assert.equal(await freeSeats(trip), 1, 'it ends by the clock, with no sweep');
    Date.now = frozen; await awake();
    await book(trip, riders[0], 1); // its hold has nearly ended; the seat is still theirs
    await call(`/trips/${other.id}/hold`, riders[2], { seats: 3 });
    assert.equal(await freeSeats(other), 1);
    const third = await publish(c1);
    await call(`/trips/${third.id}/hold`, riders[2], { seats: 1 });
    assert.equal(await freeSeats(other), 4, 'one hold per person');
    await at(held.expiresAt + 10 * minute);
    await sweepTrips();
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM seat_holds')).n), 0);
    await book(third, riders[2], 1); // the hold is gone, a seat is not
    await call(`/trips/${trip.id}/book`, riders[3], ticket(trip, riders[3]), refused('seats_unavailable'));
    for (let i = 0; i < 10; i++) await call(`/trips/${third.id}/hold`, riders[4], { seats: 1 + i % 2 });
    await call(`/trips/${third.id}/hold`, riders[4], { seats: 1 }, { expect: 429 });
  });
  await check('A23 A24', 'refused bookings write nothing', async () => {
    const trip = await publish(c2), before = Number((await db.one('SELECT COUNT(*) AS n FROM orders')).n);
    await call(`/trips/${trip.id}/book`, riders[0], ticket(trip, riders[0], 1, { seatPriceAgorot: 1200 }), refused('trip_changed'));
    await call(`/trips/${trip.id}/book`, riders[0], ticket(trip, riders[0], 1, { departFrom: trip.departFrom - minute }), refused('trip_changed'));
    const past = Number((await db.one('SELECT MIN(id) AS id FROM orders')).id);
    const block = (a, b) => db.run('INSERT INTO user_pair_blocks(blocker_id, blocked_id, order_id, created_at) VALUES(?,?,?,?)', a.id, b.id, past, Date.now());
    await block(riders[1], c2); await block(c2, riders[2]);
    for (const rider of [riders[1], riders[2]]) {
      await call(`/trips/${trip.id}/book`, rider, ticket(trip, rider), refused('trip_closed'));
      assert.deepEqual(await call('/trips?from=tulkarm&to=nablus', rider), []);
    }
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM orders')).n), before);
    await book(trip, riders[3], 1);
    await block(riders[3], riders[4]);
    await call(`/trips/${trip.id}/book`, riders[4], ticket(trip, riders[4]), refused('trip_closed'));
    const later = await publish(c3, { departFrom: trip.departFrom + 119 * minute, departTo: trip.departFrom + 119 * minute });
    await call(`/trips/${later.id}/book`, riders[3], ticket(later, riders[3]), refused('trip_overlap'));
    await db.run('DELETE FROM user_pair_blocks');
  });
  await check('A25', 'the list shows only trips with room, soonest first', async () => {
    const full = await publish(c1, { seats: 1 });
    await book(full, riders[0], 1);
    const late = await publish(c2, { departFrom: base + 9 * hour, departTo: base + 9 * hour }), soon = await publish(c3, { departFrom: base + 7 * hour, departTo: base + 7 * hour });
    assert.deepEqual((await call('/trips?from=tulkarm&to=nablus&seats=2', riders[1])).map(t => t.id), [soon.id, late.id]);
    assert.deepEqual(await call('/trips?from=nablus&to=tulkarm', riders[1]), []);
  });
  await check('A26', 'a taxi to the meeting point stops neither the rider nor the captain', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 1);
    await at(trip.departFrom - 40 * minute);
    const taxi = await ride(riders[0], { shared: false, pickupCity: 'tulkarm', dropoffCity: 'tulkarm', pickupPoint: { latitude: 32.32, longitude: 35.04 }, dropoffPoint: meet });
    await call(`/jobs/${taxi.id}/accept`, c2, {});
    await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 });
    assert.equal((await row(seat.id)).status, 'assigned');
    // And the other way round: the seat has its captain, and the rider still needs a car to the station.
    const second = await book(trip, riders[1], 1);
    assert.equal(second.status, 'assigned');
    const late = await ride(riders[1], { shared: false, pickupCity: 'tulkarm', dropoffCity: 'tulkarm', pickupPoint: { latitude: 32.32, longitude: 35.04 }, dropoffPoint: meet });
    await call(`/jobs/${late.id}/accept`, c3, {});
  });
  await check('A27 A28 A49', 'a waiting seat is nobody else\'s work', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 1);
    assert.equal((await row(seat.id)).status, 'requested');
    assert.deepEqual([seat.status, seat.scheduledFor, seat.trip.id, seat.driverId], ['searching', trip.departFrom, trip.id, null]);
    await at(trip.departFrom - 25 * minute);
    assert.ok(!(await call('/jobs', c2)).some(job => job.id === seat.id));
    await call(`/orders/${seat.id}`, c2, undefined, { expect: 404 });
    await call(`/jobs/${seat.id}/accept`, c2, {}, { expect: 404 });
    await call(`/jobs/${seat.id}/offer`, c2, { price: 13 }, { expect: 404 });
    await call(`/admin/orders/${seat.id}/assign`, owner, { driverId: c2.id, reason: 'synthetic check' }, refused('cannot_assign'));
    const before = await row(seat.id);
    await main.expireStaleDemand(); await main.alertReleasedJobs(); await main.sweepOpenSearches?.();
    assert.deepEqual(await row(seat.id), before);
    // The published apps' own cancel.
    assert.equal((await call(`/orders/${seat.id}/cancel`, riders[0], {})).status, 'cancelled');
  });
  await check('A29 A30', 'the clock at confirming and at booking', async () => {
    const trip = await publish(c1), frozen = Date.now;
    const from = trip.departFrom;
    Date.now = () => from - 61 * minute; await awake(); await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 }, refused('too_early_to_confirm'));
    Date.now = () => from - 20 * minute; await awake(); await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 }, refused('trip_closed'));
    await call(`/trips/${trip.id}/book`, riders[0], ticket(trip, riders[0]), refused('trip_closed'));
    Date.now = () => from - 20 * minute - 1; await awake(); await book(trip, riders[0], 1);
    await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 });
    Date.now = () => from - 1; await awake(); const late = await book(trip, riders[1], 1);
    assert.equal(late.status, 'assigned', 'a booking on a confirmed trip has its captain at once');
    Date.now = () => from; await awake(); await call(`/trips/${trip.id}/book`, riders[2], ticket(trip, riders[2]), refused('trip_closed'));
    Date.now = frozen; await awake();
  });
  await check('A31', 'confirm assigns everybody once', async () => {
    const trip = await publish(c1), seats = [];
    for (let i = 0; i < 3; i++) seats.push(await book(trip, riders[i], 1));
    await at(trip.departFrom - 60 * minute);
    await Promise.all([1, 2, 3].map(() => call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 })));
    for (const seat of seats) {
      const order = await row(seat.id);
      assert.deepEqual([order.status, Number(order.driver_id), Number(order.commission), Number(order.commission_rate)], ['assigned', c1.id, 1.95, 0.15]);
      if (!postgres) assert.equal((await db.all("SELECT id FROM push_outbox WHERE kind = 'assigned' AND order_id = ?", seat.id)).length <= 1, true);
    }
    const mine = await call(`/orders/${seats[0].id}`, riders[0]);
    assert.ok(mine.driverPhone && mine.driverPlate);
  });
  await check('A32', 'a confirm that fails halfway changes nobody', async () => {
    const trip = await publish(c1), seats = [];
    for (let i = 0; i < 4; i++) seats.push(await book(trip, riders[i], 1));
    await db.run(postgres ? `ALTER TABLE orders ADD CONSTRAINT stop_third CHECK (id <> ${seats[2].id} OR status <> 'assigned')`
      : `CREATE TRIGGER stop_third BEFORE UPDATE ON orders WHEN NEW.id = ${seats[2].id} AND NEW.status = 'assigned' BEGIN SELECT RAISE(ABORT, 'synthetic stop'); END`);
    await at(trip.departFrom - 30 * minute);
    await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 }, { expect: 500 });
    for (const seat of seats) { const order = await row(seat.id); assert.deepEqual([order.status, order.driver_id], ['requested', null]); }
    assert.equal((await seen(trip, c1)).state, 'published');
    await db.run(postgres ? 'ALTER TABLE orders DROP CONSTRAINT stop_third' : 'DROP TRIGGER stop_third');
    assert.equal((await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 })).state, 'confirmed');
  });
  await check('A45', 'a safety report holds one rider, not the others', async () => {
    const trip = await publish(c1), [one, two] = [await book(trip, riders[0], 2), await book(trip, riders[1], 1)];
    await confirm(trip, c1);
    await call(`/orders/${one.id}/sos`, riders[0], { kind: 'other' });
    await call(`/orders/${one.id}/seats`, c1, { seats: 2, expectedSeats: 2 });
    await step(c1, one.id, 'assigned', {}).then(() => assert.fail('held'), error => assert.match(String(error), /safety_hold/));
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'emergency' });
    assert.deepEqual([(await row(one.id)).status, (await row(two.id)).status], ['assigned', 'searching'], 'support decides the reported one');
    await call(`/orders/${one.id}/seats`, c1, { seats: 1, expectedSeats: 2 }, refused('safety_hold'));
    await db.run("UPDATE safety_incidents SET status = 'resolved', resolution = 'checked', resolved_at = ? WHERE order_id = ?", Date.now(), one.id);
    await call(`/orders/${one.id}/seats`, c1, { seats: 1, expectedSeats: 2 }); // still this captain's rider at the trip's price: nobody pays for a person who did not come
    assert.equal(Number((await row(one.id)).price), 13);
  });
  await check('A33', 'nobody confirmed', async () => {
    const trip = await publish(c1), empty = await publish(c2), seats = [await book(trip, riders[0], 1), await book(trip, riders[1], 2)];
    await at(trip.departFrom - 21 * minute); await sweepTrips(trip.departFrom - 20 * minute - 1); // a fixed time: the clock runs on
    assert.equal((await seen(trip, c1)).state, 'published');
    await at(trip.departFrom - 20 * minute); await sweepTrips();
    assert.deepEqual([(await seen(trip, c1)).state, (await seen(empty, c2)).state], ['withdrawn', 'ended']);
    for (const seat of seats) { const order = await row(seat.id); assert.deepEqual([order.status, order.driver_id], ['searching', null]); assert.ok(order.job_alerted_at != null); }
    assert.equal(await sweepTrips(), 0, 'a second pass changes nothing');
  });
  await check('A34 A35 A36', 'a withdrawal keeps every rider\'s request alive', async () => {
    const trip = await publish(c1, { seatPriceAgorot: 1600 }), seats = [];
    for (let i = 0; i < 4; i++) seats.push(await book(trip, riders[i], 1));
    await at(trip.departFrom - 3 * hour);
    await call(`/trips/${trip.id}/withdraw`, c2, { reason: 'other' }, { expect: 404 });
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'car_breakdown' });
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'car_breakdown' });
    for (const seat of seats) {
      const order = await row(seat.id);
      assert.deepEqual([order.status, Number(order.price), Number(order.scheduled_for), order.job_alerted_at], ['searching', 13, trip.departFrom, null]);
    }
    assert.equal((await call('/jobs', c2)).length, 0, 'not on the board yet');
    await at(trip.departFrom - 29 * minute);
    await main.alertReleasedJobs();
    await call(`/jobs/${seats[0].id}/accept`, c1, {}, { expect: 404 });
    for (const seat of seats) await call(`/jobs/${seat.id}/accept`, c2, {});
    assert.equal((await db.all('SELECT DISTINCT driver_id FROM orders WHERE id IN (?,?,?,?)', ...seats.map(s => s.id))).length, 1);
    const other = await publish(c3, { departFrom: Date.now() + 40 * minute, departTo: Date.now() + 40 * minute }), rider = await book(other, riders[5], 1);
    await call(`/trips/${other.id}/confirm`, c3, { partyProtocol: 1 });
    await step(c3, rider.id, 'assigned'); await step(c3, rider.id, 'at_pickup');
    await call(`/trips/${other.id}/withdraw`, c3, { reason: 'other' }, refused('trip_closed'));
  });
  await check('A37 A38', 'a blocked captain, and one rider released', async () => {
    const trip = await publish(c4), seat = await book(trip, riders[0], 1);
    await db.run("UPDATE users SET status = 'blocked' WHERE id = ?", c4.id);
    await call(`/trips/${trip.id}/book`, riders[1], ticket(trip, riders[1]), refused('trip_closed'));
    await sweepTrips();
    assert.equal((await row(seat.id)).status, 'searching');
    await db.run("UPDATE users SET status = 'active' WHERE id = ?", c4.id);
    const next = await publish(c4, { departFrom: base + 9 * hour, departTo: base + 9 * hour }), pair = [await book(next, riders[1], 2), await book(next, riders[2], 1)];
    await at(next.departFrom - 55 * minute); await call(`/trips/${next.id}/confirm`, c4, { partyProtocol: 1 });
    await at(next.departFrom - 50 * minute); // C4: more than half an hour ahead, so captains hear of it with every scheduled ride, not now
    await call(`/orders/${pair[0].id}/release`, c4, {});
    assert.deepEqual([(await row(pair[0].id)).status, (await row(pair[0].id)).job_alerted_at], ['searching', null]);
    assert.ok(!(await call('/jobs', c1)).some(job => job.id === pair[0].id));
    await at(next.departFrom - 29 * minute); await main.alertReleasedJobs();
    assert.ok((await row(pair[0].id)).job_alerted_at != null);
    assert.equal((await row(pair[1].id)).status, 'assigned');
    assert.equal(await freeSeats(next), 3);
    // The trip goes on, but this order is an ordinary ride: the trip's seat price prices nothing in it, with or without a new captain.
    const fewer = () => call(`/orders/${pair[0].id}/seats`, riders[1], { seats: 1, expectedSeats: 2 }, refused('trip_closed'));
    await fewer();
    await call(`/jobs/${pair[0].id}/accept`, c1, {}); await fewer();
    assert.deepEqual([(await row(pair[0].id)).option, (await call(`/trips/${next.id}`, c4)).state], ['2', 'confirmed']);
  });
  await check('A39 A40', 'part of a group comes', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 3), path = `/orders/${seat.id}/seats`;
    await call(path, riders[1], { seats: 1, expectedSeats: 3 }, { expect: 404 });
    await confirm(trip, c1);
    await call(path, c1, { seats: 2, expectedSeats: 3 }); await call(path, c1, { seats: 2, expectedSeats: 3 });
    const order = await row(seat.id);
    assert.deepEqual([order.option, Number(order.price), Number(order.commission)], ['2', 26, 3.9]);
    assert.equal(Number((await db.one('SELECT seats_booked FROM trip_bookings WHERE order_id = ?', seat.id)).seats_booked), 3);
    assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM security_events WHERE action = 'TRIP_PARTY_REDUCED' AND order_id = ?", seat.id)).n), 1);
    assert.equal(await freeSeats(trip), 2);
    await call(path, c1, { seats: 0, expectedSeats: 2 }, { expect: 400 });
    await call(path, c1, { seats: 3, expectedSeats: 2 }, refused('cannot_add_seats'));
    await step(c1, seat.id, 'assigned'); await step(c1, seat.id, 'at_pickup');
    await call(path, c1, { seats: 1, expectedSeats: 2 }, refused('order_changed'));
  });
  await check('A41', 'nobody is late before the booked time', async () => {
    if (postgres) return; // the boarding clock there also needs a stored PostgreSQL position; the guard itself is the same code
    const trip = await publish(c1), seat = await book(trip, riders[0], 1), frozen = Date.now, from = trip.departFrom;
    Date.now = () => from - 25 * minute; await awake(); await call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 });
    Date.now = () => from - 20 * minute; await awake();
    await call('/location', c1, { latitude: meet.latitude, longitude: meet.longitude, accuracy: 10 });
    await step(c1, seat.id, 'assigned');
    const epoch = Number((await row(seat.id)).assignment_epoch), noShow = (expect, error) => call(`/orders/${seat.id}/ride/no-show`, c1, { reason: 'absent', expectedAssignmentEpoch: epoch }, { expect, error });
    Date.now = () => from - minute; await awake(); await noShow(409, 'ride_grace_active');
    Date.now = () => from + 5 * minute - 1; await awake(); await noShow(409, 'ride_grace_active');
    Date.now = () => from + 5 * minute; await awake(); await noShow(200);
    assert.deepEqual([(await row(seat.id)).status, (await row(seat.id)).commission], ['cancelled', null]);
    Date.now = frozen; await awake();
  });
  await check('A26b', 'a booking that slips in during a confirm', async () => {
    const window = { departFrom: base + 60 * minute, departTo: base + 60 * minute };
    if (postgres) {
      const trip = await publish(c1, window); await book(trip, riders[0], 1); await at(trip.departFrom - 30 * minute);
      // The confirm stops for a moment with the captain locked, before it assigns the riders.
      await db.run('CREATE FUNCTION wait_a_moment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.1); RETURN NULL; END $$');
      await db.run('CREATE TRIGGER wait_a_moment BEFORE DELETE ON driver_locations FOR EACH STATEMENT EXECUTE FUNCTION wait_a_moment()');
      const pause = ms => new Promise(done => setTimeout(done, ms));
      let open; const gate = new Promise(done => { open = done; });
      const holder = db.atomic({ purpose: 'test' }, async () => { await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', c1.id); await gate; });
      await pause(100); const booking = book(trip, riders[1], 2); await pause(200); // first in the queue for the captain
      const confirming = call(`/trips/${trip.id}/confirm`, c1, { partyProtocol: 1 }); await pause(200);
      open(); await holder;
      const seat = await booking, fewer = call(`/orders/${seat.id}/seats`, riders[1], { seats: 1, expectedSeats: 2 });
      await Promise.all([confirming, fewer]); // neither may wait for the other, which would answer 503
      await db.run('DROP TRIGGER wait_a_moment ON driver_locations'); await db.run('DROP FUNCTION wait_a_moment()');
      assert.deepEqual([(await row(seat.id)).status, Number((await row(seat.id)).option)], ['assigned', 1]);
      await reset();
    }
    const deadlocks = async () => { if (!postgres) return 0; await new Promise(done => setTimeout(done, 1_200)); return Number((await db.one('SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()')).n); };
    const before = await deadlocks();
    for (let round = 0; round < (postgres ? 100 : 25); round++) {
      const captain = [c1, c2, c3, c4][round % 4], trip = await publish(captain, { ...window, departFrom: base + 60 * minute, departTo: base + 60 * minute }), first = await book(trip, riders[0], 2);
      await at(trip.departFrom - 30 * minute);
      const [done, ...others] = await Promise.all([attempt(`/trips/${trip.id}/confirm`, captain, { partyProtocol: 1 }), attempt(`/trips/${trip.id}/book`, riders[1], ticket(trip, riders[1])),
        attempt(`/orders/${first.id}/seats`, riders[0], { seats: 1, expectedSeats: 2 }), attempt(`/trips/${trip.id}/book`, riders[2], ticket(trip, riders[2])), sweepTrips(Date.now()).then(() => ({ ok: true }))]);
      assert.ok(done.ok && others.every(other => other.ok), JSON.stringify([done.code, ...others.map(other => other.code)]));
      const left = await db.all('SELECT o.status, o.driver_id FROM trip_bookings b JOIN orders o ON o.id = b.order_id WHERE b.trip_id = ?', trip.id);
      assert.equal(left.length, 3);
      for (const order of left) assert.deepEqual([order.status, Number(order.driver_id)], ['assigned', captain.id], 'a booking was left behind');
      await reset();
    }
    assert.equal(await deadlocks(), before, 'two commands waited for each other');
  });
  await check('A51', 'the check before an older server may start', async () => {
    const { waitingSeatsSql } = await import('../server/domain/trips-rollback.ts'), waiting = async () => Number((await db.one(waitingSeatsSql)).n);
    const older = () => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/domain/trips-rollback.ts', import.meta.url)), process.env.DB_PATH], { encoding: 'utf8' });
    const trip = await publish(c1), seat = await book(trip, riders[0], 1);
    assert.equal(await waiting(), 1);
    if (!postgres) { const { status, stdout } = older(); assert.equal(status, 1, stdout); assert.match(stdout, /1 seat bookings still wait/); }
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'other' });
    assert.equal((await row(seat.id)).status, 'searching');
    assert.equal(await waiting(), 0);
    if (!postgres) {
      assert.equal(older().status, 0);
      process.env.DB_PATH += '.none'; const missing = older(); process.env.DB_PATH = process.env.DB_PATH.slice(0, -5);
      assert.equal(missing.status, 2, 'no database is no answer');
    }
  });
  await check('A52', 'a report can wait for no seat, and an old app cannot take a trip on', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 2);
    // C2: only a ride with a captain can be reported, so a confirm never meets a report on a waiting seat.
    await call(`/orders/${seat.id}/sos`, riders[0], { kind: 'other' }, refused('cannot_report'));
    await at(trip.departFrom - 25 * minute);
    // A5: this app could not say how many came.
    await call(`/trips/${trip.id}/confirm`, c1, {}, refused('client_update_required', 426));
    // A4: in the last half hour 1.1.19 and 1.1.20 still show a search; their cancel works and frees the seats.
    assert.equal((await call(`/orders/${seat.id}`, riders[0])).status, 'searching');
    assert.equal((await call(`/orders/${seat.id}/cancel`, riders[0], {})).status, 'cancelled');
    assert.equal(await freeSeats(trip), 4);
  });
  await check('A53', 'a captain with riders keeps the car, the role and the account', async () => {
    const trip = await publish(c4, { departFrom: base + 20 * hour, departTo: base + 20 * hour }), seat = await book(trip, riders[0], 3);
    const change = (body, options) => call(`/admin/users/${c4.id}`, owner, body, { method: 'PATCH', ...options });
    await change({ vehicle: 'motorcycle' }, refused('active_orders'));
    await change({ role: 'customer' }, refused('active_orders'));
    assert.deepEqual([(await db.one('SELECT vehicle, role FROM users WHERE id = ?', c4.id))].map(u => [u.vehicle, u.role]), [['car', 'driver']]);
    const { hashPassword } = await import('../server/domain/passwords.ts');
    await db.run('UPDATE users SET password = ? WHERE id = ?', await hashPassword('synthetic-1'), c4.id);
    await call('/me/delete', c4, { password: 'synthetic-1' }, refused('active_orders'));
    assert.equal((await row(seat.id)).status, 'requested');
    await call(`/orders/${seat.id}/cancel`, riders[0], {});
    await change({ role: 'customer' }); // nobody waits any more
    await db.run("UPDATE users SET role = 'driver', vehicle = 'car', plate = '1-2345-67', approved_at = ? WHERE id = ?", Date.now(), c4.id);
  });
  await check('A54', 'papers that ended after publishing', async () => {
    if (postgres) return; // the same function; tests/eligibility.mjs holds its PostgreSQL rules
    const papers = ends => call(`/admin/driver-docs/${c2.id}`, owner, { plate: 'TRIP-200', vehicleClass: 'car', validUntil: base + 400 * 24 * hour, evidenceRef: 'DOC-TRIP-200', reason: 'Checked at the office',
      checks: ['driver_license', 'vehicle_registration', 'vehicle_inspection'].map(kind => ({ kind, validFrom: base - minute, expiresAt: kind === 'vehicle_inspection' ? ends : base + 400 * 24 * hour })) });
    await papers(base + 400 * 24 * hour);
    const trip = await publish(c2), seat = await book(trip, riders[0], 1);
    const { id: _, ...licence } = await db.one("SELECT * FROM driver_doc_checks WHERE driver_id = ? AND kind = 'driver_license' ORDER BY id DESC LIMIT 1", c2.id); // append-only: a newer check decides
    const next = { ...licence, expires_at: trip.departFrom - hour };
    await db.run(`INSERT INTO driver_doc_checks(${Object.keys(next)}) VALUES(${Object.keys(next).map(() => '?')})`, ...Object.values(next));
    await at(trip.departFrom - 30 * minute);
    await call(`/trips/${trip.id}/confirm`, c2, { partyProtocol: 1 }, refused('driver_document_invalid'));
    assert.equal((await row(seat.id)).status, 'requested');
    await db.run(`INSERT INTO driver_doc_checks(${Object.keys(licence)}) VALUES(${Object.keys(licence).map(() => '?')})`, ...Object.values(licence)); // renewed for the cases below
  });
  await check('A55', 'the most cash one trip may bring, and the most trips in a day', async () => {
    const { value } = await db.one("SELECT value FROM settings WHERE key = 'orderCashCeiling'") ?? {};
    await db.run("INSERT INTO settings(key,value) VALUES('orderCashCeiling','40') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    await call('/trips', c3, plan(), refused('over_cash_ceiling'));
    if (value === undefined) await db.run("DELETE FROM settings WHERE key = 'orderCashCeiling'"); else await db.run("UPDATE settings SET value = ? WHERE key = 'orderCashCeiling'", value);
    await db.run('DELETE FROM request_limits');
    for (let i = 0; i < 20; i++) await call('/trips', c3, plan({ seatPriceAgorot: 0 }), refused('invalid_offer', 400));
    await call('/trips', c3, plan(), { expect: 429 });
  });
  await check('A56', 'after a withdrawal the new fare counts', async () => {
    const trip = await publish(c1, { seatPriceAgorot: 1300 }), seat = await book(trip, riders[0], 2);
    await at(trip.departFrom - 100 * minute);
    await call(`/trips/${trip.id}/withdraw`, c1, { reason: 'traffic' });
    const event = JSON.parse((await db.one("SELECT detail FROM security_events WHERE order_id = ? AND action = 'TRIP_WITHDRAWN'", seat.id)).detail);
    assert.deepEqual([event.reason, event.leadMinutes, event.byServer], ['traffic', 100, false]); // rule 20
    const order = await row(seat.id), agreed = Number(order.price) + 1;
    assert.equal(Number(order.price), 26);
    await at(trip.departFrom - 25 * minute); await main.alertReleasedJobs();
    await call(`/jobs/${seat.id}/offer`, c2, { price: agreed });
    const mine = await call(`/orders/${seat.id}`, riders[0]);
    assert.equal(Number(order.assignment_epoch), 0, 'a trip nobody confirmed is no assignment, so the new captain is the first and old apps can write to them');
    assert.deepEqual([mine.trip.state, mine.trip.current, mine.trip.seatPriceAgorot], ['withdrawn', false, 1300]);
    await call(`/orders/${seat.id}/offers/${c2.id}/accept`, riders[0], { expectedPrice: agreed, expectedRevision: mine.offers[0].revision });
    await call(`/orders/${seat.id}/seats`, c2, { seats: 1, expectedSeats: 2 }, refused('trip_closed')); // the old seat price prices nothing now
    const owed = async () => (await call('/driver/cash', c2)).owedCents ?? 0, before = await owed();
    await step(c2, seat.id, 'assigned'); await step(c2, seat.id, 'at_pickup');
    const done = await step(c2, seat.id, 'in_transit', { code: (await call(`/orders/${seat.id}`, riders[0])).handoverCode });
    assert.equal(done.price, agreed);
    assert.equal(await owed() - before, Math.round(agreed * 15), 'commission on the new fare');
    assert.equal(Number((await db.one('SELECT seat_price_agorot AS n FROM trip_bookings WHERE order_id = ?', seat.id)).n), 1300);
  });
  await check('A58', 'support gives a trip back', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 1), path = `/trips/${trip.id}/withdraw`;
    if (postgres) { // staff duties exist there only
      const staff = await person('admin'), duty = role => db.run('UPDATE users SET staff_role = ? WHERE id = ?', role, staff.id);
      await duty('finance'); await call(path, staff, { reason: 'other' }, refused('forbidden', 403));
      assert.equal((await row(seat.id)).status, 'requested');
      await duty('support'); await call(path, staff, { reason: 'other' });
    } else await call(path, owner, { reason: 'other' });
    assert.equal((await row(seat.id)).status, 'searching');
  });
  await check('A43', 'a delay', async () => {
    const trip = await publish(c1), seat = await book(trip, riders[0], 1);
    await edit(trip, c1, 'delay', { departFrom: trip.departFrom + 30 * minute });
    assert.equal(Number((await row(seat.id)).scheduled_for), trip.departFrom + 30 * minute);
    await edit(trip, c1, 'delay', { departFrom: trip.departFrom + 61 * minute }, refused('invalid_schedule', 400));
    await edit(trip, c1, 'delay', { departFrom: trip.departFrom }, refused('invalid_schedule', 400));
    assert.equal(Number((await row(seat.id)).price), 13);
  });
  await check('A44', 'four riders pay and the trip ends', async () => {
    const trip = await publish(c2), seats = [];
    for (let i = 0; i < 4; i++) seats.push(await book(trip, riders[i], 1));
    const owed = async () => (await call('/driver/cash', c2)).owedCents ?? 0, before = await owed();
    await confirm(trip, c2);
    for (const [i, seat] of seats.entries()) {
      const code = (await call(`/orders/${seat.id}`, riders[i])).handoverCode;
      await step(c2, seat.id, 'assigned'); await step(c2, seat.id, 'at_pickup'); await step(c2, seat.id, 'in_transit', { code });
    }
    assert.equal(await owed() - before, 4 * 195);
    await at(trip.departFrom); await sweepTrips();
    assert.equal((await seen(trip, c2)).state, 'ended');
  });
  await check('A46', 'riders never see each other', async () => {
    const trip = await publish(c3), mine = await book(trip, riders[0], 1);
    await book(trip, riders[1], 1);
    const answers = JSON.stringify([await seen(trip, riders[0]), await call(`/orders/${mine.id}`, riders[0]), await call('/trips?from=tulkarm&to=nablus', riders[2])]);
    for (const secret of [riders[1].phone, riders[1].name, c3.phone, '1-2345-67']) assert.ok(!answers.includes(secret), secret);
    const captain = JSON.stringify([await seen(trip, c3), await call('/trips/mine', c3)]);
    for (const secret of [riders[0].phone, riders[0].name, riders[1].phone, riders[1].name, (await row(mine.id)).handover_code]) assert.ok(!captain.includes(secret), `the captain sees ${secret} before confirming`);
    await call(`/orders/${mine.id}`, c3, undefined, { expect: 404 });
    await confirm(trip, c3);
    assert.ok(!JSON.stringify([await seen(trip, riders[0]), await call(`/orders/${mine.id}`, riders[0])]).includes(riders[1].phone));
  });
  }
  console.log(`shared trips (${postgres ? 'PostgreSQL' : 'SQLite'}${process.argv.includes('--off') ? ', switched off' : ''}): ${ran} groups ok${busy ? `, ${busy} busy answers sent again` : ''}`);
} finally { shift = 0; Date.now = realNow; await close(); }
