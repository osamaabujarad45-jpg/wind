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
  /** The offers each customer could accept at `now`: the very list their screen shows, so the two cannot disagree. */
  openOffers: (orders: Row[], now: number) => Promise<ReadonlyMap<number, unknown[]>>;
};
type SearchContext = { user: User; params: string[] };
type Register = (method: string, path: string, handler: (ctx: SearchContext) => Promise<unknown>) => unknown;
type ClaimDeps = Pick<Deps, 'db' | 'tx' | 'ring' | 'notify' | 'dispatching' | 'openOffers'>;
type ClaimColumn = 'job_alerted_at' | 'unaccepted_notified_at';
type ClaimOneOptions = {
  deps: ClaimDeps;
  where: string;
  times: number[];
  id: number;
  column: ClaimColumn;
  act: (order: Row) => Promise<void>;
  now: number;
  answered: (orders: Row[]) => Promise<ReadonlySet<number>>;
};
const rungAtBooking = `COALESCE(job_alerted_at, created_at) <= created_at + ${MINUTE}`; // booking itself is the first ring
const waiting = "status = 'searching' AND driver_id IS NULL AND service <> 'shop'";

const canSearchAgain = (order: Row, dispatching: boolean, now: number): boolean => {
  if (order.status !== 'searching') return false;
  if (order.driver_id != null) return false;
  if (order.service === 'shop') return false;
  if (order.service === 'ride' && dispatching) return false;
  if (order.scheduled_for != null && Number(order.scheduled_for) > now) return false;
  return true;
};

const handleSearchAgain = async (deps: Deps, { user, params }: SearchContext): Promise<unknown> => {
  const { db, fail } = deps;
  deps.need(user, 'customer');
  const id = Number(params[0]);
  await deps.tx(async () => {
    const now = Date.now();
    const order = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, user.id) ?? fail(404, 'not_found');
    if (!canSearchAgain(order, deps.dispatching(), now)) fail(409, 'cannot_search_again');
    // The same press after a lost reply, or a quick second one, rings nobody twice.
    if (Number(order.job_alerted_at ?? 0) > now - RING_AGAIN_MS) return;
    await db.run('UPDATE orders SET job_alerted_at = ?, updated_at = ? WHERE id = ?', now, now, id);
    if (!await deps.ring(order)) fail(429, 'too_many_attempts'); // rolls the search time back with it
  });
  return deps.getOrder(id, user);
};

export function registerOpenSearchRoutes(route: Register, deps: Deps) {
  route('POST', '/api/orders/:id/search-again', ctx => handleSearchAgain(deps, ctx));
}

const claimOneOrder = async ({ deps, where, times, id, column, act, now, answered }: ClaimOneOptions): Promise<number> => {
  const { db } = deps;
  // An offer may have arrived since the page was read. PostgreSQL holds the row, which a new offer has to reference.
  const order = await db.one(`SELECT * FROM orders WHERE id = ? AND ${where}${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, ...times);
  if (!order) return 0;
  if ((await answered([order])).size) return 0;
  // Both automatic re-rings and explicit Search again reset the last-search clock. This keeps the client cooldown,
  // stale-demand expiry and the server's next sweep on the same timestamp.
  let update: string;
  let params: number[];
  if (column === 'job_alerted_at') {
    update = `UPDATE orders SET ${column} = ?, updated_at = ? WHERE id = ? AND ${where}`;
    params = [now, now, id, ...times];
  } else {
    update = `UPDATE orders SET ${column} = ? WHERE id = ? AND ${where}`;
    params = [now, id, ...times];
  }
  if (!(await db.run(update, ...params)).changes) return 0;
  await act(order);
  return 1;
};

const PAGE = 50;
/** Runs each minute. Each order is claimed by a compare-and-set, so a restart or a second pass repeats nothing. */
export async function remindOpenSearches(deps: ClaimDeps, now = Date.now()) {
  const { db } = deps;
  const board = `${waiting}${deps.dispatching() ? " AND service <> 'ride'" : ''} AND scheduled_for IS NULL`;
  const quiet = `${board} AND ${rungAtBooking} AND updated_at <= ? AND created_at > ?`;
  const unanswered = `${board} AND unaccepted_notified_at IS NULL AND created_at <= ? AND created_at > ?`;
  const answered = async (orders: Row[]) => {
    const offers = await deps.openOffers(orders, now);
    return new Set(orders.map(order => Number(order.id)).filter(id => offers.get(id)?.length));
  };
  // An expired offer, or one whose captain can no longer take the job, is no answer. SQL cannot tell, so the answered orders are
  // passed over page by page: many of them never keep an unanswered one waiting.
  const claim = async (where: string, times: number[], act: (order: Row) => Promise<void>, column: ClaimColumn) => {
    let last = 0, changed = 0;
    while (changed < PAGE) {
      const page = await db.all(`SELECT * FROM orders WHERE ${where} AND id > ? ORDER BY id LIMIT ${PAGE}`, ...times, last);
      if (!page.length) break;
      last = Number(page.at(-1)!.id);
      const held = await answered(page);
      for (const { id } of page) if (!held.has(Number(id)) && changed < PAGE) changed += await deps.tx(() => claimOneOrder({
        deps, where, times, id, column, act, now, answered,
      }));
      if (page.length < PAGE) break;
    }
    return changed;
  };
  return await claim(quiet, [now - SEARCH_QUIET_MS, now - RIDE_SEARCH_MS], async order => { await deps.ring(order); }, 'job_alerted_at')
    + await claim(unanswered, [now - UNANSWERED_NOTICE_MS, now - RIDE_SEARCH_MS], order => deps.notify(Number(order.customer_id), Number(order.id)), 'unaccepted_notified_at');
}
