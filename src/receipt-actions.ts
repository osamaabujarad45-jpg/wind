// What a customer can do next from a finished order's receipt: do it again (a ride or parcel refills the booking form, a shop
// order rebuilds the cart) or report a problem with this order. Captains and support see neither.
import { canOrderAgain } from './booking.ts';
import type { Order, Role } from './model.ts';

export type ReceiptAgain = { kind: 'book'; href: { pathname: '/book'; params: { again: string } } } | { kind: 'shop' };
export type ReceiptActions = { again: ReceiptAgain | null; report: { pathname: '/support'; params: { order: string } } | null };

export function receiptActions(order: Pick<Order, 'id' | 'service' | 'status'>, role: Role | undefined): ReceiptActions {
  if (role !== 'customer') return { again: null, report: null };
  const id = String(order.id);
  const again: ReceiptAgain | null = order.service === 'shop' ? (['completed', 'cancelled', 'returned'].includes(order.status) ? { kind: 'shop' } : null)
    : canOrderAgain(order, role) ? { kind: 'book', href: { pathname: '/book', params: { again: id } } } : null;
  return { again, report: { pathname: '/support', params: { order: id } } };
}
