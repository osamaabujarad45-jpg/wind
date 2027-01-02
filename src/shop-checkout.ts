import { BOOKING_COMMAND_TTL_MS, newRequestId } from './booking.ts';
import { serverOffset } from './api-clock.ts';
import { isCity, normalizePhone, type CityId, type Point } from './model.ts';
import { isPaymentRailId, type PaymentRailId } from './payment-rails.ts';
import { isShopGoodsTerms, type ShopGoodsTerms } from './shop-order-contract.ts';
import type { VariantSelection } from './shop-variants.ts';

type Basket = { merchantId: number; lines: { itemId: number; qtyMilli: number; policy: string }[] };
type QuotedBasket = { merchantId: number; lines: (Basket['lines'][number] & { unitAgorot: number; byWeight: boolean; variants?: VariantSelection[] })[] };
type Entry =
  | [number, number, string]
  | [number, number, string, number, boolean]
  | [number, number, string, number, boolean, VariantSelection[]];
export type ShopCheckout = { basket: string; requestId: string; commandExpiresAt: number };
export const shopCheckoutLimits = [0, 0.1, 0.2] as const;
export function shopAgreeLimitOptions(settings: { shopAgreeLimit?: unknown } | number = 0.1): number[] {
  const value = typeof settings === 'number' ? settings : settings.shopAgreeLimit;
  const s = Number.isFinite(value) ? Math.min(0.5, Math.max(0, Number(value))) : 0.1;
  return [...new Set([0, s, Math.min(0.5, s * 2)])];
}
export type ShopDelivery = { requestId: string; expectedGoodsAgorot: number | ShopGoodsTerms; agreeLimit: number;
  expectedDeliveryFeeAgorot?: number; expectedServiceFeeAgorot?: number;
  dropoffCity: CityId; dropoffPoint: Point; dropoffNote: string; detail?: string; contact: string;
  paymentMethod?: PaymentRailId }; // Horizon 2 Pillar 4: the chosen non-cash rail; absent is cash
export const shopCheckoutKey = (userId: number) => 'shop.checkout.' + userId;
// Identity and basket contents only. The checkout address and phone never enter this record.
export const basketIdentity = (cart: Basket) => JSON.stringify([cart.merchantId, cart.lines.map(l => [l.itemId, l.qtyMilli, l.policy])]);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function hasUniqueNonEmptyStrings(raw: unknown): raw is string[] {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  const seen = new Set<string>();
  for (const value of raw) {
    if (!isNonEmptyString(value) || seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

function isValidVariantEntry(sel: unknown, seenGroups: Set<string>): boolean {
  if (!sel || typeof sel !== 'object') return false;
  const { groupId, optionIds } = sel as VariantSelection;
  if (!isNonEmptyString(groupId) || seenGroups.has(groupId)) return false;
  seenGroups.add(groupId);
  return hasUniqueNonEmptyStrings(optionIds);
}

const validCheckoutVariants = (raw: unknown): raw is VariantSelection[] => {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  const seenGroups = new Set<string>();
  return raw.every(sel => isValidVariantEntry(sel, seenGroups));
};

const formatQuotedLine = (line: QuotedBasket['lines'][number]) =>
  line.variants?.length
    ? [line.itemId, line.qtyMilli, line.policy, line.unitAgorot, line.byWeight, line.variants]
    : [line.itemId, line.qtyMilli, line.policy, line.unitAgorot, line.byWeight];

const hasCartVariants = (cart: QuotedBasket) =>
  cart.lines.some(line => Boolean(line.variants?.length));

// The original three-field identity is retained for commands already sent by installed clients. New commands freeze
// exactly the displayed selling price, unit, and any variant selections too: a reboot/retry must never acquire a fresh quote.
const quotedBasketIdentity = (cart: QuotedBasket) =>
  JSON.stringify([cart.merchantId, cart.lines.map(formatQuotedLine)]);
export const matchesShopCheckout = (command: ShopCheckout, cart: QuotedBasket) =>
  command.basket === quotedBasketIdentity(cart)
  || (!hasCartVariants(cart) && command.basket === basketIdentity(cart));

export function newShopCheckout(cart: QuotedBasket, now = Date.now() + serverOffset()): ShopCheckout {
  return { basket: quotedBasketIdentity(cart), requestId: newRequestId(), commandExpiresAt: now + BOOKING_COMMAND_TTL_MS };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCheckoutRecord(saved: ShopCheckout | null): saved is ShopCheckout {
  if (!saved || typeof saved.basket !== 'string') return false;
  if (typeof saved.requestId !== 'string' || !UUID_RE.test(saved.requestId)) return false;
  return Number.isSafeInteger(saved.commandExpiresAt);
}

export function readShopCheckout(raw: string | null): ShopCheckout | null {
  if (raw === null) return null;
  const saved = JSON.parse(raw) as ShopCheckout | null;
  if (!isValidCheckoutRecord(saved)) throw new Error('invalid_shop_checkout');
  return saved;
}

const isValidFee = (fee: unknown) =>
  fee === undefined || (Number.isSafeInteger(fee) && (fee as number) >= 0);

const isValidGoodsAmount = (value: unknown) =>
  Number.isSafeInteger(value) || isShopGoodsTerms(value);

function isValidAgreeLimit(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return value >= 0 && value <= 0.5;
}

function isValidPoint(point: Point | undefined): boolean {
  if (!point) return false;
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude);
}

function isValidDropoffNote(note: unknown): boolean {
  if (typeof note !== 'string') return false;
  return note.length >= 3 && note.length <= 200;
}

function isValidOptionalDetail(detail: unknown): boolean {
  if (detail === undefined) return true;
  return typeof detail === 'string' && detail.length <= 300;
}

function isValidContact(contact: unknown): boolean {
  return typeof contact === 'string' && normalizePhone(contact) === contact;
}

function isValidPaymentMethod(method: unknown): boolean {
  return method === undefined || isPaymentRailId(method);
}

function isValidDeliveryAmounts(delivery: Partial<ShopDelivery>, requestId: string): boolean {
  if (delivery.requestId !== requestId) return false;
  if (!isValidGoodsAmount(delivery.expectedGoodsAgorot)) return false;
  if (!isValidFee(delivery.expectedDeliveryFeeAgorot)) return false;
  if (!isValidFee(delivery.expectedServiceFeeAgorot)) return false;
  return isValidAgreeLimit(delivery.agreeLimit);
}

function isValidDeliveryDestination(delivery: Partial<ShopDelivery>): boolean {
  if (!isCity(delivery.dropoffCity)) return false;
  if (!isValidPoint(delivery.dropoffPoint)) return false;
  if (!isValidDropoffNote(delivery.dropoffNote)) return false;
  if (!isValidOptionalDetail(delivery.detail)) return false;
  if (!isValidContact(delivery.contact)) return false;
  return isValidPaymentMethod(delivery.paymentMethod);
}

export function readShopDelivery(raw: unknown, requestId: string): ShopDelivery | null {
  if (!raw || typeof raw !== 'object') return null;
  const delivery = raw as Partial<ShopDelivery>;
  if (!isValidDeliveryAmounts(delivery, requestId)) return null;
  if (!isValidDeliveryDestination(delivery)) return null;
  return delivery as ShopDelivery;
}

function isValidBasketHeader(basket: unknown): basket is [number, unknown[]] {
  if (!Array.isArray(basket) || !Number.isSafeInteger(basket[0])) return false;
  return Array.isArray(basket[1]) && basket[1].length > 0;
}

function isValidLineBase(entry: unknown): entry is unknown[] {
  if (!Array.isArray(entry)) return false;
  if (!Number.isSafeInteger(entry[0]) || !Number.isSafeInteger(entry[1])) return false;
  return typeof entry[2] === 'string';
}

function isValidQuotedTail(entry: unknown[]): boolean {
  if (!Number.isSafeInteger(entry[3]) || (entry[3] as number) < 0) return false;
  if (typeof entry[4] !== 'boolean') return false;
  if (entry.length === 5) return true;
  return entry.length === 6 && validCheckoutVariants(entry[5]);
}

function isValidBasketEntry(entry: unknown, legacyMode: boolean): boolean {
  if (!isValidLineBase(entry)) return false;
  return legacyMode ? entry.length === 3 : isValidQuotedTail(entry);
}

const matchesGoodsTerms = (legacyMode: boolean, expected: unknown) =>
  legacyMode ? Number.isSafeInteger(expected) : isShopGoodsTerms(expected);

function toCheckoutLine([itemId, qtyMilli, policy, expectedUnitAgorot, expectedByWeight, variants]: Entry) {
  return {
    itemId, qtyMilli, policy,
    ...(expectedUnitAgorot !== undefined && { expectedUnitAgorot, expectedByWeight }),
    ...(variants !== undefined && { variants }),
  };
}

export function shopCheckoutBody(command: ShopCheckout, delivery: ShopDelivery) {
  // The receipt must remain readable even if local basket storage is damaged. Validate before replay, not before receipt lookup.
  const basket: unknown = JSON.parse(command.basket);
  if (!isValidBasketHeader(basket)) throw new Error('invalid_shop_checkout');
  const first = basket[1][0];
  const legacyMode = Array.isArray(first) && first.length === 3;
  if (!basket[1].every(entry => isValidBasketEntry(entry, legacyMode))) throw new Error('invalid_shop_checkout');
  const [merchantId, entries] = basket as [number, Entry[]];
  // The saved delivery retains the exact terms version used at confirmation. Don't allow a versioned basket
  // to acquire a legacy total on recovery (or assign new terms to a valid pre-upgrade command).
  if (!matchesGoodsTerms(legacyMode, delivery.expectedGoodsAgorot)) throw new Error('invalid_shop_checkout');
  return {
    ...delivery, service: 'shop', merchantId, commandExpiresAt: command.commandExpiresAt,
    lines: entries.map(toCheckoutLine),
  };
}
