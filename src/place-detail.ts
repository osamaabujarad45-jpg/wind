import type { MapHit } from './place-search';

export type EnrichedMapHit = MapHit & { phone?: string; website?: string; hours?: string; category?: string };

const CATEGORY = {
  ar: { public_building: 'مبنى عام', government: 'دائرة حكومية', company: 'شركة', hairdresser: 'حلاق', electronics: 'إلكترونيات', butcher: 'ملحمة', place_of_worship: 'دار عبادة', mosque: 'مسجد', church: 'كنيسة', community_centre: 'مركز مجتمعي', townhall: 'بلدية', university: 'جامعة', college: 'كلية', kindergarten: 'روضة', dentist: 'طبيب أسنان', doctors: 'عيادة', bakery: 'مخبز', fast_food: 'وجبات سريعة', police: 'شرطة', post_office: 'بريد', marketplace: 'سوق', bus_station: 'محطة حافلات', atm: 'صراف آلي', mall: 'مركز تسوق', supermarket: 'سوبرماركت', pharmacy: 'صيدلية', restaurant: 'مطعم', cafe: 'مقهى', clothes: 'ملابس', clinic: 'عيادة', school: 'مدرسة', furniture: 'أثاث', convenience: 'بقالة', hotel: 'فندق', car_repair: 'تصليح سيارات', hospital: 'مستشفى', bank: 'بنك', fuel: 'محطة وقود', shop: 'متجر' },
  en: { public_building: 'Public building', government: 'Government office', company: 'Company', hairdresser: 'Hairdresser', electronics: 'Electronics', butcher: 'Butcher', place_of_worship: 'Place of worship', mosque: 'Mosque', church: 'Church', community_centre: 'Community centre', townhall: 'Town hall', university: 'University', college: 'College', kindergarten: 'Kindergarten', dentist: 'Dentist', doctors: 'Clinic', bakery: 'Bakery', fast_food: 'Fast food', police: 'Police', post_office: 'Post office', marketplace: 'Market', bus_station: 'Bus station', atm: 'ATM', mall: 'Mall', supermarket: 'Supermarket', pharmacy: 'Pharmacy', restaurant: 'Restaurant', cafe: 'Cafe', clothes: 'Clothes', clinic: 'Clinic', school: 'School', furniture: 'Furniture', convenience: 'Convenience store', hotel: 'Hotel', car_repair: 'Car repair', hospital: 'Hospital', bank: 'Bank', fuel: 'Fuel station', shop: 'Shop' },
} as const;

// A detail line mixes Arabic words with phones, times and web addresses. Each part keeps its own direction inside the line and the
// line takes the app's, so in Arabic "08:00-16:00" never reads "16:00-08:00" and "09 267 1234" never reads "1234 267 09".
const FSI = '⁨', LRI = '⁦', RLI = '⁧', PDI = '⁩';
const plain = (text?: string) => (text ?? '').replace(/[‎‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
const own = (text: string) => text ? `${FSI}${text}${PDI}` : '';
const leftToRight = (text: string) => text ? `${LRI}${text}${PDI}` : '';

// OpenStreetMap opening_hours ("Su-Th 08:00-16:00; PH off") in Arabic. Only the common subset is translated; hours that keep a
// Latin word (months, sunrise, a comment) are left out of the Arabic line rather than shown as code. English keeps OSM's short form.
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
type Day = (typeof DAYS)[number];
const DAY_AR: Record<Day, string> = { Mo: 'الاثنين', Tu: 'الثلاثاء', We: 'الأربعاء', Th: 'الخميس', Fr: 'الجمعة', Sa: 'السبت', Su: 'الأحد' };
const WORD_AR: Record<string, string> = { PH: 'العطل الرسمية', SH: 'العطل المدرسية', off: 'مغلق', closed: 'مغلق', open: 'مفتوح' };
const TIME = String.raw`\d{1,2}(?::\d{2})?\s*(?:[ap]m|[AP]M)?`;
const DAY = DAYS.join('|');
const TOKEN = new RegExp(String.raw`(${TIME}\s*[-–]\s*${TIME}\+?)|(\d{1,2}:\d{2}\+?)|\b(${DAY})\s*[-–]\s*(${DAY})\b|\b(${DAY}|PH|SH)\b|\b(off|closed|open|Off|Closed|Open)\b|(24\s*/\s*7)|\s*,\s*`, 'g');

const clock = (text: string) => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m|[AP]M)?$/.exec(text.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ?? '00';
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  return hour <= 24 && Number(minute) <= 59 ? `${String(hour).padStart(2, '0')}:${minute}` : null;
};

/** Opening hours for a detail line: translated in Arabic where OSM's syntax allows, isolated in its own direction either way. */
export function placeHours(raw: string | undefined, language: 'ar' | 'en'): string {
  const text = plain(raw);
  if (!text) return '';
  // English reads OSM's short form; hours a person typed in Arabic stay as written ("24/7" is still said in words).
  if (language === 'en' || (!/[A-Za-z]/.test(text) && !/24\s*\/\s*7/.test(text))) return own(text);
  let broken = false;
  const translated = text.split(/\s*;\s*/).filter(Boolean).map(rule => rule.replace(TOKEN,
    (match: string, span?: string, time?: string, from?: Day, to?: Day, day?: string, word?: string, always?: string) => {
      if (span) {
        const open = span.endsWith('+');
        const [start, end] = span.replace(/\+$/, '').split(/\s*[-–]\s*/).map(clock);
        if (!start || !end) { broken = true; return match; }
        return leftToRight(`${start}–${end}${open ? '+' : ''}`);
      }
      if (time) return leftToRight(time);
      if (from && to) return (DAYS.indexOf(to) - DAYS.indexOf(from) + 7) % 7 === 6 ? 'يومياً' : `${DAY_AR[from]}–${DAY_AR[to]}`;
      if (day) return DAY_AR[day as Day] ?? WORD_AR[day] ?? match;
      if (word) return WORD_AR[word.toLowerCase()] ?? match;
      if (always) return 'على مدار الساعة';
      return '، ';
    })).join('؛ ');
  return broken || /[A-Za-z]/.test(translated) ? '' : own(translated);
}

/** The host a website opens, without "www.": short enough for the detail line, and it shows where the link goes. */
export function websiteHost(website?: string) {
  const host = /^https?:\/\/([^/?#:@\\\s]+)(?::\d+)?(?:[/?#]|$)/i.exec(website ?? '')?.[1] ?? '';
  return host.replace(/^www\./i, '').toLowerCase();
}

/** Keep the dense search row to one detail line while retaining OSM's mapped facts. Each part carries its own direction marks,
 * so the line is rendered as it is (not through isolate(), which would strip them). */
export function placeDetail(hit: EnrichedMapHit, language: 'ar' | 'en') {
  // Only a translated category is shown: raw OSM tokens (public_building, apartment) would read as code in either language.
  const category = hit.category ? CATEGORY[language][hit.category as keyof typeof CATEGORY.ar] ?? '' : '';
  const parts = [own(plain(hit.detail)), own(category), placeHours(hit.hours, language), leftToRight(plain(hit.phone)), leftToRight(websiteHost(hit.website))]
    .filter(Boolean);
  return parts.length ? `${language === 'ar' ? RLI : LRI}${parts.join(' · ')}${PDI}` : '';
}

export function placePhone(hit: EnrichedMapHit) {
  const value = hit.phone?.split(' · ')[0]?.replace(/[^+0-9]/g, '');
  return value || '';
}

/** A parsed public address from the server; one with a user name, an e-mail or a backslash before its host is never opened. */
export function placeWebsite(hit: EnrichedMapHit) {
  return hit.website && websiteHost(hit.website) ? hit.website : '';
}
