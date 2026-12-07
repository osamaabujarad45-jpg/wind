import type { MapHit } from './place-search';
import { placePhoneDigits } from './place-rules.ts';

export type PlaceSource = 'osm' | 'curated' | 'wind_verified';
export type PlaceContactStatus = 'source_only' | 'verified_public';
export type EnrichedMapHit = MapHit & {
  phone?: string; website?: string; hours?: string; category?: string;
  placeKey?: string; source?: PlaceSource; contactStatus?: PlaceContactStatus; dataBuilt?: string;
};

const CATEGORY = {
  ar: {
    public_building: 'مبنى عام', public: 'مبنى عام', government: 'دائرة حكومية', company: 'شركة',
    hairdresser: 'حلاق', beauty: 'تجميل', cosmetics: 'مستحضرات تجميل',
    electronics: 'إلكترونيات', computer: 'حاسوب', mobile_phone: 'هواتف محمولة', telecommunication: 'اتصالات',
    butcher: 'ملحمة', bakery: 'مخبز', pastry: 'معجنات', confectionery: 'حلويات', greengrocer: 'خضار وفواكه',
    place_of_worship: 'دار عبادة', mosque: 'مسجد', church: 'كنيسة',
    community_centre: 'مركز مجتمعي', social_facility: 'مركز اجتماعي', ngo: 'جمعية أهلية',
    townhall: 'بلدية', courthouse: 'محكمة', diplomatic: 'بعثة دبلوماسية', police: 'شرطة', fire_station: 'دفاع مدني', post_office: 'بريد',
    university: 'جامعة', college: 'كلية', school: 'مدرسة', kindergarten: 'روضة', library: 'مكتبة',
    hospital: 'مستشفى', clinic: 'عيادة', doctors: 'عيادة', dentist: 'طبيب أسنان', pharmacy: 'صيدلية', optician: 'بصريات',
    restaurant: 'مطعم', cafe: 'مقهى', fast_food: 'وجبات سريعة', bar: 'بار',
    bank: 'بنك', atm: 'صراف آلي', bureau_de_change: 'صرافة', insurance: 'تأمين', lawyer: 'محاماة',
    fuel: 'محطة وقود', car_repair: 'تصليح سيارات', car_wash: 'غسيل سيارات', car: 'معرض سيارات', car_rental: 'تأجير سيارات', car_parts: 'قطع سيارات', parking: 'موقف سيارات',
    bus_station: 'محطة حافلات', taxi: 'مكتب تكسي', border_crossing: 'معبر حدودي',
    marketplace: 'سوق', mall: 'مركز تسوق', department_store: 'متجر شامل', supermarket: 'سوبرماركت', convenience: 'بقالة', shop: 'متجر',
    clothes: 'ملابس', shoes: 'أحذية', jewelry: 'مجوهرات', gift: 'هدايا', florist: 'زهور', toys: 'ألعاب',
    furniture: 'أثاث', hardware: 'أدوات بناء', doityourself: 'أدوات منزلية', stationery: 'قرطاسية', books: 'مكتبة كتب', dry_cleaning: 'مغسلة ملابس',
    hotel: 'فندق', guest_house: 'دار ضيافة', hostel: 'نزل', apartment: 'شقق فندقية', apartments: 'شقق سكنية', caravan_site: 'مخيم سياحي', alpine_hut: 'نزل جبلي',
    attraction: 'معلم سياحي', archaeological_site: 'موقع أثري', ruins: 'آثار', castle: 'قلعة', museum: 'متحف', monument: 'معلم تاريخي', memorial: 'نصب تذكاري', artwork: 'عمل فني', viewpoint: 'مطل', information: 'استعلامات', travel_agency: 'سياحة وسفر',
    park: 'حديقة عامة', garden: 'حديقة', playground: 'ملعب أطفال', fountain: 'نافورة',
    sports_centre: 'مركز رياضي', fitness_centre: 'نادي رياضي', sports: 'رياضة', stadium: 'ملعب', pitch: 'ملعب', swimming_pool: 'مسبح',
    cinema: 'سينما', theatre: 'مسرح', grave_yard: 'مقبرة', refugee_site: 'مخيم',
  },
  en: {
    public_building: 'Public building', public: 'Public building', government: 'Government office', company: 'Company',
    hairdresser: 'Hairdresser', beauty: 'Beauty salon', cosmetics: 'Cosmetics',
    electronics: 'Electronics', computer: 'Computer shop', mobile_phone: 'Mobile phones', telecommunication: 'Telecom',
    butcher: 'Butcher', bakery: 'Bakery', pastry: 'Pastry shop', confectionery: 'Sweets shop', greengrocer: 'Greengrocer',
    place_of_worship: 'Place of worship', mosque: 'Mosque', church: 'Church',
    community_centre: 'Community centre', social_facility: 'Social facility', ngo: 'NGO',
    townhall: 'Town hall', courthouse: 'Courthouse', diplomatic: 'Diplomatic mission', police: 'Police', fire_station: 'Fire station', post_office: 'Post office',
    university: 'University', college: 'College', school: 'School', kindergarten: 'Kindergarten', library: 'Library',
    hospital: 'Hospital', clinic: 'Clinic', doctors: 'Clinic', dentist: 'Dentist', pharmacy: 'Pharmacy', optician: 'Optician',
    restaurant: 'Restaurant', cafe: 'Cafe', fast_food: 'Fast food', bar: 'Bar',
    bank: 'Bank', atm: 'ATM', bureau_de_change: 'Currency exchange', insurance: 'Insurance', lawyer: 'Law office',
    fuel: 'Fuel station', car_repair: 'Car repair', car_wash: 'Car wash', car: 'Car dealer', car_rental: 'Car rental', car_parts: 'Car parts', parking: 'Parking',
    bus_station: 'Bus station', taxi: 'Taxi stand', border_crossing: 'Border crossing',
    marketplace: 'Market', mall: 'Mall', department_store: 'Department store', supermarket: 'Supermarket', convenience: 'Convenience store', shop: 'Shop',
    clothes: 'Clothes', shoes: 'Shoe shop', jewelry: 'Jewellery', gift: 'Gift shop', florist: 'Florist', toys: 'Toy shop',
    furniture: 'Furniture', hardware: 'Hardware store', doityourself: 'DIY store', stationery: 'Stationery', books: 'Bookshop', dry_cleaning: 'Dry cleaning',
    hotel: 'Hotel', guest_house: 'Guest house', hostel: 'Hostel', apartment: 'Serviced apartments', apartments: 'Apartments', caravan_site: 'Camp site', alpine_hut: 'Mountain lodge',
    attraction: 'Attraction', archaeological_site: 'Archaeological site', ruins: 'Ruins', castle: 'Castle', museum: 'Museum', monument: 'Monument', memorial: 'Memorial', artwork: 'Artwork', viewpoint: 'Viewpoint', information: 'Information', travel_agency: 'Travel agency',
    park: 'Park', garden: 'Garden', playground: 'Playground', fountain: 'Fountain',
    sports_centre: 'Sports centre', fitness_centre: 'Gym', sports: 'Sports', stadium: 'Stadium', pitch: 'Sports pitch', swimming_pool: 'Swimming pool',
    cinema: 'Cinema', theatre: 'Theatre', grave_yard: 'Cemetery', refugee_site: 'Refugee camp',
  },
} as const;

export function categoryLabel(category: string | undefined, language: 'ar' | 'en'): string {
  const table: Record<string, string> = CATEGORY[language];
  return category && Object.prototype.hasOwnProperty.call(table, category) ? table[category]! : '';
}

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
export type Day = (typeof DAYS)[number];
const DAY_AR: Record<Day, string> = { Mo: 'الاثنين', Tu: 'الثلاثاء', We: 'الأربعاء', Th: 'الخميس', Fr: 'الجمعة', Sa: 'السبت', Su: 'الأحد' };
const DAY_EN_SHORT: Record<Day, string> = { Mo: 'Mon', Tu: 'Tue', We: 'Wed', Th: 'Thu', Fr: 'Fri', Sa: 'Sat', Su: 'Sun' };
const DAY_INDEX: Record<string, number> = { mo: 0, tu: 1, we: 2, th: 3, fr: 4, sa: 5, su: 6 };
const WORD_AR: Record<string, string> = { ph: 'العطل الرسمية', sh: 'العطل المدرسية', off: 'مغلق', closed: 'مغلق', open: 'مفتوح' };
// A time is HH:MM, or an hour with am/pm: a bare "1" is more likely a cut "13:30" than one o'clock.
const TIME = String.raw`\d{1,2}(?::\d{2})?\s*(?:[ap]m)`;
const CLOCK_TIME = String.raw`${TIME}|\d{1,2}:\d{2}`;
const DAY = DAYS.join('|');
const TOKEN = new RegExp(String.raw`((?:${CLOCK_TIME})\s*[-–]\s*(?:${CLOCK_TIME})\+?)|(\d{1,2}:\d{2}\+?)|\b(${DAY})\s*[-–]\s*(${DAY})\b|\b(${DAY}|PH|SH)\b|\b(off|closed|open)\b|(24\s*/\s*7)|\s*,\s*`, 'gi');
// Digits left outside the translated times are a fragment nobody understood (a cut "09:00-1"): the hours are then left out.
const outsideTimes = (text: string) => text.split(LRI).map((part, index) => index ? part.slice(part.indexOf(PDI) + 1) : part).join('');

const canonicalDay = (token: string): Day | null => {
  const idx = DAY_INDEX[token.toLowerCase()];
  return idx === undefined ? null : DAYS[idx]!;
};

const clockMinutes = (text: string): number | null => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(text.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? '00');
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  if (minute > 59) return null;
  if (hour === 24 && minute === 0) return 1440;
  return hour < 24 ? hour * 60 + minute : null;
};

const formatClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const clock = (text: string) => {
  const m = clockMinutes(text);
  return m === null ? null : formatClock(m);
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

// One OSM rule ("Su-Th 08:00-16:00", "Su-th 8:00-15:00", "PH off") in Arabic, or null when it cannot be read with confidence:
// every character belongs to a known token, the rule has times or a state but not both ("08:00-16:00 off"),
// a single time stands alone only as an open end ("18:00+"), and a span has am/pm on both ends or on neither.
function arabicRule(rule: string): string | null {
  if (rule.replace(TOKEN, ' ').replace(/[\s:]/g, '')) return null;
  let readable = true, timed = false, stated = false;
  const translated = rule.replace(TOKEN, (match: string, span?: string, time?: string, from?: string, to?: string, day?: string, word?: string, always?: string) => {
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
      const f = canonicalDay(from), t = canonicalDay(to);
      if (!f || !t) { readable = false; return match; }
      return f === t ? DAY_AR[f] : (DAYS.indexOf(t) - DAYS.indexOf(f) + 7) % 7 === 6 ? 'يومياً' : `${DAY_AR[f]}–${DAY_AR[t]}`;
    }
    if (day) {
      if (timed || stated) { readable = false; return match; }
      const d = canonicalDay(day);
      return d ? DAY_AR[d] : WORD_AR[day.toLowerCase()] ?? match;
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

export type PlaceOpenState = { open: boolean; nextChange?: string; nextDay?: Day };

const WEEK_MINUTES = 7 * 1440;
const JERUSALEM_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const WEEKDAY_TO_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function jerusalemNow(ts: number): { dayIdx: number; minute: number } | null {
  const parts = JERUSALEM_CLOCK.formatToParts(ts);
  let weekday = '', hour = NaN, minute = NaN;
  for (const part of parts) {
    if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
  }
  const dayIdx = WEEKDAY_TO_INDEX[weekday];
  if (dayIdx === undefined || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { dayIdx, minute: (hour % 24) * 60 + minute };
}

/** Pure, deterministic open/closed evaluator for standard OSM opening_hours in Asia/Jerusalem.
 *  Returns null when hours are absent or outside the supported subset rather than guessing. */
export function placeOpenState(hours: string | undefined, now: number | Date = Date.now()): PlaceOpenState | null {
  const ts = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(ts) || Math.abs(ts) > 8.64e15) return null;
  const text = plain(hours);
  if (!text) return null;
  if (/^24\s*\/\s*7$/.test(text)) return { open: true };
  // Free-text Arabic hours without OSM syntax cannot be evaluated deterministically.
  if (/[\u0600-ۿ]/.test(text)) return null;

  const rules = text.split(/\s*;\s*/).filter(Boolean);
  if (!rules.length) return null;
  const daySpans: [number, number][][] = Array.from({ length: 7 }, () => []);
  let applied = 0;

  for (const rule of rules) {
    if (rule.replace(TOKEN, ' ').replace(/[\s:]/g, '')) return null;
    const ruleDays: number[] = [];
    const spans: [number, number][] = [];
    let readable = true, timed = false, stated = false, isOff = false, isOpen = false, isAlways = false, hasHoliday = false;
    TOKEN.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOKEN.exec(rule)) !== null) {
      const [, span, time, from, to, day, word, always] = m;
      if (span) {
        if (span.endsWith('+')) { readable = false; break; }
        const ends = span.split(/\s*[-–]\s*/);
        const start = clockMinutes(ends[0]!);
        let end = clockMinutes(ends[1]!);
        if (start === null || end === null || /[ap]m$/i.test(ends[0]!) !== /[ap]m$/i.test(ends[1]!)) { readable = false; break; }
        if (end === 0 && start > 0) end = 1440;
        else if (end < start) end += 1440; // overnight span (e.g. 20:00-02:00)
        else if (end === start) { spans.push([0, 1440]); timed = true; continue; }
        spans.push([start, end]);
        timed = true;
      } else if (time) {
        // Open-ended rules (e.g. 08:00+) have no known closing time; return null instead of fabricating 00:00.
        readable = false;
        break;
      } else if (from && to) {
        if (timed || stated) { readable = false; break; }
        const f = DAY_INDEX[from.toLowerCase()], t = DAY_INDEX[to.toLowerCase()];
        if (f === undefined || t === undefined) { readable = false; break; }
        for (let d = f; ; d = (d + 1) % 7) {
          if (!ruleDays.includes(d)) ruleDays.push(d);
          if (d === t) break;
        }
      } else if (day) {
        if (timed || stated) { readable = false; break; }
        const lower = day.toLowerCase();
        if (lower === 'ph' || lower === 'sh') hasHoliday = true;
        else {
          const idx = DAY_INDEX[lower];
          if (idx === undefined) { readable = false; break; }
          if (!ruleDays.includes(idx)) ruleDays.push(idx);
        }
      } else if (word) {
        if (stated) { readable = false; break; }
        stated = true;
        const lower = word.toLowerCase();
        if (lower === 'off' || lower === 'closed') isOff = true;
        else isOpen = true;
      } else if (always) {
        timed = true;
        isAlways = true;
      }
    }
    if (!readable || timed === stated) return null;
    // Ignore public/school holiday overrides (PH off / SH off) since no holiday calendar is bundled.
    if (hasHoliday && ruleDays.length === 0) continue;
    const targets = ruleDays.length ? ruleDays : [0, 1, 2, 3, 4, 5, 6];
    for (const d of targets) {
      if (isAlways || isOpen) daySpans[d] = [[0, 1440]];
      else if (isOff) daySpans[d] = [];
      else daySpans[d] = spans.map(([s, e]) => [s, e]);
    }
    applied++;
  }
  if (!applied) return null;

  // Flatten into sorted, merged weekly open intervals in [0, WEEK_MINUTES).
  const rawIntervals: [number, number][] = [];
  for (let d = 0; d < 7; d++) {
    for (const [s, e] of daySpans[d]!) {
      const a = d * 1440 + s, b = d * 1440 + e;
      if (b <= WEEK_MINUTES) rawIntervals.push([a, b]);
      else {
        rawIntervals.push([a, WEEK_MINUTES]);
        if (b - WEEK_MINUTES > 0) rawIntervals.push([0, Math.min(WEEK_MINUTES, b - WEEK_MINUTES)]);
      }
    }
  }
  if (!rawIntervals.length) return { open: false };
  rawIntervals.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: [number, number][] = [];
  for (const [a, b] of rawIntervals) {
    const prev = merged[merged.length - 1];
    if (prev && a <= prev[1]) prev[1] = Math.max(prev[1], b);
    else merged.push([a, b]);
  }
  if (merged.length === 1 && merged[0]![0] === 0 && merged[0]![1] === WEEK_MINUTES) return { open: true };

  const clockNow = jerusalemNow(ts);
  if (!clockNow) return null;
  const cur = clockNow.dayIdx * 1440 + clockNow.minute;

  for (const [a, b] of merged) {
    if (a <= cur && cur < b) {
      const wrapsIntoMonday = b === WEEK_MINUTES && merged[0]![0] === 0;
      const actualEnd = wrapsIntoMonday ? merged[0]![1] : b;
      const durationLeft = wrapsIntoMonday ? (WEEK_MINUTES - cur) + merged[0]![1] : b - cur;
      const nextChange = formatClock(actualEnd % 1440);
      const endDayIdx = Math.floor((actualEnd % WEEK_MINUTES) / 1440);
      return durationLeft >= 1440
        ? { open: true, nextChange, nextDay: DAYS[endDayIdx] }
        : { open: true, nextChange };
    }
  }

  const next = merged.find(([a]) => a > cur) ?? merged[0]!;
  const nextStart = next[0];
  const nextDayIdx = Math.floor(nextStart / 1440) % 7;
  const nextChange = formatClock(nextStart % 1440);
  return nextStart <= cur || nextDayIdx !== clockNow.dayIdx
    ? { open: false, nextChange, nextDay: DAYS[nextDayIdx] }
    : { open: false, nextChange };
}

/** Short road-sign open/closed status for P-Place and search rows, isolated cleanly for Arabic and English. */
export function placeOpenLabel(hours: string | undefined, language: 'ar' | 'en', now: number | Date = Date.now()): string {
  const state = placeOpenState(hours, now);
  if (!state) return '';
  const dir = language === 'ar' ? RLI : LRI;
  if (state.open) {
    if (!state.nextChange) return `${dir}${language === 'ar' ? 'مفتوح' : 'Open'}${PDI}`;
    const day = state.nextDay ? `${language === 'ar' ? DAY_AR[state.nextDay] : DAY_EN_SHORT[state.nextDay]} ` : '';
    const text = language === 'ar'
      ? `مفتوح · حتى ${day}${leftToRight(state.nextChange)}`
      : `Open · Until ${day}${state.nextChange}`;
    return `${dir}${text}${PDI}`;
  }
  if (!state.nextChange) return `${dir}${language === 'ar' ? 'مغلق' : 'Closed'}${PDI}`;
  const day = state.nextDay ? `${language === 'ar' ? DAY_AR[state.nextDay] : DAY_EN_SHORT[state.nextDay]} ` : '';
  const text = language === 'ar'
    ? `مغلق · يفتح ${day}${leftToRight(state.nextChange)}`
    : `Closed · Opens ${day}${state.nextChange}`;
  return `${dir}${text}${PDI}`;
}

/** Text for a screen reader: the same words without the direction marks (one rule, in model.ts). */
export { aloud as spoken } from './model.ts';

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
  // Only a translated category is shown: raw OSM tokens (yes, unknown_tag) would read as code in either language.
  const category = categoryLabel(hit.category, language);
  const parts = [own(plain(hit.detail)), own(category), placeHours(hit.hours, language), leftToRight(plain(hit.phone)), leftToRight(websiteHost(hit.website))]
    .filter(Boolean);
  return parts.length ? `${language === 'ar' ? RLI : LRI}${parts.join(' · ')}${PDI}` : '';
}

export function placePhone(hit: EnrichedMapHit) {
  // Unverified OSM source-only strings must never render a clickable tel: call action (West Bank map completeness rule).
  if (hit.contactStatus === 'source_only') return '';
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
