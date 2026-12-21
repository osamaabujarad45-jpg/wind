// Wave 7: consent choices are explicit, priced, and bounded before the server payload is sent.
import assert from 'node:assert/strict';
import { evaluateBatchedChanges, priceItemWithVariants, resolveBatchedConsentOutcome, MAX_BATCH_CHANGES } from '../src/shop-variants.ts';

const groups = [{ id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, minSelect: 1, maxSelect: 1,
  options: [{ id: 'regular', nameAr: 'عادي', nameEn: 'Regular', deltaAgorot: 0, available: true }, { id: 'large', nameAr: 'كبير', nameEn: 'Large', deltaAgorot: 600, available: true }] }];
const variants = [{ groupId: 'size', optionIds: ['large'] }];
const priced = priceItemWithVariants(2300, groups, variants);
assert.equal(priced.ok && priced.unitAgorot, 2900);

const items = [{ lineId: 7, fromAgorot: 1500, toAgorot: 2900 }, { lineId: 8, fromAgorot: 2000, toAgorot: 2400 }];
const partial = resolveBatchedConsentOutcome({ currentGoodsAgorot: 5000, feesAgorot: 1000, ceilingAgorot: 30_000, minimumAgorot: 3000, items,
  decisions: { '7': 'approve', '8': 'decline' } });
assert.equal(partial.ok && partial.goodsAfterAgorot, 4400);
assert.equal(partial.ok && partial.belowMinimum, false);
assert.deepEqual(partial.ok && partial.approvedIds, [7]);
assert.deepEqual(partial.ok && partial.declinedIds, [8]);
const ask = (minimumAgorot, decisions) => resolveBatchedConsentOutcome({ currentGoodsAgorot: 5000, feesAgorot: 1000, ceilingAgorot: 30_000, minimumAgorot, items, decisions });
assert.equal(ask(4500, { '7': 'approve', '8': 'decline' }).belowMinimum, true, 'the card says so before the answer is sent');
assert.equal(ask(3000, { '7': 'approve' }).ok, false, 'every line needs an answer');

for (const decision of ['approve', 'decline']) {
  const result = resolveBatchedConsentOutcome({ currentGoodsAgorot: 5000, feesAgorot: 1000, ceilingAgorot: 30_000, minimumAgorot: 1000, items,
    decisions: { '7': decision, '8': decision } });
  assert.equal(result.ok, true);
}
assert.equal(evaluateBatchedChanges({ currentGoodsAgorot: 20_000, feesAgorot: 1000, ceilingAgorot: 30_000, minimumAgorot: 3000, capAgorot: 25_000,
  items: Array.from({ length: MAX_BATCH_CHANGES + 1 }, (_, i) => ({ lineId: i + 1, kind: 'substitution', policy: 'ask_first', fromAgorot: 100, toAgorot: 100 })) }).code, 'batch_too_large');
console.log('Wave 7: consent mapping, below-minimum preview and batch limits passed');
