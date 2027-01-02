import type { Copy, CopyKey } from './copy.ts';
import type { Order, ShopCancelReason } from './model.ts';

/** Nothing is left to do: the shop keeps the order's record, but no step, no packing and no code for a captain. */
export const merchantOrderOver = (order: Pick<Order, 'status'>) => ['completed', 'cancelled', 'returned'].includes(order.status);

/** What the order's state is called for the shop, in the inbox and on the order. How a cancelled one ended is said about the
 *  customer or the shop: `shopCancel_*` speaks to the customer ("You cancelled..."). */
const cancelledBy: Record<ShopCancelReason, readonly CopyKey[]> = {
  customer_before_accept: ['pickup_customer_cancelled'], customer_via_support_accepted: ['pickup_customer_cancelled'],
  operational: ['pickup_support_cancelled'], merchant_request: ['pickup_support_cancelled'], handover_exception_unresolved: ['pickup_support_cancelled'],
  accept_expired: ['cancelled', 'err_accept_expired'], below_minimum: ['cancelled', 'err_below_minimum'], no_captain: ['cancelled', 'endedNoCaptain'],
  merchant_closed: ['cancelled', 'merchantReject_merchant_closed'], out_of_stock: ['cancelled', 'merchantReject_out_of_stock'],
  merchant_rejected: ['cancelled', 'merchantReject_merchant_rejected'],
};
/** The captain at the counter reported a problem and the shop has not packed the order again. */
export const counterProblem = (order: Pick<Order, 'status' | 'shop'>) =>
  order.status === 'at_pickup' && order.shop?.state === 'preparing' && !!order.shop.handoverException;

const endedSteps: Partial<Record<Order['status'], CopyKey>> = {
  completed: 'completed', returned: 'returned', returning: 'merchantReturning',
};
export function merchantStep(c: Copy, order: Pick<Order, 'status' | 'shop'>): string {
  const { shop, status } = order;
  if (status === 'cancelled') return cancellationStep(c, shop?.cancelReason);
  if (counterProblem(order)) return c.adminAttn_handover;
  const key = endedSteps[status] ?? (shop?.state ? `merchantState_${shop.state}` : 'merchantStateNew');
  return c[key];
}

function cancellationStep(c: Copy, reason?: ShopCancelReason | null) {
  const keys = reason ? cancelledBy[reason] : undefined;
  return keys ? keys.map(key => c[key]).join(' · ') : c.cancelled;
}

/** What Wind keeps from the goods of a delivered shop order. The server books it with this same line. */
export const merchantCommission = (goodsAgorot: number, bps: number) => Math.round(goodsAgorot * bps / 10_000);
