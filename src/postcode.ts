// Palestinian national postcode (`P` + 7 digits, first 3 = postal zone) parser, formatter and landmark cleaner.
// Pure module shared by the app and server: no React Native or Node-only imports.
import { foldPlace } from './model.ts';

const BIDI_MARKS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const SEPARATORS = /[\s\-–—]+/g;

/** Normalizes ASCII, Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits to ASCII 0-9. */
function normalizeDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
}

/**
 * Parses a full Palestinian national postcode (`P` + 7 digits).
 * Accepts uppercase/lowercase `P`/`p`, ASCII or Arabic-Indic digits, spaces and dashes.
 * Returns the canonical form (e.g. `P3000233`) or `null`.
 */
export function parsePostcode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = normalizeDigits(raw.replace(BIDI_MARKS, '')).replace(SEPARATORS, '');
  const match = /^[pP](\d{7})$/.exec(compact);
  return match ? `P${match[1]}` : null;
}

/** Formats a postcode into canonical `P` + 7 ASCII digits, or `null` if invalid. */
export const formatPostcode = (raw: unknown): string | null => parsePostcode(raw);

/** Returns the bare 7-digit postal string (for upstream queries) or `null`. */
export function postcodeDigits(raw: unknown): string | null {
  const code = parsePostcode(raw);
  return code ? code.slice(1) : null;
}

/** Screen-reader form: spoken character by character with no bidi marks (e.g. `P 3 0 0 0 2 3 3`). */
export function spokenPostcode(raw: unknown): string {
  const code = parsePostcode(raw);
  return code ? code.split('').join(' ') : '';
}

/**
 * Extracts the useful landmark tail from the ministry's `/reverse-geocode/place` string.
 * Strips the leading governorate and town segments, collapses doubled spaces, drops
 * redundant "Street" after a square/roundabout, caps at 90 chars, and returns `''`
 * when the text names only the town/governorate.
 */
export function cleanPostcodeLandmark(
  raw: unknown,
  context?: { townAr?: string; townEn?: string; governorateAr?: string; governorateEn?: string },
): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(BIDI_MARKS, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';

  const parts = cleaned.split(/[,،]/).map(s => s.trim()).filter(Boolean);
  if (parts.length <= 2) return '';

  const sep = /[\u0600-\u06FF]/.test(cleaned) ? '، ' : ', ';
  let tail = parts.slice(2).join(sep);

  // Clean doubled spaces and redundant "Street" repeated after a square/roundabout.
  tail = tail
    .replace(/\s+/g, ' ')
    .replace(/\b(Square|Roundabout|Circle)\s+Street\b/gi, '$1')
    .replace(/(دوار|ميدان|ساحة)\s+شارع\b/g, '$1')
    .replace(/\s+-\s*|\s*-\s+/g, ' - ')
    .replace(/^[\s,\-–—،]+|[\s,\-–—،]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!tail) return '';

  // Return '' when the tail only repeats the town or governorate name.
  const foldedTail = foldPlace(tail);
  if (!foldedTail) return '';
  const skip = [context?.townAr, context?.townEn, context?.governorateAr, context?.governorateEn]
    .filter((v): v is string => typeof v === 'string' && !!v.trim())
    .map(foldPlace);
  if (skip.includes(foldedTail)) return '';

  if (tail.length > 90) {
    const cut = tail.slice(0, 90);
    const lastSpace = cut.lastIndexOf(' ');
    tail = (lastSpace >= 60 ? cut.slice(0, lastSpace) : cut).replace(/[\s,\-–—،]+$/, '').trim();
  }
  return tail;
}
