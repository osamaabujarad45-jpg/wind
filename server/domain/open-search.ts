// RIDE-05 on the open board (production SQLite, where no dispatch round runs): a request nobody takes is never left searching in
// silence. Captains hear it once more, the customer is told and can ask again, and a ride stops being offered after an hour.
import type { User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

const MINUTE = 60_000;
/** The customer's screen offers another search after the same wait (src/ride-flow.ts). */
export const SEARCH_QUIET_MS = 5 * MINUTE;
export const UNANSWERED_NOTICE_MS = 10 * MINUTE;
/** Nobody who asked for a car now is still waiting for it an hour later; a parcel can still go the same day. */
export const RIDE_SEARCH_MS = 60 * MINUTE;
const RING_AGAIN_MS = 2 * MINUTE;

type Deps = {
  db: Persistence;
  fail: (status: number, message: string) => never;
  need: (user: User, role: 'customer') => void;
  tx: <T>(work: () => Promise<T>) => Promise<T>;
  /** Rings the captains who can take this order; false when this customer's own limit holds it back. */
  ring: (order: Row) => Promise<boolean>;
  notify: (customerId: number, orderId: number) => Promise<void>;
  getOrder: (id: number, user: User) => Promise<unknown>;
  dispatching: () => boolean;
};
const rungAtBooking = `COALESCE(job_alerted_at, created_at) <= created_at + ${MINUTE}`; // booking itself is the first ring
const waiting = "status = 'searching' AND driver_id IS NULL AND service <> 'shop'";

export function registerOpenSearchRoutes(route: (method: string, path: string, handler: (ctx: { user: User; params: string[] }) => Promise<unknown>) => unknown, deps: Deps) {
  const { db, fail } = deps;
  route('POST', '/api/orders/:id/search-again', async ({ user, params }) => {
    deps.need(user, 'customer');
    const id = Number(params[0]);
    await deps.tx(async () => {
      const now = Date.now();
      const order = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, user.id) ?? fail(404, 'not_found');
      if (order.status !== 'searching' || order.driver_id != null || order.service === 'shop' || (order.service === 'ride' && deps.dispatching())
        || (order.scheduled_for != null && Number(order.scheduled_for) > now)) fail(409, 'cannot_search_again');
      // The same press after a lost reply, or a quick second one, rings nobody twice.
      if (Number(order.job_alerted_at ?? 0) > now - RING_AGAIN_MS) return;
      await db.run('UPDATE orders SET job_alerted_at = ?, updated_at = ? WHERE id = ?', now, now, id);
      if (!await deps.ring(order)) fail(429, 'too_many_attempts'); // rolls the search time back with it
    });
    return deps.getOrder(id, user);
  });
}

/** Runs each minute. Each order is claimed by a compare-and-set, so a restart or a second pass repeats nothing. */
export async function remindOpenSearches(deps: Pick<Deps, 'db' | 'tx' | 'ring' | 'notify' | 'dispatching'>, now = Date.now()) {
  const { db } = deps;
  const board = `${waiting}${deps.dispatching() ? " AND service <> 'ride'" : ''} AND scheduled_for IS NULL AND NOT EXISTS (SELECT 1 FROM order_offers f WHERE f.order_id = orders.id)`;
  const quiet = `${board} AND ${rungAtBooking} AND updated_at <= ? AND created_at > ?`;
  const unanswered = `${board} AND unaccepted_notified_at IS NULL AND created_at <= ? AND created_at > ?`;
  const again = [now - SEARCH_QUIET_MS, now - RIDE_SEARCH_MS], tell = [now - UNANSWERED_NOTICE_MS, now - RIDE_SEARCH_MS];
  let changed = 0;
  for (const { id } of await db.all(`SELECT id FROM orders WHERE ${quiet} ORDER BY id LIMIT 50`, ...again))
    changed += await deps.tx(async () => {
      const order = await db.one(`SELECT * FROM orders WHERE id = ? AND ${quiet}`, id, ...again);
      if (!order || !(await db.run(`UPDATE orders SET job_alerted_at = ? WHERE id = ? AND ${quiet}`, now, id, ...again)).changes) return 0;
      await deps.ring(order);
      return 1;
    });
  for (const { id } of await db.all(`SELECT id FROM orders WHERE ${unanswered} ORDER BY id LIMIT 50`, ...tell))
    changed += await deps.tx(async () => {
      if (!(await db.run(`UPDATE orders SET unaccepted_notified_at = ? WHERE id = ? AND ${unanswered}`, now, id, ...tell)).changes) return 0;
      const order = (await db.one('SELECT customer_id FROM orders WHERE id = ?', id))!;
      await deps.notify(Number(order.customer_id), Number(id));
      return 1;
    });
  return changed;
}
