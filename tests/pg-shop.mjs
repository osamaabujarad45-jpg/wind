import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Ledger } from '../server/domain/ledger.ts';
import { closeAndDropSchema, freshPostgres, selectRuntime } from './pg-support.mjs';
import { checkImportSettlementMismatches } from './support/shop-refund.mjs';

const office = 'platform:provider_clearing';
const expense = 'platform:operating_expense';
const goods = 'platform:shop_goods_payable';

async function postings(db, order) {
  const rows = await db.all(`SELECT j.business_ref, j.actor_id, j.reason, a.code, e.debit_minor, e.credit_minor,
      d.business_ref AS receipt, d.actor_id AS actor, d.note
    FROM ledger_journals j JOIN ledger_entries e ON e.journal_id = j.id
    JOIN ledger_accounts a ON a.id = e.account_id
    LEFT JOIN shop_ledger d ON d.business_ref = j.business_ref AND d.order_id = j.order_id AND d.kind = 'refund'
    WHERE j.order_id = ? AND j.kind = 'refund' ORDER BY d.id, e.debit_minor DESC`, order);
  return rows.map(row => {
    assert.deepEqual([row.business_ref, row.actor_id, row.reason], [row.receipt, row.actor, row.note]);
    return [row.code, row.debit_minor, row.credit_minor];
  });
}

async function checkPostings(db, cases, imported = false) {
  const captain = `driver:${cases.driverId}:receivable`;
  const pair = (debit, credit, amount) => [[debit, amount, 0], [credit, 0, amount]];
  assert.deepEqual(await postings(db, cases.merchant), [...pair(goods, captain, 1000), ...pair(goods, office, 1000)]);
  assert.deepEqual(await postings(db, cases.wind), [...pair(expense, captain, 1000), ...pair(expense, office, 1000),
    ...(imported ? pair(expense, office, 127) : [])]);
  assert.deepEqual(await postings(db, cases.race), pair(expense, office, 333));
  assert.deepEqual(await postings(db, cases.none), []);
  assert.deepEqual(await postings(db, cases.historical), [], 'no funding inferred from a historical receipt');
}

// As after a SQLite import, the source books contain a funded receipt but no PG journal.
async function unpostedReceipt(db, { wind: orderId, actorId, driverId }, amount = 127) {
  const businessRef = `shop-refund-${orderId}-${randomUUID()}`;
  const reason = 'Imported missing item';
  const detail = { orderId, actorId, driverId, reason, businessRef, amount, source: 'office', payer: 'wind' };
  await db.atomic({ purpose: 'test' }, async () => {
    await db.run(`INSERT INTO shop_ledger (order_id, merchant_id, driver_id, book, kind, amount_agorot, note, actor_id, business_ref, created_at)
      SELECT order_id, merchant_id, ?, 'wind', 'refund', -127, ?, ?, ?, ? FROM shop_orders WHERE order_id = ?`,
    driverId, reason, actorId, businessRef, Date.now(), orderId);
    await db.run("INSERT INTO security_events (order_id, actor_id, action, detail, created_at) VALUES (?, ?, 'SHOP_REFUND', ?, ?)",
      orderId, actorId, JSON.stringify(detail), Date.now());
  });
}

async function checkImport(db, cases) {
  const ledger = new Ledger(db, (status, message) => { throw new Error(`${status} ${message}`); });
  const actor = { id: cases.actorId, role: 'admin', status: 'active' };
  // A pre-ledger installation has no accounts to ensure. Only this
  // transaction hides the fixture schema from the availability probe.
  await db.atomic({ purpose: 'test' }, async () => {
    await db.run('SET LOCAL search_path = pg_catalog');
    await ledger.postShopRefund({ payer: 'wind', source: 'office', amount: 1000 });
  });
  await checkPostings(db, cases);
  // The HTTP fixture also inserts synthetic cash entries without a journal.
  await ledger.importLegacy(actor);
  await checkPostings(db, cases);
  const before = await ledger.driverBalance(cases.driverId);
  await unpostedReceipt(db, cases);
  // Mimic a handled HTTP refusal inside an active transaction. Keep the
  // valid unposted receipt and discard the deliberately damaged fixture.
  await assert.rejects(db.atomic({ purpose: 'test' }, async () => {
    await unpostedReceipt(db, cases, 128);
    await assert.rejects(ledger.importLegacy(actor), /idempotency_conflict/);
    await checkPostings(db, cases);
    throw new Error('discard damaged fixture');
  }), /discard damaged fixture/);
  assert.equal((await ledger.importLegacy(actor)).journals, 1);
  assert.equal((await ledger.importLegacy(actor)).journals, 0);
  await checkImportSettlementMismatches(db, cases, ledger, actor);
  await checkPostings(db, cases, true);
  assert.equal(await ledger.driverBalance(cases.driverId), before, 'office imports leave captain debt unchanged');
}

const { database, schema } = await freshPostgres('shop');
try {
  selectRuntime(schema);
  const { refundCases } = await import('./shop-flow.test.mjs');
  await checkImport(database, refundCases);
} finally {
  const failure = await closeAndDropSchema(schema, [database]);
  if (failure) throw failure;
}
