// Pure input helpers for merchant forms (K7 licence expiry, K8 weighed-line validation).
// Kept outside src/app/ so Expo Router does not treat it as a route and unit tests can import it directly.
import { latinDigits, licenceExpiryFromText, lineAgorot } from './model.ts';

export const MIN_WEIGHT_GRAMS = 1;
export const MAX_WEIGHT_GRAMS = 50_000;
export const MIN_TYPICAL_WEIGHT_GRAMS = 50;

/** Format a number-pad or pasted trade licence expiry as YYYY-MM-DD (up to 8 digits, Arabic-Indic accepted). */
export function licenceExpiryText(value: string): string {
  const digits = latinDigits(value).replace(/\D/g, '').slice(0, 8);
  if (digits.length > 6) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  if (digits.length > 4) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return digits;
}

/** True when an entered trade licence expiry should show an inline error (after blur or all 8 digits). */
export function licenceExpiryError(value: string, todayMs: number, touched: boolean): boolean {
  if (!value.trim()) return false;
  const digits = latinDigits(value).replace(/\D/g, '');
  if (!touched && digits.length < 8) return false;
  return !(licenceExpiryFromText(value) > todayMs);
}

export type WeightAssessment =
  | { state: 'empty' }
  | { state: 'invalid'; grams: number }
  | { state: 'valid'; grams: number; priceAgorot: number; outlier: boolean };

/**
 * Validate a weighed-item entry in grams against server bounds (1..50,000 g) and flag likely unit slips
 * (for example typing "2" for 2 kg, or adding an extra zero) against the customer's ordered weight.
 */
export function assessWeight(raw: string, orderedMilli: number, unitAgorot: number): WeightAssessment {
  const digits = latinDigits(raw).trim();
  if (!digits) return { state: 'empty' };
  if (!/^\d+$/.test(digits)) return { state: 'invalid', grams: Number.NaN };
  const grams = Number(digits);
  if (!Number.isSafeInteger(grams) || grams < MIN_WEIGHT_GRAMS || grams > MAX_WEIGHT_GRAMS) {
    return { state: 'invalid', grams };
  }
  const priceAgorot = lineAgorot(unitAgorot, grams);
  const minExpected = Math.max(MIN_TYPICAL_WEIGHT_GRAMS, Math.round(orderedMilli * 0.5));
  const maxExpected = Math.max(orderedMilli * 2, orderedMilli + 250);
  const outlier = grams < minExpected || grams > maxExpected;
  return { state: 'valid', grams, priceAgorot, outlier };
}
