import { saveAdminSettings } from './support/admin-settings.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeSqlite, sqliteQuoteGuard } from '../server/db/sqlite-schema.ts';
import { Persistence } from '../server/db/persistence.ts';
import { consumeQuote, createQuoteRecord, fetchQuote, quotesAvailable } from '../server/domain/quotes.ts';
import { apiCaller } from './support/api.mjs';

const priorEnv = Object.fromEntries(['DB_PATH', 'WIND_ENABLED_SERVICES', 'WIND_SQLITE_QUOTES', 'WIND_SEARCHING_LIMIT'].map(key => [key, process.env[key]]));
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
  await assert.rejects(() => consumeQuote(db, created.id, 7), error => error.code === 'QUOTE_CONSUMED' && /quote already consumed/.test(error.message));
  assert.equal(raw.prepare('SELECT consumed_order_id FROM quotes WHERE id = ?').get(created.id).consumed_order_id, 7);
  console.log('SQLite quote persistence round-trip passed');
} finally {
  raw.close();
}

const dir = mkdtempSync(join(tmpdir(), 'wind-sqlite-quotes-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight';
process.env.WIND_SQLITE_QUOTES = '1';
process.env.WIND_SEARCHING_LIMIT = '1000'; // the corpus books many parcels in one run

const { server, persistence, promote, shutdown, scrubDeletedQuotes, purgeExpiredQuotes } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

// The quote guard refuses these writes; a test that fakes an old or expired quote lifts it for one statement.
async function rewriteQuote(sql, ...params) {
  await persistence.run('DROP TRIGGER quotes_immutable');
  await persistence.run('DROP TRIGGER quotes_consumed_once');
  try { await persistence.run(sql, ...params); }
  finally { for (const trigger of sqliteQuoteGuard.split(/;\s*(?=CREATE TRIGGER)/)) await persistence.run(trigger); }
}

// Status and body without asserting, for requests sent side by side.
async function send(path, token, body) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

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

  // The SQLite guard matches PostgreSQL's: no fare or route edits, scrub only for a deleted customer, consume once.
  const guarded = await call('/price', { token: customer.token, body: input });
  await assert.rejects(persistence.run('UPDATE quotes SET price_minor = 1 WHERE id = ?', guarded.quoteId), /quotes are immutable/);
  await assert.rejects(persistence.run('UPDATE quotes SET expires_at = expires_at + 1 WHERE id = ?', guarded.quoteId), /quotes are immutable/);
  await assert.rejects(persistence.run("UPDATE quotes SET contact = '' WHERE id = ?", guarded.quoteId), /quotes are immutable/);
  await assert.rejects(persistence.run("UPDATE quotes SET contact = '0599000000' WHERE id = ?", guarded.quoteId), /quotes are immutable/);
  await assert.rejects(persistence.run("UPDATE quotes SET priority = 'same_day' WHERE id = ?", guarded.quoteId), /quotes are immutable/);
  await assert.rejects(persistence.run('UPDATE quotes SET consumed_order_id = ? WHERE id = ?', order.id + 1, price.quoteId), /quote already consumed/);
  assert.equal(Number((await persistence.one('SELECT price_minor FROM quotes WHERE id = ?', guarded.quoteId)).price_minor), guarded.priceMinor);

  // Two bookings of one quote at the same moment: exactly one order, the other is refused.
  const raced = await call('/price', { token: customer.token, body: input });
  const race = await Promise.all([randomUUID(), randomUUID()].map(id => send('/orders', customer.token, { ...input, quoteId: raced.quoteId, requestId: id })));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409], JSON.stringify(race));
  assert.equal(race.find(r => r.status === 409).data.error, 'quote_consumed');
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM orders WHERE quote_id = ?', raced.quoteId)).n), 1);
  assert.equal(Number((await persistence.one('SELECT consumed_order_id FROM quotes WHERE id = ?', raced.quoteId)).consumed_order_id),
    race.find(r => r.status === 200).data.id);

  // A committed booking replays to the same order after its quote has expired.
  const replayQuote = await call('/price', { token: customer.token, body: input });
  const replayId = randomUUID();
  const booked = await call('/orders', { token: customer.token, body: { ...input, quoteId: replayQuote.quoteId, requestId: replayId } });
  await rewriteQuote('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 1, replayQuote.quoteId);
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: replayQuote.quoteId, requestId: replayId } })).id, booked.id);
  console.log('SQLite concurrent booking and expired replay passed');

  // A promo code on a quote-bound booking (the promo row lock is PostgreSQL-only SQL).
  await persistence.run('INSERT INTO promo_codes (code, amount, max_uses, expires_at, first_order_only, created_by, created_at) VALUES (?, ?, 1, ?, 0, ?, ?)',
    'QUOTE07', 5, Date.now() + 86_400_000, admin.user.id, Date.now());
  const promoQuote = await call('/price', { token: customer.token, body: input });
  const promoOrder = await call('/orders', { token: customer.token, body: { ...input, quoteId: promoQuote.quoteId, requestId: randomUUID(), promoCode: 'QUOTE07' } });
  assert.equal(promoOrder.discount, 5);
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM promo_redemptions WHERE order_id = ?', promoOrder.id)).n), 1);
  const spentQuote = await call('/price', { token: customer.token, body: input });
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: spentQuote.quoteId, requestId: randomUUID(), promoCode: 'QUOTE07' }, expect: 409 })).error, 'promo_used');

  // SQLite has no declared-scope storage: refused at price and at booking, never a 500 or a half-made order.
  const scope = { itemCount: 1, lengthMm: 300, widthMm: 200, heightMm: 100, massGrams: 500, declaredValueMinor: 0 };
  assert.equal((await call('/price', { token: customer.token, body: { ...input, declaredScope: scope }, expect: 409 })).error, 'scope_unavailable');
  const scopeQuote = await call('/price', { token: customer.token, body: input });
  const ordersBefore = Number((await persistence.one('SELECT COUNT(*) AS n FROM orders')).n);
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: scopeQuote.quoteId, requestId: randomUUID(), declaredScope: scope }, expect: 409 })).error, 'scope_unavailable');
  assert.equal(Number((await persistence.one('SELECT COUNT(*) AS n FROM orders')).n), ordersBefore);
  assert.equal((await persistence.one('SELECT consumed_at FROM quotes WHERE id = ?', scopeQuote.quoteId)).consumed_at, null);
  console.log('SQLite promo and declared-scope bookings passed');

  const expired = await call('/price', { token: customer.token, body: input });
  await rewriteQuote('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 1, expired.quoteId);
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
  // A legacy pinless quote predates the recorded category (ticket 11), so it keeps the old same-town rule.
  const legacySnapshot = JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', legacyLocalQuote.quoteId)).tariff_snapshot);
  delete legacySnapshot.parcelArea;
  await rewriteQuote('UPDATE quotes SET pickup_lat = NULL, pickup_lng = NULL, dropoff_lat = NULL, dropoff_lng = NULL, tariff_snapshot = ? WHERE id = ?',
    JSON.stringify(legacySnapshot), legacyLocalQuote.quoteId);
  assert.equal((await call('/orders', {
    token: customer.token, body: { ...local, quoteId: legacyLocalQuote.quoteId, requestId: randomUUID() }, expect: 409,
  })).error, 'itinerary_changed');

  const ceilingQuote = await call('/price', { token: customer.token, body: input });
  const priorCeiling = await persistence.one("SELECT value FROM settings WHERE key = 'orderCashCeiling'");
  await saveAdminSettings(call, admin.token, { orderCashCeiling: ceilingQuote.price - 1 });
  assert.equal((await call('/orders', { token: customer.token, body: { ...input, quoteId: ceilingQuote.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'over_cash_ceiling');
  if (priorCeiling) await persistence.run("UPDATE settings SET value = ? WHERE key = 'orderCashCeiling'", priorCeiling.value);
  else await persistence.run("DELETE FROM settings WHERE key = 'orderCashCeiling'");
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
  // Even for a deleted customer, a personal field may only be scrubbed, never rewritten.
  await assert.rejects(persistence.run("UPDATE quotes SET contact = '0599000000' WHERE id = ?", deletedQuote.quoteId), /quotes are immutable/);

  // Ticket 11: the location corpus end to end. Each case the API accepts is priced at its v1 fare, the quote records the
  // category and dataset it priced, and booking, the job board and the receipt carry the same price.
  const shipper = await register('0599800020', 'Corpus shipper');
  const courier = await register('0599800021', 'Corpus courier', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${courier.user.id}/approve`, { token: admin.token, body: {} });
  const corpus = JSON.parse(readFileSync(new URL('../tasks/parcel-pricing-corpus.json', import.meta.url), 'utf8'));
  const refusals = { needs_pin: 'parcel_pin_required', unavailable: 'invalid_city' }; // v1: an unserved city is refused before pricing
  let corpusBooked = 0;
  for (const c of corpus.cases) {
    const body = { service: 'parcel', pickupCity: c.pickup.city, dropoffCity: c.dropoff.city, option: c.option === 'standard' ? 'small' : c.option,
      shared: false, pickupPoint: c.pickup.point ?? null, dropoffPoint: c.dropoff.point ?? null, pickupNote: 'Corpus pickup', dropoffNote: 'Corpus dropoff',
      contact: '0599800020', detail: 'Box' };
    if (c.expected.fareIls == null) {
      assert.equal((await call('/price', { token: shipper.token, body, expect: 400 })).error, refusals[c.expected.category], c.id);
      continue;
    }
    const priced = await call('/price', { token: shipper.token, body });
    assert.equal(priced.price, c.expected.fareIls, `${c.id}: fare`);
    const snapshot = JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', priced.quoteId)).tariff_snapshot);
    assert.equal(snapshot.parcelArea.category, c.expected.category, `${c.id}: recorded category`);
    assert.equal(snapshot.parcelArea.classified, c.expected.category, `${c.id}: classifier answer`);
    assert.equal(snapshot.parcelArea.datasetVersion, c.expected.datasetVersion, `${c.id}: dataset`);
    const booked = await call('/orders', { token: shipper.token, body: { ...body, quoteId: priced.quoteId, requestId: randomUUID() } });
    assert.equal(booked.price, c.expected.fareIls, `${c.id}: booked price`);
    assert.equal((await call(`/orders/${booked.id}`, { token: shipper.token })).price, c.expected.fareIls, `${c.id}: receipt`);
    const job = (await call('/jobs', { token: courier.token })).find(j => j.id === booked.id);
    assert.ok(job, `${c.id}: on the job board`);
    assert.equal(job.price, c.expected.fareIls, `${c.id}: job board price`);
    await call(`/orders/${booked.id}/cancel`, { token: shipper.token, body: {} }); // keep the board and the open-parcel limit small
    corpusBooked++;
  }
  assert.equal(corpusBooked, corpus.cases.filter(c => c.expected.fareIls != null).length);

  // Booking may add pins a quote did not have, only within the recorded category (a quoted pin cannot move at all:
  // fillPoint refuses it). In v1 pins added between two towns stay inter-town, so the booking keeps the quote.
  const ramallahPin = { latitude: 31.9038, longitude: 35.2034 }, nablusPin = { latitude: 32.2211, longitude: 35.2544 };
  const pinless = { ...input, contact: '0599800020' };
  const pinlessQuote = await call('/price', { token: shipper.token, body: pinless });
  const pinlessArea = JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', pinlessQuote.quoteId)).tariff_snapshot).parcelArea;
  assert.deepEqual(pinlessArea, { category: 'inter_town', classified: 'needs_pin', datasetVersion: 'v1' }, 'between towns a pinless parcel is priced inter-town');
  const pinsAdded = await call('/orders', { token: shipper.token, body: { ...pinless, pickupPoint: ramallahPin, dropoffPoint: nablusPin, quoteId: pinlessQuote.quoteId, requestId: randomUUID() } });
  assert.equal(pinsAdded.price, pinlessQuote.price);
  await call(`/orders/${pinsAdded.id}/cancel`, { token: shipper.token, body: {} });
  // A recorded category that the booked stops no longer match is refused (the guard a future tier relies on).
  const otherCategory = await call('/price', { token: shipper.token, body: pinless });
  const otherSnapshot = JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', otherCategory.quoteId)).tariff_snapshot);
  otherSnapshot.parcelArea.category = 'same_town';
  await rewriteQuote('UPDATE quotes SET tariff_snapshot = ? WHERE id = ?', JSON.stringify(otherSnapshot), otherCategory.quoteId);
  assert.equal((await call('/orders', { token: shipper.token, body: { ...pinless, pickupPoint: ramallahPin, dropoffPoint: nablusPin, quoteId: otherCategory.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'itinerary_changed');
  // A quoted pin that moves is refused before the category is looked at.
  const twin = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'ramallah', option: 'small', shared: false, pickupPoint: ramallahPin,
    dropoffPoint: { latitude: 31.9068, longitude: 35.2061 }, pickupNote: 'Twin pickup', dropoffNote: 'Twin dropoff', contact: '0599800020', detail: 'Box' };
  const twinQuote = await call('/price', { token: shipper.token, body: twin });
  assert.equal(twinQuote.price, 10);
  assert.equal((await call('/orders', { token: shipper.token, body: { ...twin, dropoffPoint: { latitude: 31.9075, longitude: 35.2069 }, quoteId: twinQuote.quoteId, requestId: randomUUID() }, expect: 409 })).error, 'itinerary_changed');

  // A pin inside its declared city's range whose nearest served centre is too far away is classified `unavailable` and
  // priced inter-town, as before the classifier (19.2 km from Bethlehem, 20.9 km from Hebron).
  const farPin = { service: 'parcel', pickupCity: 'bethlehem', dropoffCity: 'bethlehem', option: 'small', shared: false,
    pickupPoint: { latitude: 31.70, longitude: 35.00 }, dropoffPoint: { latitude: 31.7054, longitude: 35.2024 }, pickupNote: 'Far pickup',
    dropoffNote: 'Far dropoff', contact: '0599800020', detail: 'Box' };
  const farQuote = await call('/price', { token: shipper.token, body: farPin });
  assert.equal(farQuote.price, 20);
  assert.deepEqual(JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', farQuote.quoteId)).tariff_snapshot).parcelArea,
    { category: 'inter_town', classified: 'unavailable', datasetVersion: 'v1' });
  const farBooked = await call('/orders', { token: shipper.token, body: { ...farPin, quoteId: farQuote.quoteId, requestId: randomUUID() } });
  assert.equal(farBooked.price, 20);
  await call(`/orders/${farBooked.id}/cancel`, { token: shipper.token, body: {} });

  // A quote issued before the category was recorded still books (old rule, same stops).
  const olderQuote = await call('/price', { token: shipper.token, body: twin });
  const olderSnapshot = JSON.parse((await persistence.one('SELECT tariff_snapshot FROM quotes WHERE id = ?', olderQuote.quoteId)).tariff_snapshot);
  delete olderSnapshot.parcelArea;
  await rewriteQuote('UPDATE quotes SET tariff_snapshot = ? WHERE id = ?', JSON.stringify(olderSnapshot), olderQuote.quoteId);
  const olderBooked = await call('/orders', { token: shipper.token, body: { ...twin, quoteId: olderQuote.quoteId, requestId: randomUUID() } });
  assert.equal(olderBooked.price, 10);
  await call(`/orders/${olderBooked.id}/cancel`, { token: shipper.token, body: {} });
  console.log('SQLite parcel corpus, category boundaries and older quotes passed');

  // Destination change has its own fare flow (T33) and never reads or writes quotes, on either backend:
  // a quote-bound order changes destination as on PostgreSQL, and its quote stays as issued.
  const driver = await register('0599800016', 'Driver', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  const bound = await call('/price', { token: customer.token, body: input });
  const boundOrder = await call('/orders', { token: customer.token, body: { ...input, quoteId: bound.quoteId, requestId: randomUUID() } });
  await call(`/jobs/${boundOrder.id}/accept`, { token: driver.token, body: {} });
  const before = { ...(await persistence.one('SELECT * FROM quotes WHERE id = ?', bound.quoteId)) };
  const change = await call(`/orders/${boundOrder.id}/destination/quote`, { token: customer.token, body: { city: 'hebron', note: 'New address' } });
  await call(`/orders/${boundOrder.id}/destination/propose`, { token: customer.token, body: { id: change.id } });
  await call(`/orders/${boundOrder.id}/destination/decision`, { token: driver.token, body: { id: change.id, decision: 'accept' } });
  const changed = await persistence.one('SELECT dropoff_city, quote_id FROM orders WHERE id = ?', boundOrder.id);
  assert.deepEqual({ ...changed }, { dropoff_city: 'hebron', quote_id: bound.quoteId });
  assert.deepEqual({ ...(await persistence.one('SELECT * FROM quotes WHERE id = ?', bound.quoteId)) }, before);
  console.log('SQLite destination change on a quote-bound order passed');

  // Deleting an account scrubs its quotes in the same transaction, also when the flag is off by then.
  for (const [phone, flag] of [['0599800014', '1'], ['0599800015', '0']]) {
    const leaving = await register(phone, 'Leaving');
    const quote = await call('/price', { token: leaving.token, body: { ...input, contact: phone } });
    process.env.WIND_SQLITE_QUOTES = flag;
    await call('/me/delete', { token: leaving.token, body: { password: 'secret123' } });
    process.env.WIND_SQLITE_QUOTES = '1';
    const row = await persistence.one('SELECT contact, pickup_note, detail, pickup_lat FROM quotes WHERE id = ?', quote.quoteId);
    assert.deepEqual({ ...row }, { contact: '', pickup_note: '', detail: '', pickup_lat: null }, `flag ${flag}`);
  }

  const purge = await call('/price', { token: customer.token, body: input });
  await rewriteQuote('UPDATE quotes SET expires_at = ? WHERE id = ?', Date.now() - 86_400_001, purge.quoteId);
  assert.equal(Number(await purgeExpiredQuotes()), 1);
  assert.equal(await persistence.one('SELECT id FROM quotes WHERE id = ?', purge.quoteId), undefined);
  console.log('SQLite quote maintenance passed');
} finally {
  await new Promise(resolve => server.close(resolve));
  await shutdown?.();
  try { await persistence.close?.(); } catch { /* test cleanup */ }
  rmSync(dir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(priorEnv)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
}
