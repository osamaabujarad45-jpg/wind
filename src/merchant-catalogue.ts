// Helpers for universal business & store catalogue management, search, starter sections, and quick opening-hour presets.
import type { Merchant, MerchantItem, ShopCategory } from './model';

export type StockFilter = 'all' | 'in' | 'out';

export const HOURS_PRESETS: readonly { id: string; open: string; close: string; allDay?: boolean }[] = [
  { id: 'morning', open: '08:00', close: '22:00' },
  { id: 'day', open: '09:00', close: '23:00' },
  { id: 'late', open: '10:00', close: '00:00' },
  { id: '24h', open: '00:00', close: '24:00', allDay: true },
];

const STARTER_SECTIONS: Record<ShopCategory, { ar: readonly string[]; en: readonly string[] }> = {
  restaurant: { ar: ['وجبات', 'ساندويشات', 'مشروبات', 'مقبلات'], en: ['Meals', 'Sandwiches', 'Drinks', 'Sides'] },
  grocery: { ar: ['خضار وفواكه', 'ألبان وأجبان', 'مواد تموينية', 'مشروبات'], en: ['Produce', 'Dairy', 'Pantry', 'Drinks'] },
  bakery: { ar: ['خبز', 'معجنات', 'حلويات', 'مشروبات'], en: ['Bread', 'Pastries', 'Sweets', 'Drinks'] },
  goods: { ar: ['الأكثر طلباً', 'مستلزمات يومية', 'عروض', 'أخرى'], en: ['Popular', 'Daily essentials', 'Offers', 'Other'] },
};

/** Normalizes Arabic letters (alef, ta marbuta, alif maqsura, diacritics, tatweel) and Latin case for fast search. */
export function normalizeSearch(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Allows shopkeepers to enter an item name in Arabic, English, or both; mirrors a single entered language for API compatibility. */
export function resolveItemNames(nameAr: string, nameEn: string): { nameAr: string; nameEn: string } | null {
  const ar = nameAr.trim();
  const en = nameEn.trim();
  if (!ar && !en) return null;
  return { nameAr: ar || en, nameEn: en || ar };
}

/** Suggests existing store sections first, then starter sections for the store's category when the catalogue is still small. */
export function sectionSuggestions(existing: readonly string[], category: ShopCategory | undefined, language: 'ar' | 'en'): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (label: string) => {
    const trimmed = label.trim();
    const key = normalizeSearch(trimmed);
    if (!trimmed || seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };
  for (const s of existing) push(s);
  if (out.length < 4) {
    const starters = STARTER_SECTIONS[category ?? 'goods'][language];
    for (const s of starters) push(s);
  }
  return out.slice(0, 8);
}

/** Filters a store's catalogue items by stock status, section, and normalized Arabic/English query. */
export function filterCatalogueItems(
  items: readonly MerchantItem[],
  query: string,
  stock: StockFilter = 'all',
  section = '',
): MerchantItem[] {
  const q = normalizeSearch(query);
  return items.filter(item => {
    if (stock === 'in' && !item.available) return false;
    if (stock === 'out' && item.available) return false;
    if (section && item.section !== section) return false;
    if (!q) return true;
    return normalizeSearch(item.nameAr).includes(q)
      || normalizeSearch(item.nameEn).includes(q)
      || normalizeSearch(item.section).includes(q);
  });
}

/** Filters stores by category and normalized Arabic/English store name. */
export function filterMerchants(
  merchants: readonly Merchant[],
  category: ShopCategory | 'all',
  query: string,
): Merchant[] {
  const q = normalizeSearch(query);
  return merchants.filter(m => {
    if (category !== 'all' && m.category !== category) return false;
    if (!q) return true;
    return normalizeSearch(m.name).includes(q);
  }).sort((a, b) => Number(b.open) - Number(a.open)); // a shop that can take the order comes first; the rest keep the server's order
}
