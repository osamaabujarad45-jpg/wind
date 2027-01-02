// Universal business & store usability regression tests:
// single-language item entry, section starter chips, catalogue/store Arabic-normalized search,
// 1-tap opening-hour presets, default prep-time editing, and pending-store quick setup links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  filterCatalogueItems,
  filterMerchants,
  HOURS_PRESETS,
  normalizeSearch,
  resolveItemNames,
  sectionSuggestions,
} from '../src/merchant-catalogue.ts';
import { minuteFromText } from '../src/model.ts';
import { copy } from '../src/copy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('normalizeSearch folds Arabic alef, ta marbuta, alif maqsura, diacritics, tatweel and Latin case', () => {
  assert.equal(normalizeSearch('  أَلْبَانٌ  '), 'البان');
  assert.equal(normalizeSearch('قهوة'), normalizeSearch('قهوه'));
  assert.equal(normalizeSearch('شاي أخضر'), normalizeSearch('شاي اخضر'));
  assert.equal(normalizeSearch('مخبزـالأمل'), 'مخبزالامل');
  assert.equal(normalizeSearch('  Fresh   BREAD '), 'fresh bread');
});

test('resolveItemNames allows Arabic-only, English-only, or bilingual item entry', () => {
  assert.equal(resolveItemNames('', ''), null);
  assert.equal(resolveItemNames('   ', '  '), null);
  assert.deepEqual(resolveItemNames('خبز طابون', ''), { nameAr: 'خبز طابون', nameEn: 'خبز طابون' });
  assert.deepEqual(resolveItemNames('', 'Cappuccino'), { nameAr: 'Cappuccino', nameEn: 'Cappuccino' });
  assert.deepEqual(resolveItemNames('كابتشينو', 'Cappuccino'), { nameAr: 'كابتشينو', nameEn: 'Cappuccino' });
});

test('sectionSuggestions prioritizes existing sections and adds category starters when catalogue is small', () => {
  const emptyRestAr = sectionSuggestions([], 'restaurant', 'ar');
  assert.deepEqual(emptyRestAr, ['وجبات', 'ساندويشات', 'مشروبات', 'مقبلات']);
  const emptyGoodsEn = sectionSuggestions([], 'goods', 'en');
  assert.deepEqual(emptyGoodsEn, ['Popular', 'Daily essentials', 'Offers', 'Other']);

  // Deduplicates normalized existing sections against starters
  const partialBakery = sectionSuggestions(['معجنات', 'كيك'], 'bakery', 'ar');
  assert.equal(partialBakery[0], 'معجنات');
  assert.equal(partialBakery[1], 'كيك');
  assert.equal(partialBakery.filter(s => s === 'معجنات').length, 1);
  assert.ok(partialBakery.includes('خبز'));

  // Once store has >= 4 sections, only its own sections are shown (capped at 8)
  const established = sectionSuggestions(['A', 'B', 'C', 'D', 'E'], 'grocery', 'en');
  assert.deepEqual(established, ['A', 'B', 'C', 'D', 'E']);
});

test('filterCatalogueItems filters by stock, section, and normalized Arabic/English query', () => {
  const items = [
    { id: 1, section: 'ألبان وأجبان', nameAr: 'لبن بلدي', nameEn: 'Labneh', priceAgorot: 1200, byWeight: false, available: true },
    { id: 2, section: 'مشروبات', nameAr: 'قهوة عربية', nameEn: 'Arabic Coffee', priceAgorot: 1500, byWeight: false, available: false },
    { id: 3, section: 'خبز', nameAr: 'خبز طابون', nameEn: 'Taboon Bread', priceAgorot: 500, byWeight: false, available: true },
  ];
  assert.deepEqual(filterCatalogueItems(items, '', 'in').map(i => i.id), [1, 3]);
  assert.deepEqual(filterCatalogueItems(items, '', 'out').map(i => i.id), [2]);
  assert.deepEqual(filterCatalogueItems(items, 'قهوه').map(i => i.id), [2]);
  assert.deepEqual(filterCatalogueItems(items, 'coffee').map(i => i.id), [2]);
  assert.deepEqual(filterCatalogueItems(items, 'البان').map(i => i.id), [1]);
  assert.deepEqual(filterCatalogueItems(items, '', 'all', 'خبز').map(i => i.id), [3]);
});

test('filterMerchants filters stores by category and normalized Arabic/English name', () => {
  const mk = (id, name, category) => ({
    id, name, category, city: 'tulkarm', point: { latitude: 32.31, longitude: 35.03 }, phone: null,
    status: 'active', pausedNew: false, open: true, minOrderAgorot: 2000, deliveryFeeAgorot: 1000,
    serviceFeeAgorot: 0, prepMinutes: 20, hours: [],
  });
  const stores = [
    mk(1, 'مخبز الأمل', 'bakery'),
    mk(2, 'قهوة النخبة', 'restaurant'),
    mk(3, 'صيدلية النور', 'goods'),
  ];
  assert.deepEqual(filterMerchants(stores, 'all', 'الامل').map(m => m.id), [1]);
  assert.deepEqual(filterMerchants(stores, 'all', 'قهوه').map(m => m.id), [2]);
  assert.deepEqual(filterMerchants(stores, 'goods', '').map(m => m.id), [3]);
  assert.deepEqual(filterMerchants(stores, 'bakery', 'قهوه').map(m => m.id), []);
});

test('HOURS_PRESETS produce valid server opening and closing minutes and 24h reaches 1440', () => {
  assert.equal(HOURS_PRESETS.length, 4);
  for (const preset of HOURS_PRESETS) {
    const open = minuteFromText(preset.open);
    const close = minuteFromText(preset.close);
    assert.ok(open >= 0 && open < 1440, `${preset.id} open valid`);
    assert.ok(close >= 0 && close <= 1440, `${preset.id} close valid`);
    assert.notEqual(open, close, `${preset.id} open and close differ`);
  }
  const allDay = HOURS_PRESETS.find(p => p.allDay);
  assert.ok(allDay, '24h preset exists');
  assert.equal(minuteFromText(allDay.open), 0);
  assert.equal(minuteFromText(allDay.close), 1440, '24h close is 24:00 (1440) so 23:59 stays open and all-day label shows');
});

test('copy parity and screen wiring across merchant and customer store screens', () => {
  for (const key of ['merchantSaveAndAdd', 'merchantSearchItems', 'shopSearch', 'merchantHours24', 'merchantNamesNeeded']) {
    assert.equal(typeof copy.ar[key], 'string', `missing ar.${key}`);
    assert.equal(typeof copy.en[key], 'string', `missing en.${key}`);
  }

  const catalogue = read('src/app/merchant/catalogue.tsx');
  const itemForm = read('src/merchant-item-form.tsx');
  assert.match(itemForm, /resolveItemNames\(nameAr, nameEn\)/);
  assert.match(itemForm, /sectionSuggestions\(existingSections, kind\.category, language\)/);
  assert.match(itemForm, /title=\{c\.merchantSaveAndAdd\}/);
  assert.match(catalogue, /filterCatalogueItems\(allItems \?\? \[\], query, stockFilter\)/);

  const settings = read('src/merchant-settings.tsx');
  const hoursEditor = read('src/merchant-hours.tsx');
  assert.match(settings, /MerchantHoursEditor/);
  assert.match(hoursEditor, /days\.map/);
  assert.match(settings, /export function MerchantHours[\s\S]*?const shopProfile = me\?\.accountProfile\?\.mode === 'shop'/);
  assert.match(settings, /!merchant\.hours\.length \? \(shopProfile \? c\.merchantBusyNone : c\.merchantHours24\)/);
  assert.equal(copy.ar.merchantBusyNone, 'بدون');
  assert.equal(copy.en.merchantBusyNone, 'None');
  assert.equal(copy.ar.merchantHours24, '24 ساعة');
  assert.equal(copy.en.merchantHours24, '24 hours');
  assert.match(settings, /export function MerchantPrep/);
  assert.match(settings, /min=\{1\} max=\{180\} step=\{5\}/, 'prep stepper preserves full server range 1..180');
  assert.match(settings, /api\('\/merchant\/settings', \{ prepMinutes: minutes \}\)/);

  const merchantShop = read('src/app/merchant/shop.tsx');
  assert.match(merchantShop, /<MerchantTerms merchant=\{merchant\} \/>/);
  assert.match(merchantShop, /label: c\.adminShopMin, value: money\(merchant\.minOrderAgorot \/ 100\)/);
  assert.match(merchantShop, /label: c\.adminShopFee, value: money\(merchant\.deliveryFeeAgorot \/ 100\)/);
  assert.match(merchantShop, /if \(merchant\.serviceFeeAgorot > 0\).*label: c\.adminShopService, value: money\(merchant\.serviceFeeAgorot \/ 100\)/);
  assert.match(merchantShop, /if \(merchant\.commissionBps !== undefined\).*label: c\.adminShopCommission, value: ltr\(`\$\{merchant\.commissionBps \/ 100\}%`\)/);
  assert.match(merchantShop, /<MerchantPrep merchant=\{merchant\} reload=\{reload\} open=\{open\.prep\}/);
  assert.match(hoursEditor, /<Choices/);
  assert.doesNotMatch(merchantShop, /<Txt[^>]*>\{isolate\(merchant\.name\)\}<\/Txt>/);
  for (const key of ['hours', 'days', 'prep', 'photo']) assert.match(merchantShop, new RegExp(`${key}: false`), `${key} is closed at rest`);
  assert.match(merchantShop, /<View style=\{open\.photo \? undefined : \{ display: 'none' \}\}><PhotoField/, 'shop photo field stays mounted while collapsed');
  assert.doesNotMatch(merchantShop, /\{open\.photo && <PhotoField/, 'shop photo field is not conditionally mounted');

  const merchantIndex = read('src/app/merchant/index.tsx');
  assert.match(merchantIndex, /merchant\.status === 'pending'/);
  assert.doesNotMatch(merchantIndex, /router\.push\('\/merchant\/catalogue'\)/, 'catalogue stays on My shop, outside the counter');
  assert.doesNotMatch(merchantIndex, /<MerchantBusy/);

  const merchantOrder = read('src/app/merchant/order\/\[id\]\.tsx');
  assert.match(merchantOrder, /s\.captainName && \(order\.status === 'assigned' \|\| order\.status === 'at_pickup'\) && [\s\S]{0,60}<PersonRow title=\{c\[order\.status\]\} name=\{s\.captainName\}/,
    'the shop sees which captain comes for the order and when they are here');
  assert.doesNotMatch(merchantOrder, /order\.driver(?:Phone|Name|Plate|Vehicle)/, 'captain identity comes only from the scoped display name');
  assert.match(merchantOrder, /const savedPrep = shop \? prepNow\(shop\.prepMinutes, shop\.busyExtraMinutes \?\? 0/, 'the offered minutes include the extra time the shop set');
  assert.match(merchantOrder, /min=\{1\} max=\{180\} step=\{5\}/, 'order accept stepper preserves full server range 1..180');
  assert.match(merchantOrder, /shop \|\| prepChoice !== null \? \{ prepMinutes: prep \} : \{\}/,
    'accept omits prepMinutes while /merchant is still loading so the server uses saved prep_minutes');

  const shopIndex = read('src/app/shop/index.tsx');
  assert.match(shopIndex, /filterMerchants\(all \?\? \[\], 'all', query\)\.filter\(shop => !kind \|\| kindOf\(shop\)\.key === kind\)/, 'the shared search, then the kind chosen by its picture');

  const shopStore = read('src/app/shop\/\[id\]\.tsx');
  assert.match(shopStore, /filterState\.forId === id \? filterState\.query : ''/, 'store search resets when route id changes');
  assert.match(shopStore, /filterState\.forId === id \? filterState\.section : ''/, 'store section filter resets when route id changes');
  assert.match(shopStore, /filterCatalogueItems\(data\?\.items \?\? \[\], query, 'all', activeSection\)/);
  assert.match(shopStore, /label=\{c\.merchantSection\}/);
});
