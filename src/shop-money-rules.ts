import { aloud } from './model.ts';

export const refundSettlementMethods = ['cash', 'account_credit'] as const;
export type RefundSettlementMethod = (typeof refundSettlementMethods)[number];

export function isRefundSettlementMethod(value: unknown): value is RefundSettlementMethod {
  return typeof value === 'string' && (refundSettlementMethods as readonly string[]).includes(value);
}

/** Legacy callers omitting settlementMethod default to cash; guarded callers must supply a valid choice. */
export function parseRefundSettlementMethod(value: unknown, guarded: boolean): RefundSettlementMethod | null {
  if (value === undefined) return guarded ? null : 'cash';
  return isRefundSettlementMethod(value) ? value : null;
}

// A pasted bank reference may carry bidi controls or invisible separators.
// Canonicalize before measuring, displaying, persisting or comparing the intent.
export function moneyDetail(value: string) {
  const visible = value.replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, '').replace(/\p{Cc}/gu, ' ');
  return aloud(visible).normalize('NFC');
}

export function moneyDetailKey(value: string) {
  return moneyDetail(value).toLowerCase();
}

export function validMoneyDetail(value: string, kind: 'payout' | 'refund') {
  const clean = moneyDetail(value);
  const length = Array.from(clean.replace(/\p{M}/gu, '')).length;
  return kind === 'payout' ? length >= 2 && clean.length <= 80 : length >= 5 && clean.length <= 500;
}
