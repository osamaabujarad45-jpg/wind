// Phases 35-36: Merchant KDS Split-Shift Schedule, Eid/Holiday Closures, and Busy Rush-Hour Throttle.
// Pure, deterministic, Asia/Hebron timezone-aware, shared between client KDS UI and server.

export type ShiftWindow = {
  weekday: number; // 0 = Sun .. 6 = Sat
  openMin: number; // 0..1439
  closeMin: number; // 0..1440 (closeMin < openMin means overnight shift past midnight, e.g. Ramadan 20:00 -> 03:00)
};

export const BUSY_EXTRA_MINUTES_VALUES = [0, 10, 15, 20, 30, 45] as const;
export type BusyExtraMinutes = (typeof BUSY_EXTRA_MINUTES_VALUES)[number];
export const MAX_HOLIDAY_DATES = 30;
export const DEFAULT_BASE_PREP_MINUTES = 15;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEBRON_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Hebron',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export type HebronClock = {
  date: string; // YYYY-MM-DD in Asia/Hebron
  weekday: number; // 0..6
  minute: number; // 0..1439
};

/** Resolve an epoch timestamp into Asia/Hebron date, weekday (0=Sun..6=Sat), and minute-of-day. */
export function hebronClock(atMs: number): HebronClock {
  const parts = Object.fromEntries(HEBRON_PARTS.formatToParts(new Date(atMs)).map(p => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS.indexOf(parts.weekday as (typeof WEEKDAYS)[number]),
    minute: hour * 60 + Number(parts.minute),
  };
}

/** Validate split-shift windows: valid weekday/minutes, non-zero span, and zero overlaps across the entire 7-day ring (including cross-midnight and Sat->Sun wrap). */
export function validateShiftWindows(windows: readonly ShiftWindow[]): string | null {
  if (windows.length > 28) return 'too_many_shifts';
  const WEEK_MIN = 7 * 1440;
  const segments: { start: number; end: number }[] = [];
  for (const w of windows) {
    if (!Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6) return 'invalid_weekday';
    if (!Number.isInteger(w.openMin) || w.openMin < 0 || w.openMin > 1439) return 'invalid_open_minute';
    if (!Number.isInteger(w.closeMin) || w.closeMin < 0 || w.closeMin > 1440) return 'invalid_close_minute';
    if (w.openMin === w.closeMin) return 'empty_shift';
    const start = w.weekday * 1440 + w.openMin;
    const end = w.weekday * 1440 + (w.closeMin < w.openMin ? w.closeMin + 1440 : w.closeMin);
    if (end <= WEEK_MIN) {
      segments.push({ start, end });
    } else {
      segments.push({ start, end: WEEK_MIN });
      segments.push({ start: 0, end: end - WEEK_MIN });
    }
  }
  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < segments.length; i++) {
    if (segments[i]!.start < segments[i - 1]!.end) return 'overlapping_shifts';
  }
  return null;
}

/** Validate and deduplicate sorted YYYY-MM-DD holiday closure dates (max 30). */
export function normalizeHolidayDates(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_HOLIDAY_DATES) return null;
  const set = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== 'string') return null;
    const trimmed = entry.trim();
    if (!DATE_RE.test(trimmed)) return null;
    const [y, m, d] = trimmed.split('-').map(Number);
    const check = new Date(Date.UTC(y!, m! - 1, d!));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m! - 1 || check.getUTCDate() !== d) return null;
    set.add(trimmed);
  }
  return [...set].sort();
}

export type MerchantScheduleInput = {
  paused?: boolean;
  shifts: readonly ShiftWindow[];
  holidayDates?: readonly string[];
  busyExtraMinutes?: number;
  busyUntilMs?: number;
  basePrepMinutes?: number;
};

export type MerchantScheduleStatus = {
  open: boolean;
  reason: 'open' | 'paused' | 'holiday_closed' | 'outside_hours';
  hebronDate: string;
  activeBusyExtraMinutes: number;
  busyRemainingMinutes: number;
  effectivePrepMinutes: number;
};

/** Evaluate whether a merchant is open at `nowMs`, honoring pause, Eid/holiday closures, split/overnight shifts, and busy rush-hour throttle. */
export function evaluateMerchantSchedule(input: MerchantScheduleInput, nowMs = Date.now()): MerchantScheduleStatus {
  const clock = hebronClock(nowMs);
  const basePrep = Math.max(1, Math.min(180, Math.round(input.basePrepMinutes ?? DEFAULT_BASE_PREP_MINUTES)));
  const busyActive = (input.busyExtraMinutes ?? 0) > 0 && (input.busyUntilMs ?? 0) > nowMs;
  const activeBusyExtraMinutes = busyActive ? Math.round(input.busyExtraMinutes ?? 0) : 0;
  const busyRemainingMinutes = busyActive ? Math.ceil(((input.busyUntilMs ?? 0) - nowMs) / 60_000) : 0;
  const effectivePrepMinutes = basePrep + activeBusyExtraMinutes;

  if (input.paused) {
    return { open: false, reason: 'paused', hebronDate: clock.date, activeBusyExtraMinutes, busyRemainingMinutes, effectivePrepMinutes };
  }
  if (input.holidayDates?.includes(clock.date)) {
    return { open: false, reason: 'holiday_closed', hebronDate: clock.date, activeBusyExtraMinutes, busyRemainingMinutes, effectivePrepMinutes };
  }
  const inHours = input.shifts.length === 0 || input.shifts.some(h => {
    if (h.openMin <= h.closeMin) return h.weekday === clock.weekday && clock.minute >= h.openMin && clock.minute < h.closeMin;
    return (h.weekday === clock.weekday && clock.minute >= h.openMin)
      || (h.weekday === (clock.weekday + 6) % 7 && clock.minute < h.closeMin);
  });
  return {
    open: inHours,
    reason: inHours ? 'open' : 'outside_hours',
    hebronDate: clock.date,
    activeBusyExtraMinutes,
    busyRemainingMinutes,
    effectivePrepMinutes,
  };
}
