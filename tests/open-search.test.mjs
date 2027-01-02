// RIDE-05 in production mode: a request no captain takes rings again, tells the customer, can be searched again, and a ride ends.
// D-1: only an offer the customer could still accept holds that back. `--postgres` runs the offer cases there instead.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { OFFER_TTL_MS, commissionOn, defaultSettings } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';
import { productionServer } from './support/production.mjs';
import { SEARCH_QUIET_MS as clientQuiet, searchUnanswered } from '../src/ride-flow.ts';
import { RIDE_SEARCH_MS, SEARCH_QUIET_MS, UNANSWERED_NOTICE_MS } from '../server/domain/open-search.ts';

const minute = 60_000;

/**
 * Each case is one order past the notice time and the offers on it. A sweep must leave it alone exactly while the customer's own
 * list shows an offer, and otherwise ring captains and tell the customer, once. `book` and `offer` go through the API.
 */
async function offerCases({ call, persistence, sweepOpenSearches }, customer, captains, book) {
  const [first, second] = captains;
  const age = (order, by) => persistence.run('UPDATE orders SET created_at = created_at - ?, updated_at = updated_at - ?, job_alerted_at = job_alerted_at - ? WHERE id = ?', by, by, by, order.id);
  const offer = (captain, order) => call(`/jobs/${order.id}/offer`, captain, { price: order.recommendedPrice });
  const offeredAt = (order, captain, at) => persistence.run('UPDATE order_offers SET created_at = ? WHERE order_id = ? AND driver_id = ?', at, order.id, captain.id);
  const state = async order => {
    const row = await persistence.one('SELECT status, created_at, job_alerted_at, unaccepted_notified_at FROM orders WHERE id = ?', order.id);
    return { rung: Number(row.job_alerted_at) > Number(row.created_at) + minute, told: row.unaccepted_notified_at != null };
  };
  const shown = async order => (await call(`/orders/${order.id}`, customer)).offers?.length ?? 0;
  const silent = { rung: false, told: false }, spoken = { rung: true, told: true };
  const finish = order => persistence.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", order.id);
  /** A booked order as it stands eleven minutes later, with these captains' offers just made. */
  const waiting = async (service, offering, extra) => {
    const order = await book(service, extra);
    for (const captain of offering) await offer(captain, order);
    await age(order, UNANSWERED_NOTICE_MS + minute);
    return order;
  };
  const answered = async (order, message, now) => {
    if (now === undefined) assert.equal(await shown(order), 0, `${message}: the customer sees no offer`);
    await sweepOpenSearches(now);
    assert.deepEqual(await state(order), spoken, message);
    const before = await persistence.one('SELECT job_alerted_at, unaccepted_notified_at FROM orders WHERE id = ?', order.id);
    assert.equal(await sweepOpenSearches(now === undefined ? undefined : now + minute), 0, `${message}: a second pass repeats nothing`);
    assert.deepEqual(await persistence.one('SELECT job_alerted_at, unaccepted_notified_at FROM orders WHERE id = ?', order.id), before);
    await finish(order);
  };
  const ceiling = value => persistence.run("INSERT INTO settings (key,value) VALUES ('orderCashCeiling',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", value);
  const originalCeiling = await persistence.one("SELECT value FROM settings WHERE key='orderCashCeiling'");
  const restoreCeiling = () => originalCeiling ? ceiling(originalCeiling.value) : persistence.run("DELETE FROM settings WHERE key='orderCashCeiling'");
  const offerList = async order => (await call('/orders', customer)).find(row => row.id === order.id).offers;
  const detailOffers = async order => (await call(`/orders/${order.id}`, customer)).offers;
  for (const service of ['ride', 'parcel']) {
    // A live offer that no longer fits the current door-cash limit is not an answer.
    const overLimit = await waiting(service, [first]);
    const originalOffers = await detailOffers(overLimit);
    const price = overLimit.recommendedPrice;
    try {
      await ceiling(price); // equality is permitted
      assert.equal(originalOffers.length, 1);
      assert.deepEqual(await detailOffers(overLimit), originalOffers);
      await sweepOpenSearches();
      assert.deepEqual(await state(overLimit), silent, `${service}: at the ceiling still counts`);
      await ceiling(price - 1);
      assert.deepEqual(await offerList(overLimit), [], `${service}: no unacceptably priced offer on the list`);
      assert.deepEqual(await detailOffers(overLimit), []);
      await call(`/orders/${overLimit.id}/offers/${first.id}/accept`, customer, {}, { expect: 409, error: 'over_cash_ceiling' });
      await ceiling(price);
      assert.deepEqual(await detailOffers(overLimit), originalOffers, 'raising the ceiling restores the original live revision');
      await ceiling(price - 1);
      await answered(overLimit, `${service}: lowered cash ceiling`);
    } finally { await restoreCeiling(); }

    const partlyOver = await waiting(service, [first, second]);
    await call(`/jobs/${partlyOver.id}/offer`, second, { price: partlyOver.recommendedPrice + 1 });
    try {
      await ceiling(partlyOver.recommendedPrice);
      assert.deepEqual((await offerList(partlyOver)).map(o => o.driverId), [first.id]);
      assert.deepEqual((await detailOffers(partlyOver)).map(o => o.driverId), [first.id]);
      await sweepOpenSearches();
      assert.deepEqual(await state(partlyOver), silent, 'a valid lower offer is still an answer');
    } finally { await restoreCeiling(); await finish(partlyOver); }

    const fresh = await waiting(service, [first]);
    assert.equal(await shown(fresh), 1);
    await sweepOpenSearches();
    assert.deepEqual(await state(fresh), silent, `${service}: an offer on the table is an answer`);
    const at = Date.now();
    await offeredAt(fresh, first, at - OFFER_TTL_MS + 1);
    await sweepOpenSearches(at);
    assert.deepEqual(await state(fresh), silent, `${service}: the offer holds through its last millisecond`);
    await offeredAt(fresh, first, at - OFFER_TTL_MS);
    await answered(fresh, `${service}: an expired offer`, at);

    const mixed = await waiting(service, [first, second]);
    await offeredAt(mixed, first, Date.now() - OFFER_TTL_MS - 1);
    assert.equal(await shown(mixed), 1);
    await sweepOpenSearches();
    assert.deepEqual(await state(mixed), silent, `${service}: one live offer is enough`);
    await offeredAt(mixed, second, Date.now() - OFFER_TTL_MS - 1);
    await answered(mixed, `${service}: every offer expired`);

    const released = await waiting(service, [first]);
    await persistence.run('INSERT INTO order_releases (order_id, driver_id, released_at) VALUES (?, ?, ?)', released.id, first.id, Date.now());
    await answered(released, `${service}: a captain who released the order`);

    const suspended = await waiting(service, [first]);
    await persistence.run("UPDATE users SET status = 'blocked' WHERE id = ?", first.id);
    await answered(suspended, `${service}: a suspended captain`);
    await persistence.run("UPDATE users SET status = 'active' WHERE id = ?", first.id);

    const other = await book('ride');
    await persistence.run('UPDATE orders SET customer_id = ? WHERE id = ?', second.id, other.id); // somebody else's: one rider has one ride at a time
    const busy = await waiting(service, [first]);
    const left = await persistence.one('SELECT * FROM order_offers WHERE order_id = ?', busy.id);
    await call(`/jobs/${other.id}/accept`, first, {});
    // Taking a private ride withdraws the captain's offers; one that arrived just after must not count as an answer either.
    await persistence.run('DELETE FROM order_offers WHERE order_id = ?', busy.id);
    await persistence.run('INSERT INTO order_offers (order_id, driver_id, price, created_at, revision) VALUES (?, ?, ?, ?, ?)', left.order_id, left.driver_id, left.price, left.created_at, left.revision);
    await answered(busy, `${service}: a captain who took a private ride since`);
    await finish(other);

    const told = await waiting(service, [first]);
    await persistence.run('UPDATE orders SET unaccepted_notified_at = 1 WHERE id = ?', told.id);
    await offeredAt(told, first, Date.now() - OFFER_TTL_MS - 1);
    await sweepOpenSearches();
    assert.equal(Number((await persistence.one('SELECT unaccepted_notified_at AS at FROM orders WHERE id = ?', told.id)).at), 1, `${service}: a customer already told is not told again`);
    await finish(told);

    const taken = await waiting(service, [second]);
    await call(`/jobs/${taken.id}/accept`, first, {});
    await sweepOpenSearches();
    assert.deepEqual(await state(taken), silent, `${service}: an assigned order is not searching`);
    await finish(taken);
  }
  // Two captains offered on a parcel. Take another shareable parcel at the same cap: the first now has too much held cash,
  // even though the vehicle has room. Both customer reads and the search reminder agree with the acceptance guard.
  const capped = await waiting('parcel', [first, second]), held = await book('parcel');
  const originalOffers = await detailOffers(capped), cap = Math.max(commissionOn(capped.recommendedPrice, defaultSettings.commission), commissionOn(held.price, defaultSettings.commission));
  const setCap = value => persistence.run("INSERT INTO settings(key,value) VALUES('driverCashCap',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", value);
  const originalCap = await persistence.one("SELECT value FROM settings WHERE key='driverCashCap'");
  try {
    await setCap(cap);
    assert.equal(originalOffers.length, 2);
    assert.deepEqual(await offerList(capped), originalOffers);
    await call(`/jobs/${held.id}/accept`, first, {});
    assert.deepEqual(await offerList(capped), originalOffers.filter(o => o.driverId === second.id));
    assert.deepEqual(await detailOffers(capped), originalOffers.filter(o => o.driverId === second.id));
    assert.equal((await call(`/orders/${capped.id}/offers/${first.id}/accept`, customer, {}, { expect: 409, error: 'offer_expired' })).error, 'offer_expired');
    await sweepOpenSearches();
    assert.deepEqual(await state(capped), silent, 'the other captain still has an acceptable offer');
    await finish(held);
    assert.deepEqual(await detailOffers(capped), originalOffers, 'the exposure clears, keeping the original revisions');
    await setCap(commissionOn(capped.recommendedPrice, defaultSettings.commission) - 0.01);
    assert.deepEqual(await detailOffers(capped), []);
    await answered(capped, 'no captain can accept without exceeding the cash cap');
  } finally {
    if (originalCap) await setCap(originalCap.value); else await persistence.run("DELETE FROM settings WHERE key='driverCashCap'");
  }
  if (persistence.backend === 'postgres') {
    const codOrder = await waiting('parcel', [first]);
    const price = codOrder.recommendedPrice, originalOffers = await detailOffers(codOrder);
    // Synthetic retained COD on a parcel returned to the search pool after release, as in the payments suite.
    await persistence.run("INSERT INTO merchant_cod(id,order_id,beneficiary,goods_minor,status,remittance_due_at,created_at) VALUES(?::uuid,?,?,?,'expected',?,?)",
      randomUUID(), codOrder.id, 'Synthetic merchant', 123, Date.now() + 86_400_000, Date.now());
    try {
      await ceiling(price + 1.23);
      assert.deepEqual(await offerList(codOrder), originalOffers, 'goods plus fare at exact agora boundary');
      await sweepOpenSearches();
      assert.deepEqual(await state(codOrder), silent);
      await persistence.run('UPDATE merchant_cod SET goods_minor=124 WHERE order_id=?', codOrder.id);
      assert.deepEqual(await detailOffers(codOrder), [], 'one agora over the ceiling hides an otherwise live offer');
      await call(`/orders/${codOrder.id}/offers/${first.id}/accept`, customer, {}, { expect: 409, error: 'over_cash_ceiling' });
      await persistence.run("UPDATE merchant_cod SET status='returned' WHERE order_id=?", codOrder.id);
      assert.deepEqual(await detailOffers(codOrder), originalOffers, 'returned goods COD no longer counts toward the ceiling');
      await persistence.run("UPDATE merchant_cod SET status='expected' WHERE order_id=?", codOrder.id);
      await answered(codOrder, 'goods COD takes fare over the cash ceiling');
    } finally { await restoreCeiling(); }
  }
  // More answered searches than one pass handles never keep an unanswered one waiting behind them.
  const template = await waiting('parcel', [first]), crowd = [template];
  const columns = 'customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,recommended_price,status,created_at,updated_at,job_alerted_at';
  for (let i = 0; i < 55; i++) {
    const { id } = await persistence.one(`INSERT INTO orders (${columns}) SELECT ${columns} FROM orders WHERE id = ? RETURNING id`, template.id);
    crowd.push({ id });
    if (i < 54) await persistence.run('INSERT INTO order_offers (order_id, driver_id, price, created_at, revision) VALUES (?, ?, ?, ?, ?)', id, first.id, template.recommendedPrice, Date.now(), randomUUID());
  }
  // The ceiling comes with the offers and goods in one batched read, never one for every order or offer.
  const reads = { settings: 0, cod: 0 }, all = persistence.all;
  persistence.all = async function (sql, ...params) {
    if (sql === 'SELECT key, value FROM settings') reads.settings++;
    if (/\bFROM merchant_cod\b/i.test(sql)) reads.cod++;
    return all.call(this, sql, ...params);
  };
  try {
    const listed = new Map((await call('/orders?status=searching', customer)).map(order => [order.id, order]));
    for (const order of crowd.slice(0, -1)) assert.equal(listed.get(order.id).offers.length, 1, 'all 55 valid answers in the same GET');
    assert.deepEqual(listed.get(crowd.at(-1).id).offers, []);
    assert.equal(reads.settings, 0, 'a many-order GET spends no statement on the ceiling');
    assert.equal(reads.cod, persistence.backend === 'postgres' ? 1 : 0, 'goods reads are batched and skipped for SQLite');
  } finally { persistence.all = all; }
  await sweepOpenSearches();
  assert.deepEqual(await state(crowd.at(-1)), spoken, 'the unanswered search behind 55 answered ones');
  for (const order of crowd.slice(0, -1)) assert.deepEqual(await state(order), silent);
  for (const order of crowd) await finish(order);
}

if (process.argv.includes('--postgres')) {
  const { closeAndDropSchema, freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const target = await freshPostgres('open_search');
  await target.database.close();
  selectRuntime(target.schema);
  Object.assign(process.env, { WIND_ENABLED_SERVICES: 'parcel,ride', WIND_PROFILE_SWITCHING: '0', WIND_SEARCHING_LIMIT: '100' });
  const main = await import('../server/main.ts');
  await new Promise(resolve => main.server.listen(0, '127.0.0.1', resolve));
  const http = apiCaller(() => `http://127.0.0.1:${main.server.address().port}/api`);
  const call = async (path, who, body, { expect, error } = {}) => {
    const value = await http(path, { token: who.token, body, expect });
    if (error) assert.equal(value.error, error, path);
    return value;
  };
  const person = async (role, phone, vehicle = null) => {
    const now = Date.now(), token = randomBytes(32).toString('hex');
    const { id } = await main.persistence.one('INSERT INTO users(phone,name,password,role,status,vehicle,created_at,approved_at) VALUES(?,?,?,?,?,?,?,?) RETURNING id',
      phone, `Synthetic ${role}`, '', role, 'active', vehicle, now, role === 'driver' ? now : null);
    await main.persistence.run('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)', createHash('sha256').update(token).digest('hex'), id, now);
    return { id, token, phone };
  };
  try {
    const customer = await person('customer', '0599690009'), captains = [await person('driver', '0599690002', 'car'), await person('driver', '0599690003', 'car')];
    await offerCases({ ...main, call }, customer, captains, async (service, extra = {}) => {
      const body = { service, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupNote: 'West door', dropoffNote: 'East door', detail: service === 'ride' ? '' : 'Small box',
        option: service === 'ride' ? '1' : 'small', shared: false, contact: '0599690009', requestId: randomUUID(), pricing: 'smart', ...extra };
      return call('/orders', customer, { ...body, quotedPrice: (await call('/price', customer, body)).price });
    });
    console.log('open search offers on PostgreSQL: ok');
  } finally { await main.shutdown(); await closeAndDropSchema(target.schema); }
  process.exit();
}

const wind = await productionServer('open-search', { WIND_SEARCHING_LIMIT: '100' });
const { call, persistence, sqliteOutbox, sweepOpenSearches, expireStaleDemand } = wind;
try {
  sqliteOutbox.setPaused(true);
  const owner = await wind.owner();
  const customer = await wind.register('0599690009', 'Synthetic Customer');
  const stranger = await wind.register('0599690008', 'Another Customer');
  const driver = await wind.captain(owner, '0599690002');
  const subscribe = (who, name) => {
    const { x, y } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
    return call('/push/subscribe', who, { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, bindSession: true, lang: 'ar',
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'), auth: Buffer.alloc(16, 9).toString('base64url') });
  };
  await subscribe(customer, 'customer'); await subscribe(driver, 'driver');
  // Counted by event, so a queued push that was already replaced still counts once.
  const rings = async (who, kind, order) => (await persistence.all('SELECT DISTINCT dedup_key FROM push_outbox WHERE user_id = ? AND kind = ? AND order_id = ?', who.id, kind, order.id)).length;
  const age = (order, by) => persistence.run('UPDATE orders SET created_at = created_at - ?, updated_at = updated_at - ?, job_alerted_at = job_alerted_at - ? WHERE id = ?', by, by, by, order.id);

  const ride = await wind.book(customer, 'ride');
  assert.equal(await rings(driver, 'job', ride), 1);
  await sweepOpenSearches();
  assert.equal(await rings(driver, 'job', ride), 1, 'a fresh request is left alone');

  await age(ride, SEARCH_QUIET_MS + 1_000);
  const quiet = await call(`/orders/${ride.id}`, customer);
  assert.equal(clientQuiet, SEARCH_QUIET_MS);
  assert.equal(searchUnanswered(quiet, Date.now()), true, 'the screen offers another search at the same moment');
  await sweepOpenSearches(); await sweepOpenSearches();
  assert.equal(await rings(driver, 'job', ride), 2, 'captains hear it once more');
  assert.equal(await rings(customer, 'unaccepted', ride), 0);
  const afterRing = await call(`/orders/${ride.id}`, customer);
  assert.equal(searchUnanswered(afterRing, Date.now()), false, 'the customer does not see Search again during the ring-again cooldown');
  assert.ok(afterRing.updatedAt > quiet.updatedAt, 'an automatic re-ring resets the shared search and stale-demand clock');

  await age(ride, UNANSWERED_NOTICE_MS - SEARCH_QUIET_MS);
  await sweepOpenSearches(); await sweepOpenSearches();
  assert.equal(await rings(customer, 'unaccepted', ride), 1, 'the customer is told once');

  await call(`/orders/${ride.id}/search-again`, stranger, {}, { expect: 404 });
  await call(`/orders/${ride.id}/search-again`, driver, {}, { expect: 403 });
  const [again] = await Promise.all([1, 2, 3].map(() => call(`/orders/${ride.id}/search-again`, customer, {})));
  assert.equal(again.status, 'searching');
  assert.equal(again.price, ride.price, 'the price stays the same');
  assert.equal(searchUnanswered(again, Date.now()), false);
  assert.equal(await rings(driver, 'job', ride), 3, 'three presses at once ring one time');

  // Another hour of nobody: the ride leaves the board, a parcel booked at the same moment stays for the day.
  const parcel = await wind.book(customer, 'parcel');
  await age(ride, RIDE_SEARCH_MS - minute);
  await expireStaleDemand();
  assert.equal((await call(`/orders/${ride.id}`, customer)).status, 'searching', 'the hour starts again from the last search');
  await age(ride, 2 * minute); await age(parcel, RIDE_SEARCH_MS + minute);
  assert.equal(await expireStaleDemand(), 1);
  assert.equal((await call(`/orders/${ride.id}`, customer)).status, 'cancelled');
  assert.equal(await rings(customer, 'cancelled', ride), 1);
  assert.equal((await call(`/orders/${parcel.id}`, customer)).status, 'searching');
  await call(`/orders/${ride.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  await call(`/jobs/${ride.id}/accept`, driver, {}, { expect: 404 });

  // A request with an offer on the table is not unanswered; one already taken cannot be searched for.
  await call(`/orders/${parcel.id}/search-again`, customer, {});
  await call(`/jobs/${parcel.id}/accept`, driver, {});
  await call(`/orders/${parcel.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  const later = await wind.book(customer, 'ride', { scheduledFor: Math.ceil((Date.now() + 24 * 60 * minute) / (15 * minute)) * 15 * minute });
  await call(`/orders/${later.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  await age(later, 2 * 60 * minute); await sweepOpenSearches(); await expireStaleDemand();
  assert.equal((await call(`/orders/${later.id}`, customer)).status, 'searching', 'a ride booked ahead waits for its own time');
  await call(`/orders/${parcel.id}/cancel`, customer, {});

  // Once its only offer has run out, the ride rings once more and its customer hears that nobody answered.
  const lapsed = await wind.book(stranger, 'ride', { pricing: 'smart', contact: stranger.phone });
  await call(`/jobs/${lapsed.id}/offer`, driver, { price: lapsed.recommendedPrice });
  await persistence.run('UPDATE order_offers SET created_at = created_at - ? WHERE order_id = ?', OFFER_TTL_MS, lapsed.id);
  await age(lapsed, UNANSWERED_NOTICE_MS + minute);
  const heard = await rings(driver, 'job', lapsed);
  await subscribe(stranger, 'stranger');
  await sweepOpenSearches(); await sweepOpenSearches();
  assert.equal(await rings(driver, 'job', lapsed), heard + 1, 'captains hear it once more');
  assert.equal(await rings(stranger, 'unaccepted', lapsed), 1, 'the customer is told once');
  await call(`/orders/${lapsed.id}/cancel`, stranger, {});

  const second = await wind.captain(owner, '0599690003');
  await offerCases(wind, stranger, [driver, second], (service, extra) => wind.book(stranger, service, { pricing: 'smart', contact: stranger.phone, ...extra }));
  console.log('open search: ok');
} finally { await wind.close(); }
