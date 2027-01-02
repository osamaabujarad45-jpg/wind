import type { User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

type Handler = (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>;
type Door = { collectedCents: number; varianceReason: string | null } | null;
type Finish = { order: Row; next: string; door: Door; booked: number };
type Completion = { unpaid: boolean; commission: number; droppedCents: number };
type Occasion = { actorId: number; orderId: number; at: number };
type LaterPayment = { user: User; orderId: number; reason: string };
type Deps = {
  db: Persistence;
  need: (user: User, role: 'admin') => void;
  fail: (status: number, message: string) => never;
  text: (value: unknown, max: number) => string;
  needCashFinance: (user: User, lock?: boolean) => Promise<unknown>;
  settle: (work: () => Promise<void>) => Promise<void>;
  lockCashDriver: (driverId: number) => Promise<unknown>;
  settleableDriver: (driverId: number) => Promise<boolean>;
  postOrderJournals: (orderId: number) => Promise<unknown>;
  tellDriver: (driverId: number) => Promise<unknown>;
  getOrder: (orderId: number, user: User) => Promise<unknown>;
};

/**
 * A customer who took the goods and paid nothing: Wind takes no commission from the captain on a fare nobody paid. The order
 * keeps commission 0 and one FARE_UNPAID event that holds the commission it would have owed, written in the completion's own
 * transaction. FARE_PAID_LATER brings that commission back, once. Balances and journals read the order's commission;
 * the captain's earnings and Wind's totals also read the marker, so an order finished before this rule keeps its booking.
 */
const FARE_UNPAID = 'FARE_UNPAID';
const FARE_PAID_LATER = 'FARE_PAID_LATER';

const atDoor = (order: Row, door: Door) => door
  ? { cents: door.collectedCents, reason: door.varianceReason }
  : { cents: order.collected_cents, reason: order.variance_reason };

/** Only what the captain recorded at the door of a cash order counts; a part payment and every other reason keep the commission. */
function fareUnpaid(order: Row, door: Door) {
  const { cents, reason } = atDoor(order, door);
  if (reason !== 'CUSTOMER_DID_NOT_PAY') return false;
  return (order.payment_method ?? 'cash') === 'cash' && Number(cents ?? -1) === 0;
}

/** True for a finished order whose fare is still unpaid. `orders` is the table's name or alias in the query. */
export const unpaidFareSql = (orders: string) => `(${orders}.commission = 0 AND ${orders}.collected_cents = 0
  AND EXISTS (SELECT 1 FROM security_events uf WHERE uf.order_id = ${orders}.id AND uf.action = '${FARE_UNPAID}')
  AND NOT EXISTS (SELECT 1 FROM security_events pl WHERE pl.order_id = ${orders}.id AND pl.action = '${FARE_PAID_LATER}'))`;

/** What a finished order owes Wind: nothing on a return (DRV-17) and nothing on a fare nobody paid. */
export function finishCommission({ order, next, door, booked }: Finish): Completion {
  const unpaid = next === 'completed' && fareUnpaid(order, door);
  return { unpaid, commission: unpaid || next === 'returned' ? 0 : booked, droppedCents: Math.round(Number(booked) * 100) };
}

const addEvent = (db: Persistence, { actorId, orderId, at, action, detail }: Occasion & { action: string; detail: Row }) =>
  db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    actorId, orderId, action, JSON.stringify(detail), at);

/** Written in the completion's own transaction, so a refused completion leaves no record. */
export async function recordUnpaidFare(db: Persistence, end: Completion, occasion: Occasion) {
  if (end.unpaid) await addEvent(db, { ...occasion, action: FARE_UNPAID, detail: { commissionCents: end.droppedCents } });
}

const droppedCents = (event: Row) => Number(JSON.parse(String(event.detail)).commissionCents);

const finishedUnpaid = (order: Row) => order.status === 'completed' && fareUnpaid(order, null);

/** For the captain on the order and support: the commission Wind dropped, until a later payment is recorded. */
export async function unpaidFareView(db: Persistence, order: Row, visible: boolean) {
  if (!visible || !finishedUnpaid(order)) return {};
  const event = await db.one(`SELECT e.detail FROM security_events e JOIN orders o ON o.id = e.order_id
    WHERE o.id = ? AND e.action = '${FARE_UNPAID}' AND ${unpaidFareSql('o')} ORDER BY e.id LIMIT 1`, order.id);
  return event ? { fareUnpaid: { commissionCents: droppedCents(event) } } : {};
}

async function lockUnpaidOrder({ db, fail }: Deps, orderId: number) {
  const order = await db.one(`SELECT id, driver_id FROM orders WHERE id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, orderId);
  if (!order) return fail(404, 'not_found');
  const event = await db.one(`SELECT detail FROM security_events WHERE order_id = ? AND action = '${FARE_UNPAID}' ORDER BY id LIMIT 1`, orderId);
  const settled = await db.one(`SELECT 1 AS n FROM security_events WHERE order_id = ? AND action = '${FARE_PAID_LATER}'`, orderId);
  if (!event || settled) return fail(409, 'order_changed');
  return { driverId: Number(order.driver_id), commissionCents: droppedCents(event) };
}

async function restoreCommission(deps: Deps, { user, orderId, reason }: LaterPayment) {
  await deps.needCashFinance(user, true);
  const { driverId, commissionCents } = await lockUnpaidOrder(deps, orderId);
  await deps.lockCashDriver(driverId);
  if (!await deps.settleableDriver(driverId)) deps.fail(404, 'not_found'); // a closed captain account keeps no balance to charge
  const at = Date.now();
  await deps.db.run('UPDATE orders SET commission = ?, updated_at = ? WHERE id = ?', commissionCents / 100, at, orderId);
  await addEvent(deps.db, { actorId: user.id, orderId, at, action: FARE_PAID_LATER, detail: { commissionCents, reason } });
  await deps.postOrderJournals(orderId);
  await deps.tellDriver(driverId);
}

/**
 * The customer paid after all, or the captain's "did not pay" was wrong: the commission the order was booked with comes back, once.
 * It raises what the captain owes, like a cash adjustment, so finance staff decide and name the reason.
 */
export function registerUnpaidFareRoutes(route: (method: string, path: string, handler: Handler) => unknown, deps: Deps) {
  route('POST', '/api/admin/orders/:id/fare-paid', async ({ user, params, body }) => {
    deps.need(user, 'admin');
    await deps.needCashFinance(user);
    const reason = deps.text(body.reason, 500);
    if (reason.length < 5) deps.fail(400, 'invalid_input');
    const orderId = Number(params[0]);
    await deps.settle(() => restoreCommission(deps, { user, orderId, reason }));
    return deps.getOrder(orderId, user);
  });
}
