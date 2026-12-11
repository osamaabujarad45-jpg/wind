import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { Persistence } from '../server/db/persistence.ts';
import { consumeQuote, createQuoteRecord, fetchQuote, quotesAvailable } from '../server/domain/quotes.ts';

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
  assert.equal(await quotesAvailable(db), false);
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
