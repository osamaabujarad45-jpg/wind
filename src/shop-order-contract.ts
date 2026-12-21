/** Additive shop terms carried by the existing health and order routes. */
export const SHOP_BASKET_TERMS_VERSION = 1 as const;
export const shopBasketTermsPath = '/health?protocol=1';
export type ShopGoodsTerms = { schemaVersion: typeof SHOP_BASKET_TERMS_VERSION; totalAgorot: number };
export const shopGoodsTerms = (totalAgorot: number): ShopGoodsTerms => ({ schemaVersion: SHOP_BASKET_TERMS_VERSION, totalAgorot });
export const isShopGoodsTerms = (value: unknown): value is ShopGoodsTerms => {
  const terms = value as Partial<ShopGoodsTerms> | null;
  return terms?.schemaVersion === SHOP_BASKET_TERMS_VERSION && typeof terms.totalAgorot === 'number'
    && Number.isSafeInteger(terms.totalAgorot) && terms.totalAgorot >= 0;
};
export const supportsShopBasketTerms = (health: unknown) => {
  const value = health as { ok?: unknown; protocol?: { shopBasketTerms?: unknown } } | null;
  return value?.ok === true && value.protocol?.shopBasketTerms === SHOP_BASKET_TERMS_VERSION;
};
