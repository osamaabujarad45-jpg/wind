// Horizon 2 — Pillar 1: Global Multi-Rail Payment Engine, fail-closed market eligibility,
// integer minor-unit validation, T31 single-settlement-authority checks, and live GET /api/payments/methods.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { marketById } from '../src/market-pack.ts';
import {
  activePaymentRails,
  canSettleWithRail,
  effectivePaymentRail,
  hasMultiplePaymentRails,
  isPaymentRailId,
  paymentRailById,
  paymentRailLabel,
  paymentRails,
  resolveMarketPaymentRails,
  resolveSessionPaymentMethods,
  validateOrderPaymentRail,
  validatePaymentAmountMinor,
} from '../src/payment-rails.ts';
import { apiCaller } from './support/api.mjs';

const ps = marketById('ps');
const jo = marketById('jo');
const ae = marketById('ae');
const sa = marketById('sa');
assert.ok(ps && jo && ae && sa);

// 1. Registry & lookup invariants.
assert.deepEqual(paymentRails.map(r => r.id), ['cash', 'card', 'apple_pay', 'google_pay', 'mada']);
assert.equal(isPaymentRailId('cash'), true);
assert.equal(isPaymentRailId('mada'), true);
assert.equal(isPaymentRailId('crypto'), false);
assert.equal(paymentRailById('MADA')?.id, 'mada');
assert.equal(paymentRailById('unknown'), undefined);

// 2. Fail-closed market resolution: when digitalProviderActive is false (production default),
// ONLY door cash is active across every market; digital rails remain planned.
for (const market of [ps, jo, ae, sa]) {
  const resolved = resolveMarketPaymentRails(market);
  assert.equal(resolved.marketId, market.id);
  assert.equal(resolved.currency.code, market.currency.code);
  assert.equal(resolved.currency.exponent, market.currency.exponent);
  assert.equal(resolved.defaultMethod, 'cash');
  for (const method of resolved.methods) {
    if (method.id === 'cash') {
      assert.equal(method.available, true);
      assert.equal(method.status, 'active');
      assert.equal(method.settlementAuthority, 'door_cash');
    } else {
      assert.equal(method.available, false);
      assert.equal(method.status, 'planned');
      assert.equal(method.settlementAuthority, 'digital_provider');
    }
  }
}

// 3. Regional rail isolation when a provider is active:
// Palestine stays strictly cash-only (`paymentMethods: ['cash']`), Jordan stays cash-first,
// UAE defaults to card, and Saudi defaults to mada.
const psDigital = resolveMarketPaymentRails(ps, { digitalProviderActive: true });
assert.deepEqual(psDigital.methods.filter(m => m.available).map(m => m.id), ['cash']);
assert.equal(psDigital.defaultMethod, 'cash', 'Palestine stays strictly cash-only');

const joDigital = resolveMarketPaymentRails(jo, { digitalProviderActive: true });
assert.deepEqual(joDigital.methods.filter(m => m.available).map(m => m.id), ['cash', 'card', 'apple_pay', 'google_pay']);
assert.equal(joDigital.defaultMethod, 'cash', 'Jordan stays cash-first even when digital rails are active');

const aeDigital = resolveMarketPaymentRails(ae, { digitalProviderActive: true });
assert.deepEqual(aeDigital.methods.filter(m => m.available).map(m => m.id), ['card', 'apple_pay', 'google_pay', 'cash']);
assert.equal(aeDigital.defaultMethod, 'card', 'UAE defaults to card when digital provider is active');

const saDigital = resolveMarketPaymentRails(sa, { digitalProviderActive: true });
assert.deepEqual(saDigital.methods.filter(m => m.available).map(m => m.id), ['mada', 'apple_pay', 'card', 'cash']);
assert.equal(saDigital.defaultMethod, 'mada', 'Saudi Arabia defaults to mada when digital provider is active');

const saMadaOnly = resolveMarketPaymentRails(sa, { digitalProviderActive: true, enabledRails: ['cash', 'mada'] });
assert.deepEqual(saMadaOnly.methods.filter(m => m.available).map(m => m.id), ['mada', 'cash']);
assert.equal(saMadaOnly.methods.find(m => m.id === 'apple_pay')?.available, false);

// When all enabled rails are unavailable (e.g. cash excluded and provider offline), defaultMethod is null, never an unavailable rail.
const noAvailable = resolveMarketPaymentRails(sa, { digitalProviderActive: false, enabledRails: ['card'] });
assert.equal(noAvailable.defaultMethod, null, 'defaultMethod must be null when no rail is available');
assert.equal(noAvailable.methods.every(m => !m.available), true);

// Even if a caller passes a synthetic market listing mada in PS, the descriptor's market allowlist refuses it.
const forged = resolveMarketPaymentRails({ ...ps, paymentMethods: ['cash', 'mada'] }, { digitalProviderActive: true });
assert.deepEqual(forged.methods.map(m => m.id), ['cash'], 'mada cannot leak into Palestine');

// 3b. Session payment-method parser re-validates server payloads fail-closed against the resolved market.
assert.deepEqual(resolveSessionPaymentMethods(null, ps), resolveMarketPaymentRails(ps));
assert.deepEqual(resolveSessionPaymentMethods({ marketId: 'jo', methods: [{ id: 'card', available: true, status: 'active' }] }, ps),
  resolveMarketPaymentRails(ps), 'cross-market payload falls back to local market fail-closed');
const forgedWirePs = resolveSessionPaymentMethods({
  marketId: 'ps',
  methods: [
    { id: 'cash', available: true, status: 'active' },
    { id: 'mada', available: true, status: 'active' },
    { id: 'card', available: true, status: 'active' },
  ],
}, ps);
assert.deepEqual(forgedWirePs.methods.map(m => [m.id, m.available]), [['cash', true]], 'forged digital rails cannot activate on Palestine');
const saWire = resolveSessionPaymentMethods({
  marketId: 'sa',
  methods: [
    { id: 'mada', available: true, status: 'active' },
    { id: 'cash', available: true, status: 'active' },
    { id: 'apple_pay', available: false, status: 'planned' },
  ],
}, sa);
assert.equal(saWire.defaultMethod, 'mada');
assert.deepEqual(saWire.methods.filter(m => m.available).map(m => m.id), ['mada', 'cash']);
assert.equal(saWire.methods.find(m => m.id === 'apple_pay')?.available, false);
// Malformed empty or unrecognized methods arrays fall back safely to cash-first default.
assert.deepEqual(resolveSessionPaymentMethods({ marketId: 'ps', methods: [] }, ps), resolveMarketPaymentRails(ps));
assert.deepEqual(resolveSessionPaymentMethods({ marketId: 'ps', methods: [{ garbage: 1 }] }, ps), resolveMarketPaymentRails(ps));
// Partial payload omitting cash cannot silently hide cash on PS or activate disallowed digital rails.
const psPartial = resolveSessionPaymentMethods({
  marketId: 'ps',
  methods: [{ id: 'card', available: true, status: 'active' }],
}, ps);
assert.equal(psPartial.defaultMethod, 'cash');
assert.deepEqual(psPartial.methods.filter(m => m.available).map(m => m.id), ['cash']);
// Partial SA payload activating mada keeps omitted digital rails (card/apple_pay) strictly fail-closed while retaining cash.
const saPartial = resolveSessionPaymentMethods({
  marketId: 'sa',
  methods: [{ id: 'mada', available: true, status: 'active' }],
}, sa);
assert.equal(saPartial.defaultMethod, 'mada');
assert.deepEqual(saPartial.methods.filter(m => m.available).map(m => m.id), ['mada', 'cash']);
assert.equal(saPartial.methods.find(m => m.id === 'card')?.available, false);
assert.equal(saPartial.methods.find(m => m.id === 'apple_pay')?.available, false);
// Explicit valid server disable of all rails is respected (defaultMethod: null).
const psDisabled = resolveSessionPaymentMethods({
  marketId: 'ps',
  methods: [{ id: 'cash', available: false, status: 'planned' }],
}, ps);
assert.equal(psDisabled.defaultMethod, null);
assert.equal(psDisabled.methods[0].available, false);

// 3c. Checkout selector helpers: single-rail hides selector; multi-rail resolves selected rail fail-closed.
assert.equal(hasMultiplePaymentRails(resolveMarketPaymentRails(ps)), false, 'Palestine stays single-rail cash-only');
assert.deepEqual(activePaymentRails(resolveMarketPaymentRails(ps)).map(r => r.id), ['cash']);
assert.equal(effectivePaymentRail(resolveMarketPaymentRails(ps), 'card'), 'cash', 'disallowed rail fails closed to cash');
assert.equal(hasMultiplePaymentRails(saDigital), true);
assert.equal(effectivePaymentRail(saDigital, 'apple_pay'), 'apple_pay');
assert.equal(effectivePaymentRail(saDigital, 'google_pay'), 'mada', 'unavailable rail falls back to market default mada');
assert.equal(effectivePaymentRail(saDigital, null), 'mada');
assert.equal(effectivePaymentRail(noAvailable, 'cash'), null);
assert.equal(paymentRailLabel(saDigital, 'mada', 'ar'), 'مدى');
assert.equal(paymentRailLabel(saDigital, 'mada', 'en'), 'mada');
assert.equal(paymentRailLabel(resolveMarketPaymentRails(ps), 'cash', 'ar'), 'نقداً');
assert.equal(paymentRailLabel(resolveMarketPaymentRails(ps), 'card', 'en'), 'Card');

// 3d. Order rail validation (Pillar 4): omitted is cash, unknown is 400, inactive/planned/foreign is 409, fail-closed.
const unavailable = { ok: false, status: 409, code: 'payment_method_unavailable' };
const invalid = { ok: false, status: 400, code: 'invalid_payment_method' };
for (const market of [ps, jo, ae, sa]) {
  assert.deepEqual(validateOrderPaymentRail(undefined, market), { ok: true, rail: 'cash' }, `${market.id}: omitted books cash`);
  assert.deepEqual(validateOrderPaymentRail(null, market), { ok: true, rail: 'cash' });
  assert.deepEqual(validateOrderPaymentRail('cash', market), { ok: true, rail: 'cash' });
  for (const rail of ['card', 'apple_pay', 'google_pay', 'mada'])
    assert.deepEqual(validateOrderPaymentRail(rail, market), unavailable, `${market.id}: ${rail} is refused while no provider is active`);
  for (const bad of ['crypto', '', 'CASH', ' cash', 1, true, {}, [], ['cash']])
    assert.deepEqual(validateOrderPaymentRail(bad, market), invalid, `${market.id}: ${JSON.stringify(bad)} is not a rail`);
}
assert.deepEqual(validateOrderPaymentRail('card', ps, { digitalProviderActive: true }), unavailable, 'Palestine stays cash-only with a provider');
assert.deepEqual(validateOrderPaymentRail('card', jo, { digitalProviderActive: true }), { ok: true, rail: 'card' });
assert.deepEqual(validateOrderPaymentRail('mada', jo, { digitalProviderActive: true }), unavailable, 'mada is outside Jordan');
assert.deepEqual(validateOrderPaymentRail('mada', sa, { digitalProviderActive: true }), { ok: true, rail: 'mada' });
assert.deepEqual(validateOrderPaymentRail('apple_pay', sa, { digitalProviderActive: true, enabledRails: ['cash', 'mada'] }), unavailable,
  'a rail the operator has not enabled is refused');
assert.deepEqual(validateOrderPaymentRail(undefined, sa, { digitalProviderActive: true, enabledRails: ['mada'] }), unavailable,
  'omitted never books cash where cash is not active');
assert.deepEqual(validateOrderPaymentRail('cash', sa, { digitalProviderActive: true, enabledRails: ['mada'] }), unavailable);
assert.deepEqual(validateOrderPaymentRail(undefined, { ...ps, paymentMethods: [] }), unavailable);

// 4. Integer minor-unit amount validation (2-decimal ILS/AED/SAR & 3-decimal JOD fils).
assert.deepEqual(validatePaymentAmountMinor(2050, ps), { ok: true, amountMinor: 2050, major: 20.5, currency: 'ILS' });
assert.deepEqual(validatePaymentAmountMinor(1250, jo), { ok: true, amountMinor: 1250, major: 1.25, currency: 'JOD' });
assert.deepEqual(validatePaymentAmountMinor(5000, ps, 5000), { ok: true, amountMinor: 5000, major: 50, currency: 'ILS' });
assert.deepEqual(validatePaymentAmountMinor(5001, ps, 5000), { ok: false, reason: 'exceeds_limit' });
for (const bad of [0, -100, 12.5, Number.NaN, Number.POSITIVE_INFINITY, '100', null, undefined]) {
  assert.deepEqual(validatePaymentAmountMinor(bad, ps), { ok: false, reason: 'invalid_amount' });
}
assert.deepEqual(validatePaymentAmountMinor(100, ps, 0), { ok: false, reason: 'invalid_amount' });

// 5. T31 single settlement authority (cash vs digital mutual exclusion + full refund release).
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: 0, digitalRefundedMinor: 0 }),
  { allowed: true, authority: 'door_cash' });
assert.deepEqual(canSettleWithRail('card', { cashCollectedMinor: 0, digitalCapturedMinor: 0, digitalRefundedMinor: 0 }),
  { allowed: true, authority: 'digital_provider' });
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: 2000, digitalRefundedMinor: 0 }),
  { allowed: false, reason: 'settlement_conflict' });
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: 2000, digitalRefundedMinor: 1000 }),
  { allowed: false, reason: 'settlement_conflict' });
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: 2000, digitalRefundedMinor: 2000 }),
  { allowed: true, authority: 'door_cash' });
assert.deepEqual(canSettleWithRail('apple_pay', { cashCollectedMinor: 1500, digitalCapturedMinor: 0, digitalRefundedMinor: 0 }),
  { allowed: false, reason: 'settlement_conflict' });
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: 1000, digitalRefundedMinor: 1500 }),
  { allowed: false, reason: 'invalid_state' });
assert.deepEqual(canSettleWithRail('cash', { cashCollectedMinor: -1, digitalCapturedMinor: 0, digitalRefundedMinor: 0 }),
  { allowed: false, reason: 'invalid_state' });

// 6. Live HTTP contract test for additive GET /api/payments/methods (fail-closed in production).
const dir = mkdtempSync(join(tmpdir(), 'wind-pay-rails-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
delete process.env.WIND_MARKET;
const { server, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
try {
  const psLive = await call('/payments/methods');
  assert.equal(psLive.marketId, 'ps');
  assert.deepEqual(resolveSessionPaymentMethods(psLive, ps), resolveMarketPaymentRails(ps));
  assert.equal(psLive.currency.code, 'ILS');
  assert.equal(psLive.defaultMethod, 'cash');
  assert.deepEqual(psLive.methods.filter(m => m.available).map(m => m.id), ['cash']);
  assert.deepEqual(psLive.methods.map(m => m.id), ['cash']);

  const joLive = await call('/payments/methods?market=jo');
  assert.equal(joLive.marketId, 'jo');
  assert.equal(joLive.currency.code, 'JOD');
  assert.equal(joLive.currency.exponent, 3);
  assert.deepEqual(joLive.methods.filter(m => m.available).map(m => m.id), ['cash']);
  assert.equal(joLive.methods.find(m => m.id === 'card')?.status, 'planned');

  const saLive = await call('/payments/methods?market=sa');
  assert.equal(saLive.marketId, 'sa');
  assert.ok(saLive.methods.some(m => m.id === 'mada' && m.status === 'planned'));

  const joTrimmed = await call('/payments/methods?market=%20JO%20');
  assert.equal(joTrimmed.marketId, 'jo');

  await call('/payments/methods?market=', { expect: 404 });
  await call('/payments/methods?market=%20%20', { expect: 404 });
  await call('/payments/methods?market=unknown', { expect: 404 });
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('payment-rails: ok (fail-closed rails across PS/JO/AE/SA, minor-unit validation, T31 authority, GET /api/payments/methods)');
