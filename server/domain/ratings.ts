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

const canSeeMerchantRating = (view: ShopView, owner: boolean) =>
  owner || view.role === 'customer' || view.role === 'admin';

/** Hide the shopper's merchant rating from the merchant and captain while keeping shopper and admin visibility. */
export function maskShopRatings(view: ShopView | null | undefined, owner: boolean): ShopView | undefined {
  if (!view) return undefined;
  return canSeeMerchantRating(view, owner) ? view : { ...view, merchantRating: null };
}

function isBlankString(value: unknown): boolean {
  return typeof value === 'string' && !value.trim();
}

function parseStars(value: unknown, fail: RatingError): number | null {
  if (value == null) return null;
  if (typeof value === 'boolean' || isBlankString(value)) fail(409, 'cannot_rate');
  const numeric = Number(value);
  const valid = Number.isInteger(numeric) && numeric >= 1 && numeric <= 5;
  if (!valid) fail(409, 'cannot_rate');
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
    'UPDATE orders SET customer_rating = ? WHERE id = ? AND (customer_rating IS NULL OR customer_rating = ?)',
    customerRating, order.id, customerRating,
  );
  if (result.changes) return;
  const row = await db.one('SELECT customer_rating FROM orders WHERE id = ?', order.id);
  if (savedNumber(row?.customer_rating) !== customerRating) fail(409, 'cannot_rate');
}

function validateShopperRatings(order: Order, next: ShopperRatings, fail: RatingError): boolean {
  if (order.status !== 'completed') fail(409, 'cannot_rate');
  if (next.rating == null && next.priceRating == null) fail(409, 'cannot_rate');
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

async function persistShopperRatings(db: RatingStore, orderId: number, next: ShopperRatings, fail: RatingError): Promise<void> {
  const { where, values } = shopperClaimQuery(next);
  const result = await db.run(
    `UPDATE orders SET rating = COALESCE(?, rating), price_rating = COALESCE(?, price_rating) WHERE id = ? AND ${where}`,
    next.rating, next.priceRating, orderId, ...values,
  );
  if (result.changes) return;
  const saved = await db.one('SELECT rating, price_rating FROM orders WHERE id = ?', orderId);
  if (fieldConflicts(savedNumber(saved?.rating), next.rating)) fail(409, 'cannot_rate');
  if (fieldConflicts(savedNumber(saved?.price_rating), next.priceRating)) fail(409, 'cannot_rate');
}

async function submitShopperOrderRating({ db, order, body, fail }: Omit<RatingSubmission, 'user'>): Promise<void> {
  if (body.customerRating != null) fail(409, 'cannot_rate');
  const next: ShopperRatings = {
    rating: parseStars(body.rating, fail),
    priceRating: parseStars(body.priceRating, fail),
  };
  if (validateShopperRatings(order, next, fail)) return;
  await persistShopperRatings(db, order.id, next, fail);
}

const isDriverActor = (user: User, order: Order) =>
  user.id === order.driverId && user.role === 'driver' && (!user.accountMode || user.accountMode === 'captain');

const isCustomerActor = (user: User, order: Order) =>
  order.customerId === user.id && (!user.accountMode || user.accountMode === 'personal');

/** Validate actor/target ownership and apply an idempotent per-order rating write. */
export async function submitOrderRating(input: RatingSubmission): Promise<void> {
  if (isDriverActor(input.user, input.order)) {
    await submitDriverCustomerRating(input);
    return;
  }
  if (!isCustomerActor(input.user, input.order)) input.fail(409, 'cannot_rate');
  await submitShopperOrderRating(input);
}
