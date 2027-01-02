import { callReviewedMerchant } from './support/admin-merchants.mjs';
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
import { matchesShopCheckout, newShopCheckout, shopCheckoutBody } from '../src/shop-checkout.ts';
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

const { server, promote, persistence, shutdown } = await import('../server/main.ts');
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
      payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 30 * 86_400_000,
    },
  });
  const merchantId = applied.merchant.id;
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, {
    token: admin.token,
    body: { status: 'active', minOrderAgorot: 3000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200 },
  });

  const bread = await call('/merchant/items', { token: owner.token, body: { section: 'Bakery', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 1500, byWeight: false } });
  const milk = await call('/merchant/items', { token: owner.token, body: { section: 'Dairy', nameAr: 'حليب', nameEn: 'Milk', priceAgorot: 2000, byWeight: false } });
  const oil = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'زيت', nameEn: 'Oil', priceAgorot: 2500, byWeight: false } });
  const milkAlt = await call('/merchant/items', { token: owner.token, body: { section: 'Dairy', nameAr: 'حليب طازج', nameEn: 'Fresh Milk', priceAgorot: 2400, byWeight: false } });
  const oilAlt = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'زيت زيتون', nameEn: 'Olive Oil', priceAgorot: 2800, byWeight: false } });
  const luxury = await call('/merchant/items', { token: owner.token, body: { section: 'Pantry', nameAr: 'سلة فاخرة', nameEn: 'Luxury Hamper', priceAgorot: 90_000, byWeight: false } });

  const placeRequest = lines => call('/orders', {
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
  const placeOrder = async (lines) => {
    const order = await placeRequest(lines);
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
  // The shop sends the price it reviewed: a price edited meanwhile is refused on both single-line and batch routes.
  const singleStale = await call(`/merchant/orders/${order1.id}/lines/${lineMilk1.id}`, {
    token: owner.token,
    body: { substituteItemId: milkAlt.id, qtyMilli: 1000, expectedAgorot: 2399 },
    expect: 409,
  });
  assert.equal(singleStale.error, 'substitute_price_changed');
  const stale = await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: { changes: [{ lineId: lineMilk1.id, substituteItemId: milkAlt.id, qtyMilli: 1000, expectedAgorot: 2399 }] },
    expect: 409,
  });
  assert.equal(stale.error, 'substitute_price_changed');
  const paused = await call(`/merchant/orders/${order1.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        { lineId: lineMilk1.id, substituteItemId: milkAlt.id, qtyMilli: 1000, expectedAgorot: 2400 },
        { lineId: lineOil1.id, substituteItemId: oilAlt.id, qtyMilli: 1000 },
      ],
    },
  });
  assert.equal(paused.shop.state, 'awaiting_approval');
  assert.equal(paused.shop.change.batchItems.length, 2);
  assert.equal(paused.shop.change.goodsAfterAgorot, 1500 + 2400 + 2800);
  assert.ok(paused.shop.change.batchItems.every(item => item.fromNameAr && item.fromNameEn), 'each line keeps the name of the missing item');
  assert.equal(paused.shop.change.minimumAgorot, 3000);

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
  // The same line-by-line answer again (lost reply) reads back the order; a different one stays closed.
  const partialAgain = (milk, oil, expect = 200) => call(`/orders/${afterPartial.id}/shop/consent`, { token: buyer.token, expect,
    body: { changeId: paused.shop.change.id, decision: 'partial', lineDecisions: { [String(lineMilk1.id)]: milk, [String(lineOil1.id)]: oil } } });
  assert.deepEqual((await partialAgain('approve', 'decline')).shop.lines, afterPartial.shop.lines);
  assert.equal((await partialAgain('approve', 'approve', 409)).error, 'consent_closed');
  assert.equal((await partialAgain('decline', 'decline', 409)).error, 'consent_closed');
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
  // A partial answer that leaves too little also cancels, and its resend reads that back instead of "closed".
  const small = await placeOrder([
    { itemId: milk.id, qtyMilli: 1000, policy: 'ask_first' },
    { itemId: oil.id, qtyMilli: 1000, policy: 'ask_first' },
  ]);
  const smallLine = id => small.shop.lines.find(l => l.itemId === id).id;
  const smallPaused = await call(`/merchant/orders/${small.id}/changes/batch`, { token: owner.token, body: { changes: [
    { lineId: smallLine(milk.id), substituteItemId: milkAlt.id, qtyMilli: 1000 },
    { lineId: smallLine(oil.id), substituteItemId: oilAlt.id, qtyMilli: 1000 }] } });
  for (let sent = 0; sent < 2; sent++) {
    const ended = await call(`/orders/${small.id}/shop/consent`, { token: buyer.token, body: { changeId: smallPaused.shop.change.id, decision: 'partial',
      lineDecisions: { [String(smallLine(milk.id))]: 'approve', [String(smallLine(oil.id))]: 'decline' } } });
    assert.deepEqual([ended.status, ended.shop.cancelReason], ['cancelled', 'below_minimum']);
  }
  // A full approval keeps the order, also when the shop's minimum rose while the customer was deciding (DLV-06).
  const raised = await placeOrder([
    { itemId: bread.id, qtyMilli: 1000, policy: 'remove' },
    { itemId: milk.id, qtyMilli: 1000, policy: 'ask_first' },
  ]);
  const raisedPaused = await call(`/merchant/orders/${raised.id}/lines/${raised.shop.lines.find(l => l.itemId === milk.id).id}`, { token: owner.token,
    body: { substituteItemId: milkAlt.id, qtyMilli: 1000 } });
  await persistence.run('UPDATE merchants SET min_order_agorot = 5000');
  for (let sent = 0; sent < 2; sent++) {
    const ended = await call(`/orders/${raised.id}/shop/consent`, { token: buyer.token, body: { changeId: raisedPaused.shop.change.id, decision: 'approve' } });
    assert.deepEqual([ended.status, ended.shop.state, ended.shop.cancelReason], ['requested', 'preparing', null]);
  }
  await persistence.run('UPDATE merchants SET min_order_agorot = 3000');
  for (const [id, action] of [[small.id, 'SHOP_CANCELLED'], [raised.id, 'SHOP_CHANGE_APPROVED']])
    assert.equal(Number((await persistence.one('SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = ?', id, action)).n), 1);
  await call(`/admin/orders/${raised.id}/shop/cancel`, { token: admin.token, body: { reason: 'merchant_request', note: 'Frees the customer for the next orders' } });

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

  // 7. End-to-end Item Variants CRUD, Catalogue Read, Variant-Priced Placement & Order Again guard.
  const shawarma = await call('/merchant/items', {
    token: owner.token,
    body: {
      section: 'Grill',
      nameAr: 'شاورما',
      nameEn: 'Shawarma',
      priceAgorot: 2200,
      byWeight: false,
      variantGroups: sampleGroups,
    },
  });
  assert.equal(shawarma.variantGroups.length, 2);
  assert.equal(shawarma.variantGroups[0].id, 'size');

  // Editing base price without sending variantGroups preserves existing variants (backwards-compat with older merchant clients).
  const editedShawarma = await call(`/merchant/items/${shawarma.id}`, {
    token: owner.token,
    body: { section: 'Grill', nameAr: 'شاورما', nameEn: 'Shawarma', priceAgorot: 2300, byWeight: false },
  });
  assert.equal(editedShawarma.priceAgorot, 2300);
  assert.equal(editedShawarma.variantGroups.length, 2);

  // Invalid variantGroups rejected with 400.
  await call('/merchant/items', {
    token: owner.token,
    body: {
      section: 'Grill',
      nameAr: 'سندويش',
      nameEn: 'Sandwich',
      priceAgorot: 1500,
      variantGroups: [{ ...sampleGroups[0], required: true, minSelect: 0 }],
    },
    expect: 400,
  });

  // Customer browse exposes variantGroups.
  const storefront = await call(`/shop/merchants/${merchantId}`, { token: buyer.token });
  const listedShawarma = storefront.items.find(i => i.id === shawarma.id);
  assert.equal(listedShawarma.variantGroups.length, 2);

  // Missing required variant -> 400; unavailable variant option -> 409; variants on plain item -> 400.
  await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [{ itemId: shawarma.id, qtyMilli: 2000, policy: 'remove' }],
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
    expect: 400,
  });
  await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [{ itemId: shawarma.id, qtyMilli: 2000, policy: 'remove', variants: [{ groupId: 'size', optionIds: ['family'] }] }],
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
    expect: 409,
  });
  await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove', variants: [{ groupId: 'size', optionIds: ['regular'] }] }],
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
    expect: 400,
  });

  // Valid variant-priced order: base 2300 + large 600 + garlic 200 = 3100 agorot/unit * 2 = 6200 agorot.
  const variantOrder = await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [
        {
          itemId: shawarma.id,
          qtyMilli: 2000,
          policy: 'ask_first',
          expectedByWeight: false,
          expectedUnitAgorot: 3100,
          variants: [
            { groupId: 'size', optionIds: ['large'] },
            { groupId: 'addons', optionIds: ['garlic'] },
          ],
        },
      ],
      expectedGoodsAgorot: { schemaVersion: 1, totalAgorot: 6200 },
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
  });
  assert.equal(variantOrder.shop.goodsAgorot, 6200);
  assert.equal(variantOrder.shop.lines[0].unitAgorot, 3100);
  assert.equal(variantOrder.shop.lines[0].nameAr, 'شاورما · كبير · ثوم إضافي');
  assert.equal(variantOrder.shop.lines[0].nameEn, 'Shawarma · Large · Extra Garlic');

  // A quantity edit keeps the options and price each line was ordered with.
  {
    const place = sizes => placeRequest(sizes.map(size => ({ itemId: shawarma.id, qtyMilli: 1000, policy: 'remove',
      variants: [{ groupId: 'size', optionIds: [size] }, { groupId: 'addons', optionIds: ['garlic'] }] })));
    const edit = (order, lines, revision = order.shop.basketRevision, expect = 200) => call(`/orders/${order.id}/shop/edit`,
      { token: buyer.token, body: { lines, ...(revision !== null && { basketRevision: revision }) }, expect });
    const refuse = async (order, lines, revision, error) => {
      const read = () => call(`/orders/${order.id}`, { token: buyer.token }), before = await read();
      assert.equal((await edit(order, lines, revision, error === 'invalid_input' ? 400 : 409)).error, error);
      assert.deepEqual((await read()).shop, before.shop, 'a refused edit changes nothing');
    };
    const sent = (line, qtyMilli = line.qtyMilli, named = true) => ({ ...(named && { lineId: line.id }), itemId: line.itemId, qtyMilli, policy: line.policy });
    const old = (...lines) => lines.map(([line, qty]) => sent(line, qty, false));
    const terms = order => order.shop.lines.map(l => [l.id, l.nameEn, l.unitAgorot, l.qtyMilli]);
    const snapshots = async order => Number((await persistence.one('SELECT COUNT(*) n FROM shop_snapshots WHERE order_id = ?', order.id)).n);
    const cancel = order => call(`/orders/${order.id}/cancel`, { token: buyer.token, body: {} });
    let order = await place(['large', 'regular', 'large']);
    const [a, b, c] = order.shop.lines, all = [[a.id, a.nameEn, a.unitAgorot, 2000], [b.id, b.nameEn, b.unitAgorot, 1000], [c.id, c.nameEn, c.unitAgorot, 1000]];
    assert.notEqual(a.unitAgorot, b.unitAgorot);
    // 1.1.18 and 1.1.19: every line in order, without IDs, revision or options.
    order = await edit(order, old([a, 2000], [b], [c]), null);
    assert.deepEqual(terms(order), all, 'an installed app keeps options and prices');
    assert.equal(order.shop.goodsAgorot, 2 * a.unitAgorot + b.unitAgorot + c.unitAgorot);
    await refuse(order, old([b], [c]), null, 'edit_closed');
    // The shelf price moves; the agreed lines do not.
    const shelf = priceAgorot => call(`/merchant/items/${shawarma.id}`, { token: owner.token, body: { section: 'Grill', nameAr: 'شاورما', nameEn: 'Shawarma', priceAgorot, byWeight: false } });
    await shelf(2900);
    const removal = [sent(b), sent(c, 3000)], from = order.shop.basketRevision, written = await snapshots(order);
    order = await edit(order, removal);
    assert.deepEqual(terms(order), [all[1], [c.id, c.nameEn, c.unitAgorot, 3000]], 'the named lines stay, at the agreed price');
    assert.deepEqual((await edit(order, removal, from)).shop, order.shop, 'the same edit again after a lost reply');
    assert.equal(await snapshots(order), written + 1, 'and it is written once');
    await refuse(order, [sent(b), sent(c, 4000)], from, 'order_changed');
    // An installed app still showing all three lines takes two off: one is left on both sides, but not the same one.
    await refuse(order, old([a, 2000], [c]), null, 'edit_closed');
    for (const terms of [{ expectedGoodsAgorot: 1 }, { lines: removal.map(l => ({ ...l, expectedByWeight: false, expectedUnitAgorot: 1 })) }])
      assert.equal((await call(`/orders/${order.id}/shop/edit`, { token: buyer.token, body: { lines: removal, basketRevision: from, ...terms }, expect: 409 })).error, 'order_changed', 'a repeat with other price terms is not the same edit');
    await refuse(order, [sent(a)], undefined, 'order_changed');
    await refuse(order, [sent(b), sent(b)], undefined, 'invalid_input');
    await refuse(order, [sent(b)], null, 'invalid_input');
    order = await edit(order, removal); // a later edit in between: the first one is no longer the last word
    await refuse(order, removal, from, 'order_changed');
    await cancel(order); await shelf(2300);

    // Two different choices a caption cannot tell apart: a removal by an installed app is refused, and an edit from an older screen
    // never lands on a replacement, even one that took a removed line's ID (SQLite) with the same name and price.
    order = await place(['large', 'large']);
    await refuse(order, old([order.shop.lines[1], 2000]), null, 'edit_closed');
    const stale = order, add = { itemId: shawarma.id, qtyMilli: 1000, policy: 'remove', variants: [{ groupId: 'size', optionIds: ['large'] }, { groupId: 'addons', optionIds: ['garlic'] }] };
    order = await edit(order, [sent(order.shop.lines[0])]);
    order = await edit(order, [sent(order.shop.lines[0]), add]);
    await refuse(order, stale.shop.lines.map(l => sent(l, 2000)), stale.shop.basketRevision, 'order_changed');
    const once = order;
    order = await edit(order, [add]);
    assert.ok(!once.shop.lines.some(l => l.id === order.shop.lines[0].id), 'a replacement gets its own ID');
    await refuse(order, [sent(once.shop.lines[1])], once.shop.basketRevision, 'order_changed');
    await cancel(order);
  }

  // An installed 1.1.18/1.1.19 app repeats every line it shows. A quantity that line had before may be its old screen, never a choice.
  {
    const items = [];
    for (const [nameEn, priceAgorot] of [['Synthetic A', 3700], ['Synthetic B', 3900]])
      items.push(await call('/merchant/items', { token: owner.token, body: { section: 'Grill', nameAr: nameEn, nameEn, priceAgorot, byWeight: false } }));
    let order = await placeRequest(items.map(item => ({ itemId: item.id, qtyMilli: 1000, policy: 'remove' })));
    const read = () => call(`/orders/${order.id}`, { token: buyer.token }), count = async table => Number((await persistence.one(`SELECT COUNT(*) n FROM ${table} WHERE order_id = ?`, order.id)).n);
    const save = (body, expect = 200) => call(`/orders/${order.id}/shop/edit`, { token: buyer.token, body, expect });
    const old = (...qty) => order.shop.lines.map((l, i) => ({ itemId: l.itemId, qtyMilli: qty[i], policy: l.policy }));
    const named = (...qty) => ({ basketRevision: order.shop.basketRevision, lines: order.shop.lines.map((l, i) => ({ lineId: l.id, itemId: l.itemId, qtyMilli: qty[i], policy: l.policy })) });
    order = await save(named(1000, 3000));
    assert.equal((await save({ lines: old(2000, 1000) }, 409)).error, 'edit_closed', 'the old screen would undo B');
    assert.deepEqual((await read()).shop, order.shop, 'and nothing was written');
    order = await save({ lines: old(2000, 3000) });
    assert.deepEqual(order.shop.lines.map(l => l.qtyMilli), [2000, 3000], 'an up-to-date old screen still edits');
    order = await save({ lines: old(4000, 3000) });
    const written = await count('shop_snapshots');
    assert.deepEqual((await save({ lines: old(4000, 3000) })).shop, order.shop, 'the same old edit again after a lost reply');
    assert.equal(await count('shop_snapshots'), written, 'is not written twice');

    // The old edit carried a note too; another device then changed only the note, and the old edit arrives again.
    const mixed = { lines: old(5000, 3000), dropoffNote: 'Synthetic desk X' };
    order = await save(mixed);
    order = await save({ dropoffNote: 'Synthetic desk Y', expectedDropoffNote: 'Synthetic desk X' });
    const kept = await count('shop_snapshots');
    assert.equal((await save(mixed, 409)).error, 'order_changed', 'a repeat never brings back the older note');
    assert.deepEqual([(await read()).dropoffNote, (await read()).shop, await count('shop_snapshots')], ['Synthetic desk Y', order.shop, kept]);
    // Two current apps and one landmark note.
    order = await save({ dropoffNote: 'Synthetic desk B', expectedDropoffNote: order.dropoffNote });
    assert.equal(order.dropoffNote, 'Synthetic desk B');
    assert.equal((await save({ ...named(4000, 5000), dropoffNote: 'Synthetic desk C', expectedDropoffNote: 'Synthetic old note' }, 409)).error, 'order_changed', 'a newer note is not replaced unseen');
    assert.deepEqual([(await read()).dropoffNote, (await read()).shop], ['Synthetic desk B', order.shop], 'the refusal keeps the note and the basket');
    assert.equal((await save({ dropoffNote: 'Synthetic desk B', expectedDropoffNote: 'Synthetic old note' })).dropoffNote, 'Synthetic desk B', 'a repeated save is fine');
    await save({ dropoffNote: 'Synthetic desk D', expectedDropoffNote: 7 }, 400);
    assert.equal((await save({ dropoffNote: 'Synthetic desk D' })).dropoffNote, 'Synthetic desk D', 'installed apps name no earlier note');
    await call(`/orders/${order.id}/cancel`, { token: buyer.token, body: {} });
  }

  // Order Again flags items with required variants as unavailable so customer re-selects deliberately.
  const again = await call(`/orders/${variantOrder.id}/shop/again`, { token: buyer.token, body: {} });
  assert.equal(again.lines.length, 0);
  assert.equal(again.changes[0].kind, 'unavailable');

  // 8. Price-changed refusal on variant-adjusted expectedUnitAgorot mismatch (409 price_changed).
  const staleErr = await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [
        {
          itemId: shawarma.id,
          qtyMilli: 2000,
          policy: 'ask_first',
          expectedByWeight: false,
          expectedUnitAgorot: 2300, // stale base-only price instead of 3100
          variants: [
            { groupId: 'size', optionIds: ['large'] },
            { groupId: 'addons', optionIds: ['garlic'] },
          ],
        },
      ],
      expectedGoodsAgorot: { schemaVersion: 1, totalAgorot: 6200 },
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
    expect: 409,
  });
  assert.equal(staleErr.error, 'price_changed');

  // 9. Optional-only variant item: Order Again flags unavailable when add-on was chosen (never silently strips add-ons).
  const optionalOnlyItem = await call('/merchant/items', {
    token: owner.token,
    body: {
      section: 'Grill',
      nameAr: 'فلافل',
      nameEn: 'Falafel',
      priceAgorot: 2000,
      byWeight: false,
      variantGroups: [sampleGroups[1]],
    },
  });
  const optOrder = await call('/orders', {
    token: buyer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [
        { itemId: optionalOnlyItem.id, qtyMilli: 2000, policy: 'remove', variants: [{ groupId: 'addons', optionIds: ['garlic'] }] },
      ],
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
  });
  assert.equal(optOrder.shop.goodsAgorot, 4400);
  const optAgain = await call(`/orders/${optOrder.id}/shop/again`, { token: buyer.token, body: {} });
  assert.equal(optAgain.lines.length, 0);
  assert.equal(optAgain.changes[0].kind, 'unavailable');

  // Clearing variantGroups via null or [] removes modifier groups cleanly.
  const clearedNull = await call(`/merchant/items/${optionalOnlyItem.id}`, {
    token: owner.token,
    body: { section: 'Grill', nameAr: 'فلافل', nameEn: 'Falafel', priceAgorot: 2000, byWeight: false, variantGroups: null },
  });
  assert.equal(clearedNull.variantGroups, undefined);
  const reAdded = await call(`/merchant/items/${optionalOnlyItem.id}`, {
    token: owner.token,
    body: { section: 'Grill', nameAr: 'فلافل', nameEn: 'Falafel', priceAgorot: 2000, byWeight: false, variantGroups: [sampleGroups[1]] },
  });
  assert.equal(reAdded.variantGroups.length, 1);
  const clearedEmpty = await call(`/merchant/items/${optionalOnlyItem.id}`, {
    token: owner.token,
    body: { section: 'Grill', nameAr: 'فلافل', nameEn: 'Falafel', priceAgorot: 2000, byWeight: false, variantGroups: [] },
  });
  assert.equal(clearedEmpty.variantGroups, undefined);
  // After the merchant clears all modifier groups, Buy Again must still flag the lost historical choice rather than silently dropping it.
  const optAgainCleared = await call(`/orders/${optOrder.id}/shop/again`, { token: buyer.token, body: {} });
  assert.equal(optAgainCleared.lines.length, 0);
  assert.equal(optAgainCleared.changes[0].kind, 'unavailable');

  // 10. Merchant substitution into required-variant item: rejected without variants (400), priced accurately with valid variants.
  const buyer2 = await call('/auth/register', { body: { phone: '0599520004', name: 'Buyer2 W5', password: 'secret-w5-password' } });
  const subOrderRaw = await call('/orders', {
    token: buyer2.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [
        { itemId: bread.id, qtyMilli: 1000, policy: 'similar' },
        { itemId: milk.id, qtyMilli: 1000, policy: 'similar' },
      ],
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: buyer2.user.phone,
      basketTermsVersion: 'shop-basket-v1',
      acceptTerms: true,
    },
  });
  await call(`/merchant/orders/${subOrderRaw.id}/accept`, { token: owner.token, body: { prepMinutes: 20 } });
  const subOrder = await call(`/merchant/orders/${subOrderRaw.id}/preparing`, { token: owner.token, body: {} });
  const subLineBread = subOrder.shop.lines.find(l => l.itemId === bread.id);
  await call(`/merchant/orders/${subOrder.id}/lines/${subLineBread.id}`, {
    token: owner.token,
    body: { substituteItemId: shawarma.id, qtyMilli: 1000 },
    expect: 400,
  });
  await call(`/merchant/orders/${subOrder.id}/changes/batch`, {
    token: owner.token,
    body: { changes: [{ lineId: subLineBread.id, substituteItemId: shawarma.id, qtyMilli: 1000 }] },
    expect: 400,
  });
  const subPriced = await call(`/merchant/orders/${subOrder.id}/changes/batch`, {
    token: owner.token,
    body: {
      changes: [
        {
          lineId: subLineBread.id,
          substituteItemId: shawarma.id,
          qtyMilli: 1000,
          variants: [{ groupId: 'size', optionIds: ['regular'] }],
        },
      ],
    },
  });
  // Base 2300 + regular 0 + milk 2000 = 4300 > cap (3500 * 1.1 = 3850) -> pauses cleanly with exact variant name & total!
  assert.equal(subPriced.shop.state, 'awaiting_approval');
  assert.equal(subPriced.shop.change.goodsAfterAgorot, 2300 + 2000);
  assert.equal(subPriced.shop.change.batchItems[0].nameEn, 'Shawarma · Regular');

  // 11. Checkout identity & wire body preserve variant selections and reject corrupted/legacy variant-blind matches.
  const variantCart = {
    merchantId,
    lines: [
      {
        itemId: shawarma.id,
        qtyMilli: 2000,
        policy: 'ask_first',
        unitAgorot: 3100,
        byWeight: false,
        variants: [{ groupId: 'size', optionIds: ['large'] }, { groupId: 'addons', optionIds: ['garlic'] }],
      },
    ],
  };
  const cmd = newShopCheckout(variantCart);
  assert.equal(matchesShopCheckout(cmd, variantCart), true);
  assert.equal(
    matchesShopCheckout({ ...cmd, basket: JSON.stringify([merchantId, [[shawarma.id, 2000, 'ask_first']]]) }, variantCart),
    false,
    'variant basket never matches variant-blind legacy 3-tuple identity',
  );
  const wireBody = shopCheckoutBody(cmd, {
    requestId: cmd.requestId,
    expectedGoodsAgorot: { schemaVersion: 1, totalAgorot: 6200 },
    agreeLimit: 0.1,
    dropoffCity: 'ramallah',
    dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
    dropoffNote: 'Al Manara Square',
    contact: '0599520003',
  });
  assert.deepEqual(wireBody.lines[0].variants, variantCart.lines[0].variants);
  assert.throws(() => shopCheckoutBody(
    { ...cmd, basket: JSON.stringify([merchantId, [[shawarma.id, 2000, 'ask_first', 3100, false, [{ groupId: '', optionIds: [] }]]]]) },
    {
      requestId: cmd.requestId,
      expectedGoodsAgorot: { schemaVersion: 1, totalAgorot: 6200 },
      agreeLimit: 0.1,
      dropoffCity: 'ramallah',
      dropoffPoint: { latitude: 31.9045, longitude: 35.2042 },
      dropoffNote: 'Al Manara Square',
      contact: '0599520003',
    },
  ), /invalid_shop_checkout/);

  console.log('Wave 5 Step 2 + Wave 6 Step 2: item variants E2E CRUD/pricing, checkout & batched shop substitutions passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
