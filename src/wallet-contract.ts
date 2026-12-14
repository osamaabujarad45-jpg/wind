// Horizon 2 — Pillar 3: Shared Customer Wallet & Account-Credit Foundation.
// Pure leaf module importing only `./market-pack.ts` (zero circular dependencies, packaged into api-runtime).
import {
  fromMinorUnits,
  toMinorUnits,
  type CurrencyCode,
  type CurrencyExponent,
  type MarketId,
  type MarketPack,
} from './market-pack.ts';

export type WalletCreditKind = 'referral_reward' | 'goodwill_credit' | 'promo_credit';

export type WalletCreditSource = {
  readonly code: unknown;
  readonly amount: unknown;
  readonly expiresAt: unknown;
};

export type WalletCreditItem = {
  readonly code: string;
  readonly kind: WalletCreditKind;
  readonly amountMinor: number;
  readonly amountMajor: number;
  readonly expiresAt: number;
};

export type WalletBalanceSummary = {
  readonly marketId: MarketId;
  readonly currency: {
    readonly code: CurrencyCode;
    readonly minorUnit: number;
    readonly exponent: CurrencyExponent;
    readonly symbol: { readonly ar: string; readonly en: string };
  };
  readonly availableMinor: number;
  readonly availableMajor: number;
  readonly creditCount: number;
  readonly nextExpiryAt: number | null;
  readonly credits: readonly WalletCreditItem[];
};

export type WalletApplicationDecision =
  | { readonly ok: true; readonly appliedMinor: number; readonly remainingDueMinor: number; readonly currency: CurrencyCode }
  | { readonly ok: false; readonly reason: 'invalid_amount' | 'insufficient_balance' | 'exceeds_order' | 'currency_mismatch' };

/** Classifies a Wind customer-owned credit code by its server-issued prefix (`R` referral, `C` goodwill). */
export function classifyWalletCredit(code: string): WalletCreditKind {
  const trimmed = code.trim().toUpperCase();
  if (trimmed.startsWith('R')) return 'referral_reward';
  if (trimmed.startsWith('C')) return 'goodwill_credit';
  return 'promo_credit';
}

/**
 * Builds a deterministic minor-unit wallet summary for a customer in the active market.
 * Fail-closed: skips expired, non-positive, malformed, duplicate-code, or unsafe-integer rows.
 */
export function buildCustomerWalletSummary(
  market: Pick<MarketPack, 'id' | 'currency'>,
  rows: readonly WalletCreditSource[],
  now = Date.now(),
): WalletBalanceSummary {
  const seen = new Set<string>();
  const credits: WalletCreditItem[] = [];
  let availableMinor = 0;

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (typeof row.code !== 'string') continue;
    const code = row.code.trim();
    if (!code || code.length > 32 || seen.has(code)) continue;
    const amount = typeof row.amount === 'number' ? row.amount : Number(row.amount);
    const expiresAt = typeof row.expiresAt === 'number' ? row.expiresAt : Number(row.expiresAt);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) continue;
    const amountMinor = toMinorUnits(amount, market);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) continue;
    if (!Number.isSafeInteger(availableMinor + amountMinor)) continue;
    seen.add(code);
    availableMinor += amountMinor;
    credits.push({
      code,
      kind: classifyWalletCredit(code),
      amountMinor,
      amountMajor: fromMinorUnits(amountMinor, market),
      expiresAt,
    });
  }

  credits.sort((a, b) => a.expiresAt - b.expiresAt || a.code.localeCompare(b.code));

  return {
    marketId: market.id,
    currency: {
      code: market.currency.code,
      minorUnit: market.currency.minorUnit,
      exponent: market.currency.exponent,
      symbol: market.currency.symbol,
    },
    availableMinor,
    availableMajor: fromMinorUnits(availableMinor, market),
    creditCount: credits.length,
    nextExpiryAt: credits.length > 0 ? credits[0]!.expiresAt : null,
    credits,
  };
}

/** Maximum integer minor units from wallet balance that can apply to an order without breaching `minPayableMinor`. */
export function maxApplicableWalletMinor(
  orderAmountMinor: number,
  availableMinor: number,
  minPayableMinor = 0,
): number {
  if (
    !Number.isSafeInteger(orderAmountMinor) || orderAmountMinor <= 0
    || !Number.isSafeInteger(availableMinor) || availableMinor <= 0
    || !Number.isSafeInteger(minPayableMinor) || minPayableMinor < 0
  ) {
    return 0;
  }
  const headroom = Math.max(0, orderAmountMinor - minPayableMinor);
  return Math.min(availableMinor, headroom);
}

/**
 * Validates applying `requestedMinor` from a customer's wallet to an order in `market`.
 * Fail-closed on currency mismatch, non-integer/negative values, insufficient balance, or over-application.
 */
export function validateWalletApplication(
  orderAmountMinor: unknown,
  requestedMinor: unknown,
  availableMinor: unknown,
  market: Pick<MarketPack, 'currency'>,
  orderCurrency?: string,
): WalletApplicationDecision {
  if (orderCurrency !== undefined && orderCurrency !== market.currency.code) {
    return { ok: false, reason: 'currency_mismatch' };
  }
  if (
    typeof orderAmountMinor !== 'number' || !Number.isSafeInteger(orderAmountMinor) || orderAmountMinor <= 0
    || typeof requestedMinor !== 'number' || !Number.isSafeInteger(requestedMinor) || requestedMinor <= 0
    || typeof availableMinor !== 'number' || !Number.isSafeInteger(availableMinor) || availableMinor < 0
  ) {
    return { ok: false, reason: 'invalid_amount' };
  }
  if (requestedMinor > availableMinor) {
    return { ok: false, reason: 'insufficient_balance' };
  }
  if (requestedMinor > orderAmountMinor) {
    return { ok: false, reason: 'exceeds_order' };
  }
  return {
    ok: true,
    appliedMinor: requestedMinor,
    remainingDueMinor: orderAmountMinor - requestedMinor,
    currency: market.currency.code,
  };
}
