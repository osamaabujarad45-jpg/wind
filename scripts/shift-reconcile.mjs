#!/usr/bin/env node
// P0-E (E31-E32): Read-only zero-agorot shift reconciliation CLI for Wind SQLite: ride, parcel and shop.
// Usage:
//   node scripts/shift-reconcile.mjs --db /data/wind.db --from <epochMs> --to <epochMs> [--drawer-delta-cents <int>] [--json]
// closing_owed_cents is what /api/admin/cash shows at the same moment (tests/cash and tests/shop-* compare them).
// Exits 0 iff ledger_unexplained_agorot == 0, float_comm_anomalies == 0, missing_door_cash_rows == 0, undated_finished_orders == 0,
// no finished order disagrees with itself (`exceptions` names each order, the rule it breaks and both amounts),
// stranded_sender_cash_cents == 0 (a return that RETURN_CASH settled is not stranded), and (when --drawer-delta-cents is provided) physical drawer matches expected delta.
import { DatabaseSync } from 'node:sqlite';
import { commissionOn, varianceAllowed } from '../src/model.ts';
import { captainBookSql, refundBooksSql, verifiedRefund } from '../server/domain/shop-refund-books.ts';

const VALUE_FLAGS = {
  '--db': (out, value) => { out.db = value; },
  '--from': (out, value) => { out.from = Number(value); },
  '--to': (out, value) => { out.to = Number(value); },
};

function readArg(out, argv, index) {
  const arg = argv[index], next = argv[index + 1];
  if (arg === '--json') { out.json = true; return 0; }
  if (arg === '--drawer-delta-cents' && next !== undefined) { out.drawerDeltaCents = Number(next); return 1; }
  const apply = Object.hasOwn(VALUE_FLAGS, arg) ? VALUE_FLAGS[arg] : null;
  if (apply && next) { apply(out, next); return 1; }
  throw new Error(`Unknown or incomplete argument: ${arg}`);
}

const validEpoch = value => Number.isSafeInteger(value);

function validateArgs(out) {
  if (!validEpoch(out.from) || !validEpoch(out.to))
    throw new Error('--from and --to must be valid epoch ms with --to > --from');
  if (out.to <= out.from)
    throw new Error('--from and --to must be valid epoch ms with --to > --from');
  if (out.drawerDeltaCents !== null && !Number.isSafeInteger(out.drawerDeltaCents))
    throw new Error('--drawer-delta-cents must be an integer (agorot)');
  return out;
}

function parseArgs(argv) {
  const out = { db: process.env.DB_PATH || 'wind.db', from: 0, to: Date.now(), drawerDeltaCents: null, json: false };
  for (let i = 0; i < argv.length; i++) i += readArg(out, argv, i);
  return validateArgs(out);
}

// The same amounts as shopDue in server/main.ts: goods cash a captain took at the door, less what the captain's book paid out.
const SHOP_CTE = `
shop_moves AS (
  SELECT o.driver_id, o.completed_at AS at, MAX(COALESCE(o.collected_cents, 0) - s.delivery_fee_agorot, 0) AS cents
  FROM shop_orders s JOIN orders o ON o.id = s.order_id WHERE o.driver_id IS NOT NULL AND o.status = 'completed'
  UNION ALL
  SELECT driver_id, created_at, -amount_agorot FROM shop_ledger WHERE ${captainBookSql} AND driver_id IS NOT NULL
),`;
const NO_SHOP_CTE = `
shop_moves AS (SELECT NULL AS driver_id, 0 AS at, 0 AS cents WHERE 0),`;

const shiftReconcileSql = hasShop => `
WITH${hasShop ? SHOP_CTE : NO_SHOP_CTE}
shop AS (
  SELECT driver_id,
    COALESCE(SUM(CASE WHEN at < :T0 THEN cents ELSE 0 END), 0) AS open_shop,
    COALESCE(SUM(CASE WHEN at >= :T0 AND at < :T1 THEN cents ELSE 0 END), 0) AS shift_shop,
    COALESCE(SUM(CASE WHEN at < :T1 THEN cents ELSE 0 END), 0) AS close_shop
  FROM shop_moves GROUP BY driver_id
),
nf AS (
  SELECT DISTINCT order_id FROM security_events WHERE action = 'RETURN_NO_FARE'
),
-- Reinstated commission belongs to the shift that recorded payment, even when the delivery was days earlier.
restored AS (
  SELECT order_id, MIN(created_at) AS paid_at FROM security_events WHERE action = 'FARE_PAID_LATER' GROUP BY order_id
),
drv AS (
  SELECT id AS driver_id, name, status FROM users
  WHERE role = 'driver' AND phone NOT LIKE 'deleted-%'
),
ord AS (
  SELECT
    o.driver_id,
    COALESCE(SUM(CASE WHEN COALESCE(restored.paid_at, o.completed_at) < :T0 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS open_comm,
    COALESCE(SUM(CASE WHEN o.completed_at < :T0 AND (o.status='completed' OR (o.status='returned' AND nf.order_id IS NULL))
      THEN CAST(ROUND(COALESCE(o.discount,0)*100) AS INTEGER) ELSE 0 END), 0) AS open_disc,
    COALESCE(SUM(CASE WHEN COALESCE(restored.paid_at, o.completed_at) >= :T0 AND COALESCE(restored.paid_at, o.completed_at) < :T1 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS shift_comm,
    COALESCE(SUM(CASE WHEN o.completed_at >= :T0 AND o.completed_at < :T1 AND (o.status='completed' OR (o.status='returned' AND nf.order_id IS NULL))
      THEN CAST(ROUND(COALESCE(o.discount,0)*100) AS INTEGER) ELSE 0 END), 0) AS shift_disc,
    COALESCE(SUM(CASE WHEN COALESCE(restored.paid_at, o.completed_at) < :T1 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS close_comm,
    COALESCE(SUM(CASE WHEN o.completed_at < :T1 AND (o.status='completed' OR (o.status='returned' AND nf.order_id IS NULL))
      THEN CAST(ROUND(COALESCE(o.discount,0)*100) AS INTEGER) ELSE 0 END), 0) AS close_disc,
    COALESCE(SUM(CASE WHEN o.completed_at >= :T0 AND o.completed_at < :T1 AND o.collected_cents IS NOT NULL
      THEN o.collected_cents ELSE 0 END), 0) AS shift_door_collected,
    COALESCE(SUM(CASE WHEN o.completed_at >= :T0 AND o.completed_at < :T1 AND o.collected_cents IS NOT NULL
      THEN COALESCE(o.door_expected_cents, 0) - o.collected_cents ELSE 0 END), 0) AS shift_door_variance,
    SUM(CASE WHEN o.completed_at < :T1 AND ABS(COALESCE(o.commission,0)*100 - ROUND(COALESCE(o.commission,0)*100)) > 1e-6 THEN 1 ELSE 0 END) AS float_comm_anomalies,
    SUM(CASE WHEN o.completed_at < :T1 AND o.status='completed' AND o.door_expected_cents IS NOT NULL AND o.collected_cents IS NULL THEN 1 ELSE 0 END) AS missing_door_cash_rows,
    SUM(CASE WHEN o.completed_at IS NULL THEN 1 ELSE 0 END) AS undated_finished_orders
  FROM orders o
  LEFT JOIN nf ON nf.order_id = o.id
  LEFT JOIN restored ON restored.order_id = o.id
  WHERE o.driver_id IS NOT NULL AND o.status IN ('completed','returned')
  GROUP BY o.driver_id
),
-- The office takes back a payout with an entry that has no source of its own (cash-ops.ts). It is still drawer cash, so it is booked
-- where the payout was, as the ledger does; the reversal of a typed charge stays a manual adjustment.
payout_reversals AS (
  SELECT reversal.id
  FROM security_events event
  JOIN cash_entries reversal ON reversal.id = CASE WHEN json_valid(event.detail) THEN json_extract(event.detail, '$.reversalId') END
  JOIN cash_entries original ON original.id = CASE WHEN json_valid(event.detail) THEN json_extract(event.detail, '$.entryId') END
    AND original.driver_id = reversal.driver_id
    AND original.kind = 'adjustment'
    AND original.source = 'payout'
    AND original.amount_cents = -reversal.amount_cents -- it undoes this payout exactly
  WHERE event.action = 'CASH_REVERSED' AND reversal.kind = 'adjustment' AND reversal.source IS NULL AND reversal.order_id IS NULL
),
cash_moves AS (
  SELECT driver_id, kind, amount_cents, status, created_at, decided_at,
    CASE WHEN source IS NULL AND id IN (SELECT id FROM payout_reversals) THEN 'payout' ELSE source END AS source
  FROM cash_entries
),
cash AS (
  SELECT
    driver_id,
    COALESCE(SUM(CASE WHEN kind='adjustment' AND created_at < :T0 THEN amount_cents ELSE 0 END), 0) AS open_adj,
    COALESCE(SUM(CASE WHEN kind='remittance' AND status='confirmed' AND COALESCE(decided_at, created_at) < :T0 THEN amount_cents ELSE 0 END), 0) AS open_rem,
    COALESCE(SUM(CASE WHEN kind='adjustment' AND source IN ('trip_pay','pickup_pay') AND created_at >= :T0 AND created_at < :T1 THEN amount_cents ELSE 0 END), 0) AS shift_captain_pay,
    COALESCE(SUM(CASE WHEN kind='adjustment' AND source='payout' AND created_at >= :T0 AND created_at < :T1 THEN amount_cents ELSE 0 END), 0) AS shift_payouts,
    COALESCE(SUM(CASE WHEN kind='adjustment' AND source IS NULL AND created_at >= :T0 AND created_at < :T1 THEN amount_cents ELSE 0 END), 0) AS shift_manual_adj,
    COALESCE(SUM(CASE WHEN kind='remittance' AND status='confirmed' AND COALESCE(decided_at, created_at) >= :T0 AND COALESCE(decided_at, created_at) < :T1 THEN amount_cents ELSE 0 END), 0) AS shift_rem_confirmed,
    COALESCE(SUM(CASE WHEN kind='remittance' AND status='pending' AND created_at < :T1 THEN amount_cents ELSE 0 END), 0) AS pending_rem_at_close,
    COALESCE(SUM(CASE WHEN kind='remittance' AND status='disputed' AND COALESCE(decided_at, created_at) >= :T0 AND COALESCE(decided_at, created_at) < :T1 THEN amount_cents ELSE 0 END), 0) AS shift_rem_disputed,
    COALESCE(SUM(CASE WHEN kind='adjustment' AND created_at < :T1 THEN amount_cents ELSE 0 END), 0) AS close_adj,
    COALESCE(SUM(CASE WHEN kind='remittance' AND status='confirmed' AND COALESCE(decided_at, created_at) < :T1 THEN amount_cents ELSE 0 END), 0) AS close_rem
  FROM cash_moves
  GROUP BY driver_id
),
open_sender_cash AS (
  SELECT driver_id, COALESCE(SUM(collected_cents), 0) AS stranded_pickup_cash_cents
  FROM orders
  WHERE driver_id IS NOT NULL AND cash_payer='sender' AND collected_cents IS NOT NULL AND status <> 'completed'
    AND NOT (status = 'returned' AND EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = orders.id AND e.action = 'RETURN_CASH'))
  GROUP BY driver_id
)
SELECT
  d.driver_id,
  d.name,
  (COALESCE(o.open_comm,0) - COALESCE(o.open_disc,0) + COALESCE(c.open_adj,0) - COALESCE(c.open_rem,0) + COALESCE(p.open_shop,0)) AS opening_owed_cents,
  COALESCE(o.shift_comm,0) AS shift_comm_cents,
  COALESCE(o.shift_disc,0) AS shift_disc_cents,
  COALESCE(p.shift_shop,0) AS shift_shop_cents,
  COALESCE(c.shift_captain_pay,0) AS shift_captain_pay_cents,
  COALESCE(c.shift_manual_adj,0) AS shift_manual_adj_cents,
  COALESCE(c.shift_payouts,0) AS shift_payouts_cents,
  COALESCE(c.shift_rem_confirmed,0) AS shift_rem_confirmed_cents,
  (COALESCE(o.close_comm,0) - COALESCE(o.close_disc,0) + COALESCE(c.close_adj,0) - COALESCE(c.close_rem,0) + COALESCE(p.close_shop,0)) AS closing_owed_cents,
  ((COALESCE(o.open_comm,0) - COALESCE(o.open_disc,0) + COALESCE(c.open_adj,0) - COALESCE(c.open_rem,0) + COALESCE(p.open_shop,0))
    + COALESCE(o.shift_comm,0) - COALESCE(o.shift_disc,0)
    + COALESCE(c.shift_captain_pay,0) + COALESCE(c.shift_manual_adj,0) + COALESCE(c.shift_payouts,0) + COALESCE(p.shift_shop,0)
    - COALESCE(c.shift_rem_confirmed,0)
    - (COALESCE(o.close_comm,0) - COALESCE(o.close_disc,0) + COALESCE(c.close_adj,0) - COALESCE(c.close_rem,0) + COALESCE(p.close_shop,0))
  ) AS ledger_unexplained_agorot,
  COALESCE(c.pending_rem_at_close,0) AS pending_rem_cents,
  COALESCE(c.shift_rem_disputed,0) AS disputed_rem_cents,
  COALESCE(o.shift_door_collected,0) AS door_collected_cents,
  COALESCE(o.shift_door_variance,0) AS door_variance_cents,
  COALESCE(s.stranded_pickup_cash_cents,0) AS stranded_sender_cash_cents,
  COALESCE(o.float_comm_anomalies,0) AS float_comm_anomalies,
  COALESCE(o.missing_door_cash_rows,0) AS missing_door_cash_rows,
  COALESCE(o.undated_finished_orders,0) AS undated_finished_orders
FROM drv d
LEFT JOIN ord o ON o.driver_id = d.driver_id
LEFT JOIN cash c ON c.driver_id = d.driver_id
LEFT JOIN shop p ON p.driver_id = d.driver_id
LEFT JOIN open_sender_cash s ON s.driver_id = d.driver_id
ORDER BY d.driver_id;
`;

const cents = shekels => Math.round(Number(shekels ?? 0) * 100);

function refundTransferExceptions(db) {
  const hasSettlementMethod = db.prepare("SELECT 1 FROM pragma_table_info('shop_ledger') WHERE name = 'settlement_method'").get() != null;
  const found = [];
  for (const row of db.prepare(refundBooksSql('sqlite', 'all', hasSettlementMethod)).all()) {
    if (verifiedRefund(row)) continue;
    found.push({
      rule: 'shop_refund_transfer', orderId: row.order_id, driverId: row.driver_id,
      expectedCents: JSON.parse(row.detail)?.amount ?? 0, actualCents: row.relief ?? 0,
    });
  }
  return found;
}

function missingShopOrderExceptions(db) {
  const rows = db.prepare(`SELECT g.order_id, MAX(g.driver_id) AS driver_id, SUM(ABS(g.amount_agorot)) AS n FROM shop_ledger g
      LEFT JOIN shop_orders s ON s.order_id = g.order_id WHERE g.order_id IS NOT NULL AND s.order_id IS NULL GROUP BY g.order_id`).all();
  return rows.map(row => ({
    orderId: row.order_id, driverId: row.driver_id, rule: 'shop_order_missing', expectedCents: 0, actualCents: Number(row.n),
  }));
}

// Equal totals alone cannot detect a transfer to the wrong captain or a
// swapped reference between two equal partial refunds.
function shopExceptions(db, hasShop) {
  if (!hasShop) return [];
  return [...refundTransferExceptions(db), ...missingShopOrderExceptions(db)];
}

// The captain's totals above add up whatever each order says. These rules compare the amounts saved on one finished order with each other,
// so a wrong commission, door amount, held fare or shop entry is named instead of being carried into the balance.
function checkCommission(o, check) {
  if (o.fare_unpaid) return check('unpaid_commission', 0, o.commission == null ? null : cents(o.commission));
  if (o.commission_rate == null) return;
  // Older orders may have rounded a midpoint one agora lower.
  const before = cents(Math.round(o.price * o.commission_rate * 100) / 100);
  if (cents(o.commission) !== before) check('commission', cents(commissionOn(o.price, o.commission_rate)), cents(o.commission));
}

function expectedDoorCents(o, shop) {
  if (o.service !== 'shop') return cents(o.price - (o.discount ?? 0));
  if (!shop) return null;
  return Number(shop.goods_agorot ?? 0) + shop.delivery_fee_agorot + shop.service_fee_agorot;
}

function checkDoorCash(o, shop, check, found) {
  if (o.collected_cents == null) return;
  const due = expectedDoorCents(o, shop);
  if (due !== null) check('door_expected', due, o.door_expected_cents);
  // The same rule the app applies at the door: a difference carries a reason that fits it, and an exact amount carries none.
  if (!varianceAllowed(o.collected_cents, o.door_expected_cents, o.variance_reason))
    found.push({ orderId: o.id, driverId: o.driver_id, rule: 'door_reason', expectedCents: o.door_expected_cents, actualCents: o.collected_cents });
}

function parseJsonObject(raw) {
  try { return JSON.parse(raw) ?? {}; }
  catch { return {}; /* reported below as an amount that is not there */ }
}

function checkReturnCash(o, check) {
  if (o.return_cash == null) return;
  const detail = parseJsonObject(o.return_cash);
  check('return_cash', o.collected_cents, Number.isSafeInteger(detail.cents) ? detail.cents : null);
  check('return_cash_held', detail.from === 'office' ? o.collected_cents : 0, o.held_cents);
}

function checkCompletedShopDoor(o, shop, at, check) {
  check('shop_service_fee', shop.service_fee_agorot, at('wind:service_fee'));
  const expectedDoor = Math.max(0, (o.collected_cents ?? 0) - shop.delivery_fee_agorot) - Number(shop.goods_agorot ?? 0) - shop.service_fee_agorot;
  check('shop_door', expectedDoor, at('wind:door_short') + at('wind:door_over'));
}

function checkShopOrder({ o, shop, completed, queries, check }) {
  const books = new Map(queries.booksOf.all(o.id).map(row => [`${row.book}:${row.kind}`, Number(row.n)]));
  const at = key => books.get(key) ?? 0;
  check('shop_commission', -at('merchant:commission'), at('wind:commission'));
  check('shop_goods', completed ? Number(shop.goods_agorot ?? 0) : 0, at('merchant:goods'));
  const refunds = new Map(queries.refundsOf.all(o.id).map(row => [row.book, Number(row.n)]));
  for (const book of ['merchant', 'wind']) check('shop_refund', refunds.get(book) ?? 0, -at(`${book}:refund`));
  const credit = Number(queries.creditOf.get(o.id).n);
  check('shop_unsellable', credit, at('merchant:unsellable'));
  check('shop_unsellable', credit, -at('wind:opex_unsellable'));
  check('shop_trip_pay', at('captain:trip_pay'), -at('wind:opex_trip'));
  if (completed) checkCompletedShopDoor(o, shop, at, check);
}

function prepareShopQueries(db, hasShop) {
  if (!hasShop) return null;
  // What the office approved for each refund, and what each credited line cost, kept apart from the shop's books.
  return {
    shopOf: db.prepare('SELECT goods_agorot, delivery_fee_agorot, service_fee_agorot FROM shop_orders WHERE order_id = ?'),
    booksOf: db.prepare('SELECT book, kind, SUM(amount_agorot) AS n FROM shop_ledger WHERE order_id = ? GROUP BY book, kind'),
    refundsOf: db.prepare(`SELECT CASE json_extract(detail, '$.payer') WHEN 'merchant' THEN 'merchant' ELSE 'wind' END AS book, SUM(json_extract(detail, '$.amount')) AS n
      FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND' AND json_valid(detail) GROUP BY 1`),
    creditOf: db.prepare(`SELECT COALESCE(SUM(COALESCE(final_agorot, estimate_agorot)), 0) AS n FROM shop_lines l WHERE order_id = ?
      AND EXISTS (SELECT 1 FROM shop_ledger g WHERE g.business_ref IN ('shop-unsellable-m-' || l.order_id || '-' || l.id, 'shop-unsellable-w-' || l.order_id || '-' || l.id))`),
  };
}

function checkOrder(o, queries, found) {
  const check = (rule, expectedCents, actualCents) => {
    if (expectedCents !== actualCents) found.push({ orderId: o.id, driverId: o.driver_id, rule, expectedCents, actualCents });
  };
  const completed = o.status === 'completed';
  const shop = o.service === 'shop' && queries ? queries.shopOf.get(o.id) : undefined;
  if (completed) checkCommission(o, check);
  if (o.status === 'returned' && o.no_fare) check('return_commission', 0, cents(o.commission));
  checkDoorCash(o, shop, check, found);
  checkReturnCash(o, check);
  if (shop) checkShopOrder({ o, shop, completed, queries, check });
}

const FINISHED_ORDERS_SQL = `SELECT o.id, o.driver_id, o.service, o.status, o.price, o.discount, o.commission, o.commission_rate, o.cash_payer,
    o.collected_cents, o.door_expected_cents, o.variance_reason,
    EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'RETURN_NO_FARE') AS no_fare,
    (EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'FARE_UNPAID')
      AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'FARE_PAID_LATER')) AS fare_unpaid,
    (SELECT e.detail FROM security_events e WHERE e.order_id = o.id AND e.action = 'RETURN_CASH' ORDER BY e.id DESC LIMIT 1) AS return_cash,
    (SELECT COALESCE(SUM(c.amount_cents), 0) FROM cash_entries c WHERE c.order_id = o.id AND c.driver_id = o.driver_id
      AND c.kind = 'adjustment' AND c.source IS NULL AND c.note = 'Sender fare held order ' || o.id) AS held_cents
  FROM orders o WHERE ((o.driver_id IS NOT NULL AND o.status IN ('completed', 'returned')) OR (o.service = 'shop' AND o.status = 'cancelled'))
    AND (o.completed_at IS NULL OR o.completed_at < ?)
  ORDER BY o.id`;

function orderExceptions(db, hasShop, toMs) {
  const orders = db.prepare(FINISHED_ORDERS_SQL).all(toMs);
  const queries = prepareShopQueries(db, hasShop);
  const found = shopExceptions(db, hasShop);
  for (const o of orders) checkOrder(o, queries, found);
  return found;
}

const EMPTY_TOTALS = {
  openingOwedCents: 0, shiftCommCents: 0, shiftDiscCents: 0, shiftShopCents: 0, shiftCaptainPayCents: 0,
  shiftManualAdjCents: 0, shiftPayoutsCents: 0, shiftRemConfirmedCents: 0, closingOwedCents: 0,
  ledgerUnexplainedAgorot: 0, pendingRemCents: 0, disputedRemCents: 0, doorCollectedCents: 0,
  doorVarianceCents: 0, strandedSenderCashCents: 0, floatCommAnomalies: 0, missingDoorCashRows: 0, undatedFinishedOrders: 0,
};

function accumulateDriverRow(acc, r) {
  return {
    openingOwedCents: acc.openingOwedCents + Number(r.opening_owed_cents),
    shiftCommCents: acc.shiftCommCents + Number(r.shift_comm_cents),
    shiftDiscCents: acc.shiftDiscCents + Number(r.shift_disc_cents),
    shiftShopCents: acc.shiftShopCents + Number(r.shift_shop_cents),
    shiftCaptainPayCents: acc.shiftCaptainPayCents + Number(r.shift_captain_pay_cents),
    shiftManualAdjCents: acc.shiftManualAdjCents + Number(r.shift_manual_adj_cents),
    shiftPayoutsCents: acc.shiftPayoutsCents + Number(r.shift_payouts_cents),
    shiftRemConfirmedCents: acc.shiftRemConfirmedCents + Number(r.shift_rem_confirmed_cents),
    closingOwedCents: acc.closingOwedCents + Number(r.closing_owed_cents),
    ledgerUnexplainedAgorot: acc.ledgerUnexplainedAgorot + Math.abs(Number(r.ledger_unexplained_agorot)),
    pendingRemCents: acc.pendingRemCents + Number(r.pending_rem_cents),
    disputedRemCents: acc.disputedRemCents + Number(r.disputed_rem_cents),
    doorCollectedCents: acc.doorCollectedCents + Number(r.door_collected_cents),
    doorVarianceCents: acc.doorVarianceCents + Number(r.door_variance_cents),
    strandedSenderCashCents: acc.strandedSenderCashCents + Number(r.stranded_sender_cash_cents),
    floatCommAnomalies: acc.floatCommAnomalies + Number(r.float_comm_anomalies),
    missingDoorCashRows: acc.missingDoorCashRows + Number(r.missing_door_cash_rows),
    undatedFinishedOrders: acc.undatedFinishedOrders + Number(r.undated_finished_orders),
  };
}

function isShiftHealthy(totals, exceptions, drawerVarianceCents) {
  const counts = [
    totals.ledgerUnexplainedAgorot, totals.floatCommAnomalies, totals.missingDoorCashRows,
    totals.undatedFinishedOrders, totals.strandedSenderCashCents, exceptions.length,
  ];
  return counts.every(n => n === 0) && (drawerVarianceCents === null || drawerVarianceCents === 0);
}

export function reconcileShift(dbPath, fromMs, toMs, drawerDeltaCents = null) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.exec('BEGIN'); // one snapshot: an order finished or refunded while this runs cannot look half written. Closing the connection ends it.
    const shopTables = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('shop_orders', 'shop_ledger')").get().n;
    if (shopTables === 1) throw new Error('Only one of shop_orders and shop_ledger exists');
    const hasShop = shopTables === 2;
    const rows = db.prepare(shiftReconcileSql(hasShop)).all({ T0: fromMs, T1: toMs });
    const totals = rows.reduce(accumulateDriverRow, { ...EMPTY_TOTALS });
    const exceptions = orderExceptions(db, hasShop, toMs);
    totals.orderExceptions = exceptions.length;
    const expectedDrawerDeltaCents = totals.shiftRemConfirmedCents - totals.shiftPayoutsCents;
    const drawerVarianceCents = drawerDeltaCents === null ? null : drawerDeltaCents - expectedDrawerDeltaCents;
    const ok = isShiftHealthy(totals, exceptions, drawerVarianceCents);
    return { ok, window: { fromMs, toMs }, expectedDrawerDeltaCents, drawerVarianceCents, totals, exceptions, drivers: rows };
  } finally {
    db.close();
  }
}

function printTextReport(report, args) {
  console.log(`Wind shift reconciliation: ${report.ok ? 'OK (0 unexplained agorot)' : 'FAILED'}`);
  console.log(`Window: ${args.from}..${args.to} | Drivers: ${report.drivers.length}`);
  const drawerNote = report.drawerVarianceCents !== null ? ` | Drawer variance: ${report.drawerVarianceCents} agorot` : '';
  console.log(`Expected drawer delta: ${report.expectedDrawerDeltaCents} agorot${drawerNote}`);
  console.log(JSON.stringify(report.totals));
  for (const e of report.exceptions) console.log(`Order ${e.orderId} (captain ${e.driverId}): ${e.rule} should be ${e.expectedCents}, is ${e.actualCents}`);
}

if (import.meta.main) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const report = reconcileShift(args.db, args.from, args.to, args.drawerDeltaCents);
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else printTextReport(report, args);
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`shift-reconcile: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
