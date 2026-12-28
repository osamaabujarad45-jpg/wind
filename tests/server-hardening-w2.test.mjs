import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FakePaymentsProvider, Payments } from '../server/domain/payments.ts';
import { sawDriver } from '../server/domain/nearby.ts';
import { commissionOn, defaultSettings } from '../src/model.ts';
import { orderLiveStateTag, orderWindows } from '../src/order-live-state.ts';
import { apiCaller } from './support/api.mjs';

// Exercise the provider boundary without a network or a payment-enabled server. The real
// PostgreSQL suite in payments.mjs covers advisory locks, refunds and webhook races.
async function checkPayments() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE users(id INTEGER, status TEXT);
    INSERT INTO users VALUES(1, 'active');
    CREATE TABLE orders(id INTEGER, customer_id INTEGER, driver_id INTEGER, status TEXT, currency TEXT, price_minor INTEGER, collected_cents INTEGER);
    INSERT INTO orders VALUES(7, 1, 2, 'completed', 'JOD', 5000, NULL);
    CREATE TABLE cash_receipts(order_id INTEGER, collected_minor INTEGER);
    CREATE TABLE merchant_cod(order_id INTEGER, collected_minor INTEGER);
    CREATE TABLE payment_intents(id TEXT, business_ref TEXT UNIQUE, order_id INTEGER, quote_id TEXT, amount_minor INTEGER,
      currency TEXT, status TEXT, provider TEXT, actor_id INTEGER, created_at INTEGER, updated_at INTEGER, provider_ref TEXT);
    CREATE TABLE payment_attempts(id TEXT, intent_id TEXT, provider_ref TEXT, outcome TEXT, created_at INTEGER);`);
  const prepare = query => sql.prepare(query.replaceAll('::uuid', '').replace(/ FOR (KEY SHARE|UPDATE)$/, ''));
  let locks = 0;
  const db = {
    clearTransactionGuard() {},
    backend: 'postgres', get inTransaction() { return sql.isTransaction; },
    scope: work => work(), exec: query => sql.exec(query),
    rollbackAfterError(error) { sql.exec('ROLLBACK'); throw error; },
    one(query, ...args) {
      if (query.includes('to_regclass')) return { intents: true, migrations: true };
      if (query.includes('FROM schema_migrations')) return { version: 17 };
      return prepare(query).get(...args);
    },
    run(query, ...args) {
      if (query.includes('pg_advisory_xact_lock')) {
        assert.equal(sql.isTransaction, true);
        assert.deepEqual(args, [7]);
        locks++;
        return;
      }
      return prepare(query).run(...args);
    },
  };
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const provider = new FakePaymentsProvider('pending', 'pending');
  const payments = new Payments(db, fail, provider, undefined, 'jo');
  const actor = { id: 1, role: 'customer', status: 'active' };
  const create = () => payments.createIntent(actor, 7, { amountMinor: 5000 });
  const conflict = { status: 409, message: 'settlement_conflict' };
  try {
    for (const [write, undo] of [
      ['UPDATE orders SET collected_cents=1', 'UPDATE orders SET collected_cents=NULL'],
      ['INSERT INTO cash_receipts VALUES(7,1)', 'DELETE FROM cash_receipts'],
      ['INSERT INTO merchant_cod VALUES(7,1)', 'DELETE FROM merchant_cod'],
    ]) {
      sql.exec(write);
      await assert.rejects(create(), conflict);
      assert.equal(provider.calls, 0);
      assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_intents').get().n, 0);
      sql.exec(undo);
    }
    assert.equal(locks, 3);
    const intent = await create();
    assert.equal(intent.currency, 'JOD', 'the validated market currency is bound to the reservation');
    assert.equal((await create()).id, intent.id);
    assert.equal(provider.calls, 1);
    let polls = 0;
    provider.query = async id => { polls++; return { outcome: 'pending', providerRef: id }; };
    assert.equal((await payments.query(actor, 7)).status, 'pending');
    assert.equal(polls, 1);
    for (const status of ['pending', 'captured', 'partially_refunded', 'refunded', 'failed', 'voided']) {
      sql.prepare('UPDATE payment_intents SET status=?').run(status);
      sql.exec('BEGIN');
      const gate = payments.settlementGate(7, 'cash');
      if (['pending', 'captured', 'partially_refunded'].includes(status)) await assert.rejects(gate, conflict);
      else await gate;
      sql.exec('COMMIT');
    }
  } finally { sql.close(); }
}

await checkPayments();
const dir = mkdtempSync(join(tmpdir(), 'wind-hardening-w2-'));
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(dir, 'test.db'), WIND_PROFILE_SWITCHING: '1',
  WIND_SQLITE_QUOTES: '1', WIND_ENABLED_SERVICES: 'parcel,ride,shop', WIND_SHOP_TOWN: 'tulkarm',
  OSRM_URL: 'http://routing.invalid', WIND_PUSH_SUBJECT: 'mailto:tests@wind.invalid' });
delete process.env.WIND_DATABASE_URL;
const { db, server, shutdown, ProfileNotices, dispatchPickupEtas } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const realFetch = globalThis.fetch;
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, (url, init) =>
  realFetch(url, { ...init, headers: { ...init.headers, 'X-Wind-Client': '10107', 'X-Wind-Mode-Revision': '0' } }));
const hash = value => createHash('sha256').update(value).digest('hex');
const now = Date.now(), day = 86_400_000;
const run = (query, ...args) => db.prepare(query).run(...args);
const one = (query, ...args) => db.prepare(query).get(...args);
const captain = 'captain1', personal = 'personal1', buyer = 'buyer2';
function session(token, userId, mode) {
  run(`INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at,active_mode,last_activity_at,captain_online_at)
    VALUES(?,?,?,?,?,?,?)`, hash(token), userId, now, now, mode, now, mode === 'captain' ? now : null);
}
function order(service, status, ended = null) {
  return run(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,status,created_at,updated_at,completed_at)
    VALUES(2,1,?,0,'tulkarm','nablus','Gate','House','0599811002','Parcel','small',0,25,?,?,?,?)`,
  service, status, ended ?? now, ended ?? now, ended).lastInsertRowid;
}

function checkNotices() {
  const notices = new ProfileNotices();
  const add = (userId, kind = 'cash', at = now) => notices.add({ userId, mode: 'captain', kind, orderId: 0 }, at);
  const oldest = add(1), short = add(1, 'job'), other = add(2);
  for (let i = 0; i < 62; i++) add(1);
  const later = now + 6 * 60_000;
  add(1, 'cash', later);
  assert.equal(notices.get(short), undefined, 'expired jobs leave before live links');
  assert.ok(notices.get(oldest));
  add(1, 'cash', later);
  assert.equal(notices.get(oldest), undefined, 'the oldest live link of the busy account goes first');
  assert.equal(notices.entries(1, later).length, 64);
  assert.deepEqual(notices.entries(2, later).map(([ref]) => ref), [other]);
  notices.delete(other);
  assert.equal(notices.entries(2, later).length, 0);
  const keep = add(3), stale = add(4, 'job');
  for (let id = 5; id < 5 + 1982; id++) add(id);
  add(2000, 'cash', later);
  assert.equal(notices.get(stale), undefined, 'global pressure also expires jobs before live notices');
  assert.ok(notices.get(keep));
  assert.equal(notices.entries(1, later).length, 64);
}

let baseCalls = 0, detours = 0, active = 0, peak = 0, blocked = false;
globalThis.fetch = async url => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'http://routing.invalid');
  const points = parsed.pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
  if (points.length === 3) {
    detours++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
  } else baseCalls++;
  const coordinates = blocked && points.length === 2 ? [points[0], [35.23, 32], points[1]] : points;
  return Response.json({ code: 'Ok', routes: [{ distance: 25000, duration: 1800, geometry: { coordinates } }] });
};
async function checkRoutes() {
  const origins = Array.from({ length: 544 }, (_, i) => ({ latitude: 31.8 + i / 10000, longitude: 35.2 }));
  const to = { latitude: 32.22, longitude: 35.26 };
  const burst = await dispatchPickupEtas([...origins.slice(0, 50), origins[0]], to);
  assert.equal(baseCalls, 32, 'new misses shed load at the pending limit');
  assert.equal(burst.filter(x => x.estimated).length, 18);
  assert.equal(burst.at(-1).estimated, false, 'an in-flight hit still shares the first request at capacity');
  for (let i = 32; i < origins.length; i += 32) await dispatchPickupEtas(origins.slice(i, i + 32), to);
  assert.equal(baseCalls, origins.length);
  await dispatchPickupEtas([origins[0], origins.at(-1)], to);
  assert.equal(baseCalls, origins.length + 1, 'the completed cache evicts old routes but keeps recent hits');
  run("INSERT INTO checkpoints(id,name,cities,lat,lng,created_by,created_at) VALUES(1,'Crossing','[]',32,35.23,1,?)", now);
  run("INSERT INTO checkpoint_reports(checkpoint_id,reporter_id,status,created_at) VALUES(1,1,'closed',?)", now);
  blocked = true;
  await dispatchPickupEtas(origins.slice(0, 5), to);
  assert.equal(detours, 50, 'all ten candidates per route are considered');
  assert.equal(peak, 8, 'the detour limit applies across routes');
  assert.equal(active, 0);
  run('UPDATE checkpoints SET active=0 WHERE id=1');
  blocked = false;
}

try {
  run(`INSERT INTO users(id,phone,name,password,role,status,vehicle,approved_at,captain_state,created_at) VALUES
    (1,'0599811001','Captain','unused','driver','active','car',?,'active',?),
    (2,'0599811002','Buyer','unused','customer','active',NULL,NULL,NULL,?),
    (3,'0599811003','Merchant','unused','customer','active',NULL,NULL,NULL,?)`, now, now, now, now);
  run("INSERT INTO captain_profiles(user_id,state,vehicle,approved_at) VALUES(1,'approved','car',?)", now);
  session(captain, 1, 'captain');
  session(personal, 1, 'personal');
  session(buyer, 2, 'personal');
  checkNotices();
  await checkRoutes();

  // Quote ownership and the driver's actual plan are independent, even on a single account.
  run("INSERT INTO subscriptions(user_id,plan,status,price,activated_at,ends_at,created_at) VALUES(1,'pro','active',50,?,?,?)", now, now + day, now);
  const ride = { service: 'ride', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupNote: 'Gate',
    dropoffNote: 'Station', option: '1', shared: false, contact: '0599811001' };
  const quote = await call('/price', { token: personal, body: ride });
  assert.ok(quote.quoteId);
  assert.equal(quote.commissionMinor, Math.round(commissionOn(quote.price, defaultSettings.commission) * 100));
  assert.notEqual(quote.commissionMinor, Math.round(commissionOn(quote.price, defaultSettings.proCommission) * 100));
  assert.equal(one('SELECT commission_minor FROM quotes WHERE id=?', quote.quoteId).commission_minor, quote.commissionMinor);
  const book = (confirmCaptainOffline, expect) => call('/orders', { token: personal, expect,
    body: { ...ride, quoteId: quote.quoteId, confirmCaptainOffline, requestId: randomUUID() } });
  const busy = order('parcel', 'assigned');
  assert.equal((await book(true, 409)).error, 'work_in_hand');
  run("UPDATE orders SET status='cancelled' WHERE id=?", busy);
  assert.equal((await book(false, 409)).error, 'captain_confirm_offline');
  assert.equal(one('SELECT consumed_at FROM quotes WHERE id=?', quote.quoteId).consumed_at, null);
  const booked = await book(true, 200);
  assert.equal(one('SELECT captain_online_at FROM sessions WHERE token_hash=?', hash(captain)).captain_online_at, null);
  await call(`/orders/${booked.id}/cancel`, { token: personal, body: {} });

  // A dispute changes the live state even on a same-millisecond write and never extends contact access.
  const past = order('parcel', 'completed', now - 2 * day);
  const path = `/orders/${past}`;
  const before = await call(path + '?liveProtocol=1', { token: buyer });
  const report = () => call(path + '/dispute', { token: buyer, body: { reason: 'The parcel arrived damaged.' } });
  const after = await report();
  assert.ok(after.updatedAt > before.updatedAt);
  assert.equal((await report()).updatedAt, after.updatedAt);
  assert.equal(after.driverPhone, undefined);
  assert.equal(orderWindows(after, Date.now()).recent, false);
  assert.equal(orderWindows({ ...after, dispute: undefined }, Date.now()).recent, false);
  assert.equal(after.updatedAt, before.updatedAt + 1);
  assert.equal((await call(path + '/messages', { token: buyer, expect: 409 })).error, 'chat_closed');
  const opened = { ...before, dispute: after.dispute };
  assert.notEqual(orderLiveStateTag(before), orderLiveStateTag(opened));
  assert.notEqual(orderLiveStateTag(opened), orderLiveStateTag({ ...opened, dispute: { status: 'resolved' } }));
  assert.equal((await call(path + '/live?state=' + encodeURIComponent(orderLiveStateTag(before)), { token: buyer })).orderChanged, true);

  // An unrelated, malformed or nested audit row cannot clear a pause. Key order and whitespace have no effect.
  run(`INSERT INTO merchants(id,owner_user_id,name,category,city,lat,lng,status,min_order_agorot,delivery_fee_agorot,
    service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at,published_at)
    VALUES(1,3,'Bakery','bakery','tulkarm',32.312,35.029,'active',100,1000,0,0,10,'QA',?,?,?,?)`, now + day, now, now, now);
  run("INSERT INTO merchant_items(id,merchant_id,section,name_ar,name_en,price_agorot,updated_at) VALUES(1,1,'Bread','خبز','Bread',2000,?)", now);
  for (let i = 0; i < 2; i++) {
    const refused = order('shop', 'returned', now - day);
    run("UPDATE orders SET exception_reason='refused' WHERE id=?", refused);
    run("INSERT INTO shop_faults(order_id,result,actor_id,note,created_at) VALUES(?,'none',3,'Refusal',?)", refused, now - day);
  }
  const review = detail => run("INSERT INTO security_events(actor_id,action,detail,created_at) VALUES(3,'SHOP_CASH_REVIEWED',?,?)", detail, now);
  for (const detail of ['broken', '{"customerId":20}', '{"customerId":"2"}', '{"nested":{"customerId":2}}']) review(detail);
  const basket = { service: 'shop', merchantId: 1, dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.315, longitude: 35.025 },
    dropoffNote: 'Gate', contact: '0599811002', lines: [{ itemId: 1, qtyMilli: 1000, policy: 'remove' }] };
  assert.equal((await call('/orders', { token: buyer, body: basket, expect: 409 })).error, 'shop_cash_paused');
  review('{ "review": "done", "customerId": 2 }');
  const shop = await call('/orders', { token: buyer, body: basket });
  run("UPDATE shop_orders SET merchant_state='handed_over', goods_agorot=2000 WHERE order_id=?", shop.id);
  run("UPDATE orders SET status='completed',driver_id=1,completed_at=?,collected_cents=3000,door_expected_cents=3000,door_collected_by=1,door_request_id=? WHERE id=?", now, randomUUID(), shop.id);
  const cleared = () => one("SELECT detail FROM security_events WHERE order_id=? AND action='SHOP_GOODS_CASH_CLEARED'", shop.id);
  assert.equal(cleared(), undefined);
  const returning = order('parcel', 'returning');
  const finish = { expectedStatus: 'returning', requestId: randomUUID() };
  await call(`/orders/${returning}/advance`, { token: captain, body: finish });
  const entry = one("SELECT id,amount_cents FROM cash_entries WHERE order_id=? AND source='trip_pay'", returning);
  assert.equal(entry.amount_cents, -5000);
  assert.deepEqual(JSON.parse(cleared().detail), { cashEntryId: entry.id, source: 'trip_pay' });
  await call(`/orders/${returning}/advance`, { token: captain, body: finish });
  assert.equal(one("SELECT COUNT(*) n FROM security_events WHERE order_id=? AND action='SHOP_GOODS_CASH_CLEARED'", shop.id).n, 1);

  // Personal logout leaves the online captain and unbound legacy endpoint alone. Captain logout
  // removes the remembered car even if another captain session is subsequently opened.
  run('UPDATE sessions SET captain_online_at=? WHERE token_hash=?', now, hash(captain));
  sawDriver(1, { latitude: 32.31, longitude: 35.03 }, 'car');
  const nearby = async () => (await call('/drivers/nearby?near=32.31,35.03', { token: buyer })).count;
  for (const token of [personal, captain, null]) run(`INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash)
    VALUES(?,1,'unused','unused',?,?)`, String(token), now, token && hash(token));
  const endpoints = () => db.prepare('SELECT endpoint FROM push_subscriptions ORDER BY endpoint').all().map(x => x.endpoint);
  assert.equal(await nearby(), 1);
  await call('/auth/logout', { token: personal, body: {} });
  assert.deepEqual(endpoints(), [captain, 'null']);
  assert.equal(await nearby(), 1);
  assert.equal((await call('/me', { token: captain })).user.id, 1);
  await call('/auth/logout', { token: captain, body: {} });
  assert.deepEqual(endpoints(), ['null']);
  session('nextCaptain', 1, 'captain');
  assert.equal(await nearby(), 0);
  console.log('W2 server hardening passed');
} finally {
  globalThis.fetch = realFetch;
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
