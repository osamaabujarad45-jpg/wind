// A fare nobody paid: Wind drops its commission, every figure says so, and finance staff can bring it back once.
// Shared by tests/cash.test.mjs (SQLite) and tests/pg-cash.mjs (PostgreSQL, with the live ledger).
import assert from 'node:assert/strict';
import { aggregateOwnerMoney, readOwnerMoneyRows, readOwnerMoneyTotals } from '../../server/domain/owner-money.ts';

const cents = (after, before) => Math.round((after - before) * 100);

/** Returns the id of an order left unpaid. `finish(door)` delivers one parcel of `fareCents` that owes `commissionCents`. */
export async function checkUnpaidFare({ call, admin, captain, customer, persistence, finish, paid, short, fareCents, commissionCents }) {
  const owed = async () => (await call('/driver/cash', { token: captain.token })).owedCents;
  const read = async () => ({ owed: await owed(), earned: (await call('/driver/earnings', { token: captain.token })).all, totals: await readOwnerMoneyTotals(persistence) });
  const start = await read();
  /** What one order changed since `start`, on every screen and in both ways Wind adds up its own money. */
  async function changed(id, fare, commission, what) {
    const now = await read(), rows = await readOwnerMoneyRows(persistence), all = aggregateOwnerMoney(rows), row = rows.find(r => r.orderId === id);
    assert.equal(now.owed - start.owed, commission, `${what}: what the captain owes`);
    assert.deepEqual([cents(now.earned.gross, start.earned.gross), cents(now.earned.commission, start.earned.commission), cents(now.earned.net, start.earned.net)],
      [fare, commission, fare - commission], `${what}: what the captain earned`);
    assert.deepEqual([now.totals.valueMovedMinor - start.totals.valueMovedMinor, now.totals.incomeMinor - start.totals.incomeMinor], [fare, commission], `${what}: Wind's totals`);
    assert.deepEqual([row.valueMovedMinor, row.incomeMinor], [fare, commission], `${what}: the order's own row`);
    assert.deepEqual([all.valueMovedMinor, all.incomeMinor], [now.totals.valueMovedMinor, now.totals.incomeMinor], `${what}: rows and totals agree`);
    if (persistence.backend !== 'postgres') return;
    const journals = await persistence.all("SELECT l.debit_minor, l.credit_minor FROM ledger_entries l JOIN ledger_journals j ON j.id = l.journal_id WHERE j.business_ref = ?", `order:${id}:commission`);
    assert.equal(journals.reduce((sum, line) => sum + Number(line.debit_minor), 0), commission, `${what}: the ledger`);
  }
  const unpaid = await finish({ collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' }), id = unpaid.o.id;
  assert.equal(unpaid.done.commission, 0, 'Wind takes nothing of a fare nobody paid');
  assert.deepEqual(unpaid.done.fareUnpaid, { commissionCents }, 'the captain sees why');
  assert.equal('fareUnpaid' in await call(`/orders/${id}`, { token: customer.token }), false, 'the customer does not receive the record');
  await changed(id, 0, 0, 'unpaid');
  for (const kept of [paid, short]) assert.equal('fareUnpaid' in await call(`/orders/${kept}`, { token: admin.token }), false, 'a paid fare and a part payment keep the commission');

  // The customer pays later, or the record was wrong: finance staff bring the commission back, once, with a reason.
  const paidLater = (order, extra = {}) => call(`/admin/orders/${order}/fare-paid`, { token: admin.token, body: { reason: 'Customer paid at the office' }, ...extra });
  await paidLater(id, { token: undefined, expect: 401 });
  for (const actor of [captain, customer]) await paidLater(id, { token: actor.token, expect: 403 });
  await paidLater(id, { body: { reason: 'no' }, expect: 400 });
  for (const kept of [paid, short]) await paidLater(kept, { expect: 409 });
  await changed(id, 0, 0, 'refused presses');
  const presses = await Promise.all([1, 2, 3].map(() => paidLater(id).catch(error => {
    assert.equal(error.actual, 409, 'only an already restored fare may lose the race');
    return null;
  })));
  assert.equal(presses.filter(Boolean).length, 1, 'three presses bring it back once');
  assert.deepEqual([Math.round(presses.find(Boolean).commission * 100), 'fareUnpaid' in presses.find(Boolean)], [commissionCents, false]);
  await paidLater(id, { expect: 409 });
  await changed(id, fareCents, commissionCents, 'paid later');
  const trail = await persistence.all("SELECT actor_id, action, detail FROM security_events WHERE order_id = ? AND action LIKE 'FARE_%' ORDER BY id", id);
  assert.deepEqual(trail.map(e => [Number(e.actor_id), e.action, typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail]),
    [[captain.user.id, 'FARE_UNPAID', { commissionCents }], [admin.user.id, 'FARE_PAID_LATER', { commissionCents, reason: 'Customer paid at the office' }]]);
  return (await finish({ collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' })).o.id;
}
