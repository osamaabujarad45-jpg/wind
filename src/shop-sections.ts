export type ShopSectionLanguage = 'ar' | 'en';

const pairs: [string, string][] = [
  ['المخبوزات', 'Bakery'], ['مخبوزات', 'Bakery'], ['حلويات', 'Desserts'], ['Desserts', 'Desserts'],
  ['مشروبات', 'Drinks'], ['Drinks', 'Drinks'], ['بقالة', 'Groceries'], ['Groceries', 'Groceries'],
  ['ألبان', 'Dairy'], ['الألبان', 'Dairy'], ['معجنات', 'Pastries'], ['المعجنات', 'Pastries'],
  ['خضار', 'Produce'], ['فواكه', 'Fruit'], ['لحوم', 'Meat'], ['أجبان', 'Cheese'],
  ['وجبات', 'Meals'], ['Meals', 'Meals'], ['سلطات', 'Salads'], ['Salads', 'Salads'],
  ['فطور', 'Breakfast'], ['Breakfast', 'Breakfast'], ['غداء', 'Lunch'], ['Lunch', 'Lunch'],
  ['عشاء', 'Dinner'], ['Dinner', 'Dinner'], ['أخرى', 'Other'], ['Other', 'Other'],
];
const known = new Map<string, { ar: string; en: string }>();
for (const [ar, en] of pairs) {
  const value = { ar, en };
  known.set(ar.toLocaleLowerCase(), value);
  known.set(en.toLocaleLowerCase(), value);
}

/** Known bilingual labels follow the app language. Unknown merchant text is preserved verbatim. */
export function shopSectionLabel(section: string, language: ShopSectionLanguage): string {
  if (typeof section !== 'string') return section as unknown as string;
  return known.get(section.toLocaleLowerCase())?.[language] ?? section;
}
export const sectionLabel = shopSectionLabel;
const canonical = new Map<string, { ar: string; en: string }>();
for (const [ar, en] of pairs) if (!canonical.has(en.toLocaleLowerCase())) canonical.set(en.toLocaleLowerCase(), { ar, en });
export const knownShopSections = [...canonical.values()];
