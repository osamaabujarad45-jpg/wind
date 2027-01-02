import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseExpectedTermsVersion } from '../../server/domain/merchant-payout-terms.ts';
import { parsePayoutTerms, payoutBlocker } from '../../src/merchant-payout-rules.ts';
import { callReviewedMerchant, reviewMerchant } from './admin-merchants.mjs';

export const bankTerms = {
  payoutChannel: 'bank_transfer', payoutFrequency: 'weekly', payoutMinAgorot: 100, payoutAccountRef: 'QA-PRIVATE-IBAN',
};
const officeTerms = { payoutChannel: 'office_cash', payoutFrequency: 'biweekly', payoutMinAgorot: 150 };
export const payoutWeekMs = 7 * 86_400_000;
const sqliteUpdateTrigger = "CREATE TRIGGER IF NOT EXISTS shop_ledger_append_only_u BEFORE UPDATE ON shop_ledger BEGIN SELECT RAISE(ABORT, 'shop ledger is append-only'); END";

// Test-only clock helper: recordPayout uses the locked database clock, so advance
// eligibility by shifting prior payout timestamps instead of skewing JS Date.now().
export async function backdatePayouts(db, merchantId, ms = payoutWeekMs) {
  await db.atomic({ purpose: 'test' }, async () => {
    if (db.backend === 'postgres') {
      await db.run('ALTER TABLE shop_ledger DISABLE TRIGGER shop_ledger_append_only');
      try {
        await db.run("UPDATE shop_ledger SET created_at = created_at - ? WHERE book = 'merchant' AND merchant_id = ? AND kind = 'payout'", ms, merchantId);
      } finally {
        await db.run('ALTER TABLE shop_ledger ENABLE TRIGGER shop_ledger_append_only');
      }
      return;
    }
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.run('DROP TRIGGER shop_ledger_append_only_u');
      try {
        await db.run("UPDATE shop_ledger SET created_at = created_at - ? WHERE book = 'merchant' AND merchant_id = ? AND kind = 'payout'", ms, merchantId);
      } finally {
        await db.run(sqliteUpdateTrigger);
      }
      await db.exec('COMMIT');
    } catch (error) {
      if (db.inTransaction) await db.exec('ROLLBACK');
      throw error;
    }
  });
}

// Skew JS Date.now() to prove payout eligibility ignores worker wall-clock drift.
export async function withSkewedClock(offsetMs, work) {
  const now = Date.now;
  try {
    Date.now = () => now() + offsetMs;
    return await work();
  } finally { Date.now = now; }
}

export function noPayoutData(payload) {
  assert.doesNotMatch(JSON.stringify(payload), /QA-PRIVATE-IBAN|bank_transfer|payout_?(channel|frequency|min|account|terms)|lastPayoutAt/i);
}

export const badTermsVersions = ['2', null, -1, 1.5, 'NaN'];

export function checkIntervals() {
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  for (const bad of [NaN, Infinity, -Infinity, ...badTermsVersions]) {
    assert.throws(() => parseExpectedTermsVersion(bad, fail), error => error.status === 400 && error.message === 'invalid_input');
  }
  assert.equal(parseExpectedTermsVersion(undefined, fail), undefined);
  assert.equal(parseExpectedTermsVersion(0, fail), 0);
  for (const invalid of [{ payoutMinAgorot: 100.5 }, { payoutMinAgorot: '100' }, { payoutFrequency: 'daily' },
    { payoutChannel: 'wire' }, { payoutAccountRef: null }, { payoutAccountRef: 'A'.repeat(121) }]) {
    assert.equal(parsePayoutTerms({ ...bankTerms, ...invalid }), null);
  }
  for (const [payoutFrequency, days] of [['weekly', 7], ['biweekly', 14], ['monthly', 30]]) {
    const merchant = { ...bankTerms, payoutFrequency, payoutTermsVerifiedAt: 1, payoutTermsVersion: 1, lastPayoutAt: 500 };
    const check = { merchant, amountAgorot: 100, payableAgorot: 100 };
    const now = 500 + days * 86_400_000;
    assert.equal(payoutBlocker({ ...check, now: now - 1 }), 'not_due');
    assert.equal(payoutBlocker({ ...check, now }), null);
  }
}

// A separate owner stays within the real application rate limit on both backends.
export async function checkPayoutApplication({ call, err, admin, point }) {
  const phone = '0599510097';
  const { token } = await call('/auth/register', { body: { phone, name: 'Office seller', password: 'secret1' } });
  const shop = { name: 'Office bakery', kind: 'bakery', city: 'tulkarm', point, phone, licenceNo: 'QA-T',
    licenceExpiresAt: Date.now() + 365 * 86_400_000 };
  for (const terms of [{}, { ...bankTerms, payoutAccountRef: '  ' }, { ...officeTerms, payoutMinAgorot: 99 },
    { ...officeTerms, licenceExpiresAt: Date.now() - 1 }]) {
    await err('/merchant/apply', { token, body: { ...shop, ...terms } }, 400, 'invalid_input');
  }
  const { merchant } = await call('/merchant/apply', { token, body: { ...shop, ...officeTerms } });
  assert.equal(merchant.payoutChannel, 'office_cash');
  assert.equal(merchant.payoutAccountRef, null);
  assert.equal(merchant.payoutFrequency, 'biweekly');
  assert.equal(merchant.payoutTermsVerifiedAt, null);
  const path = '/admin/merchants/' + merchant.id;
  const missing = { token: admin.token, body: { requestId: randomUUID(), amountAgorot: 150, reference: 'UNVERIFIED' } };
  await err(path + '/payout', missing, 409, 'terms_missing');
  await err(path, await reviewMerchant(call, path, { token: admin.token, body: { status: 'active', ...bankTerms, payoutAccountRef: null } }), 409, 'terms_missing');
  const approved = await callReviewedMerchant(call, path, { token: admin.token, body: { status: 'active' } });
  assert.equal(approved.payoutTermsVersion, 1);
  assert.ok(approved.payoutTermsVerifiedAt);
  await err(path + '/payout', missing, 409, 'terms_missing');
  await err(path + '/payout', { ...missing, body: { ...missing.body, requestId: randomUUID() } }, 409, 'insufficient_balance');
  await callReviewedMerchant(call, path, { token: admin.token, body: { status: 'paused' } });
}

export async function checkLegacyTerms({ call, err, admin, db, merchantId }) {
  const path = '/admin/merchants/' + merchantId;
  const token = admin.token;
  await db.atomic({ purpose: 'test' }, () => db.run(`UPDATE merchants SET payout_channel = NULL,
    payout_frequency = NULL, payout_min_agorot = NULL, payout_account_ref = NULL, payout_terms_verified_at = NULL,
    payout_terms_version = 0 WHERE id = ?`, merchantId));
  const legacy = (await call('/admin/merchants', { token })).merchants.find(shop => shop.id === merchantId);
  assert.equal(legacy.payoutChannel, null);
  assert.equal(legacy.payoutTermsVersion, 0);
  const missing = { requestId: randomUUID(), amountAgorot: 100, reference: 'LEGACY-NO-TERMS' };
  await err(path + '/payout', { token, body: missing }, 409, 'terms_missing');
  const verify = body => call(path, { token, body: { ...body, verifyPayout: true } });
  const office = await verify({ ...officeTerms, expectedTermsVersion: 0 });
  assert.equal(office.payoutTermsVersion, 1);
  assert.ok(office.payoutTermsVerifiedAt);
  const verified = await verify({ ...bankTerms, expectedTermsVersion: 1 });
  assert.equal(verified.payoutTermsVersion, 2);
  assert.equal(verified.payoutAccountRef, bankTerms.payoutAccountRef);
  await err(path + '/payout', { token, body: { ...missing, requestId: missing.requestId.toUpperCase() } }, 409, 'terms_missing');
  for (const badVersion of badTermsVersions) {
    await err(path, { token, body: { ...bankTerms, verifyPayout: true, expectedTermsVersion: badVersion } }, 400, 'invalid_input');
    await err(path, await reviewMerchant(call, path, { token, body: { expectedTermsVersion: badVersion } }), 400, 'invalid_input');
    const badReq = randomUUID();
    await err(path + '/payout', { token, body: { ...missing, requestId: badReq, expectedTermsVersion: badVersion } }, 400, 'invalid_input');
    assert.equal(await db.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', badReq.toLowerCase()), undefined,
      `malformed expectedTermsVersion ${String(badVersion)} must not record a refusal`);
    await err(path + '/payout', { token, body: { ...missing, expectedTermsVersion: badVersion } }, 400, 'invalid_input');
  }
  if (db.backend === 'postgres') {
    const duty = role => db.atomic({ purpose: 'test' }, () => db.run('UPDATE users SET staff_role = ? WHERE id = ?', role, admin.user.id));
    await duty('support');
    try {
      for (const badVersion of badTermsVersions) {
        const supportBadReq = randomUUID();
        await err(path + '/payout', { token, body: { ...missing, requestId: supportBadReq, expectedTermsVersion: badVersion } }, 400, 'invalid_input');
        assert.equal(await db.one('SELECT 1 FROM shop_money_refusals WHERE request_id = ?', supportBadReq.toLowerCase()), undefined,
          `support retry with malformed expectedTermsVersion ${String(badVersion)} must not record a refusal`);
      }
    } finally { await duty(null); }
  }
  const stale = { ...missing, requestId: randomUUID(), expectedTermsVersion: 1 };
  await err(path + '/payout', { token, body: stale }, 409, 'terms_stale');
  await err(path + '/payout', { token, body: { ...stale, expectedTermsVersion: 2 } }, 409, 'idempotency_conflict');
  const belowMin = { ...missing, amountAgorot: 99, requestId: randomUUID() };
  await err(path + '/payout', { token, body: belowMin }, 409, 'payout_under_minimum');
  await err(path + '/payout', { token, body: { ...belowMin, requestId: belowMin.requestId.toUpperCase() } }, 409, 'payout_under_minimum');
  await err(path + '/payout', { token, body: { ...belowMin, amountAgorot: 100 } }, 409, 'idempotency_conflict');
}

export async function checkMalformedPayoutReplay({ err, admin, merchantId, requestId, amountAgorot, reference }) {
  for (const badVersion of badTermsVersions) {
    await err(`/admin/merchants/${merchantId}/payout`, {
      token: admin.token,
      body: { requestId, amountAgorot, reference, expectedTermsVersion: badVersion },
    }, 400, 'invalid_input');
  }
}
