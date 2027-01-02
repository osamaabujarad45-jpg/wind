import type { Row } from '../db/persistence.ts';
import type { FundedRefund } from './shop-refund-custody.ts';

// Cash balances and shift totals include every captain row. Only genuine
// trip pay may bypass refund verification or count as settled earnings.
export const captainBookSql = "book = 'captain'";
const tripPaySql = `kind = 'trip_pay'
  AND business_ref NOT LIKE '%-relief' AND COALESCE(reference, '') NOT LIKE 'shop-refund-%'`;
export const captainTripPaySql = `${captainBookSql} AND ${tripPaySql}`;
export const captainReliefSql = `${captainBookSql} AND NOT (${tripPaySql})`;

export function cashSnapshotOf(value: unknown) {
  try {
    const row = typeof value === 'string' ? JSON.parse(value) : value;
    const { owedCents, settledCents, cashSeq } = row;
    if (![owedCents, settledCents, cashSeq].every(Number.isSafeInteger)) return null;
    if (owedCents <= 0 || cashSeq < 0) return null;
    return { owedCents: Number(owedCents), settledCents: Number(settledCents), cashSeq: Number(cashSeq) };
  } catch { return null; }
}

function refundReferenceSql(backend: 'sqlite' | 'postgres') {
  return backend === 'postgres'
    ? "CASE WHEN e.detail IS JSON OBJECT THEN e.detail::jsonb ->> 'businessRef' END"
    : "CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.businessRef') END";
}

// Both checks read a single snapshot. Imported receipts predating the explicit
// funding record have no businessRef in the audit and stay receipt-only.
export function refundBooksSql(backend: 'sqlite' | 'postgres', scope: 'all' | 'captain' = 'all', hasSettlementMethod = true) {
  // Scope by relief reference, never by audit order or date: a second audit
  // with the same reference anywhere in the books invalidates the credit.
  const live = scope === 'captain';
  const refs = 'IN (SELECT reference FROM relief)';
  const method = hasSettlementMethod ? 'd.settlement_method' : 'NULL AS settlement_method';
  // A driver on the payer debit distinguishes funded refunds from old
  // receipts. Keep unmatched rows visible even if the audit was removed.
  return `WITH relief AS (
      SELECT * FROM shop_ledger WHERE ${captainReliefSql} ${live ? 'AND driver_id = ?' : "OR kind = 'refund_relief'"}
    ), evidence AS (
      SELECT e.*, ${refundReferenceSql(backend)} AS ref FROM security_events e WHERE e.action = 'SHOP_REFUND'
    ), funded AS (
      SELECT *, COUNT(*) OVER (PARTITION BY ref) AS copies FROM evidence WHERE ref IS NOT NULL
        ${live ? 'AND ref ' + refs : ''}
    ), debits AS (
      SELECT * FROM shop_ledger WHERE kind = 'refund' AND driver_id IS NOT NULL
        ${live ? 'AND business_ref ' + refs : ''}
    )
    SELECT e.id AS refund_id, e.detail, e.copies, r.id AS relief_id, COALESCE(e.order_id, d.order_id, r.order_id) AS order_id,
      e.actor_id, o.driver_id, s.merchant_id, f.result AS payer,
      (SELECT MIN(a.id) FROM security_events a WHERE a.order_id = e.order_id
        AND a.action = 'SHOP_GOODS_CASH_CLEARED' AND a.id < e.id) AS cleared,
      h.id AS held_at, h.detail AS held,
      d.book, d.kind, d.order_id AS debit_order, d.driver_id AS debit_driver, d.actor_id AS debit_actor,
      d.merchant_id AS debit_merchant, d.amount_agorot AS debit, d.note, ${method},
      r.book AS relief_book, r.kind AS relief_kind, r.order_id AS relief_order, r.driver_id AS relief_driver,
      r.actor_id AS relief_actor, r.amount_agorot AS relief, r.reference
    FROM funded e FULL JOIN debits d ON d.business_ref = e.ref
    FULL JOIN relief r ON r.business_ref = COALESCE(e.ref, d.business_ref) || '-relief'
    LEFT JOIN orders o ON o.id = e.order_id
    LEFT JOIN shop_orders s ON s.order_id = e.order_id
    LEFT JOIN shop_faults f ON f.order_id = e.order_id
    LEFT JOIN security_events h ON h.id = (SELECT MIN(a.id) FROM security_events a WHERE a.order_id = e.order_id
      AND a.action = 'SHOP_GOODS_CASH_OWED' AND a.id < e.id)
    ${live ? 'WHERE r.id IS NOT NULL' : ''}
    ORDER BY e.id`;
}

// Compare the named columns without coercing missing IDs or amounts to zero.
function matches(row: Row, expected: Row) {
  return Object.entries(expected).every(([column, value]) => row[column] === value);
}

function matchesDebit(row: Row, refund: FundedRefund) {
  return matches(row, {
    kind: 'refund', book: refund.payer, debit: -refund.amount, debit_order: refund.orderId,
    debit_driver: refund.driverId, debit_actor: refund.actorId, debit_merchant: row.merchant_id, note: refund.reason,
  });
}

function matchesRelief(row: Row, refund: FundedRefund) {
  return matches(row, {
    relief_book: 'captain', relief_kind: 'refund_relief', relief_order: refund.orderId, relief_driver: refund.driverId,
    relief_actor: refund.actorId, relief: refund.amount, reference: refund.businessRef,
  });
}

function matchesSource(row: Row, refund: FundedRefund) {
  if (row.cleared != null) return refund.source === 'office' && row.relief == null;
  return cashSnapshotOf(row.held) !== null && refund.source === 'captain' && matchesRelief(row, refund);
}

function matchesOrder(row: Row, refund: FundedRefund) {
  return matches(row, { payer: refund.payer, actor_id: refund.actorId, order_id: refund.orderId, driver_id: refund.driverId })
    && Number.isSafeInteger(row.merchant_id) && Number.isSafeInteger(refund.driverId)
    && refund.businessRef.startsWith(`shop-refund-${row.order_id}-`);
}

function validFunding(refund: FundedRefund) {
  return ['merchant', 'wind'].includes(refund.payer) && Number.isSafeInteger(refund.amount)
    && refund.amount > 0 && typeof refund.businessRef === 'string';
}

function matchesSettlementMethod(row: Row, refund: FundedRefund) {
  const debit = row.settlement_method ?? null;
  const audit = refund.settlementMethod ?? null;
  if (debit === null && audit === null) return true;
  return debit === 'cash' && audit === 'cash';
}

export function verifiedRefund(row: Row): FundedRefund | null {
  if (row.copies !== 1) return null;
  const refund: FundedRefund = JSON.parse(row.detail);
  if (!validFunding(refund) || !matchesOrder(row, refund)) return null;
  if (!matchesDebit(row, refund) || !matchesSource(row, refund)) return null;
  if (!matchesSettlementMethod(row, refund)) return null;
  return refund;
}
