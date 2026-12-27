// "Order again" for a shop order (DLV-18): only the server's single rebuild can attest to the historical selling basis.
import type { Cart } from './shop-cart.ts';
import type { MerchantItem, ShopPolicy } from './model.ts';
import { SHOP_BASKET_TERMS_VERSION } from './shop-order-contract.ts';

type ShopAgain = {
  merchant: { id: number; name: string; city: Cart['city']; open?: boolean; minOrderAgorot: number; deliveryFeeAgorot: number; serviceFeeAgorot: number };
  basketTermsVersion?: number;
  lines: { itemId: number; qtyMilli: number; policy: ShopPolicy; byWeight?: boolean }[];
  items?: MerchantItem[];
  changes: { itemId: number; nameAr: string; nameEn: string; kind: string; toAgorot: number | null; /** still sold, with choices to make again */ chooseAr?: string; chooseEn?: string; chooseFresh?: true }[];
};

/** One line per changed item for the cart's "what changed" note, or null when nothing changed. */
export function reorderChanges(again: Pick<ShopAgain, 'changes'>, language: string, unavailable: string, money: (shekels: number) => string, choose?: (group: string) => string) {
  return again.changes.length
    ? again.changes.map(change => `${language === 'ar' ? change.nameAr : change.nameEn}: ${change.kind === 'unavailable' ? choose && change.chooseAr ? choose((language === 'ar' ? change.chooseAr : change.chooseEn) ?? '') : unavailable : money((change.toAgorot ?? 0) / 100)}`).join('\n')
    : null;
}

/** A legacy response cannot attest to the original selling unit. Offer the real shop screen, never a guessed cart. */
export async function fetchReorder(orderId: number, post: <T>(path: string, body?: object) => Promise<T>) {
  const again = await post<ShopAgain>(`/orders/${orderId}/shop/again`, {});
  const { merchant } = again;
  if (!merchant || !Number.isSafeInteger(merchant.id) || merchant.id < 1) throw new Error('invalid_response');
  const chooseFresh = { kind: 'choose_fresh' as const, merchantId: merchant.id };
  if (again.basketTermsVersion !== SHOP_BASKET_TERMS_VERSION || !Array.isArray(again.items) || !Array.isArray(again.lines) || !Array.isArray(again.changes)) return chooseFresh;
  // A changed selling form with no named group must be chosen in the current shop, even in a mixed basket.
  // Do not replace the user's cart with an incomplete reconstruction.
  if (again.changes.some(change => change.chooseFresh === true)) return chooseFresh;
  const items = new Map(again.items.map(item => [item.id, item]));
  const lines: Cart['lines'] = [];
  for (const line of again.lines) {
    const item = items.get(line.itemId);
    if (!item?.available || typeof line.byWeight !== 'boolean' || item.byWeight !== line.byWeight) return chooseFresh;
    lines.push({ itemId: item.id, nameAr: item.nameAr, nameEn: item.nameEn, unitAgorot: item.priceAgorot,
      byWeight: item.byWeight, qtyMilli: line.qtyMilli, policy: line.policy });
  }
  // Nothing to put in the cart by itself, but the shop still sells it: go and choose, rather than "no items available".
  if (!lines.length && again.changes.some(change => change.chooseAr)) return chooseFresh;
  const cart: Cart = { merchantId: merchant.id, merchantName: merchant.name, city: merchant.city, minOrderAgorot: merchant.minOrderAgorot,
    deliveryFeeAgorot: merchant.deliveryFeeAgorot, serviceFeeAgorot: merchant.serviceFeeAgorot,
    ...(typeof merchant.open === 'boolean' && { open: merchant.open }), lines };
  return { kind: 'cart' as const, again, cart };
}
