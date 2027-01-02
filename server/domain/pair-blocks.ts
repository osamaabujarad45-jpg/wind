// "Don't match us again": one party to an order asks not to be matched with the other. It works in both directions, ends no
// order already under way, and is never shown to the other person. Every path that offers or assigns work asks here.
import type { Persistence, Row } from '../db/persistence.ts';

type Fail = (status: number, code: string) => never;
type User = { id: number; role: string; status: string };
type Register<U> = (method: string, path: string, handler: (ctx: { user: U; params: string[]; body: Row }) => Promise<unknown>) => unknown;

// PostgreSQL has the table from migration 64; an older schema simply has no blocks. A table never disappears, so "yes" is kept.
const ready = new WeakMap<Persistence, true>();
export async function pairBlocksTableReady(db: Persistence): Promise<boolean> {
  if (ready.has(db)) return true;
  const row = db.backend === 'postgres'
    ? await db.one("SELECT to_regclass('user_pair_blocks') AS name")
    : await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_pair_blocks'");
  if (!row?.name) return false;
  if (!db.inTransaction) ready.set(db, true);
  return true;
}

/** SQL for "these two may be matched", to add to a WHERE clause. Both arguments are SQL (a column, or a number the caller
 *  has already read), never request input. */
export async function pairOpenSql(db: Persistence, driverColumn: string, customerColumn: string): Promise<string> {
  return await pairBlocksTableReady(db) ? `AND NOT EXISTS(SELECT 1 FROM user_pair_blocks pb
    WHERE (pb.blocker_id = ${driverColumn} AND pb.blocked_id = ${customerColumn}) OR (pb.blocker_id = ${customerColumn} AND pb.blocked_id = ${driverColumn}))` : '';
}

/** True when this driver and the order's customer are kept apart, whoever asked. */
export async function orderPairBlocked(db: Persistence, orderId: number, driverId: number): Promise<boolean> {
  return await pairBlocksTableReady(db) && !!await db.one(`SELECT 1 FROM orders o JOIN user_pair_blocks pb
    ON (pb.blocker_id = o.customer_id AND pb.blocked_id = ?) OR (pb.blocked_id = o.customer_id AND pb.blocker_id = ?) WHERE o.id = ?`, driverId, driverId, orderId);
}

/** Presence means either direction is blocked. Only the viewer's own choice may be sent to the app. */
export async function orderPairBlocks(db: Persistence, rows: Row[], viewerId: number) {
  const blocks = new Map<number, boolean>();
  const pairs = rows.filter(r => r.driver_id != null && (viewerId === r.driver_id || viewerId === r.customer_id));
  if (!pairs.length || !await pairBlocksTableReady(db)) return blocks;
  // Match the assignment in the response snapshot, even if orders changed since they were read.
  const matches = await db.all('SELECT blocker_id, blocked_id FROM user_pair_blocks WHERE blocker_id = ? OR blocked_id = ?', viewerId, viewerId);
  const outgoing = new Set(matches.filter(row => row.blocker_id === viewerId).map(row => row.blocked_id));
  const incoming = new Set(matches.filter(row => row.blocked_id === viewerId).map(row => row.blocker_id));
  for (const order of pairs) {
    const other = order.customer_id === viewerId ? order.driver_id : order.customer_id;
    if (outgoing.has(other) || incoming.has(other)) blocks.set(order.id, outgoing.has(other));
  }
  return blocks;
}

export function registerPairBlockRoutes<U extends User>(route: Register<U>, deps: {
  db: Persistence; fail: Fail; limit: (key: string, max: number, windowMs: number) => Promise<unknown>; getOrder: (id: number, user: U) => Promise<unknown>;
}) {
  const { db, fail, limit, getOrder } = deps;
  route('POST', '/api/orders/:id/pair-block', async ({ user, params, body }) => {
    await limit(`pair-block:${user.id}`, 20, 10 * 60_000);
    if (typeof body.blocked !== 'boolean') fail(400, 'invalid_input');
    await getOrder(Number(params[0]), user); // the order's own access and account-mode rules
    const order = await db.one('SELECT id, status, customer_id, driver_id FROM orders WHERE id = ?', Number(params[0])) ?? fail(404, 'not_found');
    const customer = Number(order.customer_id), driver = Number(order.driver_id ?? 0);
    if (!driver || driver === customer || (user.id !== customer && user.id !== driver)) fail(404, 'not_found');
    if (order.status !== 'completed') fail(409, 'order_changed'); // an order under way is finished, held or reported, not walked away from
    if (!await pairBlocksTableReady(db)) fail(503, 'service_unavailable');
    const other = user.id === customer ? driver : customer;
    if (!body.blocked) await db.run('DELETE FROM user_pair_blocks WHERE blocker_id = ? AND blocked_id = ?', user.id, other);
    else {
      await db.run(`INSERT INTO user_pair_blocks (blocker_id, blocked_id, order_id, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(blocker_id, blocked_id) DO NOTHING`, user.id, other, order.id, Date.now());
      // Offers already standing between the two go too, either way round: one account can be a captain today and a customer tomorrow.
      for (const [offered, asked] of [[driver, customer], [customer, driver]])
        await db.run(`DELETE FROM order_offers WHERE driver_id = ? AND order_id IN (SELECT id FROM orders WHERE customer_id = ? AND status = 'searching')`, offered, asked);
    }
    return getOrder(Number(order.id), user);
  });
}
