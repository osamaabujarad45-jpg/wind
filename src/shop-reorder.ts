// "Order again" for a shop order (DLV-18): the server rebuilds the lines from today's prices and stock; the cart is rebuilt here
// with today's items and what changed is named. It never places by itself. Pure, so the order screen and the receipt share it.
import type { Cart } from './shop-cart.ts';
import type { MerchantItem, ShopPolicy } from './model.ts';

export type ShopAgain = {
  merchant: { id: number; name: string; city: Cart['city']; minOrderAgorot: number; deliveryFeeAgorot: number; serviceFeeAgorot: number };
  lines: { itemId: number; qtyMilli: number; policy: ShopPolicy }[];
  changes: { itemId: number; nameAr: string; nameEn: string; kind: string; toAgorot: number | null }[];
};

/** The cart for the rebuilt lines. A line whose item is no longer listed is left out. */
export function reorderCart(again: ShopAgain, items: readonly MerchantItem[]): Cart {
  const { merchant } = again;
  return { merchantId: merchant.id, merchantName: merchant.name, city: merchant.city, minOrderAgorot: merchant.minOrderAgorot,
    deliveryFeeAgorot: merchant.deliveryFeeAgorot, serviceFeeAgorot: merchant.serviceFeeAgorot,
    lines: again.lines.flatMap(line => {
      const item = items.find(candidate => candidate.id === line.itemId);
      return item ? [{ itemId: item.id, nameAr: item.nameAr, nameEn: item.nameEn, unitAgorot: item.priceAgorot, byWeight: item.byWeight,
        qtyMilli: line.qtyMilli, policy: line.policy }] : [];
    }) };
}

/** One line per changed item for the cart's "what changed" note, or null when nothing changed. */
export function reorderChanges(again: Pick<ShopAgain, 'changes'>, language: string, unavailable: string, money: (shekels: number) => string) {
  return again.changes.length
    ? again.changes.map(change => `${language === 'ar' ? change.nameAr : change.nameEn}: ${change.kind === 'unavailable' ? unavailable : money((change.toAgorot ?? 0) / 100)}`).join('\n')
    : null;
}

/** Asks for the rebuild and the shop's current items. */
export async function fetchReorder(orderId: number, post: <T>(path: string, body?: object) => Promise<T>) {
  const again = await post<ShopAgain>(`/orders/${orderId}/shop/again`, {});
  const { items } = await post<{ items: MerchantItem[] }>(`/shop/merchants/${again.merchant.id}`);
  return { again, cart: reorderCart(again, items) };
}
