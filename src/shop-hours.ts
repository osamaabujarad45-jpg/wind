// When an open shop stops taking orders today, from the weekly hours it keeps.
import { hhmm, type Merchant } from './model';

type Hours = Merchant['hours'][number];
const roundTheClock = (h: Pick<Hours, 'openMinute' | 'closeMinute'>) => h.openMinute === 0 && h.closeMinute >= 1440;
/** Today's hours run round the clock. */
export const allDay = (shop: Pick<Merchant, 'hours'>, at = new Date()) => shop.hours.some(h => h.weekday === at.getDay() && roundTheClock(h));

// ponytail: the device's clock, like todayHours in shop-ui; the pilot town and its customers share one time zone.
/** "23:30", or null when the shop keeps no hours, never closes, or its hours do not say. */
export function closesAt(shop: Pick<Merchant, 'hours'>, at = new Date()): string | null {
  const minute = at.getHours() * 60 + at.getMinutes(), today = at.getDay(), yesterday = (today + 6) % 7;
  const running = shop.hours.find(h => {
    const overnight = h.closeMinute <= h.openMinute;
    if (h.weekday === today && minute >= h.openMinute && (overnight || minute < h.closeMinute)) return true;
    return overnight && h.weekday === yesterday && minute < h.closeMinute;
  });
  if (!running || roundTheClock(running)) return null;
  return hhmm(running.closeMinute % 1440);
}
