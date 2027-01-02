import { aloud } from './model.ts';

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
