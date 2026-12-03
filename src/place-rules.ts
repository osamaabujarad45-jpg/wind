// The public place form (WP18): the server enforces these rules and the app uses them to mark the field to fix. Names, phone and
// hours share one implementation. The web address is parsed in full only by the server (server/domain/public-url.ts); the app checks
// its shape loosely (Arabic domains included), so the server stays the one that decides.
import { holdsPhoneNumber, latinDigits } from './model.ts';

export const PLACE_LIMITS = { name: 90, phone: 40, website: 240, hours: 120 } as const;

// Format characters nobody types on purpose: bidi overrides, isolates and marks, zero-width spaces and joiners of words, Arabic number
// signs. In a public name they can reverse the text around it or split its duplicate key. ZWNJ/ZWJ (U+200C/D) stay: they shape letters.
const INVISIBLE = /[\u00AD\u0600-\u0605\u061C\u06DD\u08E2\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
/** The text as a person sees it: invisible format characters removed, any run of spaces or line breaks made one space. */
export const visibleText = (value: unknown) => typeof value === 'string' ? value.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim() : '';

export const hasMarkup = (value: string) => /[<>"]/.test(value);
export const writtenInArabic = (value: string) => /[\u0600-ۿ]/.test(value);
/** A place's phone as dialable ASCII: Arabic-Indic, Persian and fullwidth digits are normal keyboard input. */
export const placePhoneDigits = (value: string) => latinDigits(value).replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xFF10));
/** A place's phone: digits with the usual separators, at least three digits. */
export const validPlacePhone = (value: string) => { const ascii = placePhoneDigits(value);
  return /^[+0-9()\s./-]{3,40}$/.test(ascii) && (ascii.match(/\d/g)?.length ?? 0) >= 3; };
// Times (08:00, ٠٨:٠٠, 8am) are what hours are made of; any other run of seven digits is a phone number, refused as in a name.
const TIMES = /\p{Nd}{1,2}:\p{Nd}{2}\+?|\p{Nd}{1,2}\s*(?:[ap]m|[AP]M)/gu;
/** Opening hours in either script: letters, digits, spaces and the punctuation hours use (Arabic punctuation included), no phone. */
export const validPlaceHours = (value: string) => value.length <= PLACE_LIMITS.hours && /^[\p{L}\p{N} :;,.\-–—+/()&|،؛؟]+$/u.test(value)
  && !holdsPhoneNumber(value.replace(TIMES, ' '));

const LABEL = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?`;
const WEBSITE = new RegExp(String.raw`^(?:https?:\/\/)?(?:${LABEL}\.)+(?:\p{L}{2,63}|xn--[a-z0-9-]{2,59})(?::(\d{1,5}))?(?:[/?#][^\s<>"\\]*)?$`, 'iu');
/** A web address as typed: an optional http(s) scheme, a dotted host name (any script) with nothing before it (no user, no e-mail). */
export const looksLikeWebsite = (value: string) => { const match = WEBSITE.exec(value); return !!match && Number(match[1] ?? 0) <= 65_535; };
/** About the length the server will store: the parsed address writes each non-ASCII character of the path as its UTF-8 bytes,
 *  %XX each, and ends a bare host with "/". */
export function parsedWebsiteLength(value: string) {
  const [, scheme = '', host = '', rest = ''] = /^(https?:\/\/)?([^/?#]*)(.*)$/i.exec(value) ?? [];
  let length = (scheme || 'https://').length + host.length + (rest ? 0 : 1);
  for (const character of rest) {
    const code = character.codePointAt(0) ?? 0;
    length += code < 0x80 ? 1 : 3 * (code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
  }
  return length;
}

export type PlaceForm = { nameAr: string; nameEn: string; phone: string; website: string; hours: string };
export type PlaceField = keyof PlaceForm;

/** The fields that break a rule, so the form can mark them; empty when the server would accept the text. */
export function placeFormProblems(form: PlaceForm): PlaceField[] {
  const nameAr = visibleText(form.nameAr), nameEn = visibleText(form.nameEn), phone = visibleText(form.phone);
  const website = visibleText(form.website), hours = visibleText(form.hours);
  const problems: PlaceField[] = [];
  if (!nameAr || nameAr.length > PLACE_LIMITS.name || !writtenInArabic(nameAr) || hasMarkup(nameAr) || holdsPhoneNumber(nameAr)) problems.push('nameAr');
  if (nameEn && (nameEn.length > PLACE_LIMITS.name || hasMarkup(nameEn) || holdsPhoneNumber(nameEn))) problems.push('nameEn');
  if (phone && !validPlacePhone(phone)) problems.push('phone');
  if (website && (parsedWebsiteLength(website) > PLACE_LIMITS.website || !looksLikeWebsite(website))) problems.push('website');
  if (hours && (hasMarkup(hours) || !validPlaceHours(hours))) problems.push('hours');
  return problems;
}
