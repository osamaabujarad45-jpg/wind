// Ordinary merchant/catalogue updates between display, checkout and Buy Again. Real production SQL and domain callbacks
// against an isolated in-memory SQLite schema; no listener, network, credentials or system clock changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { registerShop } from '../server/domain/shop.ts';
import { defaultSettings, lineAgorot } from '../src/model.ts';
import { basketIdentity, newShopCheckout, readShopCheckout, shopCheckoutBody } from '../src/shop-checkout.ts';
import { fetchReorder, reorderChanges } from '../src/shop-reorder.ts';
import { shopGoodsTerms } from '../src/shop-order-contract.ts';

const merchantId = 1, purchaser = { id: 2, role: 'customer' }, proprietor = { id: 1, role: 'customer' };
const home = { latitude: 32.315, longitude: 35.025 };
function fixture(t) {
  const mem = new DatabaseSync(':memory:');
  t.after(() => mem.close());
  initializeSqlite(mem);
  const one = (sql, ...args) => mem.prepare(sql).get(...args);
  const all = (sql, ...args) => mem.prepare(sql).all(...args);
  const run = (sql, ...args) => mem.prepare(sql).run(...args);
  const store = { backend: 'sqlite', one, all, run, exec: sql => mem.exec(sql), memo: (_key, work) => work(), savepoint: work => work(),
    get inTransaction() { return mem.isTransaction; } };
  for (const u of [proprietor, purchaser]) run("INSERT INTO users (id, phone, name, password, role, status, created_at) VALUES(?, ?, 'Fixture', '', 'customer', 'active', 0)", u.id, 'fixture-' + u.id);
  run(`INSERT INTO merchants (id,owner_user_id,name,category,city,lat,lng,status,paused_new,min_order_agorot,delivery_fee_agorot,
    service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
    VALUES(1,1,'Test Bakery','bakery','tulkarm',32.312,35.029,'active',0,0,800,100,0,10,'fixture',?,0,0)`, Date.now() + 86400000);
  const handlers = new Map();
  const shop = registerShop((method, path, handler) => handlers.set(method + ' ' + path, handler), {
    db: store, profileModes: false, enabled: () => true, settings: async () => defaultSettings,
    fail: (status, code) => { throw Object.assign(new Error(code), { status }); },
    text: s => String(s), bookedPoint: p => p, normalizePhone: s => s,
    need: (u, ...roles) => assert.ok(roles.includes(u.role)), needActive() {}, queuePush: async () => {},
  });
  const call = (method, path, user, params, body = {}) => handlers.get(method + ' ' + path)({ user, params: params.map(String), body, query: new URLSearchParams() });
  const create = (name, priceAgorot, byWeight = false) => call('POST', '/api/merchant/items', proprietor, [],
    { section: 'Bakery', nameAr: name + '-ar', nameEn: name, priceAgorot, byWeight });
  const update = (item, delta) => call('POST', '/api/merchant/items/:id', proprietor, [item.id], { ...item, ...delta });
  const toggle = (item, available) => call('POST', '/api/merchant/items/:id', proprietor, [item.id], { available });
  const open = pausedNew => call('POST', '/api/merchant/settings', proprietor, [], { paused: pausedNew });
  const catalogue = () => call('GET', '/api/shop/merchants/:id', purchaser, [merchantId]);
  const again = id => call('POST', '/api/orders/:id/shop/again', purchaser, [id]);
  const checkout = async body => {
    mem.exec('BEGIN IMMEDIATE');
    try { const id = await shop.place(purchaser, body); mem.exec('COMMIT'); return id; }
    catch (err) { mem.exec('ROLLBACK'); throw err; }
  };
  const count = table => one('SELECT COUNT(*) AS n FROM ' + table).n;
  return { create, update, toggle, open, catalogue, again, checkout, count, one, all };
}
const cartLine = (item, qtyMilli, policy = 'remove') => ({ itemId: item.id, nameAr: item.nameAr, nameEn: item.nameEn,
  qtyMilli, policy, unitAgorot: item.priceAgorot, byWeight: item.byWeight });
function quoted(lines) {
  const cart = { merchantId, lines }, command = newShopCheckout(cart);
  const delivery = { requestId: command.requestId, expectedGoodsAgorot: shopGoodsTerms(lines.reduce((sum, l) => sum + lineAgorot(l.unitAgorot, l.qtyMilli), 0)),
    expectedDeliveryFeeAgorot: 800, expectedServiceFeeAgorot: 100, agreeLimit: 0.1,
    dropoffCity: 'tulkarm', dropoffPoint: home, dropoffNote: 'Test door', contact: '0599000000' };
  return { cart, command, delivery, body: shopCheckoutBody(command, delivery) };
}
const priceChanged = e => e.status === 409 && e.message === 'price_changed';
const fromHistory = (f, id, afterSnapshot) => fetchReorder(id, async path => {
  if (path === '/orders/' + id + '/shop/again') { const value = await f.again(id); if (afterSnapshot) await afterSnapshot(); return value; }
  assert.equal(path, '/shop/merchants/' + merchantId); return f.catalogue();
});
test('equal total cannot silently convert two pieces into two kilograms', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), q = quoted([cartLine(item, 2000)]);
  await f.update(item, { byWeight: true });
  await assert.rejects(f.checkout(q.body), priceChanged);
  assert.equal(f.count('orders'), 0); assert.equal(f.count('shop_snapshots'), 0);
  const reread = (await f.catalogue()).items[0];
  const id = await f.checkout(quoted([cartLine(reread, 2000)]).body);
  assert.deepEqual({ ...f.one('SELECT by_weight, qty_milli, unit_agorot FROM shop_lines WHERE order_id=?', id) }, { by_weight: 1, qty_milli: 2000, unit_agorot: 500 });
});
test('two offsetting item price changes require review even though total is still 1000', async t => {
  const f = fixture(t), a = await f.create('Bread', 600), b = await f.create('Oil', 400), q = quoted([cartLine(a, 1000), cartLine(b, 1000)]);
  await f.update(a, { priceAgorot: 400 }); await f.update(b, { priceAgorot: 600 });
  await assert.rejects(f.checkout(q.body), priceChanged); assert.equal(f.count('orders'), 0);
  const id = await f.checkout(quoted((await f.catalogue()).items.map(i => cartLine(i, 1000))).body);
  assert.deepEqual(f.all('SELECT unit_agorot FROM shop_lines WHERE order_id=? ORDER BY id', id).map(r => r.unit_agorot), [400, 600]);
});
test('changed basis is a reviewable quote refusal before current quantity validation', async t => {
  const f = fixture(t), item = await f.create('Flour', 800, true), q = quoted([cartLine(item, 250)]);
  await f.update(item, { byWeight: false });
  await assert.rejects(f.checkout(q.body), priceChanged); assert.equal(f.count('shop_snapshots'), 0);
});
test('quoted retries retain displayed units/prices across app restart and preserve legacy identities', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), q = quoted([cartLine(item, 2000)]);
  const persisted = JSON.stringify(q.command); q.cart.lines[0].unitAgorot = 999; q.cart.lines[0].byWeight = true;
  assert.deepEqual(shopCheckoutBody(readShopCheckout(persisted), q.delivery), q.body);
  assert.equal(q.body.lines[0].expectedUnitAgorot, 500); assert.equal(q.body.lines[0].expectedByWeight, false);
  const old = { basket: basketIdentity(q.cart), requestId: q.command.requestId, commandExpiresAt: q.command.commandExpiresAt };
  assert.equal(old.basket, JSON.stringify([merchantId, [[item.id, 2000, 'remove']]]));
  const oldDelivery = { ...q.delivery, expectedGoodsAgorot: q.delivery.expectedGoodsAgorot.totalAgorot };
  const oldBody = shopCheckoutBody(readShopCheckout(JSON.stringify(old)), oldDelivery);
  assert.throws(() => shopCheckoutBody(q.command, oldDelivery), /invalid_shop_checkout/);
  assert.throws(() => shopCheckoutBody(old, q.delivery), /invalid_shop_checkout/);
  assert.deepEqual(oldBody.lines, [{ itemId: item.id, qtyMilli: 2000, policy: 'remove' }]);
  assert.ok(await f.checkout(oldBody)); // Old pending requests retain their original payload.
});
test('history never converts original units; real changed price and stock losses are reported exactly once', async t => {
  const f = fixture(t), a = await f.create('Bread', 500), b = await f.create('Oil', 400), c = await f.create('Flour', 800, true);
  const id = await f.checkout(quoted([cartLine(a, 2000), cartLine(b, 1000, 'ask_first'), cartLine(c, 250)]).body);
  const before = f.one('SELECT body FROM shop_snapshots WHERE order_id=?', id).body;
  await f.update(a, { byWeight: true }); await f.update(b, { priceAgorot: 700 }); await f.toggle(c, false);
  // Still sold in another unit: the customer chooses again in the shop. Off the shelf: the rest of the cart is rebuilt.
  assert.deepEqual(await fromHistory(f, id), { kind: 'choose_fresh', merchantId });
  await f.toggle(a, false);
  const { again, cart } = await fromHistory(f, id);
  assert.deepEqual(cart.lines.map(l => [l.itemId, l.qtyMilli, l.unitAgorot, l.policy]), [[b.id, 1000, 700, 'ask_first']]);
  assert.deepEqual(again.changes.map(i => [i.itemId, i.kind, i.fromAgorot, i.toAgorot]), [
    [a.id, 'unavailable', 500, null], [b.id, 'price', 400, 700], [c.id, 'unavailable', 800, null],
  ]);
  assert.equal(reorderChanges(again, 'en', 'Unavailable', String), 'Bread: Unavailable\nOil: 7\nFlour: Unavailable');
  assert.equal(reorderChanges(again, 'ar', 'غير متوفر', String), 'Bread-ar: غير متوفر\nOil-ar: 7\nFlour-ar: غير متوفر');
  assert.equal(f.one('SELECT body FROM shop_snapshots WHERE order_id=?', id).body, before); assert.equal(f.count('orders'), 1);
});
test('history cart and change notice come from the same catalogue read; checkout rechecks subsequent edits', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), id = await f.checkout(quoted([cartLine(item, 1000)]).body);
  await f.update(item, { priceAgorot: 600 });
  const { again, cart } = await fromHistory(f, id, () => f.update(item, { priceAgorot: 900 }));
  assert.deepEqual([again.changes[0].toAgorot, cart.lines[0].unitAgorot], [600, 600]);
  await assert.rejects(f.checkout(quoted(cart.lines).body), priceChanged);
  const fresh = await fromHistory(f, id);
  assert.deepEqual([fresh.again.changes[0].toAgorot, fresh.cart.lines[0].unitAgorot], [900, 900]);
  assert.equal(f.count('orders'), 1);
});
test('reorder a paused shop keeps the cart closed until it reopens; historical choices are unchanged', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), id = await f.checkout(quoted([cartLine(item, 1000, 'similar')]).body);
  await f.open(true);
  const closed = await fromHistory(f, id);
  assert.equal(closed.cart.open, false); assert.equal(closed.cart.lines[0].policy, 'similar');
  await assert.rejects(f.checkout(quoted(closed.cart.lines).body), e => e.message === 'shop_paused');
  await f.open(false);
  const reopened = await fromHistory(f, id); assert.equal(reopened.cart.open, true);
  assert.ok(await f.checkout(quoted(reopened.cart.lines).body)); assert.equal(f.count('orders'), 2);
});
test('item rename with unchanged selling basis and terms remains a valid checkout', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), q = quoted([cartLine(item, 1000)]);
  await f.update(item, { nameEn: 'Fresh bread' });
  const id = await f.checkout(q.body); assert.equal(f.one('SELECT name_en FROM shop_lines WHERE order_id=?', id).name_en, 'Fresh bread');
  assert.equal(f.count('shop_snapshots'), 1);
});
for (const staleFirst of [true, false]) test('two shoppers across a merchant edit: only current units commit, stale ' + (staleFirst ? 'first' : 'second'), async t => {
  // The two serialization orders on a single SQLite writer, not a live contention or PostgreSQL benchmark.
  const f = fixture(t), item = await f.create('Bread', 500);
  const stale = quoted([cartLine(item, 2000)]).body;
  const current = quoted([cartLine(await f.update(item, { byWeight: true }), 2000)]).body;
  for (const body of (staleFirst ? [stale, current] : [current, stale])) {
    if (body === stale) await assert.rejects(f.checkout(body), priceChanged);
    else assert.ok(await f.checkout(body));
  }
  assert.equal(f.count('orders'), 1); assert.equal(f.count('shop_snapshots'), 1);
  assert.deepEqual(f.all('SELECT by_weight, qty_milli, unit_agorot FROM shop_lines').map(Object.values), [[1, 2000, 500]]);
});
test('an empty rebuild stays empty even when the owner puts an item back immediately after that read', async t => {
  const f = fixture(t), item = await f.create('Bread', 500);
  const id = await f.checkout(quoted([cartLine(item, 1000)]).body); await f.toggle(item, false);
  const paths = [];
  const over = await fetchReorder(id, async path => {
    paths.push(path);
    if (path.endsWith('/shop/again')) { const r = await f.again(id); await f.toggle(item, true); return r; }
    return f.catalogue();
  });
  assert.deepEqual(paths, ['/orders/' + id + '/shop/again']); assert.deepEqual(over.cart.lines, []);
  assert.equal(over.again.changes[0].kind, 'unavailable');
  const fresh = await fromHistory(f, id); assert.equal(fresh.cart.lines[0].itemId, item.id); assert.deepEqual(fresh.again.changes, []);
  assert.equal(f.count('orders'), 1);
});
test('damaged quote cannot be replayed as an unguarded order; the saved receipt key remains readable', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), q = quoted([cartLine(item, 1000)]);
  const stale = { ...q.command, basket: JSON.stringify([merchantId, [[item.id, 1000, 'remove', 500]]]) };
  const recovered = readShopCheckout(JSON.stringify(stale));
  assert.equal(recovered.requestId, q.command.requestId);
  assert.throws(() => shopCheckoutBody(recovered, q.delivery), /invalid_shop_checkout/);
  assert.equal(f.count('orders'), 0);
});
test('when every historical item disappeared, the real reorder action names the missing items and leaves the current cart alone', async t => {
  const { readFileSync } = await import('node:fs'), { runInNewContext } = await import('node:vm'), { default: ts } = await import('typescript');
  const { copy } = await import('../src/copy.ts');
  const f = fixture(t), a = await f.create('Bread', 500), b = await f.create('Oil', 600);
  const id = await f.checkout(quoted([cartLine(a, 1000), cartLine(b, 1000)]).body);
  await f.toggle(a, false); await f.toggle(b, false);
  const source = readFileSync(new URL('../src/shop-ui.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } });
  const exports = {}, writes = [];
  const api = async path => path.endsWith('/shop/again') ? f.again(id) : f.catalogue();
  const deps = { './shop-reorder': { fetchReorder, reorderChanges }, './api': { api },
    './shop-cart': { currentCart: () => writes.push('read cart'), replaceCart: () => writes.push('replace cart') },
    'expo-router': { router: { push: () => writes.push('navigate') } } };
  runInNewContext(compiled.outputText, { exports, require: name => deps[name] ?? {} });
  for (const language of ['en', 'ar']) {
    const c = copy[language], reported = [];
    await exports.reorderShop({ id, customerId: purchaser.id }, { c, language, money: String, err: e => e.message }, s => reported.push(s));
    const names = language === 'ar' ? ['Bread-ar', 'Oil-ar'] : ['Bread', 'Oil'];
    assert.deepEqual(reported, [[c.shopNoItems, ...names.map(name => name + ': ' + c.shopNowUnavailable)].join('\n')]);
  }
  assert.deepEqual(writes, []); assert.equal(f.count('orders'), 1);
});
test('old Order Again requires the customer to open the current catalogue; it never replaces the existing cart', async t => {
  const { readFileSync } = await import('node:fs'), { runInNewContext } = await import('node:vm'), { default: ts } = await import('typescript');
  const { copy, fill } = await import('../src/copy.ts');
  const f = fixture(t), item = await f.create('Bread', 500);
  const id = await f.checkout(quoted([cartLine(item, 2000)]).body);
  const source = readFileSync(new URL('../src/shop-ui.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } });
  const exports = {}, requests = [], actions = [], confirmations = [];
  const api = async path => {
    requests.push(path);
    if (path !== '/orders/' + id + '/shop/again') return f.catalogue();
    const modern = await f.again(id);
    return { merchant: modern.merchant, changes: modern.changes, lines: [{ itemId: item.id, qtyMilli: 2000, policy: 'remove' }] };
  };
  const deps = { './shop-reorder': { fetchReorder, reorderChanges }, './api': { api }, './ui': {
      fill, confirm: (text, accept, title, cancel) => confirmations.push({ text, accept, title, cancel }),
    }, './model': { isolate: value => value },
    './shop-cart': { currentCart: () => { actions.push('read'); return { merchantName: 'Existing cart' }; }, replaceCart: () => actions.push('replace') },
    'expo-router': { router: { push: route => actions.push(JSON.parse(JSON.stringify(route))) } } };
  runInNewContext(compiled.outputText, { exports, require: name => deps[name] ?? {} });
  for (const language of ['en', 'ar']) {
    const c = copy[language], errors = [];
    await exports.reorderShop({ id, customerId: purchaser.id }, { c, language, money: String, err: e => e.message }, e => errors.push(e));
    assert.deepEqual(actions, [], 'no cart read, mutation, or navigation before explicit consent');
    assert.deepEqual(errors, []);
    const choice = confirmations.shift();
    assert.ok(choice); assert.equal(choice.text, c.shopReorderChooseFresh);
    assert.equal(choice.title, c.shopBrowse); assert.equal(choice.cancel, c.cancel);
    choice.accept();
    assert.deepEqual(actions.splice(0), [{ pathname: '/shop/[id]', params: { id: '1' } }]);
  }
  assert.deepEqual(requests, ['/orders/' + id + '/shop/again', '/orders/' + id + '/shop/again']);
  assert.equal(f.count('orders'), 1);
});
test('the versioned total is accepted only with all per-line terms supplied', async t => {
  const f = fixture(t), item = await f.create('Bread', 500), q = quoted([cartLine(item, 1000)]);
  assert.deepEqual(q.body.expectedGoodsAgorot, { schemaVersion: 1, totalAgorot: 500 });
  const badTerms = [
    { ...q.body, expectedGoodsAgorot: { schemaVersion: 2, totalAgorot: 500 } },
    { ...q.body, lines: [{ itemId: item.id, qtyMilli: 1000, policy: 'remove' }] },
  ];
  for (const body of badTerms) await assert.rejects(f.checkout(body), e => e.status === 400 && e.message === 'invalid_input');
  assert.equal(f.count('orders'), 0); assert.equal(f.count('shop_snapshots'), 0);
  assert.ok(await f.checkout(q.body)); assert.equal(f.count('orders'), 1);
});
