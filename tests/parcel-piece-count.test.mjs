// SHIP-01 (04a): parcel piece count (1-9, default 1) is stored for sender and captains, hidden from strangers/share links, and never changes money.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { apiCaller } from './support/api.mjs';

const postgres = !!process.env.WIND_TEST_DATABASE_URL;
const directory = mkdtempSync(join(tmpdir(), 'wind-piece-count-'));
if (postgres) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const fixture = await freshPostgres('piece_count');
  await fixture.database.close();
  selectRuntime(fixture.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: join(directory, 'piece-count.db'),
  WIND_ENABLED_SERVICES: 'parcel,ride,freight',
  WIND_IDENTITY_MODE: '',
  WIND_CONTACT_VERIFICATION_REQUIRED: 'false',
  SOUQ_PARTNER_KEY: 'piece-count-isolated-partner-key-32-chars',
});
delete process.env.OSRM_URL;

const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

const parcel = user => ({ service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
  pickupNote: 'Gate', dropoffNote: 'Door', contact: user.phone, detail: 'Box' });
const advance = (token, order, extra = {}) => call(`/orders/${order.id}/advance`, { token,
  body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

try {
  if (!postgres) {
    // Additive SQLite upgrade: an older database without piece_count gains the column cleanly on startup.
    const older = new DatabaseSync(join(directory, 'older.db'));
    initializeSqlite(older);
    older.exec('ALTER TABLE orders DROP COLUMN piece_count');
    assert.equal(older.prepare('PRAGMA table_info(orders)').all().some(col => col.name === 'piece_count'), false);
    initializeSqlite(older);
    assert.equal(older.prepare('PRAGMA table_info(orders)').all().some(col => col.name === 'piece_count'), true);
    older.close();
  }

  const sender = await call('/auth/register', { body: { phone: '0599710001', name: 'Sender', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599710002', name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const other = await call('/auth/register', { body: { phone: '0599710003', name: 'Other', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const stranger = await call('/auth/register', { body: { phone: '0599710005', name: 'Stranger', password: 'secret1' } });
  const admin = await call('/auth/register', { body: { phone: '0599710004', name: 'Admin', password: 'secret1' } });
  await promote('0599710004');
  admin.token = (await call('/auth/login', { body: { phone: '0599710004', password: 'secret1' } })).token;
  await call('/admin/users/' + captain.user.id + '/approve', { token: admin.token, body: {} });
  await call('/admin/users/' + other.user.id + '/approve', { token: admin.token, body: {} });

  const input = parcel(sender.user);
  const one = await call('/price', { token: sender.token, body: { ...input, pieceCount: 1 } });
  const four = await call('/price', { token: sender.token, body: { ...input, pieceCount: 4 } });
  const nine = await call('/price', { token: sender.token, body: { ...input, pieceCount: 9 } });
  assert.equal(one.price, four.price, 'piece count never changes the quote (1 vs 4)');
  assert.equal(one.price, nine.price, 'piece count never changes the quote (1 vs 9)');
  assert.equal(one.priceMinor, nine.priceMinor, 'piece count never changes quote minor units');

  for (const invalid of [0, 10, -1, 1.5, '2', true]) {
    assert.equal((await call('/price', { token: sender.token, expect: 400, body: { ...input, pieceCount: invalid } })).error, 'invalid_input');
    assert.equal((await call('/orders', { token: sender.token, expect: 400, body: { ...input, quotedPrice: one.price, pieceCount: invalid, requestId: randomUUID() } })).error, 'invalid_input');
    assert.equal((await call('/partner/quotes', { partnerKey: process.env.SOUQ_PARTNER_KEY, expect: 400,
      body: { pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', pieceCount: invalid } })).error, 'invalid_input');
  }
  assert.equal((await call('/price', { token: sender.token, expect: 400,
    body: { ...input, service: 'ride', option: '1', pieceCount: 2 } })).error, 'invalid_input');
  assert.equal((await call('/orders', { token: sender.token, expect: 400,
    body: { ...input, service: 'ride', option: '1', pieceCount: 2, requestId: randomUUID() } })).error, 'invalid_input');

  const defaultReqId = randomUUID();
  const defaultOrder = await call('/orders', { token: sender.token, body: {
    ...input, quotedPrice: one.price, requestId: defaultReqId,
  } });
  // Idempotency replay: omitted, null, and explicit 1 normalize to the same command; a different count conflicts.
  assert.equal((await call('/orders', { token: sender.token, body: { ...input, quotedPrice: one.price, pieceCount: null, requestId: defaultReqId } })).id, defaultOrder.id);
  assert.equal((await call('/orders', { token: sender.token, body: { ...input, quotedPrice: one.price, pieceCount: 1, requestId: defaultReqId } })).id, defaultOrder.id);
  assert.equal((await call('/orders', { token: sender.token, expect: 409, body: { ...input, quotedPrice: one.price, pieceCount: 2, requestId: defaultReqId } })).error, 'idempotency_conflict');

  const partnerKey = process.env.SOUQ_PARTNER_KEY;
  const partnerRef = `piece-ref-${randomUUID()}`;
  const partnerBody = { externalRef: partnerRef, pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small',
    pickupNote: 'Gate', dropoffNote: 'Door', contact: sender.user.phone, detail: 'Partner box', quotedPrice: one.price };
  assert.equal((await call('/partner/orders', { partnerKey, expect: 400, body: { ...partnerBody, externalRef: `bad-${partnerRef}`, pieceCount: 10 } })).error, 'invalid_input');
  const partnerOrder = await call('/partner/orders', { partnerKey, body: partnerBody });
  assert.equal(partnerOrder.pieceCount, 1);
  assert.equal((await call('/partner/orders', { partnerKey, body: { ...partnerBody, pieceCount: null } })).id, partnerOrder.id);
  assert.equal((await call('/partner/orders', { partnerKey, body: { ...partnerBody, pieceCount: 1 } })).id, partnerOrder.id);
  assert.equal((await call('/partner/orders', { partnerKey, expect: 409, body: { ...partnerBody, pieceCount: 3 } })).error, 'idempotency_conflict');

  const nineOrder = await call('/orders', { token: sender.token, body: {
    ...input, quoteId: nine.quoteId, pieceCount: 9, requestId: randomUUID(),
  } });
  assert.equal(defaultOrder.pieceCount, 1, 'omitted parcel count defaults to one');
  assert.equal(nineOrder.pieceCount, 9, 'explicit parcel count is returned to the sender');
  assert.equal(defaultOrder.price, nineOrder.price, 'stored prices are identical for every count');

  const stored = async id => postgres
    ? await persistence.one('SELECT piece_count, price, price_minor, commission_minor, discount_minor FROM orders WHERE id = ?', id)
    : await persistence.one('SELECT piece_count, price FROM orders WHERE id = ?', id);
  const defaultRow = await stored(defaultOrder.id), nineRow = await stored(nineOrder.id);
  assert.equal(Number(defaultRow.piece_count), 1);
  assert.equal(Number(nineRow.piece_count), 9);
  assert.equal(Number(defaultRow.price), Number(nineRow.price));
  if (postgres) assert.equal(Number(defaultRow.price_minor), Number(nineRow.price_minor));

  // Eligible browsing captains see pieceCount on open parcel job cards (04b); strangers and public share links never do.
  const card = (await call('/jobs', { token: captain.token })).find(order => order.id === nineOrder.id);
  assert.equal(card.pieceCount, 9, 'open parcel job card shows piece count to eligible captains');
  await call(`/orders/${nineOrder.id}`, { token: stranger.token, expect: 404 });
  const shared = await call(`/orders/${nineOrder.id}/share`, { token: sender.token, body: {} });
  const publicView = await call(`/track/${shared.token}`);
  assert.equal(publicView.pieceCount, undefined, 'public share link never exposes piece count');

  const takenNine = await call(`/jobs/${nineOrder.id}/accept`, { token: captain.token, body: {} });
  assert.equal(takenNine.pieceCount, 9, 'assigned captain receives the count');
  assert.equal((await call(`/orders/${nineOrder.id}`, { token: admin.token })).pieceCount, 9, 'admin sees the count');
  await call(`/orders/${nineOrder.id}`, { token: other.token, expect: 404 });
  const takenDefault = await call(`/jobs/${defaultOrder.id}/accept`, { token: captain.token, body: {} });
  assert.equal(takenDefault.pieceCount, 1, 'assigned captain receives the default count');

  let done = await advance(captain.token, takenNine);
  done = await advance(captain.token, done);
  done = await advance(captain.token, done, { code: nineOrder.handoverCode });
  assert.equal(done.status, 'completed');
  done = await advance(captain.token, takenDefault);
  done = await advance(captain.token, done);
  done = await advance(captain.token, done, { code: defaultOrder.handoverCode });
  assert.equal(done.status, 'completed');

  if (postgres) {
    const journalLines = async id => (await persistence.all(`SELECT j.kind, e.debit_minor, e.credit_minor
      FROM ledger_journals j JOIN ledger_entries e ON e.journal_id = j.id
      WHERE j.order_id = ? ORDER BY j.kind, e.id`, id)).map(row => [row.kind, Number(row.debit_minor), Number(row.credit_minor)]);
    assert.deepEqual(await journalLines(defaultOrder.id), await journalLines(nineOrder.id), 'ledger amounts are identical for every count');
  }
  console.log(`Parcel piece count: ${postgres ? 'PostgreSQL' : 'SQLite'} storage, visibility and price/ledger invariance passed`);
} finally {
  await shutdown();
  rmSync(directory, { recursive: true, force: true });
}
