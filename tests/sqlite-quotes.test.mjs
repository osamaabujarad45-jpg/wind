import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { Persistence } from '../server/db/persistence.ts';
import { consumeQuote, createQuoteRecord, fetchQuote, quotesAvailable } from '../server/domain/quotes.ts';
import { apiCaller } from './support/api.mjs';

const raw = new DatabaseSync(':memory:');
initializeSqlite(raw);
const db = new Persistence({ sqlite: raw });
const now = Date.now();
raw.prepare('INSERT INTO users (id, phone, name, password, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run(1, '0599800001', 'Quote customer', 'test', 'customer', 'active', now);
raw.prepare(`INSERT INTO orders (id, customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note,
  contact, detail, option, loading_help, price, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  .run(7, 1, 'parcel', 0, 'ramallah', 'nablus', 'pickup', 'dropoff', '0599800001', 'box', 'small', 0, 25, 'searching', now, now);

const tariffSnapshot = { parcelLarge: 12, localParcel: { fareILS: 20 } };
const tariffBps = { commission: 1000 };
const declaredScope = { itemCount: 1, massGrams: 500 };
const input = {
  customerId: 1, service: 'parcel', priority: 'standard', pickupCity: 'ramallah', dropoffCity: 'nablus',
  pickupLat: 31.9, pickupLng: 35.2, dropoffLat: 32.2, dropoffLng: 35.25,
  pickupNote: 'pickup', dropoffNote: 'dropoff', contact: '0599800001', pickupContact: null,
  recipientName: 'Recipient', recipientPhone: null, detail: 'box', option: 'small', loadingHelp: false,
  shared: false, scheduledFor: null, price: 25, priceMinor: 2500, commissionMinor: 250,
  km: 10, minutes: 20, estimated: true, tariffSnapshot, tariffBps, tariffVersion: 'test-version', declaredScope,
};
const feasibility = { verdict: { feasibility: 'uncertain', reasons: ['routing:missing'], revisions: { graph: null, profile: null, restriction: null, provider: null } },
  revisions: { graph: null, profile: null, restriction: null, provider: null } };

try {
  process.env.WIND_SQLITE_QUOTES = '0';
  assert.equal(await quotesAvailable(db), false);
  process.env.WIND_SQLITE_QUOTES = '1';
  assert.equal(await quotesAvailable(db), true);
  const created = await createQuoteRecord(db, input, feasibility);
  assert.deepEqual(created.tariff_snapshot, tariffSnapshot);
  assert.deepEqual(created.tariff_basis_points, tariffBps);
  assert.deepEqual(created.declared_scope, declaredScope);
  const fetched = await fetchQuote(db, created.id);
  assert.ok(fetched);
  for (const column of ['tariff_snapshot', 'tariff_basis_points', 'reasons', 'disclosures', 'lines', 'declared_scope'])
    assert.deepEqual(fetched[column], created[column], column);
  await consumeQuote(db, created.id, 7);
  await assert.rejects(() => consumeQuote(db, created.id, 7), /quote already consumed/);
  assert.equal(raw.prepare('SELECT consumed_order_id FROM quotes WHERE id = ?').get(created.id).consumed_order_id, 7);
  console.log('SQLite quote persistence round-trip passed');
} finally {
  raw.close();
}

const dir = mkdtempSync(join(tmpdir(), 'wind-sqlite-quotes-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight';
process.env.WIND_SQLITE_QUOTES = '1';

const { server, persistence, promote, shutdown, scrubDeletedQuotes, purgeExpiredQuotes } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

async function register(phone, name, extra = {}) {
  return call('/auth/register', { body: { phone, name, password: 'secret123', ...extra } });
}

try {
  const admin = await register('0599800011', 'Admin');
  await promote('0599800011');
  admin.token = (await call('/auth/login', { body: { phone: '0599800011', password: 'secret123' } })).token;
  const customer = await register('0599800012', 'Customer');
  const input = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Pickup', dropoffNote: 'Dropoff', contact: '0599800012', detail: 'Box',
  };

  const price = await call('/price', { token: customer.token, body: input });
  assert.equal(typeof price.quoteId, 'string');
  assert.equal(price.priceMinor, price.price * 100);
  const journeyPrice = await call('/price?journeyProtocol=1', { token: customer.token, body: input });
  assert.ok(journeyPrice.eta && journeyPrice.eta.minSeconds <= journeyPrice.eta.maxSeconds);
  const requestId = randomUUID();
  const order = await call('/orders', { token: customer.token, body: { ...input, quoteId: price.quoteId, requestId } });
  assert.equal(order.price, price.price);
  assert.equal(Number((await persistence.one('SELECT consumed_order_id FROM quotes WHERE id = ?', price.quoteId)).consumed_order_id), order.id);
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: price.quoteId, requestId } })).id, order.id);
  console.log('SQLite quote booking and committed replay passed');

  const expired = await call('/price', { token: customer.token, body: input });
  await persistence.run('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 1, expired.quoteId);
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: expired.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'quote_expired');

  const consumed = await call('/price', { token: customer.token, body: input });
  await consumeQuote(persistence, consumed.quoteId, order.id);
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: consumed.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'quote_consumed');

  const local = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'ramallah', option: 'small', shared: false,
    pickupPoint: { latitude: 31.9038, longitude: 35.2034 }, dropoffPoint: { latitude: 31.905, longitude: 35.205 },
    pickupNote: 'Local pickup', dropoffNote: 'Local dropoff', contact: '0599800012', detail: 'Box',
  };
  const localQuote = await call('/price', { token: customer.token, body: local });
  const moved = { ...local, dropoffPoint: { latitude: 31.9107, longitude: 35.2164 }, quoteId: localQuote.quoteId, requestId: randomUUID() };
  assert.equal((await call('/orders', { token: customer.token, body: moved, expect: 409 })).error, 'itinerary_changed');
  const legacyLocalQuote = await call('/price', { token: customer.token, body: local });
  await persistence.run('UPDATE quotes SET pickup_lat = NULL, pickup_lng = NULL, dropoff_lat = NULL, dropoff_lng = NULL WHERE id = ?', legacyLocalQuote.quoteId);
  assert.equal((await call('/orders', {
    token: customer.token, body: { ...local, quoteId: legacyLocalQuote.quoteId, requestId: randomUUID() }, expect: 409,
  })).error, 'itinerary_changed');

  const ceilingQuote = await call('/price', { token: customer.token, body: input });
  await call('/admin/settings', { token: admin.token, body: { orderCashCeiling: ceilingQuote.price - 1 } });
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: ceilingQuote.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'over_cash_ceiling');
  await call('/admin/settings', { token: admin.token, body: { orderCashCeiling: 500 } });
  console.log('SQLite quote expiry, consumption, itinerary and ceiling guards passed');

  const unavailableQuote = await call('/price', { token: customer.token, body: input });
  process.env.WIND_SQLITE_QUOTES = '0';
  assert.equal(await quotesAvailable(persistence), false);
  const legacyPrice = await call('/price', { token: customer.token, body: input });
  assert.equal('quoteId' in legacyPrice, false);
  assert.equal((await call('/orders', {
    token: customer.token, body: { ...input, quoteId: unavailableQuote.quoteId, requestId: randomUUID() }, expect: 409,
  })).error, 'quotes_unavailable');
  process.env.WIND_SQLITE_QUOTES = '1';

  const deleted = await register('0599800013', 'Deleted');
  const deletedQuote = await call('/price', { token: deleted.token, body: { ...input, contact: '0599800013' } });
  await persistence.run("UPDATE users SET phone = ?, status = 'blocked' WHERE id = ?", `deleted-${deleted.user.id}`, deleted.user.id);
  assert.equal(Number(await scrubDeletedQuotes()), 1);
  assert.equal((await persistence.one('SELECT contact FROM quotes WHERE id = ?', deletedQuote.quoteId)).contact, '');

  const purge = await call('/price', { token: customer.token, body: input });
  await persistence.run('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 86_400_001, purge.quoteId);
  assert.equal(Number(await purgeExpiredQuotes()), 1);
  assert.equal(await persistence.one('SELECT id FROM quotes WHERE id = ?', purge.quoteId), undefined);
  console.log('SQLite quote maintenance passed');
} finally {
  await new Promise(resolve => server.close(resolve));
  await shutdown?.();
  try { await persistence.close?.(); } catch { /* test cleanup */ }
  rmSync(dir, { recursive: true, force: true });
}
