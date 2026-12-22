#!/usr/bin/env node
// P0-E (E31-E32): Read-only zero-agorot shift reconciliation CLI for Wind SQLite: ride, parcel and shop.
// Usage:
//   node scripts/shift-reconcile.mjs --db /data/wind.db --from <epochMs> --to <epochMs> [--drawer-delta-cents <int>] [--json]
// closing_owed_cents is what /api/admin/cash shows at the same moment (tests/cash and tests/shop-* compare them).
// Exits 0 iff ledger_unexplained_agorot == 0, float_comm_anomalies == 0, missing_door_cash_rows == 0, undated_finished_orders == 0,
// stranded_sender_cash_cents == 0 (a return that RETURN_CASH settled is not stranded), and (when --drawer-delta-cents is provided) physical drawer matches expected delta.
import { DatabaseSync } from 'node:sqlite';

function parseArgs(argv) {
  const out = { db: process.env.DB_PATH || 'wind.db', from: 0, to: Date.now(), drawerDeltaCents: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') { out.json = true; continue; }
    const next = argv[i + 1];
    if (arg === '--db' && next) { out.db = next; i++; continue; }
    if (arg === '--from' && next) { out.from = Number(next); i++; continue; }
    if (arg === '--to' && next) { out.to = Number(next); i++; continue; }
    if (arg === '--drawer-delta-cents' && next !== undefined) { out.drawerDeltaCents = Number(next); i++; continue; }
    throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  if (!Number.isSafeInteger(out.from) || !Number.isSafeInteger(out.to) || out.to <= out.from)
    throw new Error('--from and --to must be valid epoch ms with --to > --from');
  if (out.drawerDeltaCents !== null && !Number.isSafeInteger(out.drawerDeltaCents))
    throw new Error('--drawer-delta-cents must be an integer (agorot)');
  return out;
}

// The same amounts as shopDue in server/main.ts: goods cash a captain took at the door, less what the captain's book paid out.
const SHOP_CTE = `
shop_moves AS (
  SELECT o.driver_id, o.completed_at AS at, MAX(COALESCE(o.collected_cents, 0) - s.delivery_fee_agorot, 0) AS cents
  FROM shop_orders s JOIN orders o ON o.id = s.order_id WHERE o.driver_id IS NOT NULL AND o.status = 'completed'
  UNION ALL
  SELECT driver_id, created_at, -amount_agorot FROM shop_ledger WHERE book = 'captain' AND driver_id IS NOT NULL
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
drv AS (
  SELECT id AS driver_id, name, status FROM users
  WHERE role = 'driver' AND phone NOT LIKE 'deleted-%'
),
ord AS (
  SELECT
    o.driver_id,
    COALESCE(SUM(CASE WHEN o.completed_at < :T0 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS open_comm,
    COALESCE(SUM(CASE WHEN o.completed_at < :T0 AND (o.status='completed' OR (o.status='returned' AND nf.order_id IS NULL))
      THEN CAST(ROUND(COALESCE(o.discount,0)*100) AS INTEGER) ELSE 0 END), 0) AS open_disc,
    COALESCE(SUM(CASE WHEN o.completed_at >= :T0 AND o.completed_at < :T1 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS shift_comm,
    COALESCE(SUM(CASE WHEN o.completed_at >= :T0 AND o.completed_at < :T1 AND (o.status='completed' OR (o.status='returned' AND nf.order_id IS NULL))
      THEN CAST(ROUND(COALESCE(o.discount,0)*100) AS INTEGER) ELSE 0 END), 0) AS shift_disc,
    COALESCE(SUM(CASE WHEN o.completed_at < :T1 THEN CAST(ROUND(COALESCE(o.commission,0)*100) AS INTEGER) ELSE 0 END), 0) AS close_comm,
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
  WHERE o.driver_id IS NOT NULL AND o.status IN ('completed','returned')
  GROUP BY o.driver_id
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
  FROM cash_entries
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

export function reconcileShift(dbPath, fromMs, toMs, drawerDeltaCents = null) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const shopTables = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('shop_orders', 'shop_ledger')").get().n;
    if (shopTables === 1) throw new Error('Only one of shop_orders and shop_ledger exists');
    const hasShop = shopTables === 2;
    const rows = db.prepare(shiftReconcileSql(hasShop)).all({ T0: fromMs, T1: toMs });
    const totals = rows.reduce((acc, r) => ({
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
    }), {
      openingOwedCents: 0, shiftCommCents: 0, shiftDiscCents: 0, shiftShopCents: 0, shiftCaptainPayCents: 0,
      shiftManualAdjCents: 0, shiftPayoutsCents: 0, shiftRemConfirmedCents: 0, closingOwedCents: 0,
      ledgerUnexplainedAgorot: 0, pendingRemCents: 0, disputedRemCents: 0, doorCollectedCents: 0,
      doorVarianceCents: 0, strandedSenderCashCents: 0, floatCommAnomalies: 0, missingDoorCashRows: 0, undatedFinishedOrders: 0,
    });
    const expectedDrawerDeltaCents = totals.shiftRemConfirmedCents - totals.shiftPayoutsCents;
    const drawerVarianceCents = drawerDeltaCents === null ? null : drawerDeltaCents - expectedDrawerDeltaCents;
    const ok = totals.ledgerUnexplainedAgorot === 0
      && totals.floatCommAnomalies === 0
      && totals.missingDoorCashRows === 0
      && totals.undatedFinishedOrders === 0
      && totals.strandedSenderCashCents === 0
      && (drawerVarianceCents === null || drawerVarianceCents === 0);
    return { ok, window: { fromMs, toMs }, expectedDrawerDeltaCents, drawerVarianceCents, totals, drivers: rows };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const report = reconcileShift(args.db, args.from, args.to, args.drawerDeltaCents);
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Wind shift reconciliation: ${report.ok ? 'OK (0 unexplained agorot)' : 'FAILED'}`);
      console.log(`Window: ${args.from}..${args.to} | Drivers: ${report.drivers.length}`);
      console.log(`Expected drawer delta: ${report.expectedDrawerDeltaCents} agorot${report.drawerVarianceCents !== null ? ` | Drawer variance: ${report.drawerVarianceCents} agorot` : ''}`);
      console.log(JSON.stringify(report.totals));
    }
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`shift-reconcile: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
