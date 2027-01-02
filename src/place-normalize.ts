// Phase 10: Shared Palestinian Arabic + Levantine Arabizi place normalization.
// Pure, offline-safe, deterministic — use the same spelling fold as place identity and map search.
import { foldPlace } from './model.ts';

const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** Fold Eastern Arabic (٠-٩) and Persian (۰-۹) digits to ASCII 0-9. */
export function normalizeArabicDigits(text: string): string {
  return String(text ?? '').replace(ARABIC_INDIC, ch => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06F0 ? code - 0x06F0 : code - 0x0660);
  });
}

/** Normalize Arabic hamza/alef/ta-marbuta/diacritics, digits, casing, and punctuation. */
export function normalizePlaceText(text: string): string {
  return foldPlace(String(text ?? ''));
}

/** Palestinian town & common landmark Latin/Arabizi aliases folded to canonical Arabic/English roots. */
const PALESTINIAN_ALIASES: Readonly<Record<string, readonly string[]>> = {
  ramalla: ['ramallah', 'رام الله'],
  ramallah: ['ramallah', 'رام الله'],
  bireh: ['al bireh', 'البيره'],
  albireh: ['al bireh', 'البيره'],
  elbireh: ['al bireh', 'البيره'],
  khalil: ['hebron', 'الخليل'],
  alkhalil: ['hebron', 'الخليل'],
  elkhalil: ['hebron', 'الخليل'],
  tulkarem: ['tulkarm', 'طولكرم'],
  toulkarm: ['tulkarm', 'طولكرم'],
  qalqilia: ['qalqilya', 'قلقيليه'],
  qalqiliya: ['qalqilya', 'قلقيليه'],
  kalkilya: ['qalqilya', 'قلقيليه'],
  janin: ['jenin', 'جنين'],
  ariha: ['jericho', 'اريحا'],
  areeha: ['jericho', 'اريحا'],
  nablos: ['nablus', 'نابلس'],
  nablous: ['nablus', 'نابلس'],
  beitlahm: ['bethlehem', 'بيت لحم'],
  baytlahm: ['bethlehem', 'بيت لحم'],
  quds: ['jerusalem', 'القدس'],
  alquds: ['jerusalem', 'القدس'],
  qods: ['jerusalem', 'القدس'],
  salfit: ['salfit', 'سلفيت'],
  tubas: ['tubas', 'طوباس'],
  manara: ['المناره', 'manara'],
  almanara: ['المناره', 'manara'],
  dawar: ['دوار'],
  duwar: ['دوار'],
  mushfa: ['مستشفي'],
  mustashfa: ['مستشفي'],
  jamea: ['جامعه'],
  jamia: ['جامعه'],
};

const aliasesFor = (key: string) => Object.hasOwn(PALESTINIAN_ALIASES, key) ? PALESTINIAN_ALIASES[key] : undefined;

const ARABIZI_DIGITS: Readonly<Record<string, string>> = {
  '2': 'ا',
  '3': 'ع',
  '4': 'ش',
  '5': 'خ',
  '6': 'ط',
  '7': 'ح',
  '8': 'ق',
  '9': 'ص',
};

const LATIN_PHONETIC: readonly [RegExp, string][] = [
  [/sh/g, 'ش'],
  [/kh/g, 'خ'],
  [/gh/g, 'غ'],
  [/th/g, 'ث'],
  [/dh/g, 'ذ'],
  [/ch/g, 'ش'],
  [/ee|ie|ei/g, 'ي'],
  [/oo|ou/g, 'و'],
  [/a/g, 'ا'],
  [/b/g, 'ب'],
  [/t/g, 'ت'],
  [/j/g, 'ج'],
  [/d/g, 'د'],
  [/r/g, 'ر'],
  [/z/g, 'ز'],
  [/s/g, 'س'],
  [/f/g, 'ف'],
  [/q/g, 'ق'],
  [/k/g, 'ك'],
  [/l/g, 'ل'],
  [/m/g, 'م'],
  [/n/g, 'ن'],
  [/h/g, 'ه'],
  [/w|u|o/g, 'و'],
  [/y|i|e/g, 'ي'],
];

/** Convert a single Levantine Arabizi token (containing both Latin letters and Arabizi numerals) to Arabic script. */
export function arabiziWordToArabic(word: string): string | null {
  if (!/[a-z]/.test(word) || !/[23456789]/.test(word)) return null;
  if (!/^[a-z0-9]+$/.test(word)) return null;
  let out = word.replace(/[23456789]/g, d => ARABIZI_DIGITS[d] ?? d);
  for (const [pattern, replacement] of LATIN_PHONETIC) out = out.replace(pattern, replacement);
  // Drop redundant medial vowels that Arabic omits (e.g. 3ein -> عين, 7ara -> حارا/حاره).
  const normalized = normalizePlaceText(out);
  return normalized.length >= 2 ? normalized : null;
}

/** Expand a normalized query into literal + Palestinian alias + Levantine Arabizi search candidates. */
export function expandPlaceQuery(query: string): string[] {
  const norm = normalizePlaceText(query);
  if (!norm) return [];
  const out = new Set<string>([norm]);
  const compact = norm.replace(/\s+/g, '');
  const wholeAliases = aliasesFor(compact) ?? aliasesFor(norm);
  if (wholeAliases) for (const a of wholeAliases) out.add(normalizePlaceText(a));
  const tokens = norm.split(' ');
  let changed = false;
  const arabiziTokens = tokens.map(tok => {
    const ar = arabiziWordToArabic(tok);
    if (ar) { changed = true; return ar; }
    return tok;
  });
  if (changed) {
    out.add(arabiziTokens.join(' '));
    // Also add consonantal form dropping weak medial alif/ya/waw duplication for fuzzy Arabizi hits (e.g. 3ein -> عين).
    const compactAr = arabiziTokens.map(t => t.replace(/يي/g, 'ي').replace(/وو/g, 'و').replace(/اا/g, 'ا')).join(' ');
    out.add(compactAr);
  }
  if (tokens.length === 1) {
    const t = tokens[0];
    if (t.length >= 4 && (t.startsWith('al') || t.startsWith('el'))) {
      const stripped = t.slice(2);
      const sub = aliasesFor(stripped);
      if (sub) for (const a of sub) out.add(normalizePlaceText(a));
    }
  }
  return [...out];
}

// JavaScript's word-boundary assertion is ASCII-oriented; Arabic article removal instead uses
// normalized word starts and keeps short or non-Arabic tokens intact.
const withoutArticle = (text: string) => text.split(' ').map(word => /^ال[ء-غف-ي]{2}/u.test(word) ? word.slice(2) : word).join(' ');

/** True when any expanded Arabic, English, or Levantine Arabizi candidate matches the normalized haystack. */
export function placeMatchesQuery(haystack: string, query: string): boolean {
  const hay = normalizePlaceText(haystack);
  if (!hay) return false;
  const hayStripped = withoutArticle(hay);
  for (const candidate of expandPlaceQuery(query)) {
    if (hay.includes(candidate)) return true;
    const stripped = withoutArticle(candidate);
    if (stripped.length >= 2 && hayStripped.includes(stripped)) return true;
  }
  return false;
}
