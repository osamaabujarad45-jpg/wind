import { randomUUID } from 'node:crypto';
import type { Persistence } from '../db/persistence.ts';
import { sumMinor } from './money.ts';
import { unpaidFareSql } from './unpaid-fare.ts';

export const OWNER_FINISHED_STATUSES = ['completed', 'returned'] as const;
const RETURN_NO_FARE = 'RETURN_NO_FARE';
// Wind-book ledger kinds that raise or lower what Wind keeps. `door_over` is owed back to the customer, so it is not income.
const WIND_INCOME_KINDS = ['commission', 'service_fee', 'door_short', 'refund', 'opex_trip', 'opex_unsellable'];
// Pay Wind owes a captain for a failed delivery or a cancelled pickup (DRV-17, DRV-18), stored as negative amounts.
const CAPTAIN_PAY_SQL = "source IN ('trip_pay', 'pickup_pay')";

export type OwnerMoneyContribution = {
  orderId: number;
  service: string;
  settledAt: number;
  completed: boolean;
  finished: boolean;
  valueMovedMinor: number;
  incomeMinor: number;
  promoBurnMinor: number;
};

type OrderRow = { id?: unknown; service?: unknown; status?: unknown; price?: unknown; commission?: unknown; discount?: unknown; settled_at?: unknown; fare_unpaid?: unknown };
type LedgerRow = { order_id?: unknown; book?: unknown; kind?: unknown; amount_agorot?: unknown };

function minor(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw new RangeError('Invalid monetary amount');
  return Math.round(n * 100);
}

/** Nobody paid an unpaid fare: only what Wind's promo covered moved. */
const fareMovedMinor = (order: OrderRow) => minor(order.fare_unpaid ? order.discount : order.price);

/** `captainPayMinor` is the signed captain pay on this order: zero or negative. A stopped order moves no value but keeps its costs. */
export function ownerMoneyForOrder(order: OrderRow, ledger: readonly LedgerRow[] = [], noFareReturn = false, captainPayMinor = 0): OwnerMoneyContribution {
  const settledAt = Number(order.settled_at ?? 0);
  const completed = order.status === 'completed';
  const finished = completed || order.status === 'returned';
  const paid = completed || finished && !noFareReturn;
  const service = String(order.service ?? 'parcel');
  let valueMovedMinor = paid ? fareMovedMinor(order) : 0;
  let incomeMinor = sumMinor(paid ? minor(order.commission) : 0, captainPayMinor);
  if (service === 'shop') {
    let goods = 0, serviceFee = 0, refunds = 0, windIncome = 0;
    for (const row of ledger) {
      const amount = Number(row.amount_agorot ?? 0);
      if (!Number.isSafeInteger(amount)) throw new RangeError('Ledger amount exceeds safe integer range');
      if (row.kind === 'goods' && row.book === 'merchant') goods = sumMinor(goods, amount);
      else if (row.kind === 'service_fee' && row.book === 'wind') serviceFee = sumMinor(serviceFee, amount);
      else if (row.kind === 'refund' && (row.book === 'merchant' || row.book === 'wind')) refunds = sumMinor(refunds, amount);
      // Wind-book loss rows are signed negative agorot. Keeping their sign in the
      // contribution makes a door short or Wind-paid refund reduce net income.
      // Append-only reversals reuse the original kind with the opposite sign.
      if (row.book === 'wind' && WIND_INCOME_KINDS.includes(String(row.kind))) windIncome = sumMinor(windIncome, amount);
    }
    if (paid) valueMovedMinor = sumMinor(valueMovedMinor, goods, serviceFee, refunds);
    incomeMinor = sumMinor(incomeMinor, windIncome);
  }
  return {
    orderId: Number(order.id), service, settledAt, completed, finished,
    valueMovedMinor, incomeMinor,
    promoBurnMinor: paid ? minor(order.discount) : 0,
  };
}

async function shopLedgerExists(db: Persistence): Promise<boolean> {
  const row = db.backend === 'sqlite'
    ? await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_ledger'")
    : await db.one("SELECT to_regclass('shop_ledger') AS table_name");
  return !!row && !!(row.name ?? row.table_name);
}

async function captainPayExists(db: Persistence): Promise<boolean> {
  return !!(db.backend === 'sqlite'
    ? await db.one("SELECT 1 FROM pragma_table_info('cash_entries') WHERE name = 'source'")
    : await db.one("SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'cash_entries' AND column_name = 'source'"));
}

const ID_CHUNK_SIZE = 500;

async function queryByIds<T>(ids: readonly number[], runChunk: (chunk: number[], marks: string) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ID_CHUNK_SIZE);
    out.push(...await runChunk(chunk, chunk.map(() => '?').join(',')));
  }
  return out;
}

export async function readSnapshot<T>(db: Persistence, work: () => Promise<T>): Promise<T> {
  if (db.inTransaction) return work();
  return db.transaction(async () => {
    if (db.backend === 'postgres') await db.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return work();
  }, { commandId: randomUUID() });
}

const PAID_ORDER_SQL = `(o.status = 'completed' OR (o.status = 'returned' AND NOT EXISTS(SELECT 1 FROM security_events se WHERE se.order_id = o.id AND se.action = '${RETURN_NO_FARE}')))`;

function orderMinorSql(db: Persistence, column: 'price' | 'commission' | 'discount'): string {
  return db.backend === 'postgres' ? `COALESCE(o.${column}_minor, 0)` : `CAST(ROUND(COALESCE(o.${column}, 0) * 100) AS INTEGER)`;
}

/** O(1)-memory SQL aggregation matching aggregateOwnerMoney(readOwnerMoneyRows(db)) for polling dashboards. */
export async function readOwnerMoneyTotals(db: Persistence): Promise<{
  completedOrders: number;
  finishedOrders: number;
  valueMovedMinor: number;
  incomeMinor: number;
  promoBurnMinor: number;
}> {
  const base = await db.one(
    `SELECT
       COUNT(*) AS finished_orders,
       COALESCE(SUM(CASE WHEN o.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_orders,
       COALESCE(SUM(CASE WHEN ${unpaidFareSql('o')} THEN ${orderMinorSql(db, 'discount')} WHEN ${PAID_ORDER_SQL} THEN ${orderMinorSql(db, 'price')} ELSE 0 END), 0) AS price_minor,
       COALESCE(SUM(CASE WHEN ${PAID_ORDER_SQL} THEN ${orderMinorSql(db, 'commission')} ELSE 0 END), 0) AS commission_minor,
       COALESCE(SUM(CASE WHEN ${PAID_ORDER_SQL} THEN ${orderMinorSql(db, 'discount')} ELSE 0 END), 0) AS discount_minor
     FROM orders o
     WHERE o.status IN ('completed', 'returned')`,
  );
  let valueDeltaMinor = 0;
  let incomeDeltaMinor = 0;
  if (await shopLedgerExists(db)) {
    const shop = await db.one(
      `SELECT
         COALESCE(SUM(CASE
           WHEN ${PAID_ORDER_SQL} AND ((l.book = 'merchant' AND l.kind = 'goods')
             OR (l.book = 'wind' AND l.kind = 'service_fee')
             OR (l.book IN ('merchant', 'wind') AND l.kind = 'refund'))
           THEN l.amount_agorot ELSE 0 END), 0) AS value_delta_minor,
         COALESCE(SUM(CASE
           WHEN l.book = 'wind' AND l.kind IN (${WIND_INCOME_KINDS.map(kind => `'${kind}'`).join(', ')})
           THEN l.amount_agorot ELSE 0 END), 0) AS income_delta_minor
       FROM shop_ledger l
       JOIN orders o ON o.id = l.order_id
       WHERE o.service = 'shop' AND o.status IN ('completed', 'returned', 'cancelled')`,
    );
    valueDeltaMinor = Number(shop?.value_delta_minor ?? 0);
    incomeDeltaMinor = Number(shop?.income_delta_minor ?? 0);
  }
  if (await captainPayExists(db)) {
    const pay = await db.one(`SELECT COALESCE(SUM(e.amount_cents), 0) AS n FROM cash_entries e JOIN orders o ON o.id = e.order_id
      WHERE e.${CAPTAIN_PAY_SQL} AND o.status IN ('completed', 'returned', 'cancelled')`);
    incomeDeltaMinor = sumMinor(incomeDeltaMinor, Number(pay?.n ?? 0));
  }
  return {
    completedOrders: Number(base?.completed_orders ?? 0),
    finishedOrders: Number(base?.finished_orders ?? 0),
    valueMovedMinor: sumMinor(Number(base?.price_minor ?? 0), valueDeltaMinor),
    incomeMinor: sumMinor(Number(base?.commission_minor ?? 0), incomeDeltaMinor),
    promoBurnMinor: Number(base?.discount_minor ?? 0),
  };
}

export async function readOwnerMoneyRows(db: Persistence, window?: { fromMs: number; toMs: number }): Promise<OwnerMoneyContribution[]> {
  const bounds = window ? ' AND COALESCE(completed_at, updated_at) >= ? AND COALESCE(completed_at, updated_at) < ?' : '';
  const params = window ? [window.fromMs, window.toMs] : [];
  const hasLedger = await shopLedgerExists(db), hasPay = await captainPayExists(db);
  // A cancelled order counts only for what it cost: pickup pay, a trip to the shop, or goods the shop could not resell.
  const costs = [hasPay && `EXISTS (SELECT 1 FROM cash_entries e WHERE e.order_id = orders.id AND e.${CAPTAIN_PAY_SQL})`,
    hasLedger && "EXISTS (SELECT 1 FROM shop_ledger l WHERE l.order_id = orders.id AND l.book = 'wind')"].filter(Boolean).join(' OR ');
  const orders = await db.all(
    `SELECT id, service, status, price, commission, discount, COALESCE(completed_at, updated_at) AS settled_at,
       CASE WHEN ${unpaidFareSql('orders')} THEN 1 ELSE 0 END AS fare_unpaid
     FROM orders WHERE (status IN ('completed', 'returned')${costs && ` OR (status = 'cancelled' AND (${costs}))`})${bounds} ORDER BY settled_at ASC, id ASC`, ...params);
  if (!orders.length) return [];
  const ids = orders.map(row => Number(row.id));
  const noFareRows = await queryByIds(ids, (chunk, marks) =>
    db.all(`SELECT order_id FROM security_events WHERE action = '${RETURN_NO_FARE}' AND order_id IN (${marks})`, ...chunk));
  const noFare = new Set(noFareRows.map(row => Number(row.order_id)));
  const shopIds = orders.filter(row => row.service === 'shop').map(row => Number(row.id));
  const ledgerRows: LedgerRow[] = shopIds.length && hasLedger
    ? await queryByIds(shopIds, (chunk, marks) =>
      db.all(`SELECT order_id, book, kind, amount_agorot FROM shop_ledger WHERE order_id IN (${marks})`, ...chunk))
    : [];
  const byOrder = new Map<number, LedgerRow[]>();
  for (const row of ledgerRows) {
    const id = Number(row.order_id);
    const list = byOrder.get(id) ?? [];
    list.push(row);
    byOrder.set(id, list);
  }
  const payRows = hasPay ? await queryByIds(ids, (chunk, marks) =>
    db.all(`SELECT order_id, SUM(amount_cents) AS n FROM cash_entries WHERE ${CAPTAIN_PAY_SQL} AND order_id IN (${marks}) GROUP BY order_id`, ...chunk)) : [];
  const captainPay = new Map(payRows.map(row => [Number(row.order_id), Number(row.n)]));
  return orders.map(order => ownerMoneyForOrder(order, byOrder.get(Number(order.id)) ?? [], noFare.has(Number(order.id)), captainPay.get(Number(order.id)) ?? 0));
}

export function aggregateOwnerMoney(rows: readonly OwnerMoneyContribution[]) {
  const byService = new Map<string, { completedOrders: number; finishedOrders: number; valueMovedMinor: number; incomeMinor: number; promoBurnMinor: number }>();
  let completedOrders = 0, valueMovedMinor = 0, incomeMinor = 0, promoBurnMinor = 0;
  for (const row of rows) {
    if (row.completed) completedOrders++;
    valueMovedMinor = sumMinor(valueMovedMinor, row.valueMovedMinor);
    incomeMinor = sumMinor(incomeMinor, row.incomeMinor);
    promoBurnMinor = sumMinor(promoBurnMinor, row.promoBurnMinor);
    const bucket = byService.get(row.service) ?? { completedOrders: 0, finishedOrders: 0, valueMovedMinor: 0, incomeMinor: 0, promoBurnMinor: 0 };
    if (row.completed) bucket.completedOrders++;
    if (row.finished) bucket.finishedOrders++;
    bucket.valueMovedMinor = sumMinor(bucket.valueMovedMinor, row.valueMovedMinor);
    bucket.incomeMinor = sumMinor(bucket.incomeMinor, row.incomeMinor);
    bucket.promoBurnMinor = sumMinor(bucket.promoBurnMinor, row.promoBurnMinor);
    byService.set(row.service, bucket);
  }
  return { completedOrders, finishedOrders: rows.filter(row => row.finished).length, valueMovedMinor, incomeMinor, promoBurnMinor, byService };
}

export function ownerLine(service: string): 'ride' | 'send' | 'shop' {
  if (service === 'ride') return 'ride';
  if (service === 'shop') return 'shop';
  return 'send';
}

export function aggregateOwnerLines(rows: readonly OwnerMoneyContribution[]) {
  const lines = new Map<'ride' | 'send' | 'shop', { line: 'ride' | 'send' | 'shop'; finishedOrders: number; valueMovedMinor: number; incomeMinor: number; promoBurnMinor: number }>();
  for (const row of rows) {
    const line = ownerLine(row.service);
    const bucket = lines.get(line) ?? { line, finishedOrders: 0, valueMovedMinor: 0, incomeMinor: 0, promoBurnMinor: 0 };
    if (row.finished) bucket.finishedOrders++;
    bucket.valueMovedMinor = sumMinor(bucket.valueMovedMinor, row.valueMovedMinor);
    bucket.incomeMinor = sumMinor(bucket.incomeMinor, row.incomeMinor);
    bucket.promoBurnMinor = sumMinor(bucket.promoBurnMinor, row.promoBurnMinor);
    lines.set(line, bucket);
  }
  return [...lines.values()].sort((a, b) => ['ride', 'send', 'shop'].indexOf(a.line) - ['ride', 'send', 'shop'].indexOf(b.line));
}
