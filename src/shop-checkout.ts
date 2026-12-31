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

const validCheckoutVariants = (raw: unknown): raw is VariantSelection[] => {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  const seenGroups = new Set<string>();
  for (const sel of raw) {
    if (!sel || typeof sel !== 'object') return false;
    const { groupId, optionIds } = sel as VariantSelection;
    if (typeof groupId !== 'string' || !groupId.trim() || seenGroups.has(groupId)) return false;
    seenGroups.add(groupId);
    if (!Array.isArray(optionIds) || optionIds.length === 0) return false;
    const seenOpts = new Set<string>();
    for (const o of optionIds) {
      if (typeof o !== 'string' || !o.trim() || seenOpts.has(o)) return false;
      seenOpts.add(o);
    }
  }
  return true;
};

// The original three-field identity is retained for commands already sent by installed clients. New commands freeze
// exactly the displayed selling price, unit, and any variant selections too: a reboot/retry must never acquire a fresh quote.
const quotedBasketIdentity = (cart: QuotedBasket) => JSON.stringify([cart.merchantId, cart.lines.map(l =>
  l.variants && l.variants.length > 0
    ? [l.itemId, l.qtyMilli, l.policy, l.unitAgorot, l.byWeight, l.variants]
    : [l.itemId, l.qtyMilli, l.policy, l.unitAgorot, l.byWeight])]);
export const matchesShopCheckout = (command: ShopCheckout, cart: QuotedBasket) =>
  command.basket === quotedBasketIdentity(cart)
  || (!cart.lines.some(l => l.variants && l.variants.length > 0) && command.basket === basketIdentity(cart));

export function newShopCheckout(cart: QuotedBasket, now = Date.now() + serverOffset()): ShopCheckout {
  return { basket: quotedBasketIdentity(cart), requestId: newRequestId(), commandExpiresAt: now + BOOKING_COMMAND_TTL_MS };
}

export function readShopCheckout(raw: string | null): ShopCheckout | null {
  if (raw === null) return null;
  const saved = JSON.parse(raw) as ShopCheckout | null;
  if (!saved || typeof saved.basket !== 'string' || typeof saved.requestId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saved.requestId)
    || !Number.isSafeInteger(saved.commandExpiresAt)) throw new Error('invalid_shop_checkout');
  return saved;
}

export function readShopDelivery(raw: unknown, requestId: string): ShopDelivery | null {
  if (!raw || typeof raw !== 'object') return null;
  const delivery = raw as Partial<ShopDelivery>;
  const point = delivery.dropoffPoint;
  if (delivery.requestId !== requestId || (!Number.isSafeInteger(delivery.expectedGoodsAgorot) && !isShopGoodsTerms(delivery.expectedGoodsAgorot))
    || [delivery.expectedDeliveryFeeAgorot, delivery.expectedServiceFeeAgorot].some(fee => fee !== undefined && (!Number.isSafeInteger(fee) || fee < 0))
    || delivery.agreeLimit === undefined || typeof delivery.agreeLimit !== 'number' || !Number.isFinite(delivery.agreeLimit) || delivery.agreeLimit < 0 || delivery.agreeLimit > 0.5
    || !isCity(delivery.dropoffCity) || !point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)
    || typeof delivery.dropoffNote !== 'string' || delivery.dropoffNote.length < 3 || delivery.dropoffNote.length > 200
    || (delivery.detail !== undefined && (typeof delivery.detail !== 'string' || delivery.detail.length > 300))
    || typeof delivery.contact !== 'string' || normalizePhone(delivery.contact) !== delivery.contact
    || (delivery.paymentMethod !== undefined && !isPaymentRailId(delivery.paymentMethod))) return null;
  return delivery as ShopDelivery;
}

export function shopCheckoutBody(command: ShopCheckout, delivery: ShopDelivery) {
  // The receipt must remain readable even if local basket storage is damaged. Validate before replay, not before receipt lookup.
  const basket = JSON.parse(command.basket);
  const firstLen = Array.isArray(basket?.[1]) ? basket[1][0]?.length : undefined;
  const legacyMode = firstLen === 3;
  if (!Array.isArray(basket) || !Number.isSafeInteger(basket[0]) || !Array.isArray(basket[1]) || !basket[1].length
    || !basket[1].every((e: unknown) => Array.isArray(e) && Number.isSafeInteger(e[0])
      && Number.isSafeInteger(e[1]) && typeof e[2] === 'string'
      && (legacyMode
        ? e.length === 3
        : ((e.length === 5 || (e.length === 6 && validCheckoutVariants(e[5])))
          && Number.isSafeInteger(e[3]) && e[3] >= 0 && typeof e[4] === 'boolean'))))
    throw new Error('invalid_shop_checkout');
  const [merchantId, entries] = basket as [number, Entry[]];
  // The saved delivery retains the exact terms version used at confirmation. Don't allow a versioned basket
  // to acquire a legacy total on recovery (or assign new terms to a valid pre-upgrade command).
  if (!legacyMode ? !isShopGoodsTerms(delivery.expectedGoodsAgorot) : !Number.isSafeInteger(delivery.expectedGoodsAgorot))
    throw new Error('invalid_shop_checkout');
  return {
    ...delivery, service: 'shop', merchantId, commandExpiresAt: command.commandExpiresAt,
    lines: entries.map(([itemId, qtyMilli, policy, expectedUnitAgorot, expectedByWeight, variants]) => ({ itemId, qtyMilli, policy,
      ...(expectedUnitAgorot !== undefined && { expectedUnitAgorot, expectedByWeight }),
      ...(variants !== undefined && { variants }) })),
  };
}
