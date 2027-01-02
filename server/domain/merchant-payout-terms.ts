import type { Persistence, Row } from '../db/persistence.ts';
import { parsePayoutTerms, payoutBlocker, type PrivatePayout, type PayoutTerms } from '../../src/merchant-payout-rules.ts';
import type { ShopDeps } from './shop.ts';

type Context = Pick<ShopDeps, 'db' | 'fail'>;

export const emptyPrivatePayout: PrivatePayout = {
  payoutChannel: null,
  payoutFrequency: null,
  payoutMinAgorot: null,
  payoutAccountRef: null,
  payoutTermsVerifiedAt: null,
  payoutTermsVersion: 0,
};

// On SQLite the additive columns exist from startup; on PostgreSQL migration 77 adds them.
export async function payoutTermsReady(db: Persistence): Promise<boolean> {
  if (db.backend !== 'postgres') return true;
  return db.memo('payoutTermsReady', async () => !!(await db.one('SELECT version FROM schema_migrations WHERE version = 77')));
}

export async function requirePayoutTermsReady({ db, fail }: Context) {
  if (!await payoutTermsReady(db)) fail(503, 'service_unavailable');
}

export async function readPrivatePayout(db: Persistence, m: Row): Promise<PrivatePayout> {
  return await payoutTermsReady(db) ? privatePayout(m) : emptyPrivatePayout;
}

export function privatePayout(m: Row): PrivatePayout {
  return {
    payoutChannel: m.payout_channel ?? null,
    payoutFrequency: m.payout_frequency ?? null,
    payoutMinAgorot: m.payout_min_agorot == null ? null : Number(m.payout_min_agorot),
    payoutAccountRef: m.payout_account_ref ?? null,
    payoutTermsVerifiedAt: m.payout_terms_verified_at == null ? null : Number(m.payout_terms_verified_at),
    payoutTermsVersion: Number(m.payout_terms_version ?? 0),
  };
}

function sameTerms(m: Row, terms: PayoutTerms) {
  const current = privatePayout(m);
  return current.payoutChannel === terms.payoutChannel && current.payoutFrequency === terms.payoutFrequency
    && current.payoutMinAgorot === terms.payoutMinAgorot && current.payoutAccountRef === terms.payoutAccountRef;
}

type Change = { merchant: Row; input: Row; verifiedAt?: number };

// This write shares the application/approval transaction. Never include the account in the settings audit.
export async function savePayoutTerms(ctx: Context, { merchant, input, verifiedAt }: Change) {
  await requirePayoutTermsReady(ctx);
  const { db, fail } = ctx;
  const terms = parsePayoutTerms(input) ?? fail(400, 'invalid_input');
  const changed = !sameTerms(merchant, terms);
  const bump = changed || (verifiedAt != null && !Number(merchant.payout_terms_version ?? 0)) ? 1 : 0;
  const existing = merchant.payout_terms_verified_at == null ? null : Number(merchant.payout_terms_verified_at);
  const stamp = verifiedAt == null ? null : (!changed && existing) || verifiedAt;
  await db.run(`UPDATE merchants SET payout_channel = ?, payout_frequency = ?, payout_min_agorot = ?,
    payout_account_ref = ?, payout_terms_verified_at = ?, payout_terms_version = payout_terms_version + ?
    WHERE id = ?`, terms.payoutChannel, terms.payoutFrequency, terms.payoutMinAgorot, terms.payoutAccountRef,
    stamp, bump, merchant.id);
}

export function hasPayoutInput(body: Row) {
  return ['payoutChannel', 'payoutFrequency', 'payoutMinAgorot', 'payoutAccountRef'].some(key => key in body);
}

function assertVerifyPayoutGuard(body: Row, fail: ShopDeps['fail']) {
  if (!Number.isSafeInteger(body.expectedUpdatedAt) && body.expectedTermsVersion === undefined) fail(409, 'settings_changed');
}

export function assertPayoutVerifyScope({ body, role, status }: { body: Row; role: string | null; status: unknown }, fail: ShopDeps['fail']) {
  if (body.verifyPayout !== true) return;
  if (role !== 'platform_admin' && !['active', 'paused'].includes(String(status))) fail(403, 'forbidden');
  assertVerifyPayoutGuard(body, fail);
}

export function parseExpectedTermsVersion(value: unknown, fail: ShopDeps['fail']): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number') fail(400, 'invalid_input');
  if (!Number.isSafeInteger(value)) fail(400, 'invalid_input');
  if (value < 0) fail(400, 'invalid_input');
  return value;
}

export async function verifyMerchantTerms(ctx: Context, change: { merchant: Row; body: Row; status: string; now: number }) {
  const { merchant, body, status, now } = change;
  const expectedTermsVersion = parseExpectedTermsVersion(body.expectedTermsVersion, ctx.fail);
  const submitted = hasPayoutInput(body);
  const approving = merchant.status === 'pending' && status === 'active';
  if (!submitted && !approving) return;
  await requirePayoutTermsReady(ctx);
  if (expectedTermsVersion !== undefined && expectedTermsVersion !== Number(merchant.payout_terms_version ?? 0)) {
    ctx.fail(409, 'terms_stale');
  }
  const input = submitted ? body : privatePayout(merchant);
  if (!parsePayoutTerms(input)) ctx.fail(409, 'terms_missing');
  await savePayoutTerms(ctx, { merchant, input, verifiedAt: now });
}

type Check = { merchant: Row; expectedTermsVersion?: number; amountAgorot: number; payableAgorot: number; now: number };

// Called only after locking the merchant. Read the latest payout in a fresh statement after the lock wait.
export async function confirmedChannel({ db, fail }: Context, check: Check) {
  const latest = await db.one(`SELECT MAX(created_at) AS paid FROM shop_ledger
    WHERE book = 'merchant' AND merchant_id = ? AND kind = 'payout'`, check.merchant.id);
  const merchant = { ...privatePayout(check.merchant), lastPayoutAt: latest?.paid == null ? null : Number(latest.paid) };
  const blocker = payoutBlocker({ ...check, merchant });
  if (blocker) fail(409, blocker);
  return merchant.payoutChannel!;
}
