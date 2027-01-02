// The shop inbox, sorted for a busy counter: new orders (the 5-minute clock) apart from preparing, ready and finished.
// Also the small offline copy of the active ones, so a shop that loses Wi-Fi mid-preparation still sees what is on its counter.
import type { Order } from './model.ts';

export type MerchantBucket = 'new' | 'preparing' | 'ready' | 'done';
export type MerchantFilter = MerchantBucket;
export const merchantFilters: MerchantFilter[] = ['new', 'preparing', 'ready', 'done'];

const finished = ['completed', 'cancelled', 'returned', 'returning'];
const preparingStates = ['accepted', 'preparing', 'awaiting_approval'];
const waitingStates = ['requested', 'searching'];
/** pending → new; accepted, preparing, awaiting_approval → preparing; ready → ready; handed over, completed, cancelled → done. */
export function merchantBucket(order: Pick<Order, 'status' | 'shop'>): MerchantBucket {
  const state = order.shop?.state ?? null;
  if (finished.includes(order.status) || state === 'handed_over') return 'done';
  if (state === 'ready') return 'ready';
  if (state !== null && preparingStates.includes(state)) return 'preparing';
  return waitingStates.includes(order.status) ? 'new' : 'done';
}

export function bucketCounts(orders: readonly Pick<Order, 'status' | 'shop'>[]): Record<MerchantFilter, number> {
  const counts: Record<MerchantFilter, number> = { new: 0, preparing: 0, ready: 0, done: 0 };
  for (const order of orders) counts[merchantBucket(order)]++;
  return counts;
}
export const filterOrders = <T extends Pick<Order, 'status' | 'shop'>>(orders: readonly T[], filter: MerchantFilter) =>
  orders.filter(order => merchantBucket(order) === filter);

/** B-SYS-1 deadline ladder, kept as a pure helper so the counter and detail screen agree. */
export const acceptDeadlineTone = (millisecondsLeft: number): 'ink' | 'amber' | 'red' =>
  millisecondsLeft < 2 * 60_000 ? 'red' : millisecondsLeft < 5 * 60_000 ? 'amber' : 'ink';

// ---- the offline copy: ids, the bucket, the line count, goods and (only while ready) the pickup code. No customer, address or note. ----
export type MerchantRow = { id: number; bucket: Exclude<MerchantBucket, 'done'>; lines: number; goodsAgorot: number; pickupCode: string | null };
export type MerchantSnapshot = { schemaVersion: 1; actorId: number; merchantId: number; savedAt: number; expiresAt?: number; orders: MerchantRow[] };
const active: MerchantRow['bucket'][] = ['new', 'preparing', 'ready'];
export const MERCHANT_SNAPSHOT_ROWS = 8;

const isPickupCode = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}$/.test(value);

const isNonNegativeInt = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function toSnapshotRow(order: Order): MerchantRow | null {
  const bucket = merchantBucket(order);
  if (!order.shop || bucket === 'done') return null;
  const pickupCode = bucket === 'ready' && isPickupCode(order.shop.pickupCode) ? order.shop.pickupCode : null;
  const lines = order.shop.lines.filter(line => !line.removed).length;
  return { id: order.id, bucket, lines, goodsAgorot: order.shop.goodsAgorot, pickupCode };
}

export function merchantSnapshot(actorId: number, merchantId: number, orders: readonly Order[], now: number): MerchantSnapshot {
  const rows = orders.flatMap(order => {
    const row = toSnapshotRow(order);
    return row ? [row] : [];
  });
  return { schemaVersion: 1, actorId, merchantId, savedAt: now, orders: rows.slice(0, MERCHANT_SNAPSHOT_ROWS) };
}

function hasSnapshotScope(s: MerchantSnapshot | null, scope: { actorId: number; merchantId: number }): s is MerchantSnapshot {
  if (!s || s.schemaVersion !== 1) return false;
  return s.actorId === scope.actorId && s.merchantId === scope.merchantId;
}

function isValidExpiry(savedAt: number, expiresAt: unknown, now: number): boolean {
  if (expiresAt === undefined) return true;
  if (!Number.isSafeInteger(expiresAt)) return false;
  const exp = expiresAt as number;
  if (exp <= savedAt || exp <= now) return false;
  return exp - savedAt <= 24 * 60 * 60_000;
}

function isFreshSnapshot(s: MerchantSnapshot, timing: { now: number; maxAge: number }): boolean {
  if (!Number.isSafeInteger(s.savedAt)) return false;
  if (s.savedAt > timing.now + 5_000) return false;
  if (timing.now - s.savedAt >= timing.maxAge) return false;
  return isValidExpiry(s.savedAt, s.expiresAt, timing.now);
}

const isPositiveInt = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;

const hasValidRowAmounts = (row: MerchantRow) =>
  isNonNegativeInt(row.lines) && isNonNegativeInt(row.goodsAgorot);

const hasValidRowPickupCode = (row: MerchantRow) =>
  row.pickupCode === null || isPickupCode(row.pickupCode);

function readMerchantRow(input: unknown): MerchantRow | null {
  const row = input as MerchantRow | null;
  if (!row || !isPositiveInt(row.id)) return null;
  if (!active.includes(row.bucket)) return null;
  if (!hasValidRowAmounts(row)) return null;
  if (!hasValidRowPickupCode(row)) return null;
  const pickupCode = row.bucket === 'ready' ? row.pickupCode : null;
  return { id: row.id, bucket: row.bucket, lines: row.lines, goodsAgorot: row.goodsAgorot, pickupCode };
}

function readMerchantRows(input: unknown): MerchantRow[] | null {
  if (!Array.isArray(input) || input.length > MERCHANT_SNAPSHOT_ROWS) return null;
  const rows: MerchantRow[] = [];
  for (const item of input) {
    const row = readMerchantRow(item);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

/** The stored copy when it is this shop's, fresh and well-formed; otherwise null. Rebuilt field by field, so extras never pass. */
export function readMerchantSnapshot(input: unknown, now: number, maxAge: number, actorId: number, merchantId: number): MerchantSnapshot | null {
  const s = input as MerchantSnapshot | null;
  if (!hasSnapshotScope(s, { actorId, merchantId })) return null;
  if (!isFreshSnapshot(s, { now, maxAge })) return null;
  const orders = readMerchantRows(s.orders);
  if (!orders) return null;
  return { schemaVersion: 1, actorId, merchantId, savedAt: s.savedAt, ...(s.expiresAt !== undefined && { expiresAt: s.expiresAt }), orders };
}
