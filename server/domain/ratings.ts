// CON-08, TRK-06, DLV-17: per-service rating aggregates, response privacy masking, and idempotent rating writes.
import type { DriverStats, Order, ShopView, User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

export type CustomerStats = { rating: number | null; trips: number };
export type RatingError = (status: number, code: string) => never;

type RatingStore = Pick<Persistence, 'one' | 'run'>;
type RatingSubmission = { db: RatingStore; order: Order; user: User; body: Row; fail: RatingError };
type ShopperRatings = { rating: number | null; priceRating: number | null };

const tenth = (value: unknown) => value == null ? null : Math.round(Number(value) * 10) / 10;
const savedNumber = (value: unknown): number | null => value == null ? null : Number(value);

export const serviceStatKey = (id: number, service: string) => `${id}:${service}`;

export const emptyDriverStats = (): DriverStats => ({ rating: null, priceRating: null, trips: 0 });

export function toDriverStats(row?: Row | null): DriverStats {
  return {
    rating: tenth(row?.rating),
    priceRating: tenth(row?.price_rating),
    trips: Number(row?.trips ?? 0),
  };
}

export function toCustomerStats(row?: Row | null): CustomerStats {
  return {
    rating: Number(row?.rated ?? 0) >= 3 ? tenth(row?.rating) : null,
    trips: Number(row?.trips ?? 0),
  };
}

/** Shopper-submitted ratings belong only to the shopper (personal mode) and admin. */
export const visibleShopperRating = (owner: boolean, value: unknown): number | null =>
  owner ? savedNumber(value) : null;

export function shopRatingFields(row: Row, role: ShopView['role']) {
  return {
    merchantRating: visibleShopperRating(role === 'customer' || role === 'admin', row.merchant_rating),
    customerRatingByMerchant: visibleShopperRating(role === 'merchant' || role === 'admin', row.customer_rating_by_merchant),
  };
}

export function toMerchantRating(row?: Row | null) {
  const count = Number(row?.rating_count ?? 0);
  return count >= 3 ? { rating: tenth(row?.rating), ratingCount: count } : { rating: null, ratingCount: null };
}

const isStars = (value: unknown): value is number => [1, 2, 3, 4, 5].some(stars => stars === value);

function parseStars(value: unknown, fail: RatingError): number | null {
  if (value == null) return null;
  if (typeof value !== 'number' && typeof value !== 'string') fail(409, 'cannot_rate');
  const numeric = Number(value);
  if (!isStars(numeric)) fail(409, 'cannot_rate');
  return numeric;
}

const fieldConflicts = (existing: number | null | undefined, next: number | null) =>
  next != null && existing != null && existing !== next;

const fieldMatches = (existing: number | null | undefined, next: number | null) =>
  next == null || existing === next;

function parseDriverCustomerRating(order: Order, body: Row, fail: RatingError): number | null {
  if (body.rating != null || body.priceRating != null) fail(409, 'cannot_rate');
  const customerRating = parseStars(body.customerRating, fail);
  if (order.status !== 'completed' || customerRating == null) fail(409, 'cannot_rate');
  if (fieldConflicts(order.customerRating, customerRating)) fail(409, 'cannot_rate');
  return order.customerRating === customerRating ? null : customerRating;
}

async function submitDriverCustomerRating({ db, order, body, fail }: Omit<RatingSubmission, 'user'>): Promise<void> {
  const customerRating = parseDriverCustomerRating(order, body, fail);
  if (customerRating == null) return;
  const result = await db.run(
    "UPDATE orders SET customer_rating = ? WHERE id = ? AND status = 'completed' AND driver_id = ? AND customer_rating IS NULL",
    customerRating, order.id, order.driverId,
  );
  if (result.changes) return;
  const row = await db.one("SELECT customer_rating FROM orders WHERE id = ? AND status = 'completed' AND driver_id = ?", order.id, order.driverId);
  if (savedNumber(row?.customer_rating) !== customerRating) fail(409, 'cannot_rate');
}

function requireShopperTarget(order: Order, next: ShopperRatings, fail: RatingError) {
  if (order.status !== 'completed') fail(409, 'cannot_rate');
  if (next.rating != null && order.driverId == null) fail(409, 'cannot_rate');
  if (next.rating == null && next.priceRating == null) fail(409, 'cannot_rate');
}

function isShopperReplay(order: Order, next: ShopperRatings, fail: RatingError): boolean {
  if (fieldConflicts(order.rating, next.rating)) fail(409, 'cannot_rate');
  if (fieldConflicts(order.priceRating, next.priceRating)) fail(409, 'cannot_rate');
  return fieldMatches(order.rating, next.rating) && fieldMatches(order.priceRating, next.priceRating);
}

function shopperClaimQuery(next: ShopperRatings): { where: string; values: number[] } {
  const claims: string[] = [];
  const values: number[] = [];
  if (next.rating != null) {
    claims.push('(rating IS NULL OR rating = ?)');
    values.push(next.rating);
  }
  if (next.priceRating != null) {
    claims.push('(price_rating IS NULL OR price_rating = ?)');
    values.push(next.priceRating);
  }
  return { where: claims.join(' AND '), values };
}

async function persistShopperRatings({ db, order, fail }: RatingSubmission, next: ShopperRatings): Promise<void> {
  const { where, values } = shopperClaimQuery(next);
  const result = await db.run(
    `UPDATE orders SET rating = COALESCE(?, rating), price_rating = COALESCE(?, price_rating)
      WHERE id = ? AND status = 'completed' AND customer_id = ? AND ${where}`,
    next.rating, next.priceRating, order.id, order.customerId, ...values,
  );
  if (result.changes) return;
  fail(409, 'cannot_rate');
}

async function submitShopperOrderRating(input: RatingSubmission): Promise<void> {
  const { order, body, fail } = input;
  if (body.customerRating != null) fail(409, 'cannot_rate');
  const next: ShopperRatings = {
    rating: parseStars(body.rating, fail),
    priceRating: parseStars(body.priceRating, fail),
  };
  requireShopperTarget(order, next, fail);
  if (isShopperReplay(order, next, fail)) return;
  await persistShopperRatings(input, next);
}

const isDriverActor = (user: User, order: Order) =>
  user.id === order.driverId && user.role === 'driver' && (!user.accountMode || user.accountMode === 'captain');

const isCustomerActor = (user: User, order: Order) =>
  user.role === 'customer' && order.customerId === user.id && (!user.accountMode || user.accountMode === 'personal');

/** Validate actor/target ownership and apply an idempotent per-order rating write. */
export async function submitOrderRating(input: RatingSubmission): Promise<void> {
  if (Object.keys(input.body).some(key => !['rating', 'priceRating', 'customerRating'].includes(key))) input.fail(409, 'cannot_rate');
  if (isDriverActor(input.user, input.order)) {
    await submitDriverCustomerRating(input);
    return;
  }
  if (!isCustomerActor(input.user, input.order)) input.fail(409, 'cannot_rate');
  await submitShopperOrderRating(input);
}

type ShopRatingSubmission = {
  db: RatingStore; order: Row; role: ShopView['role'] | null; body: Row; fail: RatingError;
};

function shopRatingColumn({ order, role, fail }: ShopRatingSubmission) {
  if (role !== 'customer' && role !== 'merchant') fail(404, 'not_found');
  if (order.status === 'completed') return role === 'customer' ? 'merchant_rating' : 'customer_rating_by_merchant';
  if (role === 'merchant' && order.status === 'returned') return 'customer_rating_by_merchant';
  return fail(409, 'cannot_rate');
}

function readShopStars({ body, fail }: ShopRatingSubmission) {
  if (Object.keys(body).some(key => key !== 'rating')) fail(400, 'invalid_input');
  const stars: unknown = body.rating;
  return isStars(stars) ? stars : fail(400, 'invalid_input');
}

/** The caller holds the order lock, so a same-value retry can return without a second write. */
export async function submitShopRating(input: ShopRatingSubmission) {
  const { db, order, fail } = input;
  const column = shopRatingColumn(input);
  const stars = readShopStars(input);
  const saved = await db.one(`SELECT ${column} FROM shop_orders WHERE order_id = ?`, order.id);
  if (savedNumber(saved?.[column]) === stars) return;
  const result = await db.run(`UPDATE shop_orders SET ${column} = ? WHERE order_id = ? AND ${column} IS NULL`, stars, order.id);
  if (!result.changes) fail(409, 'cannot_rate');
}
