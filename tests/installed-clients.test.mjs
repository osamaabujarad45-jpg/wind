// The apps people have installed (1.1.19 and 1.1.20) against today's server, set up as production is. Their requests were recorded
// from each release's own code (tests/fixtures/installed-clients/record.mjs). For every action the first reply is lost, the server is
// killed and started again on the same file, and the phone sends the very same request again: the first one must have done the
// work, the second must change nothing, and nobody else may use it. Synthetic people only.
//   node tests/installed-clients.test.mjs [1.1.19|1.1.20]
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

if (process.send && process.argv[2] === 'server') await serve();
else await main();

/** The child: the real server on the given file. The first start also signs up the people. */
async function serve() {
  const { productionServer } = await import('./support/production.mjs');
  const { privateControlProxy } = await import('./support/control-proxy.mjs');
  const DB_PATH = process.env.DB_PATH, OWNER = process.env.OWNER, MIN_BUILD = process.env.WIND_MIN_CLIENT_BUILD;
  const kit = await productionServer('installed', { DB_PATH, OSRM_URL: 'http://127.0.0.1:1', WIND_SQLITE_QUOTES: '1',
    ...(OWNER && { WIND_CONTROL_OWNER_ID: OWNER }), ...(MIN_BUILD && { WIND_MIN_CLIENT_BUILD: MIN_BUILD }) });
  let people;
  if (!OWNER) {
    const owner = await kit.owner();
    people = { owner, customer: await kit.register('0599690009', 'Synthetic Customer'), stranger: await kit.register('0599690008', 'Synthetic Neighbour'),
      captain: await kit.captain(owner, '0599690021'), rival: await kit.captain(owner, '0599690022') };
    const shop = await kit.shop(owner, '0599690031');
    people.shop = { id: shop.id, owner: shop.owner, item: shop.items[1] };
  }
  const control = await privateControlProxy(Number(new URL(kit.origin).port));
  process.on('message', async () => { await kit.shopSweep(); process.send('swept'); }); // the timer that offers a shop's order to captains
  process.send({ origin: kit.origin, control: control.origin, people });
}

async function main() {
  const folder = join(import.meta.dirname, 'fixtures/installed-clients'), only = process.argv[2];
  for (const name of ['1.1.19', '1.1.20'].filter(version => !only || version === only)) {
    const app = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
    assert.equal(app.version, name);
    await installed(app, await import('./fixtures/installed-clients/reply-reader.mjs'));
  }
}

async function installed({ version, client, requests }, { validateApiResponse }) {
  const directory = mkdtempSync(join(tmpdir(), 'wind-installed-')), DB_PATH = join(directory, 'wind.db');
  let api, people;
  async function start({ minBuild } = {}) {
    const child = fork(fileURLToPath(import.meta.url), ['server'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execArgv: ['--disable-warning=ExperimentalWarning'],
      env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, DB_PATH, ...(people && { OWNER: String(people.owner.id) }),
        ...(minBuild && { WIND_MIN_CLIENT_BUILD: String(minBuild) }) } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-4000); });
    api = await new Promise((resolve, reject) => {
      child.once('message', ready => resolve({ ...ready, child, output: () => output }));
      child.once('exit', code => reject(new Error(`The server stopped while starting (${code}): ${output}`)));
    });
    people ??= api.people;
  }
  const kill = () => new Promise(resolve => { api.child.once('exit', resolve); api.child.kill('SIGKILL'); });
  const restart = async options => { await kill(); await start(options); };

  // ---- the phone ----
  /** The recorded request with its run-time values filled in; a value the server did not give is left out, as the app does. */
  const fill = (value, values) => {
    if (typeof value === 'string') {
      if (value.startsWith('$')) { assert.ok(value.slice(1) in values, `no value for ${value}`); return values[value.slice(1)]; }
      return value;
    }
    if (Array.isArray(value)) return value.map(item => fill(item, values));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values)]).filter(([, v]) => v !== undefined)) : value;
  };
  const prepare = (request, values = {}) => ({ method: request.method, path: request.path.replace(/\$(\w+)/g, (_, key) => values[key]), body: request.body && fill(request.body, values) });
  // What a newer server may add: a field no published app knows, in every object of the reply.
  const newer = value => Array.isArray(value) ? value.map(newer) : value && typeof value === 'object'
    ? { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, newer(v)])), fieldFromALaterServer: { nested: [1, 'two', null] } } : value;
  async function send(who, { method, path, body }, { newerReply = true } = {}) {
    const url = `${who?.admin ? api.control : api.origin}/api${path}`;
    const response = await fetch(url, { method, signal: AbortSignal.timeout(20_000), body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Wind-Client': client, ...(who && { Authorization: `Bearer ${who.token}` }),
        ...(who?.revision !== undefined && method !== 'GET' && { 'X-Wind-Mode-Revision': String(who.revision) }) } });
    const value = await response.json();
    if (response.ok) { // the published reader accepts it, and still does with fields it has never seen
      validateApiResponse(url, value, method, Date.now());
      if (newerReply) validateApiResponse(url, newer(value), method, Date.now());
    }
    return { status: response.status, value };
  }
  const ok = async (who, request, options) => { const answer = await send(who, request, options); assert.equal(answer.status, 200, `${version} ${request.path}: ${JSON.stringify(answer.value).slice(0, 300)}`); return answer.value; };
  const read = (who, orderId) => ok(who, prepare(requests.order, { orderId }));

  // ---- the saved rows ----
  // Counters and clocks that move with every request or start; none of them records an action.
  const moving = new Set(['request_limits', 'sessions', 'push_outbox', 'settings']);
  const rows = () => {
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name).filter(name => !moving.has(name));
      return Object.fromEntries(tables.map(name => [name, db.prepare(`SELECT * FROM "${name}"`).all().map(row => JSON.stringify(row)).sort()]));
    } finally { db.close(); }
  };
  const added = (before, after) => Object.fromEntries(Object.keys(after).map(name => [name, after[name].length - before[name].length]).filter(([, n]) => n));
  const unchanged = (before, after, what) => { for (const name of Object.keys(after)) assert.deepEqual(after[name], before[name], `${version} ${what}: ${name}`); };

  let actions = 0;
  const outcome = ({ id, status, price, driverId, updatedAt, amountCents }) => ({ id, status, price, driverId, updatedAt, amountCents }); // the rest carries the server's clock
  /**
   * One action as an installed phone meets it on a bad day. `expect` is every row it may add, by table; `receipt` is what the app
   * asks before it sends again; `strangers` are accounts that must get nothing from the same request.
   */
  async function once(what, who, request, { expect, receipt, strangers = [], done }) {
    const before = rows();
    await send(who, request).then(answer => assert.equal(answer.status, 200, `${version} ${what}: ${JSON.stringify(answer.value).slice(0, 400)}`)); // the phone never hears this
    const after = rows();
    assert.deepEqual(added(before, after), expect, `${version} ${what} leaves exactly its own rows`);
    await restart();
    for (const other of strangers) {
      const { status } = await send(other, request);
      assert.ok([403, 404, 409].includes(status), `${version} ${what} sent by another account: ${status}`);
      unchanged(after, rows(), `${what} sent by another account`);
    }
    if (receipt) await receipt();
    const again = await ok(who, request);
    unchanged(after, rows(), `${what} sent again`);
    await done?.(again);
    assert.deepEqual(outcome(await ok(who, request)), outcome(again), `${version} ${what} answers the same a third time`);
    unchanged(after, rows(), `${what} sent a third time`);
    actions++;
    return again;
  }

  /** What driver-recovery.ts reads from a fresh order before it saves a captain step. */
  const stepValues = (order, extra = {}) => { const now = Date.now(); return { orderId: order.id, requestId: randomUUID(), now, attemptExpiresAt: now + 15 * 60_000, assignedAt: order.assignedAt ?? null,
    proofVersion: order.proofVersion ?? null, version: order.recovery.version ?? undefined, epoch: order.recovery.assignmentEpoch ?? undefined, ...extra }; };
  const stepReceipt = (who, values) => async () => assert.equal((await ok(who, prepare(requests.stepReceipt, values))).state, 'applied', `${version} the step's receipt`);

  let customer, stranger, captain, rival, owner, shop;
  const merchant = async (path, body) => ok(shop.owner, { method: 'POST', path, body });

  const booked = { order_commands: 1, orders: 1 }, basketBooked = { ...booked, shop_orders: 1, shop_lines: 1, shop_snapshots: 1 }, stepped = { order_actions: 1 };
  async function book(service, request, values) {
    const all = { requestId: randomUUID(), deadline: Date.now() + 10 * 60_000, phone: customer.phone, ...values }, body = prepare(request, all);
    let mine;
    const order = await once(`${service} booking`, customer, body, { expect: service === 'shop' ? basketBooked : booked, receipt: async () => {
      mine = (await ok(customer, prepare(requests.bookingReceipt, all))).orderId;
      assert.ok(mine > 0, `${version} ${service} booking has a receipt`);
      assert.equal((await ok(stranger, prepare(requests.bookingReceipt, all))).orderId, null, `${version} the receipt is the booker's alone`);
    } });
    assert.equal(order.id, mine);
    return order;
  }
  // Accepting writes on the order itself; the captain's last position goes with the job before it.
  const accept = (service, order, expect = {}) => once(`${service} accept`, captain, prepare(requests[service].accept, { orderId: order.id, now: Date.now() }),
    { expect, strangers: [rival, stranger], done: taken => assert.equal(taken.driverId, captain.id) });
  async function step(name, service, order, extra, status, expect = stepped) {
    const values = stepValues(order, extra);
    return once(`${service} ${name}`, captain, prepare(requests[service][name], values), { expect, strangers: [rival, stranger], receipt: stepReceipt(captain, values), done: next => assert.equal(next.status, status) });
  }

  try {
    await start();
    ({ customer, stranger, captain, rival, owner, shop } = people);
    // What the app asks for as it opens. Only fields beside `values` may be added there: both releases refuse an unknown setting.
    await ok(customer, prepare(requests.me)); await ok(captain, prepare(requests.me));
    await ok(customer, prepare(requests.runtime), { newerReply: false });

    // ---- a parcel at the plain tariff, delivered for cash, and the cash handed over ----
    const quote = service => ok(customer, { ...prepare(requests.ride.price), body: { ...requests.ride.price.body, service, option: service === 'ride' ? '1' : 'small' } });
    const parcelPrice = (await quote('parcel')).price;
    let order = await book('parcel', requests.parcel.book, { price: parcelPrice });
    order = await accept('parcel', order);
    order = await step('arrive', 'parcel', await read(captain, order.id), {}, 'at_pickup');
    const codes = await read(customer, order.id);
    order = await step('pickup', 'parcel', await read(captain, order.id), { code: codes.pickupCode }, 'in_transit');
    order = await step('finish', 'parcel', await read(captain, order.id), { code: codes.handoverCode, cents: parcelPrice * 100 }, 'completed');
    assert.equal(order.price, parcelPrice);

    const cash = { requestId: randomUUID(), captainId: captain.id, cents: 100 };
    const entry = await once('cash record', owner, prepare(requests.handover, cash), { expect: { cash_entries: 1 }, strangers: [customer, rival],
      receipt: async () => assert.equal((await ok(owner, prepare(requests.cashReceipt, cash))).entry.amountCents, 100) });
    await once('cash confirmation', captain, prepare(requests.confirm, { entryId: entry.id }), { expect: {}, strangers: [customer, rival], done: settled => assert.equal(settled.status, 'confirmed') });

    // ---- a ride at a held quote, with the arrival clock and the trip code ----
    const held = await quote('ride');
    assert.ok(held.quoteId, 'the server holds the fare');
    order = await book('ride', requests.ride.book, { quoteId: held.quoteId });
    order = await accept('ride', order);
    assert.equal((await ok(captain, prepare(requests.ride.location))).accepted, true);
    order = await read(captain, order.id);
    await once('ride arrival', captain, prepare(requests.ride.arrive, { orderId: order.id, epoch: order.recovery.assignmentEpoch }), { expect: { ride_lifecycle: 1, security_events: 1 }, strangers: [rival, stranger] });
    order = await step('atPickup', 'ride', await read(captain, order.id), {}, 'at_pickup');
    order = await step('pickup', 'ride', await read(captain, order.id), {}, 'in_transit');
    order = await step('finish', 'ride', await read(captain, order.id), { code: (await read(customer, order.id)).handoverCode }, 'completed');

    // ---- a shop basket ----
    const view = await ok(customer, { method: 'GET', path: `/shop/merchants/${shop.id}` });
    order = await book('shop', requests.shop.book, { merchantId: shop.id, itemId: shop.item.id, unit: shop.item.priceAgorot, goods: shop.item.priceAgorot * 2,
      deliveryFee: view.merchant.deliveryFeeAgorot, serviceFee: view.merchant.serviceFeeAgorot });
    await merchant(`/merchant/orders/${order.id}/accept`, { prepMinutes: 5 });
    await new Promise(resolve => { api.child.once('message', resolve); api.child.send('sweep'); });
    order = await accept('shop', order, { driver_locations: -1 });
    await merchant(`/merchant/orders/${order.id}/preparing`, {});
    await merchant(`/merchant/orders/${order.id}/ready`, { packages: [{ sealed: true }] });
    order = await step('arrive', 'shop', await read(captain, order.id), {}, 'at_pickup');
    order = await read(captain, order.id);
    const shelf = await ok(shop.owner, { method: 'GET', path: '/merchant/orders' });
    order = await step('pickup', 'shop', order, { code: shelf.orders.find(o => o.id === order.id).shop.pickupCode, snapshotId: order.shop.readySnapshotId }, 'in_transit', { ...stepped, shop_handover_checks: 1 });
    const door = await read(customer, order.id);
    order = await step('finish', 'shop', await read(captain, order.id), { code: door.handoverCode, cents: door.shop.cashAgorot }, 'completed', { ...stepped, shop_ledger: 3, shop_seals: 1, security_events: 1 });

    // ---- cancelling: a ride with a captain on the way, a parcel nobody took, a basket the shop has not answered ----
    const cancel = (what, id, request, expect) => once(`${what} cancel`, customer, prepare(request, { orderId: id }), { expect, strangers: [stranger, rival], done: ended => assert.equal(ended.status, 'cancelled') });
    order = await book('ride', requests.ride.bookSmart, { price: (await quote('ride')).price }); // asked again: the night fare may have begun since
    await ok(captain, prepare(requests.ride.accept, { orderId: order.id }));
    await cancel('ride', order.id, requests.cancel, { security_events: 1 }); // the reason
    order = await book('parcel', requests.parcel.book, { price: parcelPrice });
    await cancel('parcel', order.id, requests.cancelPlain, { security_events: 1 }); // who ended it
    order = await book('shop', requests.shop.book, { merchantId: shop.id, itemId: shop.item.id, unit: shop.item.priceAgorot, goods: shop.item.priceAgorot * 2,
      deliveryFee: view.merchant.deliveryFeeAgorot, serviceFee: view.merchant.serviceFeeAgorot });
    await cancel('shop', order.id, requests.cancelPlain, { security_events: 1 });

    // The same phone, another person: a booking left on it by the first account is this one's own if it is ever sent, never a share in theirs.
    const left = { requestId: randomUUID(), deadline: Date.now() + 10 * 60_000, phone: customer.phone, price: parcelPrice };
    const [first, second] = [await ok(customer, prepare(requests.parcel.book, left)), await ok(stranger, prepare(requests.parcel.book, left))];
    assert.deepEqual([first.customerId, second.customerId], [customer.id, stranger.id]);
    assert.notEqual(first.id, second.id);
    for (const [who, own, other] of [[customer, first, second], [stranger, second, first]]) {
      assert.equal((await ok(who, prepare(requests.bookingReceipt, left))).orderId, own.id);
      assert.ok([403, 404].includes((await send(who, prepare(requests.order, { orderId: other.id }))).status));
      assert.ok([403, 404].includes((await send(who, prepare(requests.cancel, { orderId: other.id }))).status));
    }
    // Ticket #14: raise WIND_MIN_CLIENT_BUILD across a GET and a POST, keep help/health reachable while mutations stay 426,
    // then lower the floor and confirm recheckClientUpdate() unlocks via GET /api/health?clientCheck=1 without re-POSTing.
    const apiClient = await import(`../src/api-client.ts?floor-${version}`);
    const highFloor = Math.max(Number(client), apiClient.CLIENT_BUILD) + 1;
    const beforeGate = rows();
    const realFetch = globalThis.fetch;
    const seen = [];
    const proxyFetch = (url, init) => {
      const target = new URL(String(url));
      seen.push([init?.method ?? 'GET', `${target.pathname}${target.search}`]);
      // Forward to the restarted server's current ephemeral port while preserving the client's logical origin.
      return realFetch(`${api.origin}${target.pathname}${target.search}`, init);
    };
    try {
      await restart({ minBuild: highFloor });
      apiClient.configureApi(customer.token, () => {});
      globalThis.fetch = proxyFetch;
      await assert.rejects(apiClient.request(`${api.origin}/api/orders`), e => e.status === 426 && e.message === 'client_update_required');
      assert.equal(apiClient.clientUpdateRequired(), true);
      const blockedBooking = prepare(requests.parcel.book, { requestId: randomUUID(), deadline: Date.now() + 10 * 60_000, phone: customer.phone, price: parcelPrice }).body;
      await assert.rejects(apiClient.request(`${api.origin}/api/orders`, blockedBooking, 'POST'), e => e.status === 426 && e.message === 'client_update_required');
      assert.equal(apiClient.clientUpdateRequired(), true);
      // Negative controls while floor > client build: health/options/read-only support remain reachable; mutations & unauthed thread do not.
      globalThis.fetch = realFetch;
      assert.deepEqual(await ok(customer, { method: 'GET', path: '/health' }), { ok: true });
      assert.equal((await send(customer, { method: 'GET', path: '/auth/options' }, { newerReply: false })).status, 200);
      assert.equal((await send(customer, { method: 'GET', path: '/support/thread' }, { newerReply: false })).status, 200);
      assert.equal((await send(null, { method: 'GET', path: '/support/thread' }, { newerReply: false })).status, 401);
      const blockedSupport = await send(customer, { method: 'POST', path: '/support/messages', body: { body: 'blocked', requestId: randomUUID() } });
      assert.deepEqual([blockedSupport.status, blockedSupport.value.error], [426, 'client_update_required']);
      const blockedJob = await send(customer, { method: 'POST', path: '/orders', body: blockedBooking });
      assert.deepEqual([blockedJob.status, blockedJob.value.error], [426, 'client_update_required']);
      seen.length = 0;
      globalThis.fetch = proxyFetch;
      await assert.rejects(apiClient.recheckClientUpdate(), e => e.status === 426 && e.message === 'client_update_required');
      assert.deepEqual(seen, [['GET', '/api/health?clientCheck=1']]);
      assert.equal(apiClient.clientUpdateRequired(), true);
      globalThis.fetch = realFetch;
      unchanged(beforeGate, rows(), 'forced-upgrade gate wrote nothing');

      await restart({ minBuild: client });
      seen.length = 0;
      globalThis.fetch = proxyFetch;
      assert.equal(await apiClient.recheckClientUpdate(), true);
      assert.deepEqual([seen, apiClient.clientUpdateRequired()], [[['GET', '/api/health?clientCheck=1']], false], 'recheck unlocks without re-POSTing');
      globalThis.fetch = realFetch;
      unchanged(beforeGate, rows(), 'recheckClientUpdate wrote nothing');
      await ok(customer, { method: 'GET', path: '/orders' });
    } finally {
      globalThis.fetch = realFetch;
      apiClient.configureApi(null, () => {});
    }
  } finally {
    await kill().catch(() => {});
    rmSync(directory, { recursive: true, force: true });
  }
  console.log(`PASS ${version}: ${actions} actions`);
}
