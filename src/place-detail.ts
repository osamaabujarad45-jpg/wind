import type { MapHit } from './place-search';
import { placePhoneDigits } from './place-rules.ts';

export type EnrichedMapHit = MapHit & { phone?: string; website?: string; hours?: string; category?: string };

const CATEGORY = {
  ar: { public_building: 'مبنى عام', government: 'دائرة حكومية', company: 'شركة', hairdresser: 'حلاق', electronics: 'إلكترونيات', butcher: 'ملحمة', place_of_worship: 'دار عبادة', mosque: 'مسجد', church: 'كنيسة', community_centre: 'مركز مجتمعي', townhall: 'بلدية', university: 'جامعة', college: 'كلية', kindergarten: 'روضة', dentist: 'طبيب أسنان', doctors: 'عيادة', bakery: 'مخبز', fast_food: 'وجبات سريعة', police: 'شرطة', post_office: 'بريد', marketplace: 'سوق', bus_station: 'محطة حافلات', atm: 'صراف آلي', mall: 'مركز تسوق', supermarket: 'سوبرماركت', pharmacy: 'صيدلية', restaurant: 'مطعم', cafe: 'مقهى', clothes: 'ملابس', clinic: 'عيادة', school: 'مدرسة', furniture: 'أثاث', convenience: 'بقالة', hotel: 'فندق', car_repair: 'تصليح سيارات', hospital: 'مستشفى', bank: 'بنك', fuel: 'محطة وقود', shop: 'متجر' },
  en: { public_building: 'Public building', government: 'Government office', company: 'Company', hairdresser: 'Hairdresser', electronics: 'Electronics', butcher: 'Butcher', place_of_worship: 'Place of worship', mosque: 'Mosque', church: 'Church', community_centre: 'Community centre', townhall: 'Town hall', university: 'University', college: 'College', kindergarten: 'Kindergarten', dentist: 'Dentist', doctors: 'Clinic', bakery: 'Bakery', fast_food: 'Fast food', police: 'Police', post_office: 'Post office', marketplace: 'Market', bus_station: 'Bus station', atm: 'ATM', mall: 'Mall', supermarket: 'Supermarket', pharmacy: 'Pharmacy', restaurant: 'Restaurant', cafe: 'Cafe', clothes: 'Clothes', clinic: 'Clinic', school: 'School', furniture: 'Furniture', convenience: 'Convenience store', hotel: 'Hotel', car_repair: 'Car repair', hospital: 'Hospital', bank: 'Bank', fuel: 'Fuel station', shop: 'Shop' },
} as const;

// A detail line mixes Arabic words with phones, times and web addresses. Each part keeps its own direction inside the line and the
// line takes the app's, so in Arabic "08:00-16:00" never reads "16:00-08:00" and "09 267 1234" never reads "1234 267 09".
const FSI = '\u2068', LRI = '\u2066', RLI = '\u2067', PDI = '\u2069';
const plain = (text?: string) => (text ?? '').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
const own = (text: string) => text ? `${FSI}${text}${PDI}` : '';
const leftToRight = (text: string) => text ? `${LRI}${text}${PDI}` : '';

// OpenStreetMap opening_hours ("Su-Th 08:00-16:00; PH off") in Arabic. Only the common subset is translated; hours that keep a
// Latin word (months, sunrise, a comment) are left out of the Arabic line rather than shown as code. English keeps OSM's short form.
// Like CATEGORY above and the town names in model.ts, these tables translate data values, so they live with the data, not in
// copy.ts; every entry is a one-to-three-word label, which the text budget (scripts/design-check.mjs) never counts.
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
type Day = (typeof DAYS)[number];
const DAY_AR: Record<Day, string> = { Mo: 'الاثنين', Tu: 'الثلاثاء', We: 'الأربعاء', Th: 'الخميس', Fr: 'الجمعة', Sa: 'السبت', Su: 'الأحد' };
const WORD_AR: Record<string, string> = { PH: 'العطل الرسمية', SH: 'العطل المدرسية', off: 'مغلق', closed: 'مغلق', open: 'مفتوح' };
// A time is HH:MM, or an hour with am/pm: a bare "1" is more likely a cut "13:30" than one o'clock.
const TIME = String.raw`\d{1,2}(?::\d{2})?\s*(?:[ap]m|[AP]M)|\d{1,2}:\d{2}`;
const DAY = DAYS.join('|');
const TOKEN = new RegExp(String.raw`((?:${TIME})\s*[-–]\s*(?:${TIME})\+?)|(\d{1,2}:\d{2}\+?)|\b(${DAY})\s*[-–]\s*(${DAY})\b|\b(${DAY}|PH|SH)\b|\b(off|closed|open|Off|Closed|Open)\b|(24\s*/\s*7)|\s*,\s*`, 'g');
// Digits left outside the translated times are a fragment nobody understood (a cut "09:00-1"): the hours are then left out.
const outsideTimes = (text: string) => text.split(LRI).map((part, index) => index ? part.slice(part.indexOf(PDI) + 1) : part).join('');

const clock = (text: string) => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m|[AP]M)?$/.exec(text.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ?? '00';
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  return (hour < 24 || (hour === 24 && minute === '00')) && Number(minute) <= 59 ? `${String(hour).padStart(2, '0')}:${minute}` : null;
};

/** Opening hours for a detail line: translated in Arabic where OSM's syntax allows, isolated in its own direction either way. */
export function placeHours(raw: string | undefined, language: 'ar' | 'en'): string {
  const text = plain(raw);
  if (!text) return '';
  // English reads OSM's short form; hours a person typed in Arabic only (letters or Arabic-Indic digits, no Latin) stay as written.
  // Anything with a Latin letter goes through the rule translation, which leaves out what it cannot read.
  if (language === 'en' || (/[\u0600-ۿ]/.test(text) && !/[A-Za-z]/.test(text))) return own(text);
  const rules = text.split(/\s*;\s*/).filter(Boolean).map(arabicRule);
  if (rules.some(rule => rule === null)) return '';
  const translated = rules.join('؛ ');
  // A Latin word, or digits in any script left outside the translated times, is something nobody understood: leave the hours out.
  return /[A-Za-z]/.test(translated) || /\p{N}/u.test(outsideTimes(translated)) ? '' : own(translated);
}

// One OSM rule ("Su-Th 08:00-16:00", "PH off") in Arabic, or null when it cannot be read with confidence: every character belongs to
// a known token (an Arabic comment, a stray "+" or "؟" does not), the rule has times or a state but not both ("08:00-16:00 off"),
// a single time stands alone only as an open end ("18:00+"), and a span has am/pm on both ends or on neither.
function arabicRule(rule: string): string | null {
  if (rule.replace(TOKEN, ' ').replace(/[\s:]/g, '')) return null;
  let readable = true, timed = false, stated = false;
  const translated = rule.replace(TOKEN, (match: string, span?: string, time?: string, from?: Day, to?: Day, day?: string, word?: string, always?: string) => {
    if (span) {
      const open = span.endsWith('+');
      const ends = span.replace(/\+$/, '').split(/\s*[-–]\s*/);
      const [start, end] = ends.map(clock);
      if (!start || !end || /[ap]m$/i.test(ends[0]!) !== /[ap]m$/i.test(ends[1]!)) { readable = false; return match; }
      timed = true;
      return leftToRight(`${start}–${end}${open ? '+' : ''}`);
    }
    if (time) {
      const at = time.endsWith('+') ? clock(time.slice(0, -1)) : null;
      if (!at) { readable = false; return match; }
      timed = true;
      return leftToRight(`${at}+`);
    }
    if (from && to) {
      if (timed || stated) { readable = false; return match; } // a day after a time/state is a fragment, not another opening rule
      return from === to ? DAY_AR[from] : (DAYS.indexOf(to) - DAYS.indexOf(from) + 7) % 7 === 6 ? 'يومياً' : `${DAY_AR[from]}–${DAY_AR[to]}`;
    }
    if (day) {
      if (timed || stated) { readable = false; return match; }
      return DAY_AR[day as Day] ?? WORD_AR[day] ?? match;
    }
    if (word) {
      if (stated) { readable = false; return match; }
      stated = true; return WORD_AR[word.toLowerCase()] ?? match;
    }
    if (always) { timed = true; return 'على مدار الساعة'; }
    return '، ';
  });
  // A state after its days reads as a label: "الجمعة: مغلق", "العطل الرسمية: مغلق".
  return readable && timed !== stated ? translated.replace(/ (مغلق|مفتوح)$/, ': $1') : null;
}

/** Text for a screen reader: the same words without the direction marks. */
export const spoken = (text: string) => plain(text);

// A public host name, the server's rule (server/domain/public-url.ts): dotted, a letter (or punycode) top-level domain, so never an
// IP address or localhost, even from a server that predates that rule.
const PUBLIC_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;

/** The host a website opens, without "www.": short enough for the detail line, and it shows where the link goes. */
export function websiteHost(website?: string) {
  const match = /^https?:\/\/([^/?#:@\\\s]+)(?::(\d+))?(?:[/?#]|$)/i.exec(website ?? '');
  const host = (match?.[1] ?? '').toLowerCase();
  return PUBLIC_HOST.test(host) && Number(match?.[2] ?? 0) <= 65_535 ? host.replace(/^www\./, '') : '';
}

/** Keep the dense search row to one detail line while retaining OSM's mapped facts. Each part carries its own direction marks,
 * so the line is rendered as it is (not through isolate(), which would strip them). */
export function placeDetail(hit: EnrichedMapHit, language: 'ar' | 'en') {
  // Only a translated category is shown: raw OSM tokens (public_building, apartment) would read as code in either language.
  const table: Record<string, string> = CATEGORY[language];
  const category = hit.category && Object.prototype.hasOwnProperty.call(table, hit.category) ? table[hit.category] : ''; // never "constructor"
  const parts = [own(plain(hit.detail)), own(category), placeHours(hit.hours, language), leftToRight(plain(hit.phone)), leftToRight(websiteHost(hit.website))]
    .filter(Boolean);
  return parts.length ? `${language === 'ar' ? RLI : LRI}${parts.join(' · ')}${PDI}` : '';
}

export function placePhone(hit: EnrichedMapHit) {
  const first = hit.phone ? placePhoneDigits(hit.phone.split(/[·/;]/)[0] ?? '') : '';
  for (const raw of first.split(/(?=\+)/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = trimmed.startsWith('+') ? trimmed.replace(/\(\s*0\s*\)/g, '') : trimmed;
    const cleaned = normalized.replace(/[^+0-9]/g, '').replace(/(?!^)\+.*$/, '');
    const digits = cleaned.replace(/\D/g, '').length;
    const minDigits = cleaned.startsWith('+') || cleaned.startsWith('00') ? 8 : 3;
    if (digits >= minDigits && digits <= 15) return cleaned;
  }
  return '';
}

/** A parsed public address from the server; one with a user name, an e-mail, a backslash or an IP address for a host is never opened. */
export function placeWebsite(hit: EnrichedMapHit) {
  return hit.website && websiteHost(hit.website) ? hit.website : '';
}
