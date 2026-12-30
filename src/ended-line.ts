// What a cancelled order says to the person reading it (src/order-ended.tsx shows it).
import type { CopyKey } from './copy.ts';
import type { Order } from './model.ts';
import { isCashOrder } from './receipt-payment.ts';

/** The line that names who ended it, in the reader's words; null when the server cannot tell. */
export function endedLine(order: Pick<Order, 'cancelledBy'>, mine: boolean): CopyKey | null {
  switch (order.cancelledBy) {
    case 'support': return 'pickup_support_cancelled';
    case 'expired': return 'endedNoCaptain';
    case 'no_show': return mine ? 'endedYouMissed' : 'endedRiderMissed';
    case 'customer': return mine ? 'endedByYou' : 'pickup_customer_cancelled';
    default: return null;
  }
}

/** Cash changes hands at the door only, so a cash order that was cancelled cost the customer nothing. Not said where it could be
 * untrue: a sender pays the captain at the pickup door, before the app hears of it, including if a captain later released at pickup.
 * A shop order has its own panel. */
export const notCharged = (order: Pick<Order, 'paymentMethod' | 'shop' | 'cashPayer' | 'driverId' | 'assignedAt'>, mine: boolean) =>
  mine && !order.shop && isCashOrder(order) && !(order.cashPayer === 'sender' && (order.driverId != null || order.assignedAt != null));
