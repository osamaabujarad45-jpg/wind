// Wave 7: what a customer picks before an item with options enters the cart, and how a shop types those options.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lowestUnitAgorot, missingGroup, openingSelections, priceItemWithVariants, toggleOption } from '../src/shop-variants.ts';
import { filterMerchants } from '../src/merchant-catalogue.ts';
import { groupsFromDrafts, optionDrafts, renameDraft } from '../src/merchant-input.ts';

const option = (id, deltaAgorot = 0, available = true) => ({ id, nameAr: id, nameEn: id, deltaAgorot, available });
const size = { id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, minSelect: 1, maxSelect: 1, options: [option('small'), option('large', 600)] };
const extras = { id: 'extras', nameAr: 'إضافات', nameEn: 'Extras', required: false, minSelect: 0, maxSelect: 2, options: [option('garlic', 200), option('cheese', 400), option('pickles')] };
const groups = [size, extras];

// Nothing with an alternative is chosen for the customer.
assert.deepEqual(openingSelections(groups), []);
assert.equal(missingGroup(groups, [])?.id, 'size');
// The only possible answer is filled in; a sold-out alternative is not an answer.
const oneLeft = [{ ...size, options: [option('small'), option('large', 600, false)] }];
assert.deepEqual(openingSelections(oneLeft), [{ groupId: 'size', optionIds: ['small'] }]);
assert.equal(missingGroup(oneLeft, openingSelections(oneLeft)), null);

// One choice replaces the last; several stop at the limit; a second tap takes an extra back out.
let picked = toggleOption(groups, [], 'size', 'small');
picked = toggleOption(groups, picked, 'size', 'large');
assert.deepEqual(picked.find(s => s.groupId === 'size').optionIds, ['large']);
picked = toggleOption(groups, picked, 'extras', 'garlic');
picked = toggleOption(groups, picked, 'extras', 'cheese');
picked = toggleOption(groups, picked, 'extras', 'pickles');
assert.deepEqual([...picked.find(s => s.groupId === 'extras').optionIds].sort(), ['cheese', 'garlic'], 'a third extra is refused');
const priced = priceItemWithVariants(2500, groups, picked);
assert.equal(priced.ok && priced.unitAgorot, 2500 + 600 + 200 + 400);
picked = toggleOption(groups, picked, 'extras', 'garlic');
assert.deepEqual(picked.find(s => s.groupId === 'extras').optionIds, ['cheese']);

// "From" is the cheapest price that can really be ordered, and an item nobody can complete is sold out.
assert.equal(lowestUnitAgorot(2500, groups), 2500);
assert.equal(lowestUnitAgorot(2500, [{ ...size, options: [option('small', 300), option('large', 600)] }]), 2800);
assert.equal(lowestUnitAgorot(2500, [{ ...size, options: [option('small', 0, false)] }]), null);

// The shop's form: a round trip keeps the saved groups, prices are exact agorot, and gaps are named.
assert.deepEqual(groupsFromDrafts(optionDrafts(groups)), { groups });
const typed = optionDrafts([size]);
typed[0].options[1].extra = '6.50';
assert.equal(groupsFromDrafts(typed).groups[0].options[1].deltaAgorot, 650);
for (const bad of ['-1', 'abc', '1.234']) {
  typed[0].options[1].extra = bad;
  assert.deepEqual(groupsFromDrafts(typed), { missing: 'price' }, `extra price ${bad}`);
}
typed[0].options[1].extra = '';
typed[0].options[1].nameAr = typed[0].options[1].nameEn = ' ';
assert.deepEqual(groupsFromDrafts(typed), { missing: 'name' });

// One typed name serves both languages until the other gets its own.
let draft = renameDraft({ nameAr: '', nameEn: '' }, 'كبير', 'ar');
assert.deepEqual(draft, { nameAr: 'كبير', nameEn: 'كبير' });
draft = renameDraft(draft, 'Large', 'en');
assert.deepEqual(renameDraft(draft, 'كبير جداً', 'ar'), { nameAr: 'كبير جداً', nameEn: 'Large' });

// Shops that take orders now are listed first.
const store = (id, open) => ({ id, name: `shop ${id}`, category: 'grocery', open });
assert.deepEqual(filterMerchants([store(1, false), store(2, true), store(3, true), store(4, false)], 'all', '').map(m => m.id), [2, 3, 1, 4]);

// The captain never sees earnings for a price other than the one typed.
const offers = readFileSync(new URL('../src/offer-pricing-views.tsx', import.meta.url), 'utf8');
assert.match(offers, /const amount = \(value: number\) => priceOK \? money\(value\) : '—';/);
assert.equal((offers.match(/value=\{amount\(/g) ?? []).length, 3, 'price, fee and earnings all blank together');
console.log('Wave 7: item options for customers and shops, and honest offer earnings passed');
