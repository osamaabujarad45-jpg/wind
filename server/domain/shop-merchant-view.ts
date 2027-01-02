import type { Persistence, Row } from '../db/persistence.ts';
import { nextScheduledOpening } from '../../src/merchant-availability.ts';
import { openNow } from '../../src/merchant-schedule.ts';
import { crowKm, type Point } from '../../src/model.ts';
import { orderPairBlocked } from './pair-blocks.ts';

/** Inside the shop's weekly hours (src/merchant-schedule.ts), and not on a day off. */
export const openAt = (hours: { weekday: number; open_min: number; close_min: number }[], at: number, daysOff: readonly string[] = []) =>
  openNow(hours.map(h => ({ weekday: Number(h.weekday), openMin: Number(h.open_min), closeMin: Number(h.close_min) })), daysOff, at);

export function merchantAvailability({ hours, owner, now, daysOff, canTrade }: {
  hours: Row[]; owner: boolean; now: number; daysOff?: readonly string[]; canTrade: boolean;
}) {
  const open = canTrade && openAt(hours as Parameters<typeof openAt>[0], now, daysOff);
  const weekly = hours.map(row => ({ weekday: Number(row.weekday), openMinute: Number(row.open_min), closeMinute: Number(row.close_min) }));
  const scheduledClosure = [owner, canTrade, !open, weekly.length > 0].every(Boolean);
  const nextOpening = scheduledClosure ? nextScheduledOpening(weekly, daysOff ?? [], now) : undefined;
  return { open, hours: weekly, nextOpening };
}

type MerchantOrderFields = {
  db: Persistence; order: Row; shop: Row; merchantPoint: Point; batch: boolean; minimumAgorot: number;
  accepted: boolean; prepDueAt: (acceptedAt: number, prepMinutes: number, pausedMs: number, now: number, pausedAt: number | null) => number;
  dispatchPickupEta?: (from: Point, to: Point) => Promise<{ seconds: number }>;
};

export async function merchantOrderFields(input: MerchantOrderFields) {
  const { db, order, shop, batch, minimumAgorot, accepted } = input;
  const captainName = batch ? undefined : await merchantCaptainName(db, order);
  const shareAgorot = await merchantShare(db, order, shop, batch);
  const commissionBps = shop.commission_bps == null ? undefined : Number(shop.commission_bps);
  const captainEtaMinutes = accepted ? await merchantCaptainEta(input) : undefined;
  return { minimumAgorot, commissionBps, shareAgorot, captainName, captainEtaMinutes,
    ...(accepted && { prepDueAt: prepDue(input), prepPaused: shop.paused_at != null }) };
}

async function merchantCaptainName(db: Persistence, order: Row) {
  if (!hasPickupAssignment(order)) return undefined;
  const name = typeof order.driver_name === 'string' ? order.driver_name.trim() : '';
  if (!name) return undefined;
  return await orderPairBlocked(db, Number(order.id), Number(order.driver_id)) ? undefined : name;
}

function hasPickupAssignment(order: Row) {
  return order.driver_id != null && ['assigned', 'at_pickup'].includes(String(order.status));
}

async function merchantShare(db: Persistence, order: Row, shop: Row, batch: boolean) {
  if (batch || order.status !== 'completed') return undefined;
  const balance = await db.one(
    "SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE book = 'merchant' AND order_id = ? AND merchant_id = ?",
    order.id, shop.merchant_id);
  return Number(balance?.n ?? 0);
}

function prepDue({ shop, prepDueAt }: MerchantOrderFields) {
  if (shop.prep_minutes == null) return null;
  const pausedAt = shop.paused_at == null ? null : Number(shop.paused_at);
  return prepDueAt(Number(shop.accepted_at), Number(shop.prep_minutes), Number(shop.paused_ms ?? 0), Date.now(), pausedAt);
}

function recentLocation(order: Row) {
  if ([order.loc_lat, order.loc_lng, order.loc_at].some(value => value == null)) return undefined;
  if (Date.now() - Number(order.loc_at) > 120_000) return undefined;
  return { latitude: Number(order.loc_lat), longitude: Number(order.loc_lng) };
}

async function merchantCaptainEta({ order, merchantPoint, batch, dispatchPickupEta }: MerchantOrderFields) {
  if (!hasPickupAssignment(order)) return undefined;
  const from = recentLocation(order);
  if (!from) return undefined;
  if (batch) return Math.max(1, Math.ceil(crowKm(from, merchantPoint) / 30 * 60));
  if (!dispatchPickupEta) return undefined;
  try { return Math.ceil((await dispatchPickupEta(from, merchantPoint)).seconds / 60); }
  catch { return undefined; }
}
