// Horizon 2 — Pillar 3: Customer Wallet & Account-Credit Foundation + PaymentMethodSelector + live GET /api/me/wallet.
// Supports both SQLite (default) and PostgreSQL (`--postgres`).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { marketById } from '../src/market-pack.ts';
import { resolveMarketPaymentRails } from '../src/payment-rails.ts';
import {
  buildCustomerWalletSummary,
  classifyWalletCredit,
  maxApplicableWalletMinor,
  validateWalletApplication,
} from '../src/wallet-contract.ts';
import { apiCaller } from './support/api.mjs';

const ps = marketById('ps');
const jo = marketById('jo');
const sa = marketById('sa');
const ae = marketById('ae');
assert.ok(ps && jo && sa && ae);

// 1. Credit classification & multi-currency minor-unit summary (ILS exp 2, JOD exp 3, SAR exp 2, AED exp 2).
assert.equal(classifyWalletCredit('R1234567'), 'referral_reward');
assert.equal(classifyWalletCredit('c9876543'), 'goodwill_credit');
assert.equal(classifyWalletCredit('WELCOME10'), 'promo_credit');

const now = 1_800_000_000_000;
const psWallet = buildCustomerWalletSummary(ps, [
  { code: 'C-SECOND', amount: 15, expiresAt: now + 20_000 },
  { code: 'R-FIRST', amount: 10, expiresAt: now + 10_000 },
  { code: 'R-FIRST', amount: 10, expiresAt: now + 10_000 }, // duplicate skipped
  { code: 'EXPIRED', amount: 50, expiresAt: now - 1 }, // expired skipped
  { code: 'ZERO', amount: 0, expiresAt: now + 50_000 }, // non-positive skipped
  { code: 'BAD', amount: Number.NaN, expiresAt: now + 50_000 }, // NaN skipped
  { code: '', amount: 5, expiresAt: now + 50_000 }, // blank skipped
], now);
assert.equal(psWallet.marketId, 'ps');
assert.equal(psWallet.currency.code, 'ILS');
assert.equal(psWallet.currency.exponent, 2);
assert.equal(psWallet.availableMinor, 2500);
assert.equal(psWallet.availableMajor, 25);
assert.equal(psWallet.creditCount, 2);
assert.equal(psWallet.nextExpiryAt, now + 10_000);
assert.deepEqual(psWallet.credits.map(c => [c.code, c.kind, c.amountMinor]), [
  ['R-FIRST', 'referral_reward', 1000],
  ['C-SECOND', 'goodwill_credit', 1500],
]);

// 3-decimal JOD fils precision.
const joWallet = buildCustomerWalletSummary(jo, [{ code: 'C-JO1', amount: 2.5, expiresAt: now + 5_000 }], now);
assert.equal(joWallet.currency.code, 'JOD');
assert.equal(joWallet.currency.exponent, 3);
assert.equal(joWallet.availableMinor, 2500);
assert.equal(joWallet.availableMajor, 2.5);

// 2. Max applicable & fail-closed wallet application validation.
assert.equal(maxApplicableWalletMinor(2000, 1500), 1500);
assert.equal(maxApplicableWalletMinor(2000, 3500), 2000);
assert.equal(maxApplicableWalletMinor(2000, 3500, 500), 1500);
assert.equal(maxApplicableWalletMinor(0, 1000), 0);
assert.equal(maxApplicableWalletMinor(2000, -100), 0);

assert.deepEqual(validateWalletApplication(2000, 1000, 2500, ps, 'ILS'),
  { ok: true, appliedMinor: 1000, remainingDueMinor: 1000, currency: 'ILS' });
assert.deepEqual(validateWalletApplication(2000, 2000, 2500, ps, 'ILS'),
  { ok: true, appliedMinor: 2000, remainingDueMinor: 0, currency: 'ILS' });
assert.deepEqual(validateWalletApplication(2000, 1000, 2500, ps, 'JOD'),
  { ok: false, reason: 'currency_mismatch' });
assert.deepEqual(validateWalletApplication(2000, 3000, 2500, ps, 'ILS'),
  { ok: false, reason: 'insufficient_balance' });
assert.deepEqual(validateWalletApplication(2000, 2500, 3000, ps, 'ILS'),
  { ok: false, reason: 'exceeds_order' });
for (const bad of [0, -1, 10.5, Number.NaN, '100', null]) {
  assert.deepEqual(validateWalletApplication(2000, bad, 3000, ps, 'ILS'), { ok: false, reason: 'invalid_amount' });
}

// 3. PaymentMethodSelector component behavior: hidden when cash-only (PS), renders Choices when multi-rail (SA).
{
  const src = readFileSync(new URL('../src/payment-method-selector.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const tag = (type, props) => ({ type, props });
  const jsx = { jsx: tag, jsxs: tag, Fragment: 'Fragment' };
  let activeLang = 'ar';
  const mod = { exports: {} };
  const railMod = await import('../src/payment-rails.ts');
  runInNewContext(js, {
    module: mod,
    exports: mod.exports,
    require: id => {
      if (id === 'react/jsx-runtime') return jsx;
      if (id === 'react-native') return { View: 'View' };
      if (id === './payment-rails') return railMod;
      if (id === './theme') return { space: { 2: 8 } };
      if (id === './ui') {
        return {
          Choices: 'Choices',
          Txt: 'Txt',
          useCopy: () => ({
            c: { paymentMethod: activeLang === 'ar' ? 'طريقة الدفع' : 'Payment method' },
            language: activeLang,
          }),
        };
      }
      throw new Error(`Unexpected import ${id}`);
    },
  });
  const { PaymentMethodSelector } = mod.exports;
  const psMethods = resolveMarketPaymentRails(ps);
  assert.equal(PaymentMethodSelector({ paymentMethods: psMethods, value: 'cash', onChange: () => {} }), null,
    'single-rail cash-only Palestine renders nothing');

  const saMethods = resolveMarketPaymentRails(sa, { digitalProviderActive: true, enabledRails: ['mada', 'apple_pay', 'cash'] });
  const picked = [];
  const treeAr = PaymentMethodSelector({ paymentMethods: saMethods, value: 'google_pay', onChange: r => picked.push(r) });
  assert.ok(treeAr && treeAr.type === 'View', 'multi-rail Saudi renders selector');
  const [labelNode, choicesNode] = treeAr.props.children;
  assert.equal(labelNode.props.children, 'طريقة الدفع');
  assert.equal(choicesNode.type, 'Choices');
  assert.equal(choicesNode.props.value, 'mada', 'invalid selected rail falls back to mada');
  assert.deepEqual(JSON.parse(JSON.stringify(choicesNode.props.items)), [
    { key: 'mada', label: 'مدى' },
    { key: 'apple_pay', label: 'Apple Pay' },
    { key: 'cash', label: 'نقداً' },
  ]);
  choicesNode.props.onChange('cash');
  assert.deepEqual(picked, ['cash']);

  activeLang = 'en';
  const treeEn = PaymentMethodSelector({ paymentMethods: saMethods, value: 'cash', onChange: () => {}, disabled: true });
  assert.equal(treeEn.props.children[0].props.children, 'Payment method');
  assert.equal(treeEn.props.children[1].props.value, 'cash');
  assert.equal(treeEn.props.children[1].props.disabled, true);
}

// 4. Live HTTP integration test for GET /api/me/wallet (SQLite or --postgres).
const postgres = process.argv.includes('--postgres') ? await import('./pg-support.mjs') : null;
const dir = mkdtempSync(join(tmpdir(), 'wind-wallet-'));
const target = postgres && await postgres.freshPostgres('wallet_p3');
let shutdown = null;
try {
  if (target) {
    await target.database.close();
    postgres.selectRuntime(target.schema);
  } else {
    delete process.env.WIND_DATABASE_URL;
    delete process.env.WIND_POSTGRES_TEST_ONLY;
    delete process.env.WIND_POSTGRES_TEST_SCHEMA;
    process.env.DB_PATH = join(dir, 'wallet.db');
  }
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0';
  process.env.WIND_MARKET = 'ps';

  const app = await import('../server/main.ts');
  shutdown = app.shutdown;
  await new Promise(resolve => app.server.listen(0, resolve));
  const base = `http://127.0.0.1:${app.server.address().port}/api`;
  const call = apiCaller(() => base);

  // Anonymous rejected with 401.
  await call('/me/wallet', { expect: 401 });

  const admin = await call('/auth/register', { body: { phone: '0599810001', name: 'Admin', password: 'secret1' } });
  await app.promote('0599810001');
  admin.token = (await call('/auth/login', { body: { phone: '0599810001', password: 'secret1' } })).token;

  const customer = await call('/auth/register', { body: { phone: '0599810002', name: 'Customer One', password: 'secret1' } });
  const other = await call('/auth/register', { body: { phone: '0599810003', name: 'Customer Two', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599810004', name: 'Captain One', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });

  // Non-customer roles rejected with 403.
  await call('/me/wallet', { token: admin.token, expect: 403 });
  await call('/me/wallet', { token: driver.token, expect: 403 });

  // Empty customer wallet.
  const empty = await call('/me/wallet', { token: customer.token });
  assert.equal(empty.marketId, 'ps');
  assert.equal(empty.currency.code, 'ILS');
  assert.equal(empty.availableMinor, 0);
  assert.equal(empty.availableMajor, 0);
  assert.equal(empty.creditCount, 0);
  assert.equal(empty.nextExpiryAt, null);
  assert.deepEqual(empty.credits, []);

  // Seed owned active credits, an expired credit, and another user's credit directly via persistence.
  const tsNow = Date.now();
  const insertCredit = async (code, amount, expiresAt, ownerId) => {
    const r = await app.persistence.run(
      'INSERT INTO promo_codes (code, amount, max_uses, expires_at, first_order_only, created_by, created_at) VALUES (?, ?, 1, ?, 0, ?, ?)',
      code, amount, expiresAt, admin.user.id, tsNow,
    );
    const id = Number(r.lastInsertRowid || (await app.persistence.one('SELECT id FROM promo_codes WHERE code = ?', code)).id);
    await app.persistence.run('INSERT INTO promo_owners (promo_id, user_id) VALUES (?, ?)', id, ownerId);
    return id;
  };
  await insertCredit('R900001', 10, tsNow + 100_000, customer.user.id);
  await insertCredit('C900002', 25, tsNow + 200_000, customer.user.id);
  await insertCredit('C900EXP', 50, tsNow - 5_000, customer.user.id);
  await insertCredit('C900OTH', 40, tsNow + 100_000, other.user.id);

  const loaded = await call('/me/wallet', { token: customer.token });
  assert.equal(loaded.availableMinor, 3500);
  assert.equal(loaded.availableMajor, 35);
  assert.equal(loaded.creditCount, 2);
  assert.equal(loaded.nextExpiryAt, tsNow + 100_000);
  assert.deepEqual(loaded.credits.map(c => [c.code, c.kind, c.amountMinor]), [
    ['R900001', 'referral_reward', 1000],
    ['C900002', 'goodwill_credit', 2500],
  ]);

  // Customer Two sees only their own credit (isolation).
  const otherWallet = await call('/me/wallet', { token: other.token });
  assert.equal(otherWallet.availableMinor, 4000);
  assert.deepEqual(otherWallet.credits.map(c => c.code), ['C900OTH']);

  console.log(`Wallet contract, PaymentMethodSelector & GET /api/me/wallet (${target ? 'postgres' : 'sqlite'}) passed`);
} finally {
  if (shutdown) await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
