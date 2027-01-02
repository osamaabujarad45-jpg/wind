// Cash pilot offer management routes (7 Dec 2026):
// - DELETE /api/jobs/:id/offer: captain withdraws their live offer before customer accepts (D-OfferRange).
// - POST /api/orders/:id/offers/:driver/decline: customer declines an offer and keeps searching at their agreed price (O-PriceChanged).
import type { SQLInputValue } from 'node:sqlite';
import type { Order, Role, User } from '../../src/model.ts';
import type { Row, WriteResult } from '../db/persistence.ts';

type RouteContext = { user: User; params: string[]; body: Row };
type RegisterRoute = (method: string, path: string, handler: (ctx: RouteContext) => Promise<unknown>) => void;

export function registerOfferRoutes(
  route: RegisterRoute,
  deps: {
    need: (user: User, role: Role) => void;
    needActive: (user: User) => void;
    fail: (status: number, message: string) => never;
    one: (sql: string, ...args: SQLInputValue[]) => Promise<Row | undefined>;
    run: (sql: string, ...args: SQLInputValue[]) => Promise<WriteResult>;
    getOrder: (id: number, user: User) => Promise<Order>;
    wakeOrderLive?: (orderId: number) => void;
  },
) {
  const { need, needActive, fail, one, run, getOrder, wakeOrderLive } = deps;

  route('DELETE', '/api/jobs/:id/offer', async ({ user, params }) => {
    need(user, 'driver');
    needActive(user);
    const order = await getOrder(Number(params[0]), user);
    if (order.driverId === user.id) fail(409, 'order_changed'); // the customer took it first: the job is theirs
    if (order.status !== 'searching') fail(409, 'already_taken');
    await run('DELETE FROM order_offers WHERE order_id = ? AND driver_id = ?', order.id, user.id);
    wakeOrderLive?.(order.id);
    return getOrder(order.id, user);
  });

  route('POST', '/api/orders/:id/offers/:driver/decline', async ({ user, params }) => {
    need(user, 'customer');
    needActive(user);
    const orderId = Number(params[0]);
    const driverId = Number(params[1]);
    const row = await one('SELECT id, status FROM orders WHERE id = ? AND customer_id = ?', orderId, user.id) ?? fail(404, 'not_found');
    if (row.status !== 'searching') fail(409, 'order_changed');
    await run('DELETE FROM order_offers WHERE order_id = ? AND driver_id = ?', orderId, driverId);
    wakeOrderLive?.(orderId);
    return getOrder(orderId, user);
  });
}
