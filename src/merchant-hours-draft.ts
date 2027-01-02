// Keep unfinished clock text separate from the canonical working week.
import { hhmm, latinDigits, minuteFromText, type Merchant } from './model.ts';
import { shiftsOverlap } from './merchant-schedule.ts';

export type Draft = { open: string; close: string };
export type Day = Draft[];
type Shift = Merchant['hours'][number];

/** Accept a complete number-pad time or a pasted clock time. Only closing can use 24:00. */
export function shiftMinute(value: string, edge: 'open' | 'close') {
  const clock = latinDigits(value.trim()).replace(/^(\d{2})(\d{2})$/, '$1:$2');
  if (!/^\d{1,2}:\d{2}$/.test(clock)) return NaN;
  const minute = minuteFromText(clock);
  return edge === 'open' && minute === 1440 ? NaN : minute;
}

export const toDays = (hours: Merchant['hours']): Day[] => Array.from({ length: 7 }, (_, weekday) =>
  hours.filter(h => h.weekday === weekday).map(h => ({ open: hhmm(h.openMinute), close: hhmm(h.closeMinute) })));

export function readDay(day: Day, weekday: number) {
  return day.map(({ open, close }) => ({ weekday, openMinute: shiftMinute(open, 'open'), closeMinute: shiftMinute(close, 'close') }));
}

export function invalid(shift: Shift) {
  return !Number.isFinite(shift.openMinute) || !Number.isFinite(shift.closeMinute) || shift.openMinute === shift.closeMinute;
}

export function dayMode(shifts: Shift[]) {
  if (!shifts.length) return 'closed';
  return shifts.length === 1 && shifts[0]!.openMinute === 0 && shifts[0]!.closeMinute === 1440 ? 'all' : 'open';
}

export function readWeek(days: Day[]) {
  const hours = days.flatMap(readDay);
  if (!hours.length || hours.some(invalid)) return { hours, issue: 'merchantHoursBad' as const };
  if (shiftsOverlap(hours)) return { hours, issue: 'merchantOverlap' as const };
  return { hours, issue: undefined };
}
