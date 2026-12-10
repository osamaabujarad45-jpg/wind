/**
 * The office hold Countdown's figures, from server-clock milliseconds (COMPONENTS.md Countdown: server clock, never the device's).
 * `left` is whole minutes up to 59, then whole hours rounded up, so a figure never overstates how long is left by
 * showing a smaller unit than it needs ("60 min") or understates it ("1 h" for 1 h 59 min). `total` is the meter: 1 → 0.
 */
export type HoldClock = { overdue: boolean; total: number; left: null | { unit: 'h' | 'min'; n: number } };

export function holdClock(receivedAt: number, until: number, now: number): HoldClock {
  const overdue = now >= until;
  const span = Math.max(1, until - receivedAt);
  const msLeft = Math.max(0, until - now);
  const total = Math.max(0, Math.min(1, msLeft / span));
  if (overdue) return { overdue, total: 0, left: null };
  const minutes = Math.max(1, Math.ceil(msLeft / 60_000));
  return { overdue, total, left: minutes < 60 ? { unit: 'min', n: minutes } : { unit: 'h', n: Math.ceil(msLeft / 3_600_000) } };
}
