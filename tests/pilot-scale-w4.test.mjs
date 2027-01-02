// Exercise real HTTP serialization and SQLite statements, including the protocol the app opts into.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { destinationOriginal } from '../server/domain/destination-change.ts';
import { acceptedFareChange } from '../server/domain/journey.ts';
import { bookedPickup } from '../server/domain/pickup-change.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-pilot-w4-'));
const saved = { ...process.env };
const web = join(dir, 'web');
mkdirSync(web);
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(dir, 'pilot.db'), WEB_ROOT: web,
  WIND_ENABLED_SERVICES: 'ride,parcel,shop', WIND_PROFILE_SWITCHING: '0' });
for (const key of ['WIND_DATABASE_URL', 'WIND_POSTGRES_STAGING', 'WIND_CONTROL_OWNER_ID', 'WIND_MIN_CLIENT_BUILD', 'WIND_IDENTITY_MODE']) delete process.env[key];
const { db, persistence, server, shutdown, ReadRateLimits } = await import('../server/main.ts');
after(async () => {
  await shutdown();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  rmSync(dir, { recursive: true, force: true });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const call = apiCaller(() => origin + '/api');
const hash = value => createHash('sha256').update(value).digest('hex');
const now = Date.now(), yesterday = now - 26 * 3_600_000;
const insert = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);

function actor(role, name, vehicle = null) {
  const token = randomBytes(32).toString('hex');
  const id = insert(`INSERT INTO users(phone,name,password,role,status,vehicle,created_at)
    VALUES(?,?,'fixture',?,'active',?,?)`, '059951' + String(++sequence).padStart(4, '0'), name, role, vehicle, now);
  insert('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)', hash(token), id, now);
  return { token, id, role };
}
let sequence = 0;
const customer = actor('customer', 'Customer'), driver = actor('driver', 'Captain', 'car'), admin = actor('admin', 'Support');
const merchant = actor('customer', 'Owner'), previous = actor('driver', 'Previous', 'van');
const merchantId = insert(`INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,status,min_order_agorot,
  delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
  VALUES(?,'Bread','bakery','ramallah',31.9,35.2,'active',0,1000,0,500,10,'fixture',?,?,?)`, merchant.id, now + 86_400_000, now, now);

function seedOrder(service, status) {
  const assigned = status !== 'searching', ended = status === 'completed';
  const id = insert(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_lat,pickup_lng,
    pickup_note,dropoff_note,contact,recipient_phone,detail,option,loading_help,price,commission,commission_rate,status,
    created_at,updated_at,assigned_at,completed_at,handover_code,return_code,pickup_code,exception_reason,discount,recommended_price)
    VALUES(?,?,?,0,'ramallah','nablus',31.9,35.2,'Gate','Door','0599510001','0599510099','Detail',?,0,20,2,0.1,?,
      ?,?,?,?,'4321','8765',?,?,1,20)`,
  customer.id, assigned ? driver.id : null, service, service === 'ride' ? '2' : service === 'shop' ? 'shop' : 'small',
  status, yesterday, now, assigned ? yesterday : null, ended ? yesterday : null, service === 'parcel' ? '3333' : null,
  status === 'on_hold' ? 'absent' : null);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

function seedGroup() {
  const bidder = actor('driver', 'Bidder ' + sequence, 'car');
  const event = (order, action, detail = {}) => insert(
    'INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,?,?,?)',
    admin.id, order.id, action, JSON.stringify(detail), now);
  for (const service of ['parcel', 'ride']) {
    const order = seedOrder(service, 'searching');
    const offer = (who, price, at) => insert('INSERT INTO order_offers(order_id,driver_id,price,created_at,revision) VALUES(?,?,?,?,?)',
      order.id, who.id, price, at, randomUUID());
    offer(bidder, 19, now);
    offer(previous, 15, now);
    offer(driver, 16, yesterday);
    insert('INSERT INTO order_releases(order_id,driver_id,released_at) VALUES(?,?,?)', order.id, previous.id, now - 10);
    event(order, 'COURIER_BLOCKED', { driverId: driver.id, custody: false });
    const promo = insert(`INSERT INTO promo_codes(code,amount,max_uses,expires_at,created_by,created_at)
      VALUES(?,5,1,?,?,?)`, 'P' + order.id, now + 3_600_000, admin.id, now);
    insert('INSERT INTO promo_redemptions(promo_id,customer_id,order_id,created_at) VALUES(?,?,?,?)', promo, customer.id, order.id, now);
  }
  const ride = seedOrder('ride', 'assigned');
  const pickupOriginal = JSON.stringify([destinationOriginal(ride), ride.assignment_epoch, ride.version, bookedPickup(ride), ride.quote_id, ride.recommended_price]);
  insert(`INSERT INTO pickup_changes(id,order_id,customer_id,driver_id,original,pickup_lat,pickup_lng,pickup_note,state,created_at,expires_at)
    VALUES(?,?,?,?,?,31.901,35.2,'Steps','pending',?,?)`, randomUUID(), ride.id, customer.id, driver.id, pickupOriginal, now, now + 600_000);
  const destination = (captain, at, until) => insert(`INSERT INTO destination_changes(id,order_id,customer_id,driver_id,original,
    dropoff_city,dropoff_note,price,discount,commission,route_km,road_info,tariff_version,state,created_at,expires_at)
    VALUES(?,?,?,?,?,'tulkarm','New door',30,1,3,20,'{}','v1','pending',?,?)`,
  randomUUID(), ride.id, customer.id, captain, destinationOriginal(ride), at, until);
  destination(driver.id, now - 3, now + 600_000);
  destination(previous.id, now - 2, now + 600_000);
  destination(driver.id, now - 1, now - 1);
  const incident = (reporter, kind, status) => insert(
    'INSERT INTO safety_incidents(order_id,reporter_id,reporter_role,kind,status,created_at) VALUES(?,?,?,?,?,?)',
    ride.id, reporter.id, reporter.role, kind, status, now);
  incident(customer, 'other', 'resolved');
  incident(customer, 'accident', 'open');
  incident(driver, 'threat', 'open');

  const hold = seedOrder('parcel', 'on_hold');
  event(hold, 'DELIVERY_EXCEPTION');
  event(hold, 'DELIVERY_EXCEPTION');
  const returning = seedOrder('parcel', 'returning');
  event(returning, 'CUSTODY_TAKEN', { driverId: driver.id, assignmentEpoch: returning.assignment_epoch });
  const returned = seedOrder('parcel', 'returned');
  insert(`INSERT INTO courier_block_reviews(order_id,driver_id,blocked_by,service,from_status,trip_pay_cents,blocked_at,due_at)
    VALUES(?,?,?,'parcel','in_transit',2000,?,?)`, returned.id, driver.id, admin.id, now, now + 60_000);
  const cancelled = seedOrder('parcel', 'cancelled');
  event(cancelled, 'PICKUP_PAY_REVIEW', { reason: 'customer_cancelled', rate: 1, driverId: driver.id, assignmentEpoch: cancelled.assignment_epoch });
  event(cancelled, 'PICKUP_PAY_DECIDED', { granted: false, paidCents: 0 });
  const done = seedOrder('parcel', 'completed');
  event(done, 'DESTINATION_ACCEPTED', { driverId: driver.id, assignedAt: done.assigned_at,
    fareChange: acceptedFareChange(randomUUID(), now, { grossMinor: 1700, discountMinor: 100, dueMinor: 1600 },
      { grossMinor: 2000, discountMinor: 100, dueMinor: 1900 }) });
  insert('INSERT INTO order_disputes(order_id,customer_id,reason,created_at) VALUES(?,?,?,?)', done.id, customer.id, 'Wrong parcel', now);
  for (const status of ['at_pickup', 'returned']) {
    const shop = seedOrder('shop', status);
    insert(`INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,goods_estimate_agorot,
      goods_cap_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code,handover_exception)
      VALUES(?,?,'ready',?,400,500,1000,0,20,'1020',?)`, shop.id, merchantId, now, status === 'at_pickup' ? 'damaged' : null);
    insert(`INSERT INTO shop_lines(order_id,name_ar,name_en,policy,by_weight,qty_milli,unit_agorot,estimate_agorot)
      VALUES(?,'خبز','Bread','remove',0,1000,400,400)`, shop.id);
    if (status === 'at_pickup') insert(`INSERT INTO shop_handover_checks(order_id,actor_id,result,created_at)
      VALUES(?,?,'exception',?)`, shop.id, driver.id, yesterday);
    else event(shop, 'OFFICE_RECEIVED', { perishable: true });
  }
}

async function counted(path, viewer) {
  // Persistence.one delegates to all. Counting both would double-count single-row statements.
  const original = persistence.all, statements = [];
  persistence.all = function (sql, ...bindings) {
    statements.push(sql);
    assert.ok(bindings.length <= 999);
    return original.call(this, sql, ...bindings);
  };
  try {
    const payload = await call(path, viewer);
    return { orders: payload.orders ?? payload, count: statements.length };
  } finally { persistence.all = original; }
}

function checkOrderDetailParity({ order, detail, viewer, merchant, driver }) {
  if (order.driverId && viewer === driver) {
    assert.ok(!Object.hasOwn(detail, 'driverRating'), 'assigned captain never receives per-service driverRating on order detail');
    delete detail.pairBlocked;
  } else if (order.driverId && viewer !== merchant) {
    assert.ok(Object.hasOwn(detail, 'driverRating') && !Object.hasOwn(order, 'driverRating'));
    delete detail.driverRating; // only detail and the negotiated journey response carry this field
    delete detail.pairBlocked; // the viewer's own choice, read for one completed order
  }
  assert.deepEqual(order, detail, `${viewer.role} order ${order.id}`);
}

test('history stays bounded as mixed work grows and matches each authorized detail', async () => {
  assert.deepEqual(await call('/orders', customer), []);
  seedGroup();
  const viewers = [customer, driver, admin, merchant];
  const path = actor => actor === merchant ? '/merchant/orders' : '/orders';
  const small = new Map();
  for (const viewer of viewers) small.set(viewer, (await counted(path(viewer), viewer)).count);
  db.exec('BEGIN');
  try {
    for (let i = 0; i < 4; ++i) seedGroup();
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }

  for (const viewer of viewers) {
    const { orders, count } = await counted(path(viewer), viewer);
    assert.equal(orders.length, viewer === driver ? 40 : viewer === merchant ? 10 : 50);
    assert.ok(count <= 25 && count <= small.get(viewer) + 1, `${viewer.role}: ${small.get(viewer)} -> ${count} SQL statements`);
    assert.deepEqual(orders.map(o => o.id), orders.map(o => o.id).sort((a, b) => b - a));
    for (const order of orders) {
      const detail = await call('/orders/' + order.id, viewer);
      checkOrderDetailParity({ order, detail, viewer, merchant, driver });
    }
    if (viewer === merchant) {
      assert.ok(orders.some(o => o.shop.office?.perishable));
      assert.ok(orders.every(o => o.contact === null && o.commission === null && o.handoverCode === null));
      continue;
    }
    const negotiated = await counted('/orders?journeyProtocol=1', viewer);
    assert.ok(negotiated.count <= 30, `${viewer.role} journey used ${negotiated.count} SQL statements`);
    assert.equal(negotiated.orders.length, orders.length);
    for (const [index, order] of negotiated.orders.entries()) {
      const { journey, driverRating, ...rest } = order;
      delete rest.pairBlocked;
      assert.ok(journey.serverTime >= now);
      assert.equal(journey.lastFareChange?.after.dueMinor, order.status === 'completed' ? 1900 : undefined);
      if (order.driverId) assert.equal(driverRating, viewer === driver ? undefined : null);
      assert.deepEqual(rest, orders[index]);
    }
    const find = (status, service = 'parcel') => orders.find(o => o.status === status && o.service === service);
    const ride = find('assigned', 'ride');
    assert.equal(ride.safetyReport?.kind, viewer === customer ? 'accident' : viewer === driver ? 'threat' : undefined);
    assert.equal(ride.pendingPickup?.note, viewer === admin ? undefined : 'Steps');
    assert.equal(ride.destinationChange?.note, viewer === admin ? undefined : 'New door');
    assert.equal(find('completed').contact, null);
    assert.equal(find('completed').dispute?.reason, viewer === driver ? undefined : 'Wrong parcel');
    assert.equal(find('returning').returnCode, null);
    assert.equal(find('returning').driverTrackingEnded, true);
    if (viewer === customer) {
      for (const o of orders.filter(order => order.status === 'searching')) {
        assert.deepEqual(o.offers.map(f => f.price), [19]);
        assert.equal(o.promoAmount, 5);
        assert.equal(o.reassignedFrom.driverName, 'Captain');
      }
      assert.equal(find('on_hold').resendHold.attempt, 2);
    } else if (viewer === admin) {
      assert.equal(find('cancelled').pickupPayReview.decision.granted, false);
      assert.equal(find('returned').blockReview.tripPayCents, 2000);
      assert.equal(find('at_pickup', 'shop').shop.handoverExceptionAt, yesterday);
    } else {
      assert.equal(find('returning').pickupCode, undefined);
      assert.equal(find('returning').pickupCodeRequired, true);
    }
  }

  const more = db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,
    pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Gate','Door','0599510001','Box','small',0,20,'returning',?,?)`);
  db.exec('BEGIN');
  try {
    for (let i = 0; i < 501; ++i) more.run(customer.id, driver.id, now, now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const large = await counted('/orders?status=returning', driver);
  assert.equal(large.orders.length, 506);
  assert.equal(large.orders.filter(order => order.driverTrackingEnded).length, 5);
  assert.ok(large.count <= 18, `three batches used ${large.count} statements`);
});

test('SQLite read windows enforce the wire contract without persisting polls, while login and writes persist', async () => {
  const path = '/drivers/nearby?near=31.9,35.2&service=ride';
  const counters = () => db.prepare('SELECT * FROM request_limits ORDER BY key').all();
  const before = counters();
  for (let i = 0; i < 12; ++i) await call(path, customer);
  const response = await fetch(origin + '/api' + path, { headers: { Authorization: 'Bearer ' + customer.token } });
  assert.equal(response.status, 429);
  const retryAfter = response.headers.get('retry-after');
  assert.match(retryAfter ?? '', /^\d+$/);
  const retrySeconds = Number(retryAfter);
  assert.ok(retrySeconds >= 55 && retrySeconds <= 60, `unexpected Retry-After for 60s read window: ${retryAfter}`);
  assert.deepEqual(await response.json(), { error: 'too_many_attempts' });
  await call(path, merchant); // separate user window
  await call('/me/recipients', customer);
  await call('/me/wallet', customer);
  assert.deepEqual(counters(), before);
  await call('/auth/login', { body: { phone: '0599579999', password: 'bad' }, expect: 401 });
  await call('/me/recipients/remove', { ...customer, body: { phone: '0599510099' } });
  for (const kind of ['login', '/api/auth/login', 'recent-recipients-remove']) {
    assert.equal(db.prepare('SELECT count FROM request_limits WHERE key LIKE ?').get(kind + ':%').count, 1);
  }
  // A public address can still be blocked before lookup. Polling the same window must not fsync it repeatedly.
  const missing = '/track/' + 'e'.repeat(64) + '/live?since=0';
  await call(missing, { expect: 404 });
  const changes = () => db.prepare('SELECT total_changes() AS n').get().n;
  const checkpoint = changes();
  await call(missing, { expect: 404 });
  assert.equal(changes(), checkpoint);
  db.prepare("UPDATE request_limits SET count = 3600 WHERE key LIKE 'track-live-address:%'").run();
  await call(missing, { expect: 429 });
  db.prepare("DELETE FROM request_limits WHERE key LIKE 'track-live-address:%'").run();
  await call(missing, { expect: 404 });
});

test('read windows expire independently, retain hot keys, and never exceed 10,000 entries', () => {
  const limits = new ReadRateLimits();
  const consume = (key, at = 0, duration = 600_000) => limits.consume(String(key), 1, duration, at);
  const blocked = key => assert.throws(() => consume(key), error => error.status === 429 && error.message === 'too_many_attempts');
  for (let i = 0; i < 10_000; i++) consume(i);
  assert.equal(limits.size, 10_000);
  blocked(0);
  consume(10_000);
  assert.equal(limits.size, 10_000);
  blocked(0);
  consume(1); // oldest untouched key was evicted
  consume('short', 0, 60_000);
  consume('new', 60_000); // expired short window goes first even though it was most recent
  assert.equal(limits.size, 10_000);
  assert.throws(() => consume(4, 60_000), { status: 429 });
  consume(0, 600_000);
  assert.equal(limits.size, 2);
});

test('map aliases, identity and Brotli share a byte validator across atomic replacement and rollback', async () => {
  const map = join(web, 'map.html'), replacement = join(web, 'next.html');
  const install = text => {
    writeFileSync(replacement, text);
    utimesSync(replacement, yesterday / 1000, yesterday / 1000);
    renameSync(replacement, map);
  };
  const get = async (path, encoding, etag, expected, status = 200) => {
    const res = await fetch(origin + path, { headers: {
      'Accept-Encoding': encoding, 'If-Modified-Since': new Date(now).toUTCString(),
      ...(etag && { 'If-None-Match': etag }),
    } });
    assert.equal(res.status, status);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.equal(res.headers.get('vary'), 'Accept-Encoding');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('etag'), `W/"${hash(expected)}"`);
    if (status === 200) assert.equal(res.headers.get('content-encoding'), encoding === 'br' ? 'br' : null);
    assert.equal(await res.text(), status === 304 ? '' : expected);
    return res.headers.get('etag');
  };
  const first = '<html>one</html>', second = '<html>two</html>';
  install(first);
  const v1 = await get('/map.html', 'identity', null, first);
  await get('/map/v1/map.html', 'br', null, first);
  await get('/map/v1/map.html', 'br', v1, first, 304);
  install(second); // same length and mtime
  const v2 = await get('/map/v1/map.html', 'br', v1, second);
  await get('/map.html', 'identity', v2.slice(2), second, 304);
  install(first);
  await get('/map.html', 'br', v2, first);
  await get('/map/v1/map.html', 'identity', v1, first, 304);
});
