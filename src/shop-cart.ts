// The shop cart (DLV-02): one shop at a time, kept on the device so a failed place or a closed app keeps it (A11Y-14).
// The server prices the basket again at placing; this copy only shows the estimate and remembers the choices.
import { useSyncExternalStore } from 'react';
import { storage } from './storage';
import { isCity, isolate, lineAgorot, shopPolicies, type CityId, type Merchant, type MerchantItem, type ShopPolicy } from './model';
import { priceItemWithVariants, type VariantSelection } from './shop-variants.ts';

export type CartLine = {
  itemId: number; nameAr: string; nameEn: string; photo?: string; unitAgorot: number; byWeight: boolean; qtyMilli: number; policy: ShopPolicy;
  variants?: VariantSelection[]; selectionKey?: string; variantSummaryAr?: string; variantSummaryEn?: string;
};
export type Cart = { merchantId: number; merchantName: string; city: CityId; minOrderAgorot: number; deliveryFeeAgorot: number; serviceFeeAgorot: number;
  open?: boolean; prepMinutes?: number; busyExtraMinutes?: number; lines: CartLine[] };

// Builds before the per-account cart (APK vc64 and older) kept one basket for the whole device under this key, with
// no account on it. It is never read: the next account to open Shop may not be the one that filled it (a shared phone, a
// forced sign-out, a sign-out on an older build), so it is deleted instead.
const LEGACY_KEY = 'wind.shopCart.v1';
type CartScope = 'signed_out' | number;
let scope: CartScope = 'signed_out';
let legacyDropped = false;
let scopeVersion = 0;
let mutationSeq = 0;
let cart: Cart | null = null;
let loadPromise: Promise<void> | undefined;
let writes: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

const validUserId = (userId: unknown): number | null =>
  typeof userId === 'number' && Number.isSafeInteger(userId) && userId > 0 ? userId : null;
export const shopCartKey = (userId?: number | null) => {
  const id = validUserId(userId);
  return id !== null ? `wind.shopCart.v2.${id}` : null;
};
const activeKey = (current: CartScope) => current === 'signed_out' ? null : shopCartKey(current);

function applyScope(next: CartScope, notifyAsync = false) {
  if (next === scope) return;
  scope = next;
  scopeVersion++;
  mutationSeq++;
  cart = null;
  loadPromise = undefined;
  if (notifyAsync) queueMicrotask(emit);
  else emit();
}

/** Scope shop cart persistence to one signed-in account (or null when signed out) so shared devices never leak carts across accounts. */
export function setShopCartUser(userId: number | null) {
  const id = validUserId(userId);
  applyScope(id === null ? 'signed_out' : id);
}

/** Clear in-memory and persisted cart state on explicit sign-out so the next account on this device starts clean. */
export async function clearShopCartForSignOut(userId?: number | null): Promise<void> {
  const previousKey = activeKey(scope);
  const explicitId = validUserId(userId);
  const explicitKey = explicitId !== null ? shopCartKey(explicitId) : null;
  if (explicitKey) {
    if (scope === explicitId) applyScope('signed_out');
  } else {
    applyScope('signed_out');
  }
  const keys = new Set<string>([LEGACY_KEY]);
  if (explicitKey) keys.add(explicitKey);
  else if (previousKey) keys.add(previousKey);
  const write = writes.then(async () => {
    for (const key of keys) await storage.set(key, null).catch(() => {});
  });
  writes = write.catch(() => {});
  await writes;
}

const text = (s: unknown) => typeof s === 'string';
const agorot = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
/** Every field the cart screen reads, or the saved copy is dropped: a missing fee would show as NaN and a missing policy
 *  would place an order the server refuses, and an unknown city id makes city() undefined, so the screen's `[language]` read throws. save() never writes an empty cart.
 *  Adding a field? Backfill it here (`saved.x ?? default`) or move to a new KEY. */
const validVariants = (v: unknown): boolean => {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length === 0) return false;
  const seenGroups = new Set<string>();
  for (const sel of v) {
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
export function readCart(raw: unknown): Cart | null {
  const c = raw as Cart;
  return !!c && Number.isSafeInteger(c.merchantId) && text(c.merchantName) && isCity(c.city)
    && (c.open === undefined || typeof c.open === 'boolean')
    && [c.minOrderAgorot, c.deliveryFeeAgorot, c.serviceFeeAgorot].every(agorot) && Array.isArray(c.lines) && c.lines.length > 0
    && c.lines.every(l => !!l && Number.isSafeInteger(l.itemId) && text(l.nameAr) && text(l.nameEn) && agorot(l.unitAgorot)
      && typeof l.byWeight === 'boolean' && Number.isSafeInteger(l.qtyMilli) && l.qtyMilli > 0 && shopPolicies.includes(l.policy)
      && (l.photo === undefined || l.photo === null || text(l.photo))
      && validVariants(l.variants)
      && (l.selectionKey === undefined || text(l.selectionKey))
      && (l.variantSummaryAr === undefined || text(l.variantSummaryAr))
      && (l.variantSummaryEn === undefined || text(l.variantSummaryEn))) ? c : null;
}
/** Deletes the device-wide basket of older builds once per run, behind any queued write. */
function dropLegacy() {
  if (legacyDropped) return;
  legacyDropped = true;
  const drop = writes.then(() => storage.set(LEGACY_KEY, null));
  writes = drop.catch(() => {});
}
function load() {
  const current = scope;
  const version = scopeVersion;
  const seq = mutationSeq;
  const key = activeKey(current);
  dropLegacy();
  if (!key) return Promise.resolve();
  return loadPromise ??= (async () => {
    try {
      const saved = readCart(JSON.parse((await storage.get(key)) ?? 'null'));
      if (version === scopeVersion && seq === mutationSeq && saved) { cart = saved; emit(); }
    } catch { /* a damaged copy starts empty */ }
  })();
}
function save(next: Cart | null, required = false) {
  const current = scope;
  const version = scopeVersion;
  const key = activeKey(current);
  const previous = cart;
  const value = next?.lines.length ? next : null;
  if (!key) {
    if (cart !== null) { cart = null; emit(); }
    return Promise.resolve();
  }
  mutationSeq++;
  if (!required) { cart = value; emit(); }
  const write = writes.then(() => storage.set(key, value ? JSON.stringify(value) : null, required));
  writes = write.catch(() => {});
  if (!required) return writes;
  return write.then(() => { if (version === scopeVersion && cart === previous) { cart = value; emit(); } });
}

export function useCart(userId?: number | null) {
  if (userId !== undefined) {
    const id = validUserId(userId);
    applyScope(id === null ? 'signed_out' : id, true);
  }
  void load();
  return useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb); }, () => cart, () => cart);
}
export const cartGoods = (c: Cart | null) => (c?.lines ?? []).reduce((sum, l) => sum + lineAgorot(l.unitAgorot, l.qtyMilli), 0);
/** Another shop's item: the caller asks before clearing (DLV-02). */
export const otherShop = (merchantId: number) => !!cart && cart.merchantId !== merchantId;
export async function currentCart(userId?: number | null): Promise<Cart | null> {
  if (userId !== undefined) setShopCartUser(userId);
  await load();
  return cart;
}
/** What storage holds now, after this tab's queued writes: another tab may have changed the basket since this one loaded it.
 *  ponytail: no cross-tab lock, so a write landing between this read and the clear can still be lost; add a revision if that shows up. */
export async function storedCart(required = false, userId?: number | null): Promise<Cart | null> {
  if (userId !== undefined) setShopCartUser(userId);
  const version = scopeVersion;
  const key = activeKey(scope);
  if (!key) return null;
  await load();
  // An edit made while an earlier write drains queues its own write: wait for that one too, or storage still holds the older basket.
  let seq: number;
  do { seq = mutationSeq; await writes; } while (version === scopeVersion && seq !== mutationSeq);
  if (version !== scopeVersion) return cart;
  let stored: Cart | null = null;
  const raw = await storage.get(key, required).catch(error => {
    if (required) throw error;
    return null;
  });
  try { stored = readCart(JSON.parse(raw ?? 'null')); } catch { /* damaged: treat as empty */ }
  if (version === scopeVersion && seq === mutationSeq && JSON.stringify(stored) !== JSON.stringify(cart)) { cart = stored; emit(); }
  return version === scopeVersion && seq === mutationSeq ? stored : cart;
}
export const cartLineKey = (itemId: number, selectionKey = '') => `${itemId}::${selectionKey}`;

/** Sets an item's quantity (0 removes it). A weighed item steps by 250 g, a counted one by one. */
export function setQuantity(shop: Omit<Cart, 'lines'>, item: MerchantItem, qtyMilli: number) {
  const base: Cart = cart && cart.merchantId === shop.merchantId ? { ...cart, ...shop } : { ...shop, lines: [] };
  const lines = base.lines.filter(l => !(l.itemId === item.id && !l.selectionKey));
  if (qtyMilli > 0) {
    const old = base.lines.find(l => l.itemId === item.id && !l.selectionKey);
    lines.push({ itemId: item.id, nameAr: item.nameAr, nameEn: item.nameEn, ...(item.photo ? { photo: item.photo } : {}), unitAgorot: item.priceAgorot, byWeight: item.byWeight, qtyMilli,
      policy: old?.policy ?? 'ask_first' });
    lines.sort((a, b) => a.itemId - b.itemId || (a.selectionKey ?? '').localeCompare(b.selectionKey ?? ''));
  }
  save({ ...base, lines });
}

/** Updates quantity (or removes when <= 0) for an existing cart line by itemId + selectionKey, even if its variant option was later disabled. */
export function setLineQuantity(
  shop: Omit<Cart, 'lines'>,
  itemId: number,
  selectionKey: string,
  qtyMilli: number,
) {
  if (!cart || cart.merchantId !== shop.merchantId) return;
  const existing = cart.lines.find(l => l.itemId === itemId && (l.selectionKey ?? '') === selectionKey);
  if (!existing) return;
  const lines = cart.lines.filter(l => !(l.itemId === itemId && (l.selectionKey ?? '') === selectionKey));
  if (qtyMilli > 0) {
    lines.push({ ...existing, qtyMilli });
    lines.sort((a, b) => a.itemId - b.itemId || (a.selectionKey ?? '').localeCompare(b.selectionKey ?? ''));
  }
  save({ ...cart, ...shop, lines });
}

/** Sets quantity for an item with explicit variant selections, keeping distinct combinations as separate basket lines. */
export function setVariantQuantity(
  shop: Omit<Cart, 'lines'>,
  item: MerchantItem,
  variants: readonly VariantSelection[],
  qtyMilli: number,
): boolean {
  const groups = item.variantGroups ?? [];
  const priced = priceItemWithVariants(item.priceAgorot, groups, variants);
  if (!priced.ok) return false;
  const key = priced.selectionKey;
  const canonicalByGroup = new Map<string, string[]>();
  for (const chosen of priced.selected) {
    const list = canonicalByGroup.get(chosen.groupId) ?? [];
    list.push(chosen.optionId);
    canonicalByGroup.set(chosen.groupId, list);
  }
  const canonicalVariants: VariantSelection[] = [...canonicalByGroup.entries()].map(([groupId, optionIds]) => ({ groupId, optionIds }));
  const base: Cart = cart && cart.merchantId === shop.merchantId ? { ...cart, ...shop } : { ...shop, lines: [] };
  const lines = base.lines.filter(l => !(l.itemId === item.id && (l.selectionKey ?? '') === key));
  if (qtyMilli > 0) {
    const old = base.lines.find(l => l.itemId === item.id && (l.selectionKey ?? '') === key);
    lines.push({
      itemId: item.id,
      nameAr: item.nameAr,
      nameEn: item.nameEn,
      ...(item.photo ? { photo: item.photo } : {}),
      unitAgorot: priced.unitAgorot,
      byWeight: item.byWeight,
      qtyMilli,
      policy: old?.policy ?? 'ask_first',
      ...(canonicalVariants.length ? { variants: canonicalVariants } : {}),
      ...(key ? { selectionKey: key } : {}),
      ...(priced.summaryAr ? { variantSummaryAr: priced.summaryAr } : {}),
      ...(priced.summaryEn ? { variantSummaryEn: priced.summaryEn } : {}),
    });
    lines.sort((a, b) => a.itemId - b.itemId || (a.selectionKey ?? '').localeCompare(b.selectionKey ?? ''));
  }
  save({ ...base, lines });
  return true;
}

export function setPolicy(itemId: number, policy: ShopPolicy, selectionKey?: string) {
  if (cart) {
    save({
      ...cart,
      lines: cart.lines.map(l =>
        l.itemId === itemId && (selectionKey === undefined || (l.selectionKey ?? '') === selectionKey)
          ? { ...l, policy }
          : l),
    });
  }
}
export const clearCart = (required = false) => save(null, required);
/** "Order again" (DLV-18): the server's rebuilt lines replace the cart. */
export function replaceCart(next: Cart): boolean {
  const valid = readCart(next);
  if (!valid) return false;
  void save(valid);
  return true;
}
export const qtyOf = (c: Cart | null, itemId: number, selectionKey?: string) =>
  c?.lines
    .filter(l => l.itemId === itemId && (selectionKey === undefined || (l.selectionKey ?? '') === selectionKey))
    .reduce((sum, l) => sum + l.qtyMilli, 0) ?? 0;

export async function refreshCart(merchant: Merchant, items: MerchantItem[], current: () => boolean, language: 'ar' | 'en' = 'en') {
  const result = { changed: false, dropped: [] as string[], repriced: [] as string[], feesChanged: false };
  await load();
  if (!current() || !cart || cart.merchantId !== merchant.id || cart.city !== merchant.city) return result;
  const catalogue = new Map(items.filter(item => item.available).map(item => [item.id, item]));
  const lines = cart.lines.flatMap(line => {
    const item = catalogue.get(line.itemId);
    const lineName = isolate(language === 'ar' ? (line.nameAr || line.nameEn) : (line.nameEn || line.nameAr));
    if (!item || item.byWeight !== line.byWeight) { result.dropped.push(lineName); return []; }
    const groups = item.variantGroups ?? [];
    if (groups.length > 0 || (line.variants && line.variants.length > 0)) {
      if (groups.length === 0) { result.dropped.push(lineName); return []; }
      const priced = priceItemWithVariants(item.priceAgorot, groups, line.variants ?? []);
      if (!priced.ok) { result.dropped.push(lineName); return []; }
      const { photo: _photo, selectionKey: _sk, variantSummaryAr: _sa, variantSummaryEn: _se, ...rest } = line;
      if (priced.unitAgorot !== line.unitAgorot) { result.repriced.push(lineName); result.changed = true; }
      return [{
        ...rest,
        nameAr: item.nameAr,
        nameEn: item.nameEn,
        ...(item.photo ? { photo: item.photo } : {}),
        unitAgorot: priced.unitAgorot,
        ...(priced.selectionKey ? { selectionKey: priced.selectionKey } : {}),
        ...(priced.summaryAr ? { variantSummaryAr: priced.summaryAr } : {}),
        ...(priced.summaryEn ? { variantSummaryEn: priced.summaryEn } : {}),
      }];
    }
    const { photo: _photo, selectionKey: _sk, variantSummaryAr: _sa, variantSummaryEn: _se, variants: _v, ...plainRest } = line;
    if (item.priceAgorot !== line.unitAgorot) { result.repriced.push(lineName); result.changed = true; }
    return [{ ...plainRest, nameAr: item.nameAr, nameEn: item.nameEn, ...(item.photo ? { photo: item.photo } : {}), unitAgorot: item.priceAgorot }];
  });
  result.changed ||= result.dropped.length > 0 || cart.lines.length !== lines.length;
  result.feesChanged = cart.minOrderAgorot !== merchant.minOrderAgorot || cart.deliveryFeeAgorot !== merchant.deliveryFeeAgorot || cart.serviceFeeAgorot !== merchant.serviceFeeAgorot;
  result.changed ||= result.feesChanged;
  await save({ ...cart, merchantName: merchant.name, minOrderAgorot: merchant.minOrderAgorot,
    deliveryFeeAgorot: merchant.deliveryFeeAgorot, serviceFeeAgorot: merchant.serviceFeeAgorot, open: merchant.open, lines }, true);
  return result;
}
