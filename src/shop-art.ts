// Which 3D object stands in for an item that has no photo of its own yet, read from the words the shop wrote.
// A starter item keeps the object it was offered with; anything else is matched by a word, then falls back to its shop's kind.
import type { ArtName } from './art';
import { normalizeSearch } from './merchant-catalogue';
import type { Merchant, MerchantItem } from './model';
import { shopKindByKey, shopKindForCategory, shopKinds, type ShopKind } from './shop-kinds';

export const kindOf = (merchant: Pick<Merchant, 'kind' | 'category'>): ShopKind => shopKindByKey(merchant.kind) ?? shopKindForCategory(merchant.category);

const offered = new Map<string, ArtName>();
for (const kind of shopKinds) for (const item of kind.starterItems) for (const name of [item.nameAr, item.nameEn]) {
  const key = normalizeSearch(name);
  if (!offered.has(key)) offered.set(key, item.art);
}

// The first word that appears wins, so the more telling ones come first ("chicken shawarma" is a shawarma).
const words: readonly [ArtName, readonly string[]][] = [
  ['shawarma', ['شاورما', 'شورما', 'shawarma', 'wrap', 'سندويش', 'ساندويش', 'sandwich', 'فلافل', 'falafel']],
  ['burger', ['برغر', 'برجر', 'همبرغر', 'burger']], ['pizza', ['بيتزا', 'pizza']], ['manakish', ['مناقيش', 'منقوشه', 'زعتر', 'manakish', 'manousheh']],
  ['knafeh', ['كنافه', 'knafeh', 'kunafa', 'بقلاوه', 'baklava', 'هريسه', 'نمورة', 'قطايف']], ['cake', ['كيك', 'كعكه', 'تورته', 'cake', 'torte']],
  ['kaak', ['كعك', 'kaak', 'سمسم', 'bagel']], ['fries', ['بطاطا مقليه', 'بطاطس مقليه', 'fries', 'chips']], ['pita', ['خبز', 'رغيف', 'pita', 'khubz', 'شراك', 'طابون']],
  ['bread', ['فينو', 'باغيت', 'صمون', 'كرواسون', 'bread', 'baguette', 'croissant', 'فطيره', 'معجنات']],
  ['cookie', ['بسكويت', 'كوكيز', 'معمول', 'cookie', 'biscuit']], ['chocolate', ['شوكولا', 'شوكلاته', 'chocolate', 'nutella', 'نوتيلا']],
  ['coffee', ['قهوه', 'اسبريسو', 'كابتشينو', 'لاتيه', 'نسكافيه', 'شاي', 'coffee', 'espresso', 'latte', 'cappuccino', 'tea']],
  ['juice', ['عصير', 'كوكتيل', 'سموذي', 'كولا', 'بيبسي', 'juice', 'smoothie', 'lemonade', 'cola', 'soda']], ['water', ['ماء', 'مياه', 'مي معدنيه', 'water']],
  ['milk', ['حليب', 'لبن', 'milk', 'yogurt', 'yoghurt', 'لبنه']], ['cheese', ['جبنه', 'جبن', 'cheese', 'حلوم']], ['eggs', ['بيض', 'egg']],
  ['oil', ['زيت', 'زيتون', 'oil', 'olive']], ['rice', ['ارز', 'رز', 'طحين', 'سكر', 'عدس', 'برغل', 'rice', 'flour', 'sugar', 'lentil']],
  ['tomato', ['بندوره', 'طماطم', 'tomato']], ['potato', ['بطاطا', 'بطاطس', 'potato']], ['banana', ['موز', 'banana']], ['apple', ['تفاح', 'apple']],
  ['produce', ['خضار', 'خضره', 'فواكه', 'خيار', 'بصل', 'ليمون', 'برتقال', 'جزر', 'خس', 'سلطه', 'salad', 'vegetable', 'fruit', 'cucumber', 'onion', 'lemon', 'orange']],
  ['chicken', ['دجاج', 'جاج', 'فروج', 'مسخن', 'chicken', 'wings', 'musakhan']], ['meat', ['لحم', 'لحمه', 'كباب', 'كفته', 'مشاوي', 'ستيك', 'meat', 'beef', 'lamb', 'kebab', 'kofta', 'steak']],
  ['headphones', ['سماع', 'headphone', 'earbud', 'earphone']], ['phone', ['هاتف', 'جوال', 'موبايل', 'شاحن', 'phone', 'charger', 'iphone', 'samsung']],
  ['shoes', ['حذاء', 'احذيه', 'بوط', 'كندره', 'صندل', 'shoe', 'sneaker', 'boot']], ['shirt', ['قميص', 'بلوزه', 'تيشيرت', 'بنطلون', 'بنطال', 'فستان', 'جاكيت', 'ملابس', 'shirt', 'dress', 'jacket', 'trousers', 'jeans', 'hoodie']],
  ['lamp', ['مصباح', 'لمبه', 'اضاءه', 'lamp', 'light', 'bulb']], ['flowers', ['ورد', 'زهور', 'باقه', 'flower', 'rose', 'bouquet']], ['gift', ['هديه', 'هدايا', 'لعبه', 'العاب', 'gift', 'toy']],
  ['books', ['كتاب', 'كتب', 'دفتر', 'قرطاسيه', 'قلم', 'book', 'notebook', 'pen']], ['bag', ['حقيبه', 'شنطه', 'bag', 'backpack']], ['clock', ['ساعه', 'watch', 'clock']], ['key', ['مفتاح', 'key']],
  ['bottle', ['شامبو', 'صابون', 'كريم', 'عطر', 'منظف', 'shampoo', 'soap', 'cream', 'perfume', 'detergent']],
];

/** The object for one item. A word counts only at the start of a word, so "pen" never answers for "open". */
export function itemArt(item: Pick<MerchantItem, 'nameAr' | 'nameEn'>, kind: ShopKind): ArtName {
  const names = [normalizeSearch(item.nameAr), normalizeSearch(item.nameEn)];
  for (const name of names) { const art = offered.get(name); if (art) return art; }
  const text = ` ${names.join(' ')} `.replace(/ ال/g, ' ');
  return words.find(([, list]) => list.some(word => text.includes(` ${normalizeSearch(word)}`)))?.[0] ?? kind.art;
}
