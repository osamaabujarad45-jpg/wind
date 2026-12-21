// Wave 5 Step 2: Store Marketplace Item Variants / Modifier Groups & Batched Substitutions.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluateBatchedChanges,
  formatVariantSummary,
  priceItemWithVariants,
  resolveBatchedConsentOutcome,
  validateVariantGroups,
} from '../src/shop-variants.ts';
import { apiCaller } from './support/api.mjs';

// ---------- Part 1: Pure Item Variant & Modifier Group Engine ----------
const sampleGroups = [
  {
    id: 'size',
    nameAr: 'الحجم',
    nameEn: 'Size',
    required: true,
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: 'regular', nameAr: 'عادي', nameEn: 'Regular', deltaAgorot: 0, available: true },
      { id: 'large', nameAr: 'كبير', nameEn: 'Large', deltaAgorot: 600, available: true },
      { id: 'family', nameAr: 'عائلي', nameEn: 'Family', deltaAgorot: 1500, available: false },
    ],
  },
  {
    id: 'addons',
    nameAr: 'إضافات',
    nameEn: 'Add-ons',
    required: false,
    minSelect: 0,
    maxSelect: 2,
    options: [
      { id: 'garlic', nameAr: 'ثوم إضافي', nameEn: 'Extra Garlic', deltaAgorot: 200, available: true },
      { id: 'cheese', nameAr: 'جبنة', nameEn: 'Cheese', deltaAgorot: 450, available: true },
      { id: 'pickles', nameAr: 'مخلل', nameEn: 'Pickles', deltaAgorot: 100, available: true },
    ],
  },
];

const validGroups = validateVariantGroups(sampleGroups);
assert.equal(validGroups.ok, true);

// Reject phone PII, negative delta, invalid cardinality, and duplicate group IDs.
assert.equal(validateVariantGroups([{ ...sampleGroups[0], nameAr: 'اتصل 0599123456' }]).ok, false);
assert.equal(validateVariantGroups([{ ...sampleGroups[0], options: [{ ...sampleGroups[0].options[0], deltaAgorot: -50 }] }]).ok, false);
assert.equal(validateVariantGroups([{ ...sampleGroups[0], required: true, minSelect: 0 }]).ok, false);
assert.equal(validateVariantGroups([sampleGroups[0], sampleGroups[0]]).ok, false);

// Canonical deterministic pricing & selectionKey independent of input ordering.
const p1 = priceItemWithVariants(2200, sampleGroups, [
  { groupId: 'addons', optionIds: ['cheese', 'garlic'] },
  { groupId: 'size', optionIds: ['large'] },
]);
const p2 = priceItemWithVariants(2200, sampleGroups, [
  { groupId: 'size', optionIds: ['large'] },
  { groupId: 'addons', optionIds: ['garlic', 'cheese'] },
]);
assert.equal(p1.ok, true);
assert.equal(p2.ok, true);
if (p1.ok && p2.ok) {
  assert.equal(p1.deltaAgorot, 1250);
  assert.equal(p1.unitAgorot, 3450);
  assert.equal(p1.selectionKey, 'size:large|addons:garlic,cheese');
  assert.equal(p1.selectionKey, p2.selectionKey);
  assert.equal(p1.summaryAr, 'كبير · ثوم إضافي · جبنة');
  assert.equal(p1.summaryEn, 'Large · Extra Garlic · Cheese');
  assert.equal(formatVariantSummary(p1.selected, 'ar'), p1.summaryAr);
}

// Reject missing required group, unavailable option, duplicate option, and >maxSelect.
assert.deepEqual(priceItemWithVariants(2200, sampleGroups, []), { ok: false, code: 'min_select_not_met', groupId: 'size' });
assert.deepEqual(
  priceItemWithVariants(2200, sampleGroups, [{ groupId: 'size', optionIds: ['family'] }]),
  { ok: false, code: 'option_unavailable', groupId: 'size', optionId: 'family' },
);
assert.deepEqual(
  priceItemWithVariants(2200, sampleGroups, [
    { groupId: 'size', optionIds: ['regular'] },
    { groupId: 'addons', optionIds: ['garlic', 'garlic'] },
  ]),
  { ok: false, code: 'duplicate_option', groupId: 'addons', optionId: 'garlic' },
);
assert.deepEqual(
  priceItemWithVariants(2200, sampleGroups, [
    { groupId: 'size', optionIds: ['regular'] },
    { groupId: 'addons', optionIds: ['garlic', 'cheese', 'pickles'] },
  ]),
  { ok: false, code: 'max_select_exceeded', groupId: 'addons' },
);

// ---------- Part 2: Pure Batched Substitution Evaluator ----------
const evalCeiling = evaluateBatchedChanges({
  currentGoodsAgorot: 8000,
  feesAgorot: 1200,
  ceilingAgorot: 10_000,
  minimumAgorot: 3000,
  capAgorot: 9500,
  items: [{ lineId: 1, kind: 'substitution', policy: 'ask_first', fromAgorot: 1000, toAgorot: 3500 }],
});
assert.equal(evalCeiling.ok && evalCeiling.outcome, 'refuse_ceiling');

const evalPauseAsk = evaluateBatchedChanges({
  currentGoodsAgorot: 6000,
  feesAgorot: 1200,
  ceilingAgorot: 30_000,
  minimumAgorot: 3000,
  capAgorot: 7500,
  items: [
    { lineId: 1, kind: 'substitution', policy: 'ask_first', fromAgorot: 1500, toAgorot: 1600 },
    { lineId: 2, kind: 'removal', policy: 'remove', fromAgorot: 1000, toAgorot: 0 },
  ],
});
assert.equal(evalPauseAsk.ok && evalPauseAsk.outcome, 'pause');
assert.equal(evalPauseAsk.ok && evalPauseAsk.goodsAfterAgorot, 5100);

const evalBelowMin = evaluateBatchedChanges({
  currentGoodsAgorot: 4000,
  feesAgorot: 1200,
  ceilingAgorot: 30_000,
  minimumAgorot: 3000,
  capAgorot: 5000,
  items: [
    { lineId: 1, kind: 'removal', policy: 'remove', fromAgorot: 1500, toAgorot: 0 },
    { lineId: 2, kind: 'removal', policy: 'remove', fromAgorot: 500, toAgorot: 0 },
  ],
});
assert.equal(evalBelowMin.ok && evalBelowMin.outcome, 'below_minimum');

assert.equal(
  evaluateBatchedChanges({
    currentGoodsAgorot: 6000,
    feesAgorot: 1200,
    ceilingAgorot: 30_000,
    minimumAgorot: 3000,
    capAgorot: 7500,
    items: [{ lineId: 1, kind: 'substitution', policy: 'remove', fromAgorot: 1500, toAgorot: 1500 }],
  }).ok,
  false,
);

const partialEval = resolveBatchedConsentOutcome({
  currentGoodsAgorot: 6000,
  feesAgorot: 1200,
  ceilingAgorot: 30_000,
  minimumAgorot: 3000,
  items: [
    { lineId: 10, fromAgorot: 1500, toAgorot: 2000 },
    { lineId: 11, fromAgorot: 1500, toAgorot: 1800 },
  ],
  decisions: { '10': 'approve', '11': 'decline' },
});
assert.equal(partialEval.ok, true);
if (partialEval.ok) {
  assert.equal(partialEval.goodsAfterAgorot, 5000);
  assert.deepEqual(partialEval.approvedIds, [10]);
  assert.deepEqual(partialEval.declinedIds, [11]);
  assert.equal(partialEval.belowMinimum, false);
}
assert.equal(
  resolveBatchedConsentOutcome({
    currentGoodsAgorot: 6000,
    feesAgorot: 1200,
    ceilingAgorot: 30_000,
    minimumAgorot: 3000,
    items: [{ lineId: 10, fromAgorot: 1500, toAgorot: 2000 }],
    decisions: {},
  }).ok,
  false,
);
// Safe-integer non-negative guards & enum validation in batch evaluators.
assert.equal(
  resolveBatchedConsentOutcome({
    currentGoodsAgorot: 6000,
    feesAgorot: 1200,
    ceilingAgorot: 30_000,
    minimumAgorot: 3000,
    items: [{ lineId: 10, fromAgorot: -500, toAgorot: 2000 }],
    decisions: { '10': 'approve' },
  }).ok,
  false,
);
assert.equal(
  resolveBatchedConsentOutcome({
    currentGoodsAgorot: 6000,
    feesAgorot: 1200,
    ceilingAgorot: 30_000,
    minimumAgorot: 3000,
    items: [{ lineId: 10, fromAgorot: 15.5, toAgorot: 2000 }],
    decisions: { '10': 'approve' },
  }).ok,
  false,
);
assert.equal(
  evaluateBatchedChanges({
    currentGoodsAgorot: 6000,
    feesAgorot: 1200,
    ceilingAgorot: 30_000,
    minimumAgorot: 3000,
    capAgorot: 7500,
    items: [{ lineId: 1, kind: 'bogus', policy: 'similar', fromAgorot: 1000, toAgorot: 1000 }],
  }).ok,
  false,
);

// ---------- Part 3: Live HTTP Batched Substitutions & Partial Consent ----------
const dir = mkdtempSync(join(tmpdir(), 'wind-w5-shop-batch-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
process.env.WIND_SHOP_TOWN = 'ramallah';
process.env.WIND_ACCOUNT_PROFILES = '0';

const { server, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = () => `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(base);

try {
  const admin = await call('/auth/register', { body: { phone: '0599520001', name: 'Admin W5', password: 'secret-w5-password' } });
  await promote('0599520001');
  admin.token = (await call('/auth/login', { body: { phone: '0599520001', password: 'secret-w5-password' } })).token;

  const owner = await call('/auth/register', { body: { phone: '0599520002', name: 'Baker W5', password: 'secret-w5-password' } });
  const buyer = await call('/auth/register', { body: { phone: '0599520003', name: 'Buyer W5', password: 'secret-w5-password' } });

  const applied = await call('/merchant/apply', {
    token: owner.token,
    body: {
      name: 'W5 Market',
      category: 'grocery',
      city: 'ramallah',
      point: { latitude: 31.9038, longitude: 35.2034 },
      phone: '0599520002',
      licenceNo: 'RAM-W5-2',
      licenceExpiresAt: Date.now() + 30 * 86_400_000,
    },
  });
  const merchantId = applied.merchant.id;
  await call(`/admin/merchants/${merchantId}`, {
    token: admin.token,
    body: { status: 'active', minOrderAgorot: 3000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200 },
  });

  const bread = await call('/merchant/items', { token: owner.token, body: { section: 'Bakery', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 1500, byWeight: false } });
  const milk = await call('/merchant/items', { token: owner.token, body: { section: 'Dairy', nameAr: 'حليب', nameEn: 'Milk', priceAgorot: 2000, byWeight: false } });
  const oil = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'زيت', nameEn: 'Oil', priceAgorot: 2500, byWeight: false } });
  const milkAlt = await call('/merchant/items', { token: owner.token, body: { section: 'Dairy', nameAr: 'حليب طازج', nameEn: 'Fresh Milk', priceAgorot: 2400, byWeight: false } });
  const oilAlt = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'زيت زيتون', nameEn: 'Olive Oil', priceAgorot: 2800, byWeight: false } });
  const luxury = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'سلة فاخرة', nameEn: 'Luxury Hamper', priceAgorot: 90_000, byWeight: false } });

  const placeOrder = async (lines) => {
    const order = await call('/orders', {
      token: buyer.token,
      body: {
        service: 'shop',
        merchantId,
        lines,
        dropoffCity: 'ramallah',
        dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
        dropoffNote: 'Al Manara Square',
        contact: buyer.user.phone,
        basketTermsVersion: 'shop-basket-v1',
        acceptTerms: true,
      },
    });
    await call(`/merchant/orders/${order.id}/accept`, { token: owner.token, body: { prepMinutes: 20 } });
    return call(`/merchant/orders/${order.id}/preparing`, { token: owner.token, body: {} });
  };

  // 1. Authz: anonymous -> 401, non-merchant buyer -> 403.
  const order1 = await placeOrder([
    { itemId: bread.id, qtyMilli: 1000, policy: 'remove' },
    { itemId: milk.id, qtyMilli: 1000, policy: 'ask_first' },
    { itemId: oil.id, qtyMilli: 1000, policy: 'ask_first' },
  ]);
  await call(`/merchant/orders/${order1.id}/changes/batch`, { body: { changes: [] }, expect: 401 });
  await call(`/merchant/orders/${order1.id}/changes/batch`, { token: buyer.token, body: { changes: [] }, expect: 403 });

  const lineMilk1 = order1.shop.lines.find(l => l.itemId === milk.id);
  const lineOil1 = order1.shop.lines.find(l => l.itemId === oil.id);

  // 2. Over-ceiling batch rejected atomically (409 over_cash_ceiling), order remains preparing with unchanged total.
  const overErr = await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lineMilk1.id, substituteItemId: luxury.id, qtyMilli: 1000 },
        { lineId: lineOil1.id, remove: true },
      ],
    },
    expect: 409,
  });
  assert.equal(overErr.error, 'over_cash_ceiling');
  const afterOver = await call(`/orders/${order1.id}`, { token: owner.token });
  assert.equal(afterOver.shop.state, 'preparing');
  assert.equal(afterOver.shop.goodsAgorot, 1500 + 2000 + 2500);

  // Duplicate lineId and non-number lineId rejected with 400.
  await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: { changes: [{ lineId: lineMilk1.id, remove: true }, { lineId: lineMilk1.id, remove: true }] },
    expect: 400,
  });
  await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: { changes: [{ lineId: true, remove: true }] },
    expect: 400,
  });

  // 3. Consolidated batched pause (2 ask_first substitutions in ONE consent prompt) + partial customer decision.
  const paused = await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lineMilk1.id, substituteItemId: milkAlt.id, qtyMilli: 1000 },
        { lineId: lineOil1.id, substituteItemId: oilAlt.id, qtyMilli: 1000 },
      ],
    },
  });
  assert.equal(paused.shop.state, 'awaiting_approval');
  assert.equal(paused.shop.change.batchItems.length, 2);
  assert.equal(paused.shop.change.goodsAfterAgorot, 1500 + 2400 + 2800);

  // Customer approves Milk substitute and declines Oil substitute -> Oil removed, Milk substituted, back to preparing.
  const afterPartial = await call(`/orders/${order1.id}/shop/consent`, {
    token: buyer.token,
    body: {
      changeId: paused.shop.change.id,
      decision: 'partial',
      lineDecisions: {
        [String(lineMilk1.id)]: 'approve',
        [String(lineOil1.id)]: 'decline',
      },
    },
  });
  assert.equal(afterPartial.shop.state, 'preparing');
  assert.equal(afterPartial.shop.goodsAgorot, 1500 + 2400);
  assert.equal(afterPartial.shop.lines.find(l => l.id === lineOil1.id).removed, true);
  assert.equal(afterPartial.shop.lines.find(l => l.substituteFor === lineMilk1.id).itemId, milkAlt.id);

  // 4. Full decline on a batched change removes ALL proposed lines and cancels below_minimum when goods < min.
  const order2 = await placeOrder([
    { itemId: bread.id, qtyMilli: 1000, policy: 'remove' },
    { itemId: milk.id, qtyMilli: 1000, policy: 'ask_first' },
    { itemId: oil.id, qtyMilli: 1000, policy: 'ask_first' },
  ]);
  const lMilk2 = order2.shop.lines.find(l => l.itemId === milk.id);
  const lOil2 = order2.shop.lines.find(l => l.itemId === oil.id);
  const paused2 = await call(`/merchant/orders/${order2.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lMilk2.id, substituteItemId: milkAlt.id, qtyMilli: 1000 },
        { lineId: lOil2.id, substituteItemId: oilAlt.id, qtyMilli: 1000 },
      ],
    },
  });
  const declinedAll = await call(`/orders/${order2.id}/shop/consent`, {
    token: buyer.token,
    body: { changeId: paused2.shop.change.id, decision: 'decline' },
  });
  assert.equal(declinedAll.status, 'cancelled');
  assert.equal(declinedAll.shop.cancelReason, 'below_minimum');

  // 5. Auto-apply batch when policies are 'similar' and combined total stays within cap (0 pause).
  const order3 = await placeOrder([
    { itemId: bread.id, qtyMilli: 1000, policy: 'similar' },
    { itemId: milk.id, qtyMilli: 1000, policy: 'similar' },
    { itemId: oil.id, qtyMilli: 1000, policy: 'similar' },
  ]);
  const lBread3 = order3.shop.lines.find(l => l.itemId === bread.id);
  const lMilk3 = order3.shop.lines.find(l => l.itemId === milk.id);
  const appliedBatch = await call(`/merchant/orders/${order3.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lBread3.id, remove: true },
        { lineId: lMilk3.id, substituteItemId: milkAlt.id, qtyMilli: 1000 },
      ],
    },
  });
  assert.equal(appliedBatch.shop.state, 'preparing');
  assert.equal(appliedBatch.shop.change, null);
  assert.equal(appliedBatch.shop.goodsAgorot, 2400 + 2500);

  // 6. Full approve on a batched change applies every item and preserves monotonic cap.
  const order4 = await placeOrder([
    { itemId: bread.id, qtyMilli: 1000, policy: 'remove' },
    { itemId: milk.id, qtyMilli: 1000, policy: 'ask_first' },
    { itemId: oil.id, qtyMilli: 1000, policy: 'ask_first' },
  ]);
  const lMilk4 = order4.shop.lines.find(l => l.itemId === milk.id);
  const lOil4 = order4.shop.lines.find(l => l.itemId === oil.id);
  const paused4 = await call(`/merchant/orders/${order4.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lMilk4.id, substituteItemId: milkAlt.id, qtyMilli: 1000 },
        { lineId: lOil4.id, substituteItemId: oilAlt.id, qtyMilli: 1000 },
      ],
    },
  });
  // Extra decision key rejected cleanly without closing consent.
  await call(`/orders/${order4.id}/shop/consent`, {
    token: buyer.token,
    body: {
      changeId: paused4.shop.change.id,
      decision: 'partial',
      lineDecisions: { [String(lMilk4.id)]: 'approve', [String(lOil4.id)]: 'approve', '99999': 'approve' },
    },
    expect: 400,
  });
  const approvedAll = await call(`/orders/${order4.id}/shop/consent`, {
    token: buyer.token,
    body: { changeId: paused4.shop.change.id, decision: 'approve' },
  });
  assert.equal(approvedAll.shop.state, 'preparing');
  assert.equal(approvedAll.shop.goodsAgorot, 1500 + 2400 + 2800);
  assert.ok(approvedAll.shop.goodsCapAgorot >= order4.shop.goodsCapAgorot);

  console.log('Wave 5 Step 2: item variants pricing & batched shop substitutions/partial consent passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
