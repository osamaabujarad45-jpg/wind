// Horizon 2 — Pillar 1: Global Multi-Rail Payment Engine (Palestine cash-first -> MENA -> Worldwide).
// Shared leaf module importing only `./market-pack.ts` (zero circular dependencies, packaged into api-runtime).
import {
  fromMinorUnits,
  type CurrencyCode,
  type CurrencyExponent,
  type MarketId,
  type MarketPack,
  type PaymentMethod,
} from './market-pack.ts';

export type PaymentRailId = PaymentMethod;
export type SettlementAuthority = 'door_cash' | 'digital_provider';
export type PaymentRailStatus = 'active' | 'planned';

export type PaymentRailDescriptor = {
  readonly id: PaymentRailId;
  readonly settlementAuthority: SettlementAuthority;
  readonly requiresOnlineProvider: boolean;
  readonly supportsPreAuth: boolean;
  readonly supportsPartialRefund: boolean;
  readonly markets: readonly MarketId[];
  readonly label: { readonly ar: string; readonly en: string };
};

export type ResolvedPaymentRail = {
  readonly id: PaymentRailId;
  readonly settlementAuthority: SettlementAuthority;
  readonly requiresOnlineProvider: boolean;
  readonly supportsPreAuth: boolean;
  readonly supportsPartialRefund: boolean;
  readonly status: PaymentRailStatus;
  readonly available: boolean;
  readonly label: { readonly ar: string; readonly en: string };
};

export type MarketPaymentMethods = {
  readonly marketId: MarketId;
  readonly currency: {
    readonly code: CurrencyCode;
    readonly minorUnit: number;
    readonly exponent: CurrencyExponent;
    readonly symbol: { readonly ar: string; readonly en: string };
  };
  readonly cashFirst: boolean;
  readonly defaultMethod: PaymentRailId | null;
  readonly methods: readonly ResolvedPaymentRail[];
};

export const paymentRails: readonly PaymentRailDescriptor[] = [
  {
    id: 'cash',
    settlementAuthority: 'door_cash',
    requiresOnlineProvider: false,
    supportsPreAuth: false,
    supportsPartialRefund: false,
    markets: ['ps', 'jo', 'ae', 'sa'],
    label: { ar: 'نقداً', en: 'Cash' },
  },
  {
    id: 'card',
    settlementAuthority: 'digital_provider',
    requiresOnlineProvider: true,
    supportsPreAuth: true,
    supportsPartialRefund: true,
    markets: ['ps', 'jo', 'ae', 'sa'],
    label: { ar: 'بطاقة بنكية', en: 'Card' },
  },
  {
    id: 'apple_pay',
    settlementAuthority: 'digital_provider',
    requiresOnlineProvider: true,
    supportsPreAuth: true,
    supportsPartialRefund: true,
    markets: ['jo', 'ae', 'sa'],
    label: { ar: 'Apple Pay', en: 'Apple Pay' },
  },
  {
    id: 'google_pay',
    settlementAuthority: 'digital_provider',
    requiresOnlineProvider: true,
    supportsPreAuth: true,
    supportsPartialRefund: true,
    markets: ['jo', 'ae', 'sa'],
    label: { ar: 'Google Pay', en: 'Google Pay' },
  },
  {
    id: 'mada',
    settlementAuthority: 'digital_provider',
    requiresOnlineProvider: true,
    supportsPreAuth: true,
    supportsPartialRefund: true,
    markets: ['sa'],
    label: { ar: 'مدى', en: 'mada' },
  },
];

const railIndex = new Map<string, PaymentRailDescriptor>(paymentRails.map(r => [r.id, r]));

export function isPaymentRailId(value: unknown): value is PaymentRailId {
  return typeof value === 'string' && railIndex.has(value);
}

export function paymentRailById(id: string): PaymentRailDescriptor | undefined {
  return railIndex.get(id.trim().toLowerCase());
}

/**
 * Resolves the customer-visible payment methods for a market.
 * Fail-closed by design: digital rails stay `planned` (`available: false`) unless an explicit
 * online payment provider is active AND the rail is permitted for the market.
 */
export function resolveMarketPaymentRails(
  market: Pick<MarketPack, 'id' | 'currency' | 'paymentMethods' | 'capabilities'>,
  options: { digitalProviderActive?: boolean; enabledRails?: readonly PaymentRailId[] } = {},
): MarketPaymentMethods {
  const providerOn = options.digitalProviderActive === true;
  const enabledSet = options.enabledRails ? new Set<PaymentRailId>(options.enabledRails) : null;

  const methods: ResolvedPaymentRail[] = [];
  for (const id of market.paymentMethods) {
    const desc = railIndex.get(id);
    if (!desc || !desc.markets.includes(market.id)) continue;
    const enabledByRail = !enabledSet || enabledSet.has(id);
    const available = desc.requiresOnlineProvider ? providerOn && enabledByRail : enabledByRail;
    methods.push({
      id: desc.id,
      settlementAuthority: desc.settlementAuthority,
      requiresOnlineProvider: desc.requiresOnlineProvider,
      supportsPreAuth: desc.supportsPreAuth,
      supportsPartialRefund: desc.supportsPartialRefund,
      status: available ? 'active' : 'planned',
      available,
      label: desc.label,
    });
  }

  const preferredCash = market.capabilities.cashFirst
    ? methods.find(m => m.id === 'cash' && m.available)?.id
    : undefined;
  const firstAvailable = methods.find(m => m.available)?.id;
  const defaultMethod: PaymentRailId | null = preferredCash ?? firstAvailable ?? null;

  return {
    marketId: market.id,
    currency: {
      code: market.currency.code,
      minorUnit: market.currency.minorUnit,
      exponent: market.currency.exponent,
      symbol: market.currency.symbol,
    },
    cashFirst: market.capabilities.cashFirst,
    defaultMethod,
    methods,
  };
}

/**
 * Safely parses a GET /api/payments/methods payload against the resolved session MarketPack.
 * Re-validates every server-reported active rail through `resolveMarketPaymentRails` so
 * malformed, offline, cross-market, or forged payloads can never activate disallowed rails.
 */
export function resolveSessionPaymentMethods(
  payload: unknown,
  fallbackMarket: Pick<MarketPack, 'id' | 'currency' | 'paymentMethods' | 'capabilities'>,
): MarketPaymentMethods {
  if (!payload || typeof payload !== 'object') return resolveMarketPaymentRails(fallbackMarket);
  const record = payload as { marketId?: unknown; methods?: unknown };
  if (record.marketId !== fallbackMarket.id || !Array.isArray(record.methods) || record.methods.length === 0) {
    return resolveMarketPaymentRails(fallbackMarket);
  }
  const reportedRails = new Set<PaymentRailId>();
  const activeRails = new Set<PaymentRailId>();
  let validEntries = 0;
  let digitalProviderActive = false;
  for (const item of record.methods) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { id?: unknown; available?: unknown; status?: unknown };
    if (!isPaymentRailId(entry.id) || typeof entry.available !== 'boolean') continue;
    if (entry.status !== 'active' && entry.status !== 'planned') continue;
    validEntries += 1;
    reportedRails.add(entry.id);
    if (entry.available && entry.status === 'active') {
      activeRails.add(entry.id);
      const desc = railIndex.get(entry.id);
      if (desc?.requiresOnlineProvider) digitalProviderActive = true;
    }
  }
  if (validEntries === 0) return resolveMarketPaymentRails(fallbackMarket);
  // Keep digital rails strictly allowlisted (fail-closed), while preserving cash unless explicitly disabled by the server.
  const enabledRails = fallbackMarket.paymentMethods.filter(id => {
    const desc = railIndex.get(id);
    if (desc && !desc.requiresOnlineProvider) return !reportedRails.has(id) || activeRails.has(id);
    return activeRails.has(id);
  });
  return resolveMarketPaymentRails(fallbackMarket, {
    digitalProviderActive,
    enabledRails,
  });
}

export type OrderPaymentRailResult =
  | { readonly ok: true; readonly rail: PaymentRailId }
  | { readonly ok: false; readonly status: 400; readonly code: 'invalid_payment_method' }
  | { readonly ok: false; readonly status: 409; readonly code: 'payment_method_unavailable' };

/**
 * Validates the payment rail an order is booked with, fail-closed against the market's currently active rails.
 * Omitted (undefined/null) means cash, so every pre-rail client keeps booking cash orders; a market without active cash
 * refuses the omission instead of silently booking a rail the customer never chose. Unknown or non-string values are a
 * 400; a known rail that is planned, inactive or outside the market is a 409.
 */
export function validateOrderPaymentRail(
  input: unknown,
  market: Pick<MarketPack, 'id' | 'currency' | 'paymentMethods' | 'capabilities'>,
  options: { digitalProviderActive?: boolean; enabledRails?: readonly PaymentRailId[] } = {},
): OrderPaymentRailResult {
  const unavailable = { ok: false, status: 409, code: 'payment_method_unavailable' } as const;
  const active = resolveMarketPaymentRails(market, options).methods.filter(m => m.available && m.status === 'active');
  if (input === undefined || input === null) return active.some(m => m.id === 'cash') ? { ok: true, rail: 'cash' } : unavailable;
  if (!isPaymentRailId(input)) return { ok: false, status: 400, code: 'invalid_payment_method' };
  return active.some(m => m.id === input) ? { ok: true, rail: input } : unavailable;
}

export type AmountValidationResult =
  | { readonly ok: true; readonly amountMinor: number; readonly major: number; readonly currency: CurrencyCode }
  | { readonly ok: false; readonly reason: 'invalid_amount' | 'exceeds_limit' };

/** Validates an integer minor-unit payment amount against a market's currency scale and optional ceiling. */
export function validatePaymentAmountMinor(
  amountMinor: unknown,
  market: Pick<MarketPack, 'currency'>,
  maxMinor?: number,
): AmountValidationResult {
  if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return { ok: false, reason: 'invalid_amount' };
  }
  if (maxMinor !== undefined) {
    if (!Number.isSafeInteger(maxMinor) || maxMinor <= 0) return { ok: false, reason: 'invalid_amount' };
    if (amountMinor > maxMinor) return { ok: false, reason: 'exceeds_limit' };
  }
  return {
    ok: true,
    amountMinor,
    major: fromMinorUnits(amountMinor, market),
    currency: market.currency.code,
  };
}

export type SettlementSnapshot = {
  readonly cashCollectedMinor: number;
  readonly digitalCapturedMinor: number;
  readonly digitalRefundedMinor: number;
};

export type SettlementDecision =
  | { readonly allowed: true; readonly authority: SettlementAuthority }
  | { readonly allowed: false; readonly reason: 'unknown_rail' | 'invalid_state' | 'settlement_conflict' };

/**
 * Shared T31 single-settlement-authority rule:
 * An order cannot simultaneously carry collected door cash and an unrefunded digital capture.
 * A full digital refund (`digitalRefundedMinor === digitalCapturedMinor`) releases the order back to cash.
 */
export function canSettleWithRail(rail: PaymentRailId, state: SettlementSnapshot): SettlementDecision {
  const desc = railIndex.get(rail);
  if (!desc) return { allowed: false, reason: 'unknown_rail' };
  const { cashCollectedMinor, digitalCapturedMinor, digitalRefundedMinor } = state;
  if (
    !Number.isSafeInteger(cashCollectedMinor) || cashCollectedMinor < 0
    || !Number.isSafeInteger(digitalCapturedMinor) || digitalCapturedMinor < 0
    || !Number.isSafeInteger(digitalRefundedMinor) || digitalRefundedMinor < 0
    || digitalRefundedMinor > digitalCapturedMinor
  ) {
    return { allowed: false, reason: 'invalid_state' };
  }
  const standingDigitalMinor = digitalCapturedMinor - digitalRefundedMinor;
  if (desc.settlementAuthority === 'door_cash') {
    if (standingDigitalMinor > 0) return { allowed: false, reason: 'settlement_conflict' };
    return { allowed: true, authority: 'door_cash' };
  }
  if (cashCollectedMinor > 0) return { allowed: false, reason: 'settlement_conflict' };
  return { allowed: true, authority: 'digital_provider' };
}

/** Returns only active, customer-selectable payment rails in canonical market order. */
export function activePaymentRails(paymentMethods: Pick<MarketPaymentMethods, 'methods'>): readonly ResolvedPaymentRail[] {
  return paymentMethods.methods.filter(m => m.available && m.status === 'active');
}

/** True when a market has 2+ active payment rails and checkout should offer a rail selector. */
export function hasMultiplePaymentRails(paymentMethods: Pick<MarketPaymentMethods, 'methods'>): boolean {
  return activePaymentRails(paymentMethods).length > 1;
}

/**
 * Resolves the effective checkout payment rail fail-closed:
 * keeps `selected` only if currently active in `paymentMethods`; otherwise falls back to `defaultMethod`
 * (when active) or the first active rail, or `null` if no rails are active.
 */
export function effectivePaymentRail(
  paymentMethods: Pick<MarketPaymentMethods, 'methods' | 'defaultMethod'>,
  selected?: PaymentRailId | null,
): PaymentRailId | null {
  const active = activePaymentRails(paymentMethods);
  if (active.length === 0) return null;
  if (selected && active.some(m => m.id === selected)) return selected;
  if (paymentMethods.defaultMethod && active.some(m => m.id === paymentMethods.defaultMethod)) {
    return paymentMethods.defaultMethod;
  }
  return active[0]!.id;
}

/** Localized display label for a payment rail (`ar` or `en`), with safe fallback to the canonical descriptor. */
export function paymentRailLabel(
  paymentMethods: Pick<MarketPaymentMethods, 'methods'>,
  railId: PaymentRailId,
  language: 'ar' | 'en',
): string {
  const fromMarket = paymentMethods.methods.find(m => m.id === railId);
  if (fromMarket) return fromMarket.label[language];
  const fromCatalog = railIndex.get(railId);
  return fromCatalog ? fromCatalog.label[language] : railId;
}
