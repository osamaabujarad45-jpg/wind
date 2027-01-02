import type { User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

type Handler = (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>;
type Register = (method: string, path: string, handler: Handler) => unknown;

/**
 * A customer who took the goods and paid nothing: Wind takes no commission from the captain on a fare nobody paid. The order
 * keeps commission 0 and one FARE_UNPAID event that holds the commission it would have owed, written in the completion's own
 * transaction. FARE_PAID_LATER brings that commission back, once. Balances and journals read the order's commission;
 * the captain's earnings and Wind's totals also read the marker, so an order finished before this rule keeps its booking.
 */
export const FARE_UNPAID = 'FARE_UNPAID';
export const FARE_PAID_LATER = 'FARE_PAID_LATER';

/** Only what the captain recorded at the door of a cash order counts; a part payment and every other reason keep the commission. */
export const fareUnpaid = (order: Row, door: { collectedCents: number; varianceReason: string | null } | null) => {
  const collected = door ? door.collectedCents : order.collected_cents, reason = door ? door.varianceReason : order.variance_reason;
  return (order.payment_method ?? 'cash') === 'cash' && collected != null && Number(collected) === 0 && reason === 'CUSTOMER_DID_NOT_PAY';
};

/** True for a finished order whose fare is still unpaid. `orders` is the table's name or alias in the query. */
export const unpaidFareSql = (orders: string) => `(${orders}.status = 'completed' AND ${orders}.commission = 0 AND ${orders}.collected_cents = 0
  AND EXISTS (SELECT 1 FROM security_events uf WHERE uf.order_id = ${orders}.id AND uf.action = '${FARE_UNPAID}')
  AND NOT EXISTS (SELECT 1 FROM security_events pl WHERE pl.order_id = ${orders}.id AND pl.action = '${FARE_PAID_LATER}'))`;

export async function unpaidEvent(db: Persistence, id: number) {
  return db.one(`SELECT e.detail FROM security_events e JOIN orders o ON o.id = e.order_id
    WHERE o.id = ? AND e.action = '${FARE_UNPAID}' AND ${unpaidFareSql('o')} ORDER BY e.id LIMIT 1`, id);
}

export function registerUnpaidFareRoutes(route: Register, paidLater: Handler) {
  route('POST', '/api/admin/orders/:id/fare-paid', paidLater);
}
