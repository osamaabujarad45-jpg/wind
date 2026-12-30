// The shop inbox, sorted for a busy counter: new orders (the 5-minute clock) apart from preparing, ready and finished.
// Also the small offline copy of the active ones, so a shop that loses Wi-Fi mid-preparation still sees what is on its counter.
import type { Copy, CopyKey } from './copy.ts';
import type { Order, ShopCancelReason } from './model.ts';

export type MerchantBucket = 'new' | 'preparing' | 'ready' | 'done';
export type MerchantFilter = 'all' | MerchantBucket;
export const merchantFilters: MerchantFilter[] = ['all', 'new', 'preparing', 'ready', 'done'];

const finished = ['completed', 'cancelled', 'returned', 'returning'];
/** pending → new; accepted, preparing, awaiting_approval → preparing; ready → ready; handed over, completed, cancelled → done. */
export function merchantBucket(order: Pick<Order, 'status' | 'shop'>): MerchantBucket {
  const state = order.shop?.state ?? null;
  if (finished.includes(order.status) || state === 'handed_over') return 'done';
  if (state === 'ready') return 'ready';
  if (state === 'accepted' || state === 'preparing' || state === 'awaiting_approval') return 'preparing';
  return order.status === 'requested' || order.status === 'searching' ? 'new' : 'done';
}

/** Nothing is left to do: the shop keeps the order's record, but no step, no packing and no code for a captain. */
export const merchantOrderOver = (order: Pick<Order, 'status'>) => ['completed', 'cancelled', 'returned'].includes(order.status);

/** What the order's state is called for the shop, in the inbox and on the order. How a cancelled one ended is said about the
 *  customer or the shop: `shopCancel_*` speaks to the customer ("You cancelled..."). */
const cancelledBy: Record<ShopCancelReason, CopyKey[]> = {
  customer_before_accept: ['pickup_customer_cancelled'], customer_via_support_accepted: ['pickup_customer_cancelled'],
  operational: ['pickup_support_cancelled'], merchant_request: ['pickup_support_cancelled'], handover_exception_unresolved: ['pickup_support_cancelled'],
  accept_expired: ['cancelled', 'err_accept_expired'], below_minimum: ['cancelled', 'err_below_minimum'], no_captain: ['cancelled', 'endedNoCaptain'],
  merchant_closed: ['cancelled', 'merchantReject_merchant_closed'], out_of_stock: ['cancelled', 'merchantReject_out_of_stock'],
  merchant_rejected: ['cancelled', 'merchantReject_merchant_rejected'],
};
/** The captain at the counter reported something missing and the shop has not packed it again: the order waits for the shop, not for time. */
export const counterProblem = (order: Pick<Order, 'status' | 'shop'>) =>
  !!order.shop?.handoverException && order.shop.state === 'preparing' && !merchantOrderOver(order) && order.status !== 'returning';
export function merchantStep(c: Copy, order: Pick<Order, 'status' | 'shop'>): string {
  const s = order.shop;
  if (order.status === 'cancelled') return ((s?.cancelReason && cancelledBy[s.cancelReason]) || ['cancelled' as const]).map(key => c[key]).join(' · ');
  if (order.status === 'completed' || order.status === 'returned') return c[order.status];
  if (order.status === 'returning') return c.merchantReturning;
  if (counterProblem(order)) return c.adminAttn_handover;
  return s?.state ? c[`merchantState_${s.state}`] : c.merchantStateNew;
}

/** What Wind keeps from the goods of a delivered shop order. The server books it with this same line. */
export const merchantCommission = (goodsAgorot: number, bps: number) => Math.round(goodsAgorot * bps / 10_000);

export function bucketCounts(orders: readonly Pick<Order, 'status' | 'shop'>[]): Record<MerchantFilter, number> {
  const counts: Record<MerchantFilter, number> = { all: orders.length, new: 0, preparing: 0, ready: 0, done: 0 };
  for (const order of orders) counts[merchantBucket(order)]++;
  return counts;
}
export const filterOrders = <T extends Pick<Order, 'status' | 'shop'>>(orders: readonly T[], filter: MerchantFilter) =>
  filter === 'all' ? [...orders] : orders.filter(order => merchantBucket(order) === filter);

// ---- the offline copy: ids, the bucket, the line count, goods and (only while ready) the pickup code. No customer, address or note. ----
export type MerchantRow = { id: number; bucket: Exclude<MerchantBucket, 'done'>; lines: number; goodsAgorot: number; pickupCode: string | null };
export type MerchantSnapshot = { schemaVersion: 1; actorId: number; merchantId: number; savedAt: number; expiresAt?: number; orders: MerchantRow[] };
const active: MerchantRow['bucket'][] = ['new', 'preparing', 'ready'];
export const MERCHANT_SNAPSHOT_ROWS = 8;

export function merchantSnapshot(actorId: number, merchantId: number, orders: readonly Order[], now: number): MerchantSnapshot {
  const rows = orders.flatMap(order => {
    const bucket = merchantBucket(order);
    if (!order.shop || bucket === 'done') return [];
    const code = bucket === 'ready' && typeof order.shop.pickupCode === 'string' && /^\d{4}$/.test(order.shop.pickupCode)
      ? order.shop.pickupCode : null;
    return [{ id: order.id, bucket, lines: order.shop.lines.filter(line => !line.removed).length, goodsAgorot: order.shop.goodsAgorot, pickupCode: code } as MerchantRow];
  });
  return { schemaVersion: 1, actorId, merchantId, savedAt: now, orders: rows.slice(0, MERCHANT_SNAPSHOT_ROWS) };
}

/** The stored copy when it is this shop's, fresh and well-formed; otherwise null. Rebuilt field by field, so extras never pass. */
export function readMerchantSnapshot(input: unknown, now: number, maxAge: number, actorId: number, merchantId: number): MerchantSnapshot | null {
  const s = input as MerchantSnapshot | null;
  if (!s || s.schemaVersion !== 1 || s.actorId !== actorId || s.merchantId !== merchantId || !Number.isSafeInteger(s.savedAt)
    || s.savedAt > now + 5_000 || now - s.savedAt >= maxAge
    || (s.expiresAt !== undefined && (!Number.isSafeInteger(s.expiresAt) || s.expiresAt <= s.savedAt || s.expiresAt - s.savedAt > 24 * 60 * 60_000 || s.expiresAt <= now))
    || !Array.isArray(s.orders) || s.orders.length > MERCHANT_SNAPSHOT_ROWS) return null;
  const rows: MerchantRow[] = [];
  for (const row of s.orders) {
    if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || !active.includes(row.bucket) || !Number.isSafeInteger(row.lines) || row.lines < 0
      || !Number.isSafeInteger(row.goodsAgorot) || row.goodsAgorot < 0
      || (row.pickupCode !== null && (typeof row.pickupCode !== 'string' || !/^\d{4}$/.test(row.pickupCode)))) return null;
    rows.push({ id: row.id, bucket: row.bucket, lines: row.lines, goodsAgorot: row.goodsAgorot, pickupCode: row.bucket === 'ready' ? row.pickupCode : null });
  }
  return { schemaVersion: 1, actorId, merchantId, savedAt: s.savedAt, ...(s.expiresAt !== undefined && { expiresAt: s.expiresAt }), orders: rows };
}
