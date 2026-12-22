import { bookedAhead, type Order } from './model.ts';

import type { ar } from './copy-ar.ts';
import { copy } from './copy-data.ts';

export { copy, webLanguage, loadLanguage } from './copy-data.ts';
export type CopyKey = keyof typeof ar;
export type Copy = Record<CopyKey, string>;

/** The message for an API error code. Fable SCOPE: a capability the pilot keeps switched off (409 *_unavailable) reads as
 *  "not available in this stage", never as a fault; any other unknown code is the generic retry message. */
export function errorText(language: keyof typeof copy, code: string): string {
  if (code === 'pickup_unchanged') return copy[language].guidePinDrag;
  if (code === 'pickup_expired' || code === 'pickup_change_unavailable') return copy[language].err_order_changed;
  if (code === 'option_unavailable') return copy[language].err_unavailable_item;
  if (code === 'postcode_unavailable') return copy[language].err_search_unavailable;
  return copy[language][`err_${code}` as CopyKey] ?? (code.endsWith('_unavailable') ? copy[language].err_feature_unavailable : copy[language].err_generic);
}

export function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));
}

// A status in the order's own words: rides end as a trip, not a delivery; the assigned driver reads it as their own move.
export const statusText = (c: Copy, o: Pick<Order, 'service' | 'status'> & { scheduledFor?: number | null; shop?: { state: string | null } | null; ride?: { arrivedAt?: number | null } | null; supportHasGoods?: boolean; driverTrackingEnded?: boolean }, driver = false, now = Date.now()) => {
  if (bookedAhead(o, now)) return c.searching_booked;
  // A shop order stays `requested` while the shop works on it: the shop's own step is the honest status (DLV-09).
  const shopState = o.shop?.state;
  if (o.status === 'requested') return shopState ? (c as Record<string, string>)[`shop_${shopState}`] ?? c.shop_requested : c.shop_requested;
  if (o.status === 'returning' && (o.supportHasGoods || o.driverTrackingEnded)) return c.returning_support;
  if (o.status === 'returning' && o.service === 'shop') return c.returning_shop;
  const k = c as Record<string, string | undefined>, ride = o.service === 'ride' ? '_ride' : '';
  // A ride captain records arrival while the order is still `assigned`.
  const status = ride && o.status === 'assigned' && o.ride?.arrivedAt != null ? 'at_pickup' : o.status;
  return (driver && k[`driver_${status}${ride}`]) || (ride && k[`${status}${ride}`]) || c[status];
};
