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

async function seed(path) {
  const { initializeSqlite } = await import('../server/db/sqlite-schema.ts');
  const { initializeSqliteModeSwitching } = await import('../server/db/account-profiles.ts');
  const db = new DatabaseSync(path);
  initializeSqlite(db);
  db.exec('PRAGMA synchronous = OFF; BEGIN');
  let state = 20261223; // the same people and orders on every run
  const random = () => { state = state + 0x6D2B79F5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = list => list[Math.floor(random() * list.length)], upTo = n => Math.floor(random() * n);
  const insert = (table, row) => {
    const columns = Object.keys(row), key = `${table}:${columns}`;
    let statement = insert.cache.get(key);
    if (!statement) insert.cache.set(key, statement = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`));
    return Number(statement.run(...Object.values(row)).lastInsertRowid);
  };
  insert.cache = new Map();
  const now = Date.now(), opened = now - 200 * DAY;
  const towns = [['tulkarm', 32.3116, 35.0279], ['nablus', 32.2211, 35.2544]];
  const place = ([, lat, lng]) => ({ lat: lat + (random() - .5) * .02, lng: lng + (random() - .5) * .02 });
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const p256dh = ecdh.getPublicKey().toString('base64url'), auth = Buffer.alloc(16, 7).toString('base64url');
  for (let id = 1; id <= PEOPLE; id++) {
    const driver = id >= captain(0) && id < shopOwner(0), joined = id === 1 ? opened : opened + upTo(190) * DAY;
    insert('users', { id, phone: `0599${String(id).padStart(6, '0')}`, name: `Synthetic Person ${id}`, password: '', role: id === 1 ? 'admin' : driver ? 'driver' : 'customer', status: 'active',
      vehicle: driver ? ['car', 'motorcycle', 'van', 'car'][id % 4] : null, plate: driver ? `7-${10000 + id}` : null, created_at: joined, phone_verified_at: joined,
      approved_at: driver || id === 1 ? joined : null, captain_state: driver ? 'active' : null, email: id % 3 ? null : `person${id}@wind-qa.invalid`, consent_at: joined, consent_version: '1' });
    if (driver) insert('captain_profiles', { user_id: id, state: 'approved', vehicle: ['car', 'motorcycle', 'van', 'car'][id % 4], plate: `7-${10000 + id}`, approved_at: joined, legacy_role: 'driver', legacy_status: 'active' });
    for (let phone = 0; phone < (id % 4 ? 1 : 3); phone++) {
      const hash = sha(phone ? `perf-old-${id}-${phone}` : token(id)), seen = phone ? now - (5 + upTo(20)) * DAY : now - upTo(3_000_000);
      insert('sessions', { token_hash: hash, user_id: id, created_at: seen - DAY, last_seen_at: seen, active_mode: id === 1 ? null : driver && !phone ? 'captain' : id >= shopOwner(0) && id < customer(0) && !phone ? 'shop' : 'personal' });
      if (id > 1 && (driver || id % 5 < 3)) insert('push_subscriptions', { endpoint: `https://fcm.googleapis.com/fcm/send/${hash}`, user_id: id, p256dh, auth, lang: 'ar', created_at: seen, auth_session_hash: hash });
    }
  }
  for (let id = 0; id < SHOPS; id++) {
    const town = towns[id % 2];
    insert('merchants', { id: id + 1, owner_user_id: shopOwner(id), name: `متجر ${id + 1} ${town[0]}`, category: ['grocery', 'bakery', 'goods', 'restaurant'][id % 4], city: town[0], ...place(town), phone: `0598${String(id).padStart(6, '0')}`,
      status: 'active', min_order_agorot: 3000, delivery_fee_agorot: 1000, service_fee_agorot: 0, commission_bps: 1000, prep_minutes: 20, licence_no: `L${id}`, licence_expires_at: now + 300 * DAY, created_at: opened, updated_at: opened });
    for (let weekday = 0; weekday < 7; weekday++) insert('merchant_hours', { merchant_id: id + 1, weekday, open_min: 0, close_min: 1440 });
    for (let n = 0; n < ITEMS; n++) insert('merchant_items', { merchant_id: id + 1, section: `قسم ${n % 12}`, name_ar: `${['خبز', 'حليب', 'جبنة', 'أرز', 'زيت', 'قهوة', 'شاي', 'تفاح'][n % 8]} ${pick(['بلدي', 'طازج', 'كبير', 'صغير'])} ${n}`, name_en: `${['Bread', 'Milk', 'Cheese', 'Rice', 'Oil', 'Coffee', 'Tea', 'Apple'][n % 8]} ${n}`,
      price_agorot: 100 + upTo(9000), available: n % 20 ? 1 : 0, sort: n, updated_at: opened,
      variant_groups: n % 5 ? null : JSON.stringify([{ id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, multi: false, options: [{ id: 's', nameAr: 'صغير', nameEn: 'Small', priceDeltaAgorot: 0 }, { id: 'l', nameAr: 'كبير', nameEn: 'Large', priceDeltaAgorot: 500 }] }]) });
  }
  // The first captains are on a job now, the last orders are still on the board, and everything else is history.
  const cash = new Map();
  for (let id = 1; id <= ORDERS; id++) {
    const live = id > ORDERS - SEARCHING - BUSY, searching = id > ORDERS - SEARCHING, busy = live && !searching ? id - (ORDERS - SEARCHING - BUSY) - 1 : -1;
    const service = live ? (id % 3 ? 'parcel' : 'ride') : ['parcel', 'parcel', 'parcel', 'ride', 'ride', 'ride', 'parcel', 'ride', 'shop', 'freight'][id % 10];
    const status = searching ? 'searching' : live ? ['assigned', 'at_pickup', 'in_transit'][id % 3] : id % 12 === 5 ? 'cancelled' : id % 60 === 1 && service === 'parcel' ? 'returned' : 'completed';
    // A tenth of the people book half of the orders, as regulars do.
    const buyer = live ? customer(id * 7) : random() < .5 ? customer(upTo(customers / 10 | 0)) : customer(upTo(customers));
    const driver = searching ? null : live ? captain(busy) : status === 'cancelled' && id % 2 ? null : captain(upTo(CAPTAINS));
    const created = live ? now - upTo(1_500_000) - 60_000 : Math.round(opened + (now - 2 * DAY - opened) * id / ORDERS), ended = created + 600_000 + upTo(3_000_000);
    const from = towns[id % 2], to = id % 4 ? towns[(id + 1) % 2] : from, a = place(from), b = place(to), price = 15 + upTo(60), done = status === 'completed' || status === 'returned';
    const phone = `0599${String(buyer).padStart(6, '0')}`;
    insert('orders', { id, customer_id: buyer, driver_id: driver, service, shared: 0, pickup_city: from[0], dropoff_city: to[0], pickup_lat: a.lat, pickup_lng: a.lng, dropoff_lat: b.lat, dropoff_lng: b.lng, pickup_note: 'الباب الغربي', dropoff_note: 'بجانب الصيدلية',
      contact: phone, detail: service === 'ride' ? '' : 'صندوق صغير', option: service === 'ride' ? '1' : service === 'shop' ? 'shop' : 'small', loading_help: 0, price, commission: driver ? Math.round(price * 15) / 100 : null, commission_rate: driver ? .15 : null, status, handover_code: '1234',
      rating: done && id % 3 === 0 ? 5 : null, price_rating: done && id % 9 === 0 ? 4 : null, customer_rating: done && id % 4 === 0 ? 5 : null, created_at: created, updated_at: live ? created : ended, assigned_at: driver ? created + 120_000 > now ? created : created + 120_000 : null, picked_up_at: done || status === 'in_transit' ? created + 300_000 : null,
      completed_at: done ? ended : null, recommended_price: service === 'shop' ? null : price, route_km: 12, recipient_name: service === 'parcel' ? 'سامر' : null, recipient_phone: service === 'parcel' ? phone : null });
    if (!live || busy >= 0) for (let n = 0; n < (id % 2 ? 1 : 3); n++) insert('order_messages', { order_id: id, sender_id: n % 2 ? driver ?? buyer : buyer, driver_id: driver ?? captain(0), sender_role: n % 2 ? 'driver' : 'customer', body: 'أنا بجانب المدخل الرئيسي', created_at: created + n * 60_000 });
    insert('order_commands', { user_id: buyer, request_id: `perf-${id}`, payload_hash: sha(String(id)), order_id: id });
    if (driver) for (let n = 0; n < 3; n++) insert('order_actions', { user_id: driver, request_id: `perf-${id}-${n}`, payload_hash: 'x', order_id: id, http_status: 200 });
    if (status === 'cancelled') insert('security_events', { actor_id: buyer, order_id: id, action: 'ORDER_CANCELLED_BY_CUSTOMER', detail: '{"reason":"plans"}', created_at: ended });
    if (id % 15 === 0) insert('security_events', { actor_id: driver ?? buyer, order_id: id, action: 'ORDER_RELEASED_BY_DRIVER', detail: '{}', created_at: created });
    insert('security_events', { actor_id: buyer, order_id: null, action: 'PROFILE_MODE_CHANGED', detail: '{"from":"personal","to":"captain"}', created_at: created });
    if (id % 15 === 0 && status !== 'cancelled' && service !== 'shop') insert('order_releases', { order_id: id, driver_id: captain(id % CAPTAINS), released_at: created });
    if (service === 'shop') {
      const merchant = id % SHOPS + 1, goods = 2000 + upTo(9000);
      insert('shop_orders', { order_id: id, merchant_id: merchant, merchant_state: done ? 'handed_over' : null, accept_deadline: created + 300_000, accepted_at: done ? created + 60_000 : null, ready_at: done ? created + 500_000 : null, handed_over_at: done ? created + 600_000 : null, goods_estimate_agorot: goods, goods_cap_agorot: goods * 2, goods_agorot: goods, delivery_fee_agorot: 1000, service_fee_agorot: 0, agree_limit: .1, pickup_code: '4321' });
      for (let n = 0; n < 4; n++) insert('shop_lines', { order_id: id, item_id: (merchant - 1) * ITEMS + 1 + upTo(ITEMS), name_ar: 'خبز بلدي', name_en: 'Bread', policy: 'remove', by_weight: 0, qty_milli: 1000, unit_agorot: 500, estimate_agorot: 500, final_agorot: 500 });
      insert('shop_snapshots', { order_id: id, reason: 'placement', goods_agorot: goods, body: '{"lines":[],"packages":null}', created_at: created });
      if (done) for (const [book, kind, amount] of [['merchant', 'goods', goods], ['wind', 'commission', Math.ceil(goods / 10)], ['captain', 'goods', -goods]])
        insert('shop_ledger', { book, kind, amount_agorot: amount, merchant_id: book === 'merchant' ? merchant : null, driver_id: book === 'captain' ? driver : null, order_id: id, note: 'x', actor_id: buyer, business_ref: `perf:${id}:${book}`, created_at: ended });
    }
    if (done) cash.set(driver, (cash.get(driver) ?? 0) + price * 15);
    if (done && id % 6 === 0) {
      insert('cash_entries', { driver_id: driver, kind: 'remittance', amount_cents: Math.max(100, cash.get(driver) || 100), note: '', status: 'confirmed', recorded_by: 1, created_at: ended, decided_at: ended, request_id: `perf-${id}` });
      cash.set(driver, 0);
    }
  }
  for (const [driver, amount] of cash) if (amount > 0) insert('cash_entries', { driver_id: driver, kind: 'remittance', amount_cents: amount, note: '', status: 'confirmed', recorded_by: 1, created_at: now, decided_at: now });
  for (let i = 0; i < BUSY; i++) { const p = place(towns[i % 2]); insert('driver_locations', { driver_id: captain(i), ...p, updated_at: now - 5_000, accuracy: 10, good_lat: p.lat, good_lng: p.lng, good_at: now - 5_000, good_acc: 10 }); }
  // A week of push history: 330 orders a day, each ringing captains and telling its customer. One hour of it is due for pruning.
  for (let i = 0; i < 150_000; i++) insert('push_outbox', { dedup_key: `perf:${i}`, order_id: ORDERS - i % 2_300, assignment_epoch: 1, user_id: captain(i % CAPTAINS), transport: 'webpush', destination: `https://fcm.googleapis.com/fcm/send/${i}`, kind: 'job',
    occurred_at: now - 7 * DAY - 3_600_000 + Math.floor(i * (7 * DAY + 3_500_000) / 150_000), expires_at: now - 1000, status: i % 6 ? 'delivered' : 'obsolete', attempts: 1, delivered_at: now });
  for (let i = 0; i < 2_000; i++) insert('request_limits', { key: `perf:${i}`, count: 1, until: now - 1000 });
  for (let i = 0; i < 1_500; i++) insert('saved_places', { user_id: customer(i), label: 'home', city: 'tulkarm', note: 'بيت' + i, created_at: opened });
  for (let i = 0; i < 300; i++) insert('support_threads', { user_id: customer(i), status: i % 10 ? 'closed' : 'open', last_from: i % 20 ? 'staff' : 'user', created_at: opened, updated_at: opened + i });
  insert('settings', { key: MARK, value: 1 });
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
  let booking = 0;
  const moving = Array.from({ length: BUSY }, (_, i) => ({ latitude: i % 2 ? 32.2211 : 32.3116, longitude: i % 2 ? 35.2544 : 35.0279 }));
  const pin = (lat, lng, i) => ({ latitude: lat + (i % 40) * .0002, longitude: lng });
  async function busy(seconds, during) {
    const samples = {}, statuses = {}, until = performance.now() + seconds * 1000, open = new Set(), waits = [];
    const send = (name, path, who, body) => {
      const sent = call(path, who, body).then(answer => { (samples[name] ??= []).push(answer.ms); if (answer.status !== 200) statuses[`${name} ${answer.status} ${answer.json().error}`] = (statuses[`${name} ${answer.status} ${answer.json().error}`] ?? 0) + 1; return answer; },
        error => { statuses[`${name} ${error.code ?? error.message}`] = (statuses[`${name} ${error.code ?? error.message}`] ?? 0) + 1; });
      open.add(sent); void sent.finally(() => open.delete(sent));
    };
    const every = async (ms, work) => { for (let n = 0, next = performance.now() + Math.random() * ms; ; n++, next += ms) { await delay(Math.max(0, next - performance.now())); if (performance.now() >= until) return; work(n); } };
    // WATCHERS phones follow the 100 live trips; each asks again as soon as it is answered, as the app does.
    const sentAt = new Map(), watchers = new Set();
    let watching = true;
    for (let i = 0; i < WATCHERS; i++) void (async () => {
      const trip = i % BUSY; let since = 0;
      await delay(Math.random() * 2_000);
      while (watching) {
        const cancel = new AbortController();
        watchers.add(cancel);
        const answer = await call(`/orders/${live(trip)}/live?since=${since}`, liveCustomer(trip), undefined, { signal: cancel.signal }).catch(() => null);
        watchers.delete(cancel);
        if (!watching) return;
        const fix = answer?.status === 200 ? answer.json().driverLocation : null;
        if (fix && fix.updatedAt > since) { if (since && sentAt.has(trip)) waits.push(performance.now() - sentAt.get(trip)); since = fix.updatedAt; } else await delay(2_000);
        if (answer?.status !== 200) statuses['live watch'] = (statuses['live watch'] ?? 0) + 1;
      }
    })();
    const timers = [
      every(4_000 / BUSY, n => { const i = n % BUSY; moving[i].latitude += .00005; sentAt.set(i, performance.now()); send('POST /location', '/location', captain(i), { ...moving[i], heading: 90, accuracy: 10, age: 0 }); }), // each captain every 4 s
      every(10_000 / 200, n => send('GET /orders, customer', '/orders?journeyProtocol=1', customer(n * 13))),
      every(10_000 / BUSY, n => send('GET /orders/:id, live trip', `/orders/${live(n)}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1&journeyProtocol=1`, liveCustomer(n))),
      every(10_000 / 150, n => send('GET /jobs, board', '/jobs?page=1&capacityProtocol=1&lang=ar&near=32.311,35.027&journeyProtocol=1', captain(BUSY + n % (CAPTAINS - BUSY)))),
      every(10_000 / BUSY, n => send('GET /orders, captain', '/orders?journeyProtocol=1', captain(n % BUSY))),
      every(150, n => send('GET /me', '/me', n % 3 ? customer(n * 7) : captain(n % CAPTAINS))),
      every(500, n => send('GET /shop/merchants', '/shop/merchants', customer(n * 5))),
      every(300, n => send('GET /shop/merchants/:id', `/shop/merchants/${1 + n % SHOPS}`, customer(n * 5))),
      every(1_000, n => send('GET /shop/search', `/shop/search?q=${encodeURIComponent(['خبز', 'coffee', 'زيت'][n % 3])}`, customer(n * 5))),
      every(1_000, () => { const who = customer(500 + booking * 3); booking++; send('POST /orders, booking', '/orders', who, { requestId: randomUUID(), service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: pin(32.3116, 35.0279, booking), dropoffPoint: pin(32.2211, 35.2544, booking), pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff', contact: `0599${String(who).padStart(6, '0')}`, detail: 'Small box', option: 'small', loadingHelp: false, shared: false, quotedPrice: bookingPrice }); }),
      every(5_000, () => { send('GET /admin/stats', '/admin/stats', 1); send('GET /admin/orders', '/orders?journeyProtocol=1', 1); }),
    ];
    const extra = during ? delay(1_500).then(during) : undefined;
    await Promise.all(timers);
    watching = false;
    for (const watcher of watchers) watcher.abort(); // a phone that leaves the screen frees its place
    const result = await extra;
    await Promise.allSettled([...open]);
    return { samples, statuses, waits, result };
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
