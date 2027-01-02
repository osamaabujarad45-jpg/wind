import { callReviewedMerchant } from './support/admin-merchants.mjs';
// Horizon 2 Pillar 4: end-to-end order payment rail. POST /api/orders (legacy, quote-bound and Shop) validates the rail
// fail-closed against the active market, persists orders.payment_method and returns paymentMethod; the app's saved
// commands carry it and the checkout keeps the cash-only wording for cash. Runs on SQLite, and with --postgres.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { newBooking, orderRequest, readBooking } from '../src/booking.ts';
import { copy } from '../src/copy.ts';
import { marketById } from '../src/market-pack.ts';
import * as rails from '../src/payment-rails.ts';
import { newShopCheckout, readShopDelivery, shopCheckoutBody } from '../src/shop-checkout.ts';
import { shopGoodsTerms } from '../src/shop-order-contract.ts';
import { readOrder } from '../src/wire-contracts.ts';
import { apiCaller } from './support/api.mjs';

const postgres = process.argv.includes('--postgres');
const directory = mkdtempSync(join(tmpdir(), 'wind-payment-method-'));
Object.assign(process.env, {
  NODE_ENV: 'test', DB_PATH: join(directory, 'test.db'), WIND_ENABLED_SERVICES: 'parcel,ride,shop', WIND_SQLITE_QUOTES: '1',
  WIND_PROFILE_SWITCHING: '0', WIND_SEARCHING_LIMIT: '50', SOUQ_PARTNER_KEY: 'payment-method-isolated-partner-key-32',
});
for (const key of ['WIND_DATABASE_URL', 'WIND_SHOP_TOWN', 'OSRM_URL', 'WIND_MARKET', 'WIND_PAYMENTS_TEST_ONLY']) delete process.env[key];
if (postgres) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const target = await freshPostgres('payment_method');
  await target.database.close();
  selectRuntime(target.schema);
}

// ---- 1. client contracts: saved commands carry the rail; cash keeps the wire body cash orders always had ----
{
  const payload = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null, pickupNote: 'Gate', dropoffNote: 'Door',
    contact: '0599761001', detail: 'Box', option: 'small', loadingHelp: false, shared: false, quotedPrice: 20 };
  const cash = newBooking({ ...payload, cashPayer: 'sender' });
  assert.equal('paymentMethod' in orderRequest(cash), false, 'a cash booking sends the same body as before');
  assert.equal(readBooking(JSON.stringify(cash)).payload.paymentMethod, undefined);
  const card = newBooking({ ...payload, paymentMethod: 'card' });
  assert.equal(readBooking(JSON.stringify(card)).payload.paymentMethod, 'card', 'the saved command keeps its rail');
  assert.equal(orderRequest(card).paymentMethod, 'card', 'the rail is submitted with the command');
  assert.equal(readBooking(JSON.stringify(newBooking({ ...payload, paymentMethod: 'cash', cashPayer: 'recipient' }))).payload.paymentMethod, 'cash');
  for (const bad of ['crypto', '', 1, null, { id: 'card' }])
    assert.throws(() => readBooking(JSON.stringify({ ...card, payload: { ...card.payload, paymentMethod: bad } })), /invalid_pending_booking/, String(bad));
  assert.throws(() => readBooking(JSON.stringify({ ...card, payload: { ...card.payload, cashPayer: 'sender' } })), /invalid_pending_booking/,
    'a non-cash command never carries a cash payer');

  const command = newShopCheckout({ merchantId: 7, lines: [{ itemId: 1, qtyMilli: 1000, policy: 'remove', unitAgorot: 500, byWeight: false }] });
  const delivery = { requestId: command.requestId, expectedGoodsAgorot: shopGoodsTerms(500), agreeLimit: 0.1, dropoffCity: 'tulkarm',
    dropoffPoint: { latitude: 32.315, longitude: 35.025 }, dropoffNote: 'Second floor', contact: '0599761002' };
  assert.equal('paymentMethod' in shopCheckoutBody(command, readShopDelivery(delivery, command.requestId)), false, 'a cash Shop checkout body is unchanged');
  assert.equal(readShopDelivery({ ...delivery, paymentMethod: 'card' }, command.requestId).paymentMethod, 'card');
  assert.equal(shopCheckoutBody(command, { ...delivery, paymentMethod: 'apple_pay' }).paymentMethod, 'apple_pay');
  for (const bad of ['crypto', 1, null]) assert.equal(readShopDelivery({ ...delivery, paymentMethod: bad }, command.requestId), null, String(bad));
}

// ---- 2. checkout wording: cash keeps every cash-only label and term verbatim; a non-cash rail shows rail wording only ----
{
  const book = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
  const cart = readFileSync(new URL('../src/app/shop/cart.tsx', import.meta.url), 'utf8');
  assert.match(book, /payCash \? fill\(c\.parcelRequestCash, \{ p: money\(pay\) \}\) : fill\(c\.parcelRequestPay, \{ p: money\(pay\), m: railName \}\)/);
  assert.match(book, /payCash \? fill\(c\.rideRequestCash, \{ p: money\(pay\) \}\) : fill\(c\.rideRequestPay, \{ p: money\(pay\), m: railName \}\)/);
  assert.match(book, /\(payCash \? <>\s*<Txt variant="label" style=\{onSign\}>\{service === 'parcel' \? parcelCashLine : c\.bookingCashTerms\}<\/Txt>\s*<Txt variant="caption" style=\{onSignSoft\}>\{c\.noChangeBook\}<\/Txt>\s*<\/> : <Txt variant="label" style=\{onSign\}>\{fill\(c\.payByRail, \{ m: railName \}\)\}<\/Txt>\)\}/);
  // The screen hands its rail to the shared builder; tests/booking-submit.test.mjs checks what each rail sends.
  assert.match(book, /buildBookingCommand\(\{[^}]*\bpayCash, cashPayer, selectedRail\b[^}]*\}\)/, 'the booking command is built from the chosen rail');
  assert.equal(book.match(/cashPayment=\{payCash\}/g)?.length, 2, 'the parcel who-pays chips and the ride cash rule follow the rail');
  const ride = readFileSync(new URL('../src/ride-pricing-views.tsx', import.meta.url), 'utf8');
  assert.match(ride, /cashPayment \? fill\(c\.rideReviewRule, \{ lo: money\(lo\), hi: money\(hi\), p: money\(payAmount\) \}\) : fill\(c\.rideRuleRail,/);
  const parcelViews = readFileSync(new URL('../src/parcel-pricing-views.tsx', import.meta.url), 'utf8');
  assert.match(parcelViews, /\{cashPayment && <View style=\{styles\.payer\}>/);
  assert.match(book, /<PaymentMethodSelector paymentMethods=\{paymentMethods\} value=\{selectedRail\}/);
  assert.match(book, /pending \? pending\.payload\.paymentMethod \?\? 'cash'/, 'a saved command keeps the rail it was sent with');
  assert.match(cart, /\{payCash \? c\.shopCashAtDoor : c\.total\}/);
  assert.match(cart, /\{payCash \? c\.noChangeBook : fill\(c\.payByRail,/);
  assert.match(cart, /\.\.\.\(!payCash && \{ paymentMethod: selectedRail \}\)/);
  assert.match(cart, /<PaymentMethodSelector paymentMethods=\{paymentMethods\} value=\{selectedRail\}/);
  for (const language of ['en', 'ar']) {
    const c = copy[language];
    for (const key of ['parcelRequestCash', 'rideRequestCash', 'bookingCashTerms', 'noChangeBook', 'shopCashAtDoor']) assert.ok(c[key], key);
    for (const key of ['parcelRequestPay', 'rideRequestPay', 'rideRuleRail']) {
      if (key !== 'rideRuleRail') { assert.match(c[key], /\{p\}/); assert.match(c[key], /\{m\}/); }
      assert.doesNotMatch(c[key], /cash|كاش|نقد/i, `${language}.${key} never says cash`);
    }
    for (const key of ['parcelCashTermsSender', 'parcelCashTermsRecipient', 'parcelCashTermsRecipientNamed']) {
      assert.match(c[key], language === 'ar' ? /كاش فقط/ : /cash only/i, key);
    }
    assert.match(c.payByRail, /\{m\}/);
    for (const term of [c.bookingCashTerms, c.noChangeBook]) assert.ok(!c.payByRail.includes(term));
  }

  // The selector renders nothing in a cash-only market (Palestine: no change on screen) and the active rails elsewhere.
  const source = readFileSync(new URL('../src/payment-method-selector.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const modules = { 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'View' }, './payment-rails': rails, './theme': { space: [0, 4, 8] },
    './ui': { Choices: 'Choices', Txt: 'Txt', useCopy: () => ({ c: copy.en, language: 'en' }) } };
  runInNewContext(outputText, { exports, require: name => modules[name] ?? assert.fail(`unexpected import ${name}`) });
  const render = (methods, value) => exports.PaymentMethodSelector({ paymentMethods: methods, value, onChange() {} });
  assert.equal(render(rails.resolveMarketPaymentRails(marketById('ps')), null), null);
  assert.equal(render(rails.resolveMarketPaymentRails(marketById('ps'), { digitalProviderActive: true }), 'card'), null);
  assert.equal(render(rails.resolveMarketPaymentRails(marketById('jo')), 'card'), null, 'no provider: cash only, no selector');
  const choices = render(rails.resolveMarketPaymentRails(marketById('jo'), { digitalProviderActive: true }), 'card').props.children[1];
  assert.equal(choices.type, 'Choices');
  assert.equal(choices.props.value, 'card');
  assert.deepEqual(choices.props.items.map(i => i.key), ['cash', 'card', 'apple_pay', 'google_pay']);
}

// ---- 3. SQLite: additive column, user_version stays 3 so a previous build can reopen the database ----
if (!postgres) {
  const older = new DatabaseSync(join(directory, 'older.db'));
  initializeSqlite(older);
  older.exec("INSERT INTO users (phone, name, password, role, status, created_at) VALUES ('0599761099', 'Old', 'x', 'customer', 'active', 1)");
  older.exec(`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option,
    loading_help, price, status, created_at, updated_at) VALUES (1, 'parcel', 0, 'ramallah', 'nablus', 'a', 'b', '0599761099', 'box', 'small', 0, 20, 'searching', 1, 1)`);
  older.exec('ALTER TABLE orders DROP COLUMN payment_method');
  assert.equal(older.prepare('PRAGMA table_info(orders)').all().some(col => col.name === 'payment_method'), false);
  initializeSqlite(older);
  const column = older.prepare('PRAGMA table_info(orders)').all().find(col => col.name === 'payment_method');
  assert.deepEqual([column.type, column.notnull, column.dflt_value], ['TEXT', 1, "'cash'"]);
  assert.equal(older.prepare('SELECT payment_method FROM orders').get().payment_method, 'cash', 'an existing order reads as cash');
  assert.equal(older.prepare('PRAGMA user_version').get().user_version, 3);
  assert.throws(() => older.exec("UPDATE orders SET payment_method = 'crypto'"), /CHECK constraint/);
  older.close();
}

const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const stored = id => persistence.atomic({ purpose: 'test' }, () => persistence.one('SELECT payment_method FROM orders WHERE id = ?', id))
  .then(row => row.payment_method);
const orderCount = () => persistence.atomic({ purpose: 'test' }, () => persistence.one('SELECT COUNT(*) AS n FROM orders')).then(row => Number(row.n));
const provider = (market, on) => {
  if (market) process.env.WIND_MARKET = market; else delete process.env.WIND_MARKET;
  if (on) process.env.WIND_PAYMENTS_TEST_ONLY = '1'; else delete process.env.WIND_PAYMENTS_TEST_ONLY;
};

try {
  if (postgres) {
    const column = await persistence.atomic({ purpose: 'test' }, () => persistence.one(`SELECT data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'payment_method'`));
    assert.equal(column.data_type, 'text');
    assert.equal(column.is_nullable, 'NO');
    assert.match(column.column_default, /'cash'/);
    assert.ok(Number((await persistence.atomic({ purpose: 'test' }, () => persistence.one('SELECT MAX(version) AS v FROM schema_migrations'))).v) >= 63);
    assert.ok((await call('/ready')).schema >= 63);
  }

  const customer = await call('/auth/register', { body: { phone: '0599761001', name: 'Customer', password: 'secret1' } });
  const token = customer.token;
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: customer.user.phone, detail: 'Box' };
  const priced = await call('/price', { token, body: input });
  const legacy = extra => ({ ...input, quotedPrice: priced.price, ...extra });

  // Production: no digital provider. Omitted and 'cash' book cash; a known non-cash rail is 409; anything else is 400.
  provider(null, false);
  const omitted = await call('/orders', { token, body: legacy({ requestId: randomUUID() }) });
  assert.equal(omitted.paymentMethod, 'cash', 'an omitted rail books cash');
  assert.equal(readOrder(omitted).paymentMethod, 'cash');
  assert.equal(await stored(omitted.id), 'cash');
  const unkeyed = await call('/orders', { token, body: legacy() });
  assert.equal(unkeyed.paymentMethod, 'cash', 'a command without a request id books cash too');
  const explicitId = randomUUID();
  const explicit = await call('/orders', { token, body: legacy({ requestId: explicitId, paymentMethod: 'cash' }) });
  assert.equal(explicit.paymentMethod, 'cash');
  assert.equal((await call('/orders', { token, body: legacy({ requestId: explicitId }) })).id, explicit.id, 'omitted and explicit cash replay as one command');
  assert.equal((await call('/orders', { token, body: legacy({ requestId: explicitId, paymentMethod: null }) })).id, explicit.id);
  assert.equal((await call('/orders', { token, expect: 409, body: legacy({ requestId: explicitId, paymentMethod: 'card' }) })).error, 'idempotency_conflict');
  const quoted = await call('/orders', { token, body: { ...input, quoteId: priced.quoteId, requestId: randomUUID(), paymentMethod: 'cash' } });
  assert.equal(quoted.paymentMethod, 'cash', 'a quote-bound order stores its rail');

  const before = await orderCount();
  for (const bad of ['crypto', '', 'CASH', 1, true, { id: 'card' }, ['cash']]) {
    assert.equal((await call('/orders', { token, expect: 400, body: legacy({ requestId: randomUUID(), paymentMethod: bad }) })).error, 'invalid_payment_method', JSON.stringify(bad));
    assert.equal((await call('/orders', { token, expect: 400, body: legacy({ paymentMethod: bad }) })).error, 'invalid_payment_method');
  }
  for (const rail of ['card', 'apple_pay', 'google_pay', 'mada']) {
    assert.equal((await call('/orders', { token, expect: 409, body: legacy({ requestId: randomUUID(), paymentMethod: rail }) })).error, 'payment_method_unavailable', rail);
    assert.equal((await call('/orders', { token, expect: 409, body: { ...input, quoteId: (await call('/price', { token, body: input })).quoteId,
      requestId: randomUUID(), paymentMethod: rail } })).error, 'payment_method_unavailable');
  }
  provider('jo', false);
  assert.equal((await call('/orders', { token, expect: 409, body: legacy({ requestId: randomUUID(), paymentMethod: 'card' }) })).error, 'payment_method_unavailable',
    'a market listing card still refuses it without a provider');
  provider('ps', true);
  assert.equal((await call('/orders', { token, expect: 409, body: legacy({ requestId: randomUUID(), paymentMethod: 'card' }) })).error, 'payment_method_unavailable',
    'Palestine stays cash-only even with the test provider');
  assert.equal(await orderCount(), before, 'no refused rail creates an order');

  // WIND_PAYMENTS_TEST_ONLY=1 in a market with digital rails (the order check reads both per request; GET /payments/methods
  // reads the same two settings once at startup, so a real deployment offers exactly the rails it accepts).
  provider('jo', true);
  const card = await call('/orders', { token, body: legacy({ requestId: randomUUID(), paymentMethod: 'card' }) });
  assert.equal(card.paymentMethod, 'card');
  assert.equal(await stored(card.id), 'card', 'the card rail is persisted');
  assert.equal((await call(`/orders/${card.id}`, { token })).paymentMethod, 'card');
  assert.ok((await call('/orders', { token })).some(o => o.id === card.id && o.paymentMethod === 'card'));
  const quotedPay = await call('/orders', { token, body: { ...input, quoteId: (await call('/price', { token, body: input })).quoteId, requestId: randomUUID(), paymentMethod: 'apple_pay' } });
  assert.equal(await stored(quotedPay.id), 'apple_pay');
  assert.equal((await call('/orders', { token, expect: 409, body: legacy({ requestId: randomUUID(), paymentMethod: 'mada' }) })).error, 'payment_method_unavailable', 'mada is outside Jordan');
  assert.equal((await call('/orders', { token, expect: 400, body: legacy({ requestId: randomUUID(), paymentMethod: 'card', cashPayer: 'recipient' }) })).error, 'invalid_input',
    'a non-cash order has no cash payer');
  assert.equal((await call('/orders', { token, body: legacy({ requestId: randomUUID(), cashPayer: 'recipient' }) })).paymentMethod, 'cash');
  // A Souq partner order always settles in door cash, whatever its body says.
  const partner = await call('/partner/orders', { partnerKey: process.env.SOUQ_PARTNER_KEY, body: { externalRef: `pm-${randomUUID()}`, pickupCity: 'ramallah',
    dropoffCity: 'nablus', option: 'small', pickupNote: 'Gate', dropoffNote: 'Door', contact: customer.user.phone, detail: 'Partner box',
    quotedPrice: priced.price, paymentMethod: 'card' } });
  assert.equal(partner.paymentMethod, 'cash');
  assert.equal(await stored(partner.id), 'cash');

  // ---- Shop checkout goes through the same validation ----
  provider(null, false);
  const admin = await call('/auth/register', { body: { phone: '0599761010', name: 'Admin', password: 'secret1' } });
  await promote('0599761010');
  admin.token = (await call('/auth/login', { body: { phone: '0599761010', password: 'secret1' } })).token;
  const owner = await call('/auth/register', { body: { phone: '0599761011', name: 'Baker', password: 'secret1' } });
  const applied = await call('/merchant/apply', { token: owner.token, body: { name: 'Rail Bakery', category: 'bakery', city: 'tulkarm',
    point: { latitude: 32.3120, longitude: 35.0290 }, phone: '0599761011', licenceNo: 'PM-1', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 } });
  const merchantId = applied.merchant.id;
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 1000, deliveryFeeAgorot: 1000,
    serviceFeeAgorot: 0, commissionBps: 1000 } });
  const bread = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 } });
  const shopBody = extra => ({ service: 'shop', merchantId, lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }], dropoffCity: 'tulkarm',
    dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'Second floor', contact: customer.user.phone, expectedGoodsAgorot: 1000,
    requestId: randomUUID(), commandExpiresAt: Date.now() + 60_000, ...extra });
  const shopBefore = await orderCount();
  assert.equal((await call('/orders', { token, expect: 400, body: shopBody({ paymentMethod: 'bitcoin' }) })).error, 'invalid_payment_method');
  assert.equal((await call('/orders', { token, expect: 409, body: shopBody({ paymentMethod: 'card' }) })).error, 'payment_method_unavailable');
  assert.equal(await orderCount(), shopBefore, 'a refused Shop rail creates no order');
  const shopCash = await call('/orders', { token, body: shopBody() });
  assert.equal(shopCash.service, 'shop');
  assert.equal(shopCash.paymentMethod, 'cash');
  assert.equal(await stored(shopCash.id), 'cash');
  provider('jo', true);
  const shopCard = await call('/orders', { token, body: shopBody({ paymentMethod: 'card' }) });
  assert.equal(shopCard.paymentMethod, 'card');
  assert.equal(await stored(shopCard.id), 'card');
  assert.equal((await call('/orders', { token, expect: 409, body: shopBody({ paymentMethod: 'mada' }) })).error, 'payment_method_unavailable');
  provider(null, false);
  console.log(`order payment method (${postgres ? 'PostgreSQL' : 'SQLite'}): ok (omitted/cash, 400 invalid, 409 unavailable, card persistence, Shop, partner cash, saved commands, cash wording)`);
} finally {
  provider(null, false);
  await shutdown();
  rmSync(directory, { recursive: true, force: true });
}
