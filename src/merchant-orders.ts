// The shop inbox, sorted for a busy counter: new orders (the 5-minute clock) apart from preparing, ready and finished.
// Also the small offline copy of the active ones, so a shop that loses Wi-Fi mid-preparation still sees what is on its counter.
import type { Order } from './model.ts';

export type MerchantBucket = 'new' | 'preparing' | 'ready' | 'done';
export type MerchantFilter = MerchantBucket;
export const merchantFilters: MerchantFilter[] = ['new', 'preparing', 'ready', 'done'];

const finished = ['completed', 'cancelled', 'returned', 'returning'];
/** pending → new; accepted, preparing, awaiting_approval → preparing; ready → ready; handed over, completed, cancelled → done. */
export function merchantBucket(order: Pick<Order, 'status' | 'shop'>): MerchantBucket {
  const state = order.shop?.state ?? null;
  if (finished.includes(order.status) || state === 'handed_over') return 'done';
  if (state === 'ready') return 'ready';
  if (state === 'accepted' || state === 'preparing' || state === 'awaiting_approval') return 'preparing';
  return order.status === 'requested' || order.status === 'searching' ? 'new' : 'done';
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
