// Repeatable local benchmark of the API at pilot-plus size: 5,000 people, 300 captains, 60 shops with 200 items each and
// 60,000 orders with their events, messages, cash entries and push history, on the production settings.
//   node scripts/perf-bench.mjs [--sql] [--out=results.json] [--fixture=file.db] [--answers=answers.json] [--watchers=200] [--disk-ms=4]
// It makes its own database in a temporary folder, takes no database path and refuses to run beside a configured one.
// --fixture saves the synthetic database once and copies it on later runs, so two builds can be measured on the same rows;
// --answers saves what every read said (times that move with the clock removed), so two builds can be compared.
import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createECDH, createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
for (const name of ['DB_PATH', 'DATABASE_URL', 'WIND_DATABASE_URL'])
  if (process.env[name]) throw new Error(`perf-bench never runs beside a configured database: unset ${name}`);

const DAY = 86_400_000, MARK = 'perf_bench_fixture';
const sha = value => createHash('sha256').update(value).digest('hex');
const delay = ms => new Promise(done => setTimeout(done, ms));
const round = value => Math.round(value * 100) / 100;
const at = (values, part) => values.length ? round([...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * part) - 1)]) : null;
const spread = values => ({ n: values.length, p50: at(values, .5), p95: at(values, .95), p99: at(values, .99), max: at(values, 1) });

const PEOPLE = 5_000, CAPTAINS = 300, SHOPS = 60, ITEMS = 200, ORDERS = 60_000, BUSY = 100, SEARCHING = 45, WATCHERS = Number(option('watchers') ?? 200);
// Fixed ids, so nothing has to be handed from the seed to the load: 1 the owner, then captains, shop owners and customers.
const captain = i => 2 + i, shopOwner = i => 2 + CAPTAINS + i, customers = PEOPLE - 1 - CAPTAINS - SHOPS, customer = i => 2 + CAPTAINS + SHOPS + i % customers;
const token = id => sha(`perf-token-${id}`);

const VEHICLES = ['car', 'motorcycle', 'van', 'car'];
const SHOP_CATEGORIES = ['grocery', 'bakery', 'goods', 'restaurant'];
const AR_ITEMS = ['خبز', 'حليب', 'جبنة', 'أرز', 'زيت', 'قهوة', 'شاي', 'تفاح'];
const AR_ADJS = ['بلدي', 'طازج', 'كبير', 'صغير'];
const EN_ITEMS = ['Bread', 'Milk', 'Cheese', 'Rice', 'Oil', 'Coffee', 'Tea', 'Apple'];
const LIVE_STATUSES = ['assigned', 'at_pickup', 'in_transit'];
const HISTORY_SERVICES = ['parcel', 'parcel', 'parcel', 'ride', 'ride', 'ride', 'parcel', 'ride', 'shop', 'freight'];

function createSeedContext(db) {
  let state = 20261223; // the same people and orders on every run
  const random = () => {
    state = state + 0x6D2B79F5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const pick = list => list[Math.floor(random() * list.length)];
  const upTo = n => Math.floor(random() * n);
  const cache = new Map();
  const insert = (table, row) => {
    const columns = Object.keys(row), key = `${table}:${columns}`;
    let statement = cache.get(key);
    if (!statement) {
      statement = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`);
      cache.set(key, statement);
    }
    return Number(statement.run(...Object.values(row)).lastInsertRowid);
  };
  const now = Date.now(), opened = now - 200 * DAY;
  const towns = [['tulkarm', 32.3116, 35.0279], ['nablus', 32.2211, 35.2544]];
  const place = ([, lat, lng]) => ({ lat: lat + (random() - .5) * .02, lng: lng + (random() - .5) * .02 });
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const p256dh = ecdh.getPublicKey().toString('base64url');
  const auth = Buffer.alloc(16, 7).toString('base64url');
  return { insert, random, pick, upTo, now, opened, towns, place, p256dh, auth };
}

function sessionActiveMode({ id, driver, phone }) {
  if (id === 1) return null;
  if (driver && !phone) return 'captain';
  const isCurrentShopOwner = id >= shopOwner(0) && id < customer(0) && !phone;
  return isCurrentShopOwner ? 'shop' : 'personal';
}

function seedUserSessions({ ctx, id, driver }) {
  const count = id % 4 ? 1 : 3;
  for (let phone = 0; phone < count; phone++) {
    const hash = sha(phone ? `perf-old-${id}-${phone}` : token(id));
    const seen = phone ? ctx.now - (5 + ctx.upTo(20)) * DAY : ctx.now - ctx.upTo(3_000_000);
    ctx.insert('sessions', {
      token_hash: hash, user_id: id, created_at: seen - DAY, last_seen_at: seen,
      active_mode: sessionActiveMode({ id, driver, phone }),
    });
    const wantsPush = id > 1 && (driver || id % 5 < 3);
    if (wantsPush) {
      ctx.insert('push_subscriptions', {
        endpoint: `https://fcm.googleapis.com/fcm/send/${hash}`, user_id: id,
        p256dh: ctx.p256dh, auth: ctx.auth, lang: 'ar', created_at: seen, auth_session_hash: hash,
      });
    }
  }
}

function buildUserRow({ id, driver, joined, vehicle, plate }) {
  const isStaffOrDriver = driver || id === 1;
  const role = id === 1 ? 'admin' : driver ? 'driver' : 'customer';
  return {
    id, phone: `0599${String(id).padStart(6, '0')}`, name: `Synthetic Person ${id}`, password: '',
    role, status: 'active', vehicle, plate, created_at: joined, phone_verified_at: joined,
    approved_at: isStaffOrDriver ? joined : null, captain_state: driver ? 'active' : null,
    email: id % 3 ? null : `person${id}@wind-qa.invalid`, consent_at: joined, consent_version: '1',
  };
}

function seedOneUser({ ctx, id }) {
  const driver = id >= captain(0) && id < shopOwner(0);
  const joined = id === 1 ? ctx.opened : ctx.opened + ctx.upTo(190) * DAY;
  const vehicle = driver ? VEHICLES[id % 4] : null;
  const plate = driver ? `7-${10000 + id}` : null;
  ctx.insert('users', buildUserRow({ id, driver, joined, vehicle, plate }));
  if (driver) {
    ctx.insert('captain_profiles', {
      user_id: id, state: 'approved', vehicle, plate, approved_at: joined, legacy_role: 'driver', legacy_status: 'active',
    });
  }
  seedUserSessions({ ctx, id, driver });
}

function seedUsers(ctx) {
  for (let id = 1; id <= PEOPLE; id++) seedOneUser({ ctx, id });
}

function seedMerchantItem({ ctx, merchantId, n }) {
  const variants = n % 5 ? null : JSON.stringify([{
    id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, multi: false,
    options: [{ id: 's', nameAr: 'صغير', nameEn: 'Small', priceDeltaAgorot: 0 }, { id: 'l', nameAr: 'كبير', nameEn: 'Large', priceDeltaAgorot: 500 }],
  }]);
  ctx.insert('merchant_items', {
    merchant_id: merchantId, section: `قسم ${n % 12}`,
    name_ar: `${AR_ITEMS[n % 8]} ${ctx.pick(AR_ADJS)} ${n}`,
    name_en: `${EN_ITEMS[n % 8]} ${n}`,
    price_agorot: 100 + ctx.upTo(9000), available: n % 20 ? 1 : 0, sort: n,
    updated_at: ctx.opened, variant_groups: variants,
  });
}

function seedMerchants(ctx) {
  for (let id = 0; id < SHOPS; id++) {
    const town = ctx.towns[id % 2];
    const merchantId = id + 1;
    ctx.insert('merchants', {
      id: merchantId, owner_user_id: shopOwner(id), name: `متجر ${merchantId} ${town[0]}`,
      category: SHOP_CATEGORIES[id % 4], city: town[0], ...ctx.place(town),
      phone: `0598${String(id).padStart(6, '0')}`, status: 'active',
      min_order_agorot: 3000, delivery_fee_agorot: 1000, service_fee_agorot: 0, commission_bps: 1000, prep_minutes: 20,
      licence_no: `L${id}`, licence_expires_at: ctx.now + 300 * DAY, created_at: ctx.opened, updated_at: ctx.opened,
    });
    for (let weekday = 0; weekday < 7; weekday++) {
      ctx.insert('merchant_hours', { merchant_id: merchantId, weekday, open_min: 0, close_min: 1440 });
    }
    for (let n = 0; n < ITEMS; n++) seedMerchantItem({ ctx, merchantId, n });
  }
}

function resolveOrderStatus({ id, live, searching, service }) {
  if (searching) return 'searching';
  if (live) return LIVE_STATUSES[id % 3];
  if (id % 12 === 5) return 'cancelled';
  if (id % 60 === 1 && service === 'parcel') return 'returned';
  return 'completed';
}

function resolveOrderBuyer({ ctx, id, live }) {
  if (live) return customer(id * 7);
  // A tenth of the people book half of the orders, as regulars do.
  return ctx.random() < .5 ? customer(ctx.upTo(customers / 10 | 0)) : customer(ctx.upTo(customers));
}

function resolveOrderDriver({ ctx, id, live, searching, busy, status }) {
  if (searching) return null;
  if (live) return captain(busy);
  if (status === 'cancelled' && id % 2) return null;
  return captain(ctx.upTo(CAPTAINS));
}

function describeOrder({ ctx, id }) {
  const live = id > ORDERS - SEARCHING - BUSY;
  const searching = id > ORDERS - SEARCHING;
  const busy = live && !searching ? id - (ORDERS - SEARCHING - BUSY) - 1 : -1;
  const service = live ? (id % 3 ? 'parcel' : 'ride') : HISTORY_SERVICES[id % 10];
  const status = resolveOrderStatus({ id, live, searching, service });
  const buyer = resolveOrderBuyer({ ctx, id, live });
  const driver = resolveOrderDriver({ ctx, id, live, searching, busy, status });
  const created = live ? ctx.now - ctx.upTo(1_500_000) - 60_000 : Math.round(ctx.opened + (ctx.now - 2 * DAY - ctx.opened) * id / ORDERS);
  const ended = created + 600_000 + ctx.upTo(3_000_000);
  const from = ctx.towns[id % 2], to = id % 4 ? ctx.towns[(id + 1) % 2] : from;
  const a = ctx.place(from), b = ctx.place(to), price = 15 + ctx.upTo(60);
  const done = status === 'completed' || status === 'returned';
  const phone = `0599${String(buyer).padStart(6, '0')}`;
  return { id, live, busy, service, status, buyer, driver, created, ended, from, to, a, b, price, done, phone };
}

function orderOptionFor(service) {
  if (service === 'ride') return '1';
  return service === 'shop' ? 'shop' : 'small';
}

function orderRatingFields({ id, done }) {
  if (!done) return { rating: null, price_rating: null, customer_rating: null };
  return {
    rating: id % 3 === 0 ? 5 : null,
    price_rating: id % 9 === 0 ? 4 : null,
    customer_rating: id % 4 === 0 ? 5 : null,
  };
}

function orderPricingFields({ service, driver, price }) {
  return {
    price,
    commission: driver ? Math.round(price * 15) / 100 : null,
    commission_rate: driver ? .15 : null,
    recommended_price: service === 'shop' ? null : price,
  };
}

function assignedTimestamp({ created, driver, now }) {
  if (!driver) return null;
  return created + 120_000 > now ? created : created + 120_000;
}

function orderTimingFields({ created, ended, driver, status, done, live, now }) {
  return {
    created_at: created,
    updated_at: live ? created : ended,
    assigned_at: assignedTimestamp({ created, driver, now }),
    picked_up_at: done || status === 'in_transit' ? created + 300_000 : null,
    completed_at: done ? ended : null,
  };
}

function orderRecipientFields({ service, phone }) {
  if (service !== 'parcel') return { recipient_name: null, recipient_phone: null };
  return { recipient_name: 'سامر', recipient_phone: phone };
}

function seedOrderRow({ ctx, info }) {
  const { id, service, status, buyer, driver, from, to, a, b, phone } = info;
  ctx.insert('orders', {
    id, customer_id: buyer, driver_id: driver, service, shared: 0,
    pickup_city: from[0], dropoff_city: to[0], pickup_lat: a.lat, pickup_lng: a.lng, dropoff_lat: b.lat, dropoff_lng: b.lng,
    pickup_note: 'الباب الغربي', dropoff_note: 'بجانب الصيدلية', contact: phone,
    detail: service === 'ride' ? '' : 'صندوق صغير', option: orderOptionFor(service), loading_help: 0,
    status, handover_code: '1234', route_km: 12,
    ...orderPricingFields(info),
    ...orderRatingFields(info),
    ...orderTimingFields({ ...info, now: ctx.now }),
    ...orderRecipientFields({ service, phone }),
  });
}

function seedOrderMessages({ ctx, info }) {
  const { id, live, busy, buyer, driver, created } = info;
  if (live && busy < 0) return;
  const count = id % 2 ? 1 : 3;
  for (let n = 0; n < count; n++) {
    const fromDriver = n % 2 === 1;
    ctx.insert('order_messages', {
      order_id: id, sender_id: fromDriver ? driver ?? buyer : buyer, driver_id: driver ?? captain(0),
      sender_role: fromDriver ? 'driver' : 'customer', body: 'أنا بجانب المدخل الرئيسي', created_at: created + n * 60_000,
    });
  }
}

function seedOrderActions({ ctx, info }) {
  const { id, driver } = info;
  if (!driver) return;
  for (let n = 0; n < 3; n++) {
    ctx.insert('order_actions', { user_id: driver, request_id: `perf-${id}-${n}`, payload_hash: 'x', order_id: id, http_status: 200 });
  }
}

function seedOrderSecurityEvents({ ctx, info }) {
  const { id, buyer, driver, created, ended, status } = info;
  if (status === 'cancelled') {
    ctx.insert('security_events', { actor_id: buyer, order_id: id, action: 'ORDER_CANCELLED_BY_CUSTOMER', detail: '{"reason":"plans"}', created_at: ended });
  }
  if (id % 15 === 0) {
    ctx.insert('security_events', { actor_id: driver ?? buyer, order_id: id, action: 'ORDER_RELEASED_BY_DRIVER', detail: '{}', created_at: created });
  }
  ctx.insert('security_events', { actor_id: buyer, order_id: null, action: 'PROFILE_MODE_CHANGED', detail: '{"from":"personal","to":"captain"}', created_at: created });
}

function seedOrderActivity({ ctx, info }) {
  const { id, buyer, created, status, service } = info;
  seedOrderMessages({ ctx, info });
  ctx.insert('order_commands', { user_id: buyer, request_id: `perf-${id}`, payload_hash: sha(String(id)), order_id: id });
  seedOrderActions({ ctx, info });
  seedOrderSecurityEvents({ ctx, info });
  const hasReleaseRow = id % 15 === 0 && status !== 'cancelled' && service !== 'shop';
  if (hasReleaseRow) ctx.insert('order_releases', { order_id: id, driver_id: captain(id % CAPTAINS), released_at: created });
}

function seedShopLines({ ctx, orderId, merchant }) {
  for (let n = 0; n < 4; n++) {
    ctx.insert('shop_lines', {
      order_id: orderId, item_id: (merchant - 1) * ITEMS + 1 + ctx.upTo(ITEMS), name_ar: 'خبز بلدي', name_en: 'Bread',
      policy: 'remove', by_weight: 0, qty_milli: 1000, unit_agorot: 500, estimate_agorot: 500, final_agorot: 500,
    });
  }
}

function seedShopLedger({ ctx, info, merchant, goods }) {
  const { id, buyer, driver, ended } = info;
  const rows = [
    ['merchant', 'goods', goods, merchant, null],
    ['wind', 'commission', Math.ceil(goods / 10), null, null],
    ['captain', 'goods', -goods, null, driver],
  ];
  for (const [book, kind, amount, merchantId, driverId] of rows) {
    ctx.insert('shop_ledger', {
      book, kind, amount_agorot: amount, merchant_id: merchantId, driver_id: driverId,
      order_id: id, note: 'x', actor_id: buyer, business_ref: `perf:${id}:${book}`, created_at: ended,
    });
  }
}

function seedShopOrderDetails({ ctx, info }) {
  const { id, service, done, created } = info;
  if (service !== 'shop') return;
  const merchant = id % SHOPS + 1, goods = 2000 + ctx.upTo(9000);
  ctx.insert('shop_orders', {
    order_id: id, merchant_id: merchant, merchant_state: done ? 'handed_over' : null,
    accept_deadline: created + 300_000, accepted_at: done ? created + 60_000 : null,
    ready_at: done ? created + 500_000 : null, handed_over_at: done ? created + 600_000 : null,
    goods_estimate_agorot: goods, goods_cap_agorot: goods * 2, goods_agorot: goods,
    delivery_fee_agorot: 1000, service_fee_agorot: 0, agree_limit: .1, pickup_code: '4321',
  });
  seedShopLines({ ctx, orderId: id, merchant });
  ctx.insert('shop_snapshots', { order_id: id, reason: 'placement', goods_agorot: goods, body: '{"lines":[],"packages":null}', created_at: created });
  if (done) seedShopLedger({ ctx, info, merchant, goods });
}

function recordOrderCash({ ctx, cash, info }) {
  if (!info.done) return;
  cash.set(info.driver, (cash.get(info.driver) ?? 0) + info.price * 15);
  if (info.id % 6 !== 0) return;
  ctx.insert('cash_entries', {
    driver_id: info.driver, kind: 'remittance', amount_cents: Math.max(100, cash.get(info.driver) || 100),
    note: '', status: 'confirmed', recorded_by: 1, created_at: info.ended, decided_at: info.ended, request_id: `perf-${info.id}`,
  });
  cash.set(info.driver, 0);
}

function flushRemainingCash({ ctx, cash }) {
  for (const [driver, amount] of cash) {
    if (amount <= 0) continue;
    ctx.insert('cash_entries', { driver_id: driver, kind: 'remittance', amount_cents: amount, note: '', status: 'confirmed', recorded_by: 1, created_at: ctx.now, decided_at: ctx.now });
  }
}

function seedOrdersAndCash(ctx) {
  // The first captains are on a job now, the last orders are still on the board, and everything else is history.
  const cash = new Map();
  for (let id = 1; id <= ORDERS; id++) {
    const info = describeOrder({ ctx, id });
    seedOrderRow({ ctx, info });
    seedOrderActivity({ ctx, info });
    seedShopOrderDetails({ ctx, info });
    recordOrderCash({ ctx, cash, info });
  }
  flushRemainingCash({ ctx, cash });
}

function seedBackgroundTables(ctx) {
  for (let i = 0; i < BUSY; i++) {
    const p = ctx.place(ctx.towns[i % 2]);
    ctx.insert('driver_locations', { driver_id: captain(i), ...p, updated_at: ctx.now - 5_000, accuracy: 10, good_lat: p.lat, good_lng: p.lng, good_at: ctx.now - 5_000, good_acc: 10 });
  }
  // A week of push history: 330 orders a day, each ringing captains and telling its customer. One hour of it is due for pruning.
  for (let i = 0; i < 150_000; i++) {
    ctx.insert('push_outbox', {
      dedup_key: `perf:${i}`, order_id: ORDERS - i % 2_300, assignment_epoch: 1, user_id: captain(i % CAPTAINS),
      transport: 'webpush', destination: `https://fcm.googleapis.com/fcm/send/${i}`, kind: 'job',
      occurred_at: ctx.now - 7 * DAY - 3_600_000 + Math.floor(i * (7 * DAY + 3_500_000) / 150_000),
      expires_at: ctx.now - 1000, status: i % 6 ? 'delivered' : 'obsolete', attempts: 1, delivered_at: ctx.now,
    });
  }
  for (let i = 0; i < 2_000; i++) ctx.insert('request_limits', { key: `perf:${i}`, count: 1, until: ctx.now - 1000 });
  for (let i = 0; i < 1_500; i++) ctx.insert('saved_places', { user_id: customer(i), label: 'home', city: 'tulkarm', note: 'بيت' + i, created_at: ctx.opened });
  for (let i = 0; i < 300; i++) ctx.insert('support_threads', { user_id: customer(i), status: i % 10 ? 'closed' : 'open', last_from: i % 20 ? 'staff' : 'user', created_at: ctx.opened, updated_at: ctx.opened + i });
  ctx.insert('settings', { key: MARK, value: 1 });
}

async function seed(path) {
  const { initializeSqlite } = await import('../server/db/sqlite-schema.ts');
  const { initializeSqliteModeSwitching } = await import('../server/db/account-profiles.ts');
  const db = new DatabaseSync(path);
  initializeSqlite(db);
  db.exec('PRAGMA synchronous = OFF; BEGIN');
  const ctx = createSeedContext(db);
  seedUsers(ctx);
  seedMerchants(ctx);
  seedOrdersAndCash(ctx);
  seedBackgroundTables(ctx);
  db.exec('COMMIT');
  initializeSqliteModeSwitching(db, true);
  db.prepare(`UPDATE sessions SET active_mode = 'captain' WHERE token_hash IN (SELECT token_hash FROM sessions s WHERE s.user_id BETWEEN ? AND ?
    AND s.last_seen_at = (SELECT MAX(last_seen_at) FROM sessions x WHERE x.user_id = s.user_id)) AND active_mode <> 'captain'`).run(captain(0), captain(CAPTAINS - 1));
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
}

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  return port;
}

async function handleWatcherAnswer({ answer, trip, since, sentAt, state }) {
  if (answer?.status !== 200) {
    state.statuses['live watch'] = (state.statuses['live watch'] ?? 0) + 1;
    await delay(2_000);
    return since;
  }
  const fix = answer.json().driverLocation;
  if (!fix || fix.updatedAt <= since) {
    await delay(2_000);
    return since;
  }
  if (since && sentAt.has(trip)) state.waits.push(performance.now() - sentAt.get(trip));
  return fix.updatedAt;
}

async function runWatcherLoop({ trip, state, call, live, liveCustomer, sentAt }) {
  let since = 0;
  await delay(Math.random() * 2_000);
  while (state.watching) {
    const cancel = new AbortController();
    state.watchers.add(cancel);
    const answer = await call(`/orders/${live(trip)}/live?since=${since}`, liveCustomer(trip), undefined, { signal: cancel.signal }).catch(() => null);
    state.watchers.delete(cancel);
    if (!state.watching) return;
    since = await handleWatcherAnswer({ answer, trip, since, sentAt, state });
  }
}

function createBusyTimers({ every, moving, sentAt, send, live, liveCustomer, pin, bookingPrice, booking }) {
  return [
    every(4_000 / BUSY, n => { const i = n % BUSY; moving[i].latitude += .00005; sentAt.set(i, performance.now()); send('POST /location', '/location', captain(i), { ...moving[i], heading: 90, accuracy: 10, age: 0 }); }), // each captain every 4 s
    every(10_000 / 200, n => send('GET /orders, customer', '/orders?journeyProtocol=1', customer(n * 13))),
    every(10_000 / BUSY, n => send('GET /orders/:id, live trip', `/orders/${live(n)}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1&journeyProtocol=1`, liveCustomer(n))),
    every(10_000 / 150, n => send('GET /jobs, board', '/jobs?page=1&capacityProtocol=1&lang=ar&near=32.311,35.027&journeyProtocol=1', captain(BUSY + n % (CAPTAINS - BUSY)))),
    every(10_000 / BUSY, n => send('GET /orders, captain', '/orders?journeyProtocol=1', captain(n % BUSY))),
    every(150, n => send('GET /me', '/me', n % 3 ? customer(n * 7) : captain(n % CAPTAINS))),
    every(500, n => send('GET /shop/merchants', '/shop/merchants', customer(n * 5))),
    every(300, n => send('GET /shop/merchants/:id', `/shop/merchants/${1 + n % SHOPS}`, customer(n * 5))),
    every(1_000, n => send('GET /shop/search', `/shop/search?q=${encodeURIComponent(['خبز', 'coffee', 'زيت'][n % 3])}`, customer(n * 5))),
    every(1_000, () => { const who = customer(500 + booking.count * 3); booking.count++; send('POST /orders, booking', '/orders', who, { requestId: randomUUID(), service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: pin(32.3116, 35.0279, booking.count), dropoffPoint: pin(32.2211, 35.2544, booking.count), pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff', contact: `0599${String(who).padStart(6, '0')}`, detail: 'Small box', option: 'small', loadingHelp: false, shared: false, quotedPrice: bookingPrice }); }),
    every(5_000, () => { send('GET /admin/stats', '/admin/stats', 1); send('GET /admin/orders', '/orders?journeyProtocol=1', 1); }),
  ];
}

const folder = mkdtempSync(join(tmpdir(), 'wind-perf-')), file = join(folder, 'bench.db'), fixture = option('fixture') && resolve(option('fixture'));
const started = performance.now(), phases = {}, answers = {};
let child, log = '';
try {
  if (fixture && existsSync(fixture)) {
    const saved = new DatabaseSync(fixture, { readOnly: true });
    try { assert.ok(saved.prepare('SELECT 1 FROM settings WHERE key = ?').get(MARK), 'the fixture was not made by perf-bench'); } finally { saved.close(); }
    copyFileSync(fixture, file);
  } else {
    await seed(file);
    if (fixture) copyFileSync(file, fixture);
  }
  // A saved fixture ages: bring what is live now back to now, on the copy.
  {
    const db = new DatabaseSync(file), now = Date.now();
    db.prepare("UPDATE sessions SET last_activity_at = ?, captain_online_at = CASE WHEN active_mode = 'captain' THEN ? END").run(now, now);
    const shift = now - Number(db.prepare('SELECT MAX(updated_at) AS at FROM driver_locations').get().at) - 5_000;
    db.prepare('UPDATE driver_locations SET updated_at = updated_at + ?, good_at = good_at + ?').run(shift, shift);
    db.close();
  }
  const seedMs = Math.round(performance.now() - started);
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: folder, TZ: process.env.TZ ?? 'Asia/Hebron', NODE_ENV: 'production', DB_PATH: file, HOST: '127.0.0.1', PORT: String(port), WIND_IDENTITY_MODE: 'self-service', WIND_ENABLED_SERVICES: 'parcel,ride,shop',
    WIND_PROFILE_SWITCHING: '1', WIND_MIN_CLIENT_BUILD: '10107', WIND_DRIVER_PRESENCE: 'off', WIND_TRUST_PROXY: '0', SUPPORT_CONTACT: 'help@wind-qa.invalid', WIND_PUSH_SUBJECT: 'mailto:help@wind-qa.invalid',
    WIND_CONTROL_OWNER_ID: '1', WIND_POSTCODE: 'on', WIND_PERF_BENCH: '1', ...(option('disk-ms') && { WIND_PERF_DISK_MS: option('disk-ms') }), ...(process.argv.includes('--sql') && { WIND_PERF_SQL: '1' }) };
  child = fork(resolve(import.meta.dirname, '../server/main.ts'), [], { cwd: resolve(import.meta.dirname, '..'), env, silent: true,
    execArgv: ['--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--import', resolve(import.meta.dirname, 'lib/perf-probe.mjs')] });
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  const bootAt = performance.now();
  while (!log.includes('Wind API on')) {
    if (child.exitCode !== null || performance.now() - bootAt > 30_000) throw new Error(`The benchmark server did not start: ${log.slice(-2000)}`);
    await delay(20);
  }
  const bootMs = Math.round(performance.now() - bootAt);
  const tell = async (type, extra) => { const reply = new Promise(done => { const on = m => { if (m.type === type) { child.off('message', on); done(m); } }; child.on('message', on); }); child.send({ type, ...extra }); return reply; };

  const agent = new Agent({ keepAlive: true, maxSockets: 1_000, timeout: 4_000 });
  const revisions = new Map();
  function call(path, who, body, { attempt = 0, signal } = {}) {
    const at0 = performance.now();
    return new Promise((done, failed) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest({ host: '127.0.0.1', port, agent, signal, path: `/api${path}`, method: data === undefined ? 'GET' : 'POST', headers: { 'X-Wind-Client': '10120', Authorization: `Bearer ${token(who)}`,
        ...(who === 1 && { Host: '127.0.0.1:4142', 'X-Wind-Control': 'owner-pc' }), ...(data !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), 'X-Wind-Mode-Revision': String(revisions.get(who) ?? 0) }) } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk)).on('end', () => { const text = Buffer.concat(chunks); done({ status: res.statusCode, ms: performance.now() - at0, bytes: text.length, json: () => JSON.parse(text) }); }).on('error', failed);
      });
      // The server closes an idle socket after 5 s; a request that met that close is sent once more, as a phone does.
      req.on('error', error => req.reusedSocket && attempt < 3 ? call(path, who, body, { attempt: attempt + 1, signal }).then(done, failed) : failed(error));
      req.end(data);
    });
  }
  const ok = async (...args) => { const answer = await call(...args); if (answer.status !== 200) throw new Error(`${args[0]} as ${args[1]}: ${answer.status} ${JSON.stringify(answer.json())}`); return answer; };
  for (let i = 0; i < CAPTAINS; i++) revisions.set(captain(i), (await ok('/me', captain(i))).json().accountProfile.revision);
  const live = i => ORDERS - SEARCHING - BUSY + 1 + i % BUSY, liveCustomer = i => customer(live(i) * 7);

  // 1. One request at a time: what each answer costs the server, without queueing.
  const reads = {
    'GET /me, customer': i => ['/me', customer(i * 3)],
    'GET /me, captain': i => ['/me', captain(i)],
    'GET /orders, customer': i => ['/orders?journeyProtocol=1', customer(i * 3)],
    'GET /orders, captain': i => ['/orders?journeyProtocol=1', captain(i)],
    'GET /orders/:id, live trip': i => [`/orders/${live(i)}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1&journeyProtocol=1`, liveCustomer(i)],
    'GET /orders/:id/messages': i => [`/orders/${live(i)}/messages`, liveCustomer(i)],
    'GET /orders/:id/live, at once': i => [`/orders/${live(i)}/live?since=0`, liveCustomer(i)],
    'GET /jobs, board': i => ['/jobs?page=1&capacityProtocol=1&lang=ar&near=32.311,35.027&journeyProtocol=1', captain(BUSY + i % (CAPTAINS - BUSY))],
    'GET /driver/cash': i => ['/driver/cash', captain(i)],
    'GET /driver/earnings': i => ['/driver/earnings', captain(i)],
    'GET /drivers/nearby': i => ['/drivers/nearby?service=ride&near=32.311,35.027', customer(i)],
    'GET /shop/merchants': i => ['/shop/merchants', customer(i)],
    'GET /shop/merchants/:id': i => [`/shop/merchants/${1 + i % SHOPS}`, customer(i)],
    'GET /shop/search': i => [`/shop/search?q=${encodeURIComponent(['خبز', 'coffee', 'زيت كبير', 'nothing here'][i % 4])}`, customer(i)],
    'GET /places/suggest': i => [`/places/suggest?lang=ar&q=${encodeURIComponent(['مستشفى', 'جامعة', 'صيدلية', 'مدرسة'][i % 4])}`, customer(i)],
    'GET /merchant/orders': i => ['/merchant/orders', shopOwner(i % SHOPS)],
    'GET /admin/stats, unchanged': () => ['/admin/stats', 1],
    'GET /admin/users': i => [`/admin/users?q=${['', 'Person%2049', '059900', 'driver'][i % 4]}&role=${['driver', 'customer'][i % 2]}`, 1],
    'GET /admin/orders (/orders)': () => ['/orders?journeyProtocol=1', 1],
    'GET /admin/orders searching': () => ['/orders?status=searching&journeyProtocol=1', 1],
    'GET /admin/cash': () => ['/admin/cash', 1],
    'GET /runtime/configuration': i => ['/runtime/configuration', customer(i)],
  };
  // Clocks move between two builds; everything else an answer says must not.
  const still = (value, key = '') => Array.isArray(value) ? value.map(item => still(item)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([name]) => !/^(ageSeconds|updatedAt|serverTime|issuedAt|expiresAt)$/.test(name)).map(([name, item]) => [name, still(item, name)])) : value;
  const service = {};
  await tell('reset');
  for (const [name, make] of Object.entries(reads)) {
    const times = [], sizes = [];
    for (let i = 0; i < 44; i++) {
      const [path, who] = make(i), answer = await ok(path, who);
      if (i >= 4) { times.push(answer.ms); sizes.push(answer.bytes); }
      if (option('answers') && i < 12) answers[`${name} #${i}`] = still(answer.json());
    }
    service[name] = { ...spread(times), kb: round(at(sizes, .5) / 1024) };
  }
  const oneByOne = await tell('report');
  phases.oneByOne = { service, sql: oneByOne.sql };
  if (option('answers')) writeFileSync(resolve(option('answers')), JSON.stringify(answers, null, 1));

  // Everyone's phone finds the network again: every watcher asks at the same moment.
  await tell('reset');
  const burst = await Promise.all(Array.from({ length: 300 }, (_, i) => call(`/orders/${live(i)}/live?since=0`, liveCustomer(i))));
  phases.allAtOnce = { ...spread(burst.map(answer => answer.ms)), loopLateMs: (await tell('report')).loop };

  // 2. A busy evening: every request on its own clock (open loop), so a stalled server shows up as waiting, not as less load.
  const booking = { count: 0 };
  const moving = Array.from({ length: BUSY }, (_, i) => ({ latitude: i % 2 ? 32.2211 : 32.3116, longitude: i % 2 ? 35.2544 : 35.0279 }));
  const pin = (lat, lng, i) => ({ latitude: lat + (i % 40) * .0002, longitude: lng });
  async function busy(seconds, during) {
    const samples = {}, until = performance.now() + seconds * 1000, open = new Set();
    const state = { watching: true, watchers: new Set(), statuses: {}, waits: [] };
    const recordFailure = (label, error) => {
      const key = `${label} ${error}`;
      state.statuses[key] = (state.statuses[key] ?? 0) + 1;
    };
    const send = (name, path, who, body) => {
      const sent = call(path, who, body).then(answer => {
        (samples[name] ??= []).push(answer.ms);
        if (answer.status !== 200) recordFailure(name, `${answer.status} ${answer.json().error}`);
        return answer;
      }, error => recordFailure(name, error.code ?? error.message));
      open.add(sent);
      void sent.finally(() => open.delete(sent));
    };
    const every = async (ms, work) => { for (let n = 0, next = performance.now() + Math.random() * ms; ; n++, next += ms) { await delay(Math.max(0, next - performance.now())); if (performance.now() >= until) return; work(n); } };
    // WATCHERS phones follow the 100 live trips; each asks again as soon as it is answered, as the app does.
    const sentAt = new Map();
    for (let i = 0; i < WATCHERS; i++) void runWatcherLoop({ trip: i % BUSY, state, call, live, liveCustomer, sentAt });
    const timers = createBusyTimers({ every, moving, sentAt, send, live, liveCustomer, pin, bookingPrice, booking });
    const extra = during ? delay(1_500).then(during) : undefined;
    await Promise.all(timers);
    state.watching = false;
    for (const watcher of state.watchers) watcher.abort(); // a phone that leaves the screen frees its place
    const result = await extra;
    await Promise.allSettled([...open]);
    return { samples, statuses: state.statuses, waits: state.waits, result };
  }
  const quote = { service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: pin(32.3116, 35.0279, 1), dropoffPoint: pin(32.2211, 35.2544, 1), option: 'small', loadingHelp: false, shared: false };
  const bookingPrice = (await ok('/price', customer(499), quote)).json().price;
  async function phase(name, seconds, during) {
    await tell('reset');
    const { samples, statuses, waits, result } = await busy(seconds, during), report = await tell('report');
    const all = Object.values(samples).flat();
    phases[name] = { seconds, all: spread(all), fixReachesWatcher: spread(waits), byRequest: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, spread(values)])), notOk: statuses,
      server: { loopLateMs: report.loop, cpuPercent: report.cpuPercent, rssMb: report.rssMb, diskCommits: report.diskCommits, slowestCommitMs: report.slowestCommit, pushes: report.pushes }, ...(result && { during: result }), sql: report.sql };
  }
  await phase('evening', 15);
  // 3. The same evening while the hourly work runs: the backup host script's VACUUM INTO in its own process, then the pruning.
  await phase('hourlyWork', 8, async () => {
    // The start already pruned the old rows, so an hour's worth falls due again: 900 notices and 60 sessions.
    const due = new DatabaseSync(file, { timeout: 5_000 });
    due.prepare('UPDATE push_outbox SET occurred_at = 1 WHERE id IN (SELECT id FROM push_outbox WHERE status = ? ORDER BY id LIMIT 900)').run('delivered');
    due.prepare('UPDATE sessions SET last_seen_at = 1 WHERE token_hash IN (SELECT token_hash FROM sessions WHERE user_id > ? AND active_mode = ? AND last_seen_at < ? LIMIT 60)').run(customer(0), 'personal', Date.now() - DAY);
    due.close();
    const at0 = performance.now();
    const backup = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1], { readOnly: true, timeout: 5000 }); db.exec("VACUUM INTO '" + process.argv[2] + "'");`, file, join(folder, 'backup.db')]);
    const [code] = await once(backup, 'exit');
    assert.equal(code, 0, 'the backup failed');
    const backupMs = Math.round(performance.now() - at0);
    return { backupMs, pruneMs: (await tell('prune')).ms };
  });
  agent.destroy();
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  child.disconnect(); // the open channel would keep the stopped server alive
  await stopped;
  const db = new DatabaseSync(file, { readOnly: true });
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  const rows = Object.fromEntries(['users', 'orders', 'order_messages', 'security_events', 'cash_entries', 'push_outbox', 'request_limits', 'merchant_items'].map(table => [table, Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n)]));
  db.close();
  const result = { node: process.version, cpu: cpus()[0]?.model, cores: cpus().length, seedMs, bootMs, totalMs: Math.round(performance.now() - started), rows, ...phases };
  if (option('out')) writeFileSync(resolve(option('out')), JSON.stringify(result, null, 1));
  const table = entries => console.table(Object.fromEntries(entries));
  console.log(`Synthetic database ready in ${seedMs} ms, server started in ${bootMs} ms, whole run ${result.totalMs} ms`);
  console.log('One request at a time (ms)'); table(Object.entries(service));
  console.log(`300 watchers at the same moment (ms): ${JSON.stringify(phases.allAtOnce)}`);
  for (const name of ['evening', 'hourlyWork']) {
    const { byRequest, all, fixReachesWatcher, server, notOk, during } = phases[name];
    console.log(`${name} (ms)`); table([...Object.entries(byRequest), ['ALL', all], ['a fix reaches its watcher', fixReachesWatcher]]);
    console.log(JSON.stringify({ ...server, ...during, notOk }));
  }
  if (log.includes('failed')) console.log(`Server log: ${log.slice(-3000)}`);
} finally {
  if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); }
  rmSync(folder, { recursive: true, force: true });
}
