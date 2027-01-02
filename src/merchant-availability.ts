import { hebronClock, nextDates, type WeeklyShift } from './merchant-schedule.ts';

/** Why Wind keeps an approved shop closed: its licence ran out, or support paused it for another reason. Null when nothing does. */
export function windPause(shop: { status: string; licenceExpiresAt?: number }, at: number): 'licence' | 'support' | null {
  if (shop.status !== 'paused') return null;
  return (shop.licenceExpiresAt ?? Infinity) <= at ? 'licence' : 'support';
}

/** Hebron wall time of the next opening for a currently closed schedule. */
export function nextScheduledOpening(shifts: readonly WeeklyShift[], daysOff: readonly string[], at: number) {
  const today = hebronClock(at);
  const dates = nextDates(at, (daysOff.length + 1) * 7 + 1);
  for (const [offset, date] of dates.entries()) {
    if (daysOff.includes(date)) continue;
    const weekday = (today.weekday + offset) % 7;
    const after = offset === 0 ? today.minute : -1;
    const minute = openingMinute(shifts, weekday, after);
    if (minute !== Infinity) return { date, minute };
  }
  return undefined;
}

function openingMinute(shifts: readonly WeeklyShift[], weekday: number, after: number) {
  const previous = (weekday + 6) % 7;
  if (after < 0 && shifts.some(shift => carriesInto(shift, previous))) return 0;
  return Math.min(Infinity, ...shifts
    .filter(shift => opensAfter(shift, weekday, after))
    .map(shift => shift.openMinute));
}

function carriesInto(shift: WeeklyShift, previous: number) {
  return shift.weekday === previous && shift.closeMinute > 0 && shift.closeMinute < shift.openMinute;
}

function opensAfter(shift: WeeklyShift, weekday: number, after: number) {
  return shift.weekday === weekday && shift.openMinute > after && shift.openMinute !== shift.closeMinute;
}
