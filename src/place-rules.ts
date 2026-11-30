// The public place form (WP18): one set of rules for the server, which enforces them, and the app, which names the field to fix.
// The server also parses the web address in full (server/domain/public-url.ts); the app only checks its shape.

export const PLACE_LIMITS = { name: 90, phone: 40, website: 240, hours: 120 } as const;

// Format characters nobody types on purpose: in a public name they can reverse the text around it or split its duplicate key.
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
/** The text as a person sees it: invisible format characters removed, any run of spaces or line breaks made one space. */
export const visibleText = (value: unknown) => typeof value === 'string' ? value.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim() : '';

export const hasMarkup = (value: string) => /[<>"]/.test(value);
/** Seven digits or more in any script with no letter between them: a phone number (the server's holdsPhoneNumber). */
export const holdsPhoneRun = (value: string) => /(?:[\d٠-٩۰-۹][^\p{L}\d٠-٩۰-۹]{0,3}){7,}/u.test(value);
export const writtenInArabic = (value: string) => /[\u0600-\u06FF]/.test(value);
/** A place's phone: digits with the usual separators, at least three digits. */
export const validPlacePhone = (value: string) => /^[+0-9()\s./-]{3,40}$/.test(value) && (value.match(/\d/g)?.length ?? 0) >= 3;
/** Opening hours in either script: letters, digits, spaces and the punctuation hours use (Arabic punctuation included). */
export const validPlaceHours = (value: string) => value.length <= PLACE_LIMITS.hours && /^[\p{L}\p{N} :;,.\-–—+/()&|،؛؟]+$/u.test(value);
/** A web address as typed: an optional http(s) scheme, then a dotted host name with nothing (no user, no e-mail) before it. */
export const looksLikeWebsite = (value: string) =>
  /^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})(?::\d{1,5})?(?:[/?#][^\s<>"\\]*)?$/i.test(value);

export type PlaceForm = { nameAr: string; nameEn: string; phone: string; website: string; hours: string };
export type PlaceField = keyof PlaceForm;

/** The fields that break a rule, so the form can mark them; empty when the server would accept the text. */
export function placeFormProblems(form: PlaceForm): PlaceField[] {
  const nameAr = visibleText(form.nameAr), nameEn = visibleText(form.nameEn), phone = visibleText(form.phone);
  const website = visibleText(form.website), hours = visibleText(form.hours);
  const problems: PlaceField[] = [];
  if (!nameAr || nameAr.length > PLACE_LIMITS.name || !writtenInArabic(nameAr) || hasMarkup(nameAr) || holdsPhoneRun(nameAr)) problems.push('nameAr');
  if (nameEn && (nameEn.length > PLACE_LIMITS.name || hasMarkup(nameEn) || holdsPhoneRun(nameEn))) problems.push('nameEn');
  if (phone && !validPlacePhone(phone)) problems.push('phone');
  if (website && (website.length > PLACE_LIMITS.website || !looksLikeWebsite(website))) problems.push('website');
  if (hours && (hasMarkup(hours) || !validPlaceHours(hours))) problems.push('hours');
  return problems;
}
