// The days of the week a shop opens, and the hours it keeps on them.

export const WEEK = [6, 0, 1, 2, 3, 4, 5] as const; // Saturday first, as the working week runs here
type OpenDay = { weekday: number; openMinute: number; closeMinute: number };
/** The one range a shop keeps on every day it opens, and which days those are. Null when a day has its own times, or none are set. */
export function weekRange(hours: readonly OpenDay[]): { openMinute: number; closeMinute: number; days: number[] } | null {
  const first = hours[0], days = WEEK.filter(day => hours.some(h => h.weekday === day));
  return first && days.length === hours.length && hours.every(h => h.openMinute === first.openMinute && h.closeMinute === first.closeMinute)
    ? { openMinute: first.openMinute, closeMinute: first.closeMinute, days } : null;
}
/** "Friday", in the app's language. 1 January 2023 was a Sunday. */
export const weekdayName = (weekday: number, language: 'ar' | 'en') =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar-PS-u-nu-latn' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + weekday));
