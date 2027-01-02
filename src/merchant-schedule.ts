// When a shop takes orders and how long it needs, shared by the server and the shop's own settings. Asia/Hebron throughout.

export type ShiftWindow = { weekday: number; openMin: number; closeMin: number }; // 0 = Sunday; closing before opening runs past midnight
export type WeeklyShift = { weekday: number; openMinute: number; closeMinute: number };

/** Transport order and object identity can change between reads of the same week. */
export function weekKey(hours: readonly WeeklyShift[]) {
  return hours.map(h => [h.weekday, h.openMinute, h.closeMinute].join(':')).sort().join('|');
}

/** Half-open shifts may touch. Compare the last closing with the next Sunday's opening too. */
export function shiftsOverlap(hours: readonly WeeklyShift[]) {
  const ordered = hours.map(({ weekday, openMinute, closeMinute }) => ({
    start: weekday * 1440 + openMinute,
    end: weekday * 1440 + closeMinute + (closeMinute < openMinute ? 1440 : 0),
  })).sort((a, b) => a.start - b.start);
  return ordered.some(({ end }, i) => end > (ordered[i + 1]?.start ?? ordered[0]!.start + 7 * 1440));
}

export const BUSY_EXTRA_MINUTES_VALUES = [0, 10, 15, 20, 30, 45] as const;
export const MAX_HOLIDAY_DATES = 30;
export const MAX_PREP_MINUTES = 180;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HEBRON_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit',
  weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function hebronClock(at: number): { date: string; weekday: number; minute: number } {
  const parts = Object.fromEntries(HEBRON_PARTS.formatToParts(new Date(at)).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: WEEKDAYS.indexOf(parts.weekday!), minute: Number(parts.hour) % 24 * 60 + Number(parts.minute) };
}

/** The next `count` calendar dates in Hebron, today first. Whole UTC days are added to the date itself, so clock changes never skip one. */
export function nextDates(at: number, count: number): string[] {
  const [y, m, d] = hebronClock(at).date.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10));
}

/** Real YYYY-MM-DD dates, sorted, once each, or null. */
export function normalizeHolidayDates(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_HOLIDAY_DATES) return null;
  for (const value of raw) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  }
  return [...new Set(raw as string[])].sort();
}

/** Inside the weekly hours now, and not on a day off. No hours recorded means any time. */
export function openNow(shifts: readonly ShiftWindow[], daysOff: readonly string[], at: number): boolean {
  const { date, weekday, minute } = hebronClock(at);
  if (daysOff.includes(date)) return false;
  return !shifts.length || shifts.some(s => s.openMin <= s.closeMin
    ? s.weekday === weekday && minute >= s.openMin && minute < s.closeMin
    : (s.weekday === weekday && minute >= s.openMin) || (s.weekday === (weekday + 6) % 7 && minute < s.closeMin));
}

/** Minutes a new order needs now: the usual time plus a running rush. */
export const prepNow = (usual: number, extra: number, until: number, at: number) => Math.min(MAX_PREP_MINUTES, usual + (until > at ? extra : 0));
