// Pure input helpers for merchant forms (K7 licence expiry, K8 weighed-line validation).
// Kept outside src/app/ so Expo Router does not treat it as a route and unit tests can import it directly.
import { latinDigits, licenceExpiryFromText, lineAgorot, minorFromText } from './model.ts';
import { MAX_DELTA_AGOROT, validateVariantGroups, type ItemVariantGroup } from './shop-variants.ts';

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

// ---------- Item options (sizes, extras) as the shop types them ----------

export type OptionDraft = { id: string; nameAr: string; nameEn: string; extra: string; available: boolean };
/** `max: null` lets the customer take every option, however many the shop adds later. */
export type GroupDraft = { id: string; nameAr: string; nameEn: string; required: boolean; min: number; max: number | null; options: OptionDraft[] };

export const optionDrafts = (groups: readonly ItemVariantGroup[] = []): GroupDraft[] => groups.map(g => ({
  id: g.id, nameAr: g.nameAr, nameEn: g.nameEn, required: g.required, min: g.minSelect,
  max: g.maxSelect > 1 && g.maxSelect === g.options.length ? null : g.maxSelect,
  options: g.options.map(o => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, extra: o.deltaAgorot ? String(o.deltaAgorot / 100) : '', available: o.available })),
}));

/** The shop types a name once, in its own language; the other language follows it until someone gives that one its own name. */
export function renameDraft<T extends { nameAr: string; nameEn: string }>(draft: T, value: string, language: 'ar' | 'en'): T {
  const old = language === 'ar' ? draft.nameAr : draft.nameEn, other = language === 'ar' ? draft.nameEn : draft.nameAr;
  // An Arabic name is never overwritten from the English form: there the shop is adding the English one.
  const own = language === 'en' && /[\u0600-\u06FF]/.test(other);
  const mirrored = !own && (!other || other === old) ? value : other;
  return { ...draft, nameAr: language === 'ar' ? value : mirrored, nameEn: language === 'ar' ? mirrored : value };
}

/** The groups to save, or which field still needs the shop. The server checks the same rules again. */
export function groupsFromDrafts(drafts: readonly GroupDraft[]): { groups: ItemVariantGroup[] } | { missing: 'name' | 'price' } {
  const groups: ItemVariantGroup[] = [];
  for (const d of drafts) {
    const options: ItemVariantGroup['options'] = [];
    for (const o of d.options) {
      const deltaAgorot = o.extra.trim() ? minorFromText(o.extra) : 0;
      if (!Number.isSafeInteger(deltaAgorot) || deltaAgorot < 0 || deltaAgorot > MAX_DELTA_AGOROT) return { missing: 'price' };
      options.push({ id: o.id, nameAr: o.nameAr.trim(), nameEn: o.nameEn.trim(), deltaAgorot, available: o.available });
    }
    const maxSelect = Math.max(1, Math.min(d.max ?? options.length, options.length));
    groups.push({ id: d.id, nameAr: d.nameAr.trim(), nameEn: d.nameEn.trim(), required: d.required,
      minSelect: d.required ? Math.max(1, Math.min(d.min, maxSelect)) : 0, maxSelect, options });
  }
  const checked = validateVariantGroups(groups);
  return checked.ok ? { groups: checked.groups } : { missing: 'name' };
}
