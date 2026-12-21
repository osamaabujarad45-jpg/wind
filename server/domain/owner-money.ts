import type { Persistence } from '../db/persistence.ts';
import { sumMinor } from './money.ts';

export const OWNER_FINISHED_STATUSES = ['completed', 'returned'] as const;
const RETURN_NO_FARE = 'RETURN_NO_FARE';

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

type OrderRow = { id?: unknown; service?: unknown; status?: unknown; price?: unknown; commission?: unknown; discount?: unknown; settled_at?: unknown };
type LedgerRow = { order_id?: unknown; book?: unknown; kind?: unknown; amount_agorot?: unknown };

function minor(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw new RangeError('Invalid monetary amount');
  return Math.round(n * 100);
}

export function ownerMoneyForOrder(order: OrderRow, ledger: readonly LedgerRow[] = [], noFareReturn = false): OwnerMoneyContribution {
  const settledAt = Number(order.settled_at ?? 0);
  const completed = order.status === 'completed';
  if (order.status === 'returned' && noFareReturn) {
    return { orderId: Number(order.id), service: String(order.service ?? 'parcel'), settledAt, completed: false, finished: true, valueMovedMinor: 0, incomeMinor: 0, promoBurnMinor: 0 };
  }
  const service = String(order.service ?? 'parcel');
  let valueMovedMinor = minor(order.price);
  let incomeMinor = minor(order.commission);
  if (service === 'shop') {
    let goods = 0, serviceFee = 0, refunds = 0, windIncome = 0;
    for (const row of ledger) {
      const amount = Number(row.amount_agorot ?? 0);
      if (!Number.isSafeInteger(amount)) throw new RangeError('Ledger amount exceeds safe integer range');
      if (row.kind === 'goods' && row.book === 'merchant') goods = sumMinor(goods, amount);
      else if (row.kind === 'service_fee' && row.book === 'wind') serviceFee = sumMinor(serviceFee, amount);
      else if (row.kind === 'refund' || row.kind === 'reversal') refunds = sumMinor(refunds, amount);
      // Wind-book loss rows are signed negative agorot. Keeping their sign in the
      // contribution makes a door short or Wind-paid refund reduce net income.
      if (row.book === 'wind' && (row.kind === 'commission' || row.kind === 'service_fee' || row.kind === 'door_short' || row.kind === 'refund' || row.kind === 'reversal')) windIncome = sumMinor(windIncome, amount);
    }
    valueMovedMinor = sumMinor(valueMovedMinor, goods, serviceFee, refunds);
    incomeMinor = sumMinor(incomeMinor, windIncome);
  }
  return {
    orderId: Number(order.id), service, settledAt, completed, finished: true,
    valueMovedMinor, incomeMinor,
    promoBurnMinor: minor(order.discount),
  };
}

async function shopLedgerExists(db: Persistence): Promise<boolean> {
  const row = db.backend === 'sqlite'
    ? await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_ledger'")
    : await db.one("SELECT to_regclass('shop_ledger') AS table_name");
  return !!row && !!(row.name ?? row.table_name);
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

export async function readOwnerMoneyRows(db: Persistence, window?: { fromMs: number; toMs: number }): Promise<OwnerMoneyContribution[]> {
  const bounds = window ? ' AND COALESCE(completed_at, updated_at) >= ? AND COALESCE(completed_at, updated_at) < ?' : '';
  const params = window ? [window.fromMs, window.toMs] : [];
  const orders = await db.all(
    `SELECT id, service, status, price, commission, discount, COALESCE(completed_at, updated_at) AS settled_at
     FROM orders WHERE status IN ('completed', 'returned')${bounds} ORDER BY settled_at ASC, id ASC`, ...params);
  if (!orders.length) return [];
  const ids = orders.map(row => Number(row.id));
  const noFareRows = await queryByIds(ids, (chunk, marks) =>
    db.all(`SELECT order_id FROM security_events WHERE action = '${RETURN_NO_FARE}' AND order_id IN (${marks})`, ...chunk));
  const noFare = new Set(noFareRows.map(row => Number(row.order_id)));
  const shopIds = orders.filter(row => row.service === 'shop').map(row => Number(row.id));
  const ledgerRows: LedgerRow[] = shopIds.length && await shopLedgerExists(db)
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
  return orders.map(order => ownerMoneyForOrder(order, byOrder.get(Number(order.id)) ?? [], noFare.has(Number(order.id))));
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
    bucket.finishedOrders++;
    bucket.valueMovedMinor = sumMinor(bucket.valueMovedMinor, row.valueMovedMinor);
    bucket.incomeMinor = sumMinor(bucket.incomeMinor, row.incomeMinor);
    bucket.promoBurnMinor = sumMinor(bucket.promoBurnMinor, row.promoBurnMinor);
    byService.set(row.service, bucket);
  }
  return { completedOrders, finishedOrders: rows.length, valueMovedMinor, incomeMinor, promoBurnMinor, byService };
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
    bucket.finishedOrders++;
    bucket.valueMovedMinor = sumMinor(bucket.valueMovedMinor, row.valueMovedMinor);
    bucket.incomeMinor = sumMinor(bucket.incomeMinor, row.incomeMinor);
    bucket.promoBurnMinor = sumMinor(bucket.promoBurnMinor, row.promoBurnMinor);
    lines.set(line, bucket);
  }
  return [...lines.values()].sort((a, b) => ['ride', 'send', 'shop'].indexOf(a.line) - ['ride', 'send', 'shop'].indexOf(b.line));
}
