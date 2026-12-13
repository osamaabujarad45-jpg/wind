const locales = { ar: 'ar-PS-u-nu-latn', en: 'en-GB' };

type MoneyFormatOptions = {
  exponent?: 0 | 2 | 3;
  locale?: string;
};

type FormatterPair = { whole: Intl.NumberFormat; decimal: Intl.NumberFormat };
const formatterCache = new Map<string, FormatterPair>();

function getFormatters(locale: string, exponent: 0 | 2 | 3): FormatterPair {
  const key = `${locale}:${exponent}`;
  let pair = formatterCache.get(key);
  if (!pair) {
    pair = {
      whole: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
      decimal: new Intl.NumberFormat(locale, { minimumFractionDigits: exponent, maximumFractionDigits: exponent }),
    };
    formatterCache.set(key, pair);
  }
  return pair;
}

/** Formats major currency amounts with optional minor-unit exponent (0, 2, or 3 decimals) and Arabic bidi isolation. */
export function formatMoney(amount: number, language: keyof typeof locales, currency: string, options?: MoneyFormatOptions) {
  if (!Number.isFinite(amount)) return '—';
  const exponent = options?.exponent ?? 2;
  const locale = options?.locale ?? locales[language];
  const { whole, decimal } = getFormatters(locale, exponent);
  const formatter = exponent === 0 || Number.isInteger(amount) ? whole : decimal;
  const digits = formatter.format(Math.abs(amount));
  const sign = amount < 0 && digits !== formatter.format(0) ? '−' : '';
  // Keep the sign, currency and amount on the same line: a word joiner stops a break between the minus and the amount/sign.
  // English reads "₪ 31", Arabic reads "31 ₪" with Latin 0–9 digits (Wind 4 cash pricing handoff, 7 Dec 2026).
  // Isolate Arabic amounts in an LTR isolate (LRI…PDI) so ICU bidi reordering inside RTL sentences keeps "20 ₪"
  // instead of flipping the currency symbol before the digits; aloud() strips isolates for screen readers.
  const prefix = sign ? `${sign}\u2060` : '';
  return language === 'ar' ? `\u2066${prefix}${digits}\u00a0${currency}\u2069` : `${prefix}${currency}\u00a0${digits}`;
}
