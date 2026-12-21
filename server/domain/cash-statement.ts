// Driver cash statement: every displayed count, amount, status and pending revision must share one read.
import type { Persistence, Row } from '../db/persistence.ts';
import { cashOwed, sumMinor } from './money.ts';

/** columns is built from the same SQL aggregates used by the cashier's balances and the cash-cap check. */
export async function readDriverCashStatement<T>(
  db: Pick<Persistence, 'all'>, driverId: number, columns: string, versioned: boolean, entryView: (row: Row) => T,
) {
  // Materialize the driver's totals once. Joining the retained entries avoids a second snapshot AND a
  // per-entry recalculation of the correlated totals. Both supported DBs use statement snapshots.
  const rows = await db.all(`WITH cash_statement AS MATERIALIZED (
      SELECT u.id AS driver_id, ${columns} FROM users u
      WHERE u.id = ? AND u.role = 'driver' AND u.phone NOT LIKE 'deleted-%'
    ) SELECT s.*, e.id AS entry_id, e.kind, e.amount_cents, e.note, e.status, e.source, e.order_id, e.created_at, e.decided_at
      ${versioned ? ', e.version' : ''}
    FROM cash_statement s LEFT JOIN cash_entries e ON e.driver_id = s.driver_id
      AND (e.status = 'pending' OR e.id >= COALESCE(
        (SELECT id FROM cash_entries WHERE driver_id = ? ORDER BY id DESC LIMIT 1 OFFSET 49), 0))
    ORDER BY e.id DESC`, driverId, driverId);
  const head = rows[0];
  if (!head) return null;
  const commissionCents = head.commission as number, discountsCents = head.discounts as number;
  const remittedCents = head.remitted as number, adjustmentsCents = head.adjustments as number;
  const shopCents = Number(head.shop_due);
  // Preserve the driver's existing safe-integer guards for both reported totals.
  const beforeShop = cashOwed(commissionCents, discountsCents, adjustmentsCents, remittedCents);
  const owedCents = sumMinor(beforeShop, shopCents);
  const receipts = rows.filter(row => row.entry_id != null);
  return {
    totals: { owedCents, pendingCents: head.pending as number, commissionCents, discountsCents, remittedCents, adjustmentsCents, ...(shopCents ? { shopCents } : {}) },
    exposureCents: sumMinor(beforeShop, shopCents, Number(head.active), Number(head.shop_hold)),
    entries: receipts.map(row => entryView({ ...row, id: row.entry_id })),
    pendingVersions: versioned ? receipts.filter(row => row.status === 'pending').reverse().slice(0, 100)
      .map(row => ({ id: row.entry_id, version: row.version, amountCents: row.amount_cents })) : [],
  };
}
