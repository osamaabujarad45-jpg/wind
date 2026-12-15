// What a customer can do next from a finished order's receipt: do it again (a ride or parcel refills the booking form, a shop
// order rebuilds the cart), report a problem with this order, or report an item left behind (TRK-11, only once the order
// finished, the server's own rule). Captains and support see none of them.
import { canOrderAgain } from './booking.ts';
import { finishedStatuses, type Order, type Role } from './model.ts';

export type ReceiptAgain = { kind: 'book'; href: { pathname: '/book'; params: { again: string; service: Order['service'] } } } | { kind: 'shop' };
export type ReceiptActions = {
  again: ReceiptAgain | null;
  report: { pathname: '/support'; params: { order: string } } | null;
  lostItem: { pathname: '/support'; params: { order: string; topic: 'lost_item' } } | null;
};

export function receiptActions(order: Pick<Order, 'id' | 'service' | 'status'>, role: Role | undefined): ReceiptActions {
  if (role !== 'customer') return { again: null, report: null, lostItem: null };
  const id = String(order.id);
  const again: ReceiptAgain | null = order.service === 'shop' ? (['completed', 'cancelled', 'returned'].includes(order.status) ? { kind: 'shop' } : null)
    : canOrderAgain(order, role) ? { kind: 'book', href: { pathname: '/book', params: { again: id, service: order.service } } } : null;
  const lostItem = finishedStatuses.includes(order.status) ? { pathname: '/support' as const, params: { order: id, topic: 'lost_item' as const } } : null;
  return { again, report: { pathname: '/support', params: { order: id } }, lostItem };
}
