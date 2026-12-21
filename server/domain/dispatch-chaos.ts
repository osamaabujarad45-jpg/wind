// Phase 37: Real-World Dispatch & Chaos Engine — custody-safe pre-pickup stall detector,
// unpaid-COD open-order flood cap (<=2), and mutual user pair_block opt-out API.
import type { Persistence, Row } from '../db/persistence.ts';

type Fail = (status: number, code: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

export const STALE_ASSIGNMENT_MS = 5 * 60_000; // 5-minute no-movement threshold before pre-pickup reassignment
export const UNPAID_COD_MAX_OPEN = 2; // max concurrent active unpaid-COD orders per customer
const ACTIVE_COD_STATUSES = "'requested','searching','assigned','at_pickup','in_transit','returning','on_hold'";

/** Stage-gate check: SQLite creates user_pair_blocks additively (user_version = 3 preserved); PostgreSQL installs it in migration 64 (older schemas answer 503 pair_blocks_unavailable). */
export async function pairBlocksTableReady(db: Persistence): Promise<boolean> {
  if (db.backend === 'postgres') {
    const row = await db.one("SELECT to_regclass('user_pair_blocks') AS tbl");
    return !!row?.tbl;
  }
  const row = await db.one("SELECT name FROM sqlite_master WHERE type='table' AND name='user_pair_blocks'");
  return !!row?.name;
}

export type StaleAssignmentCandidate = {
  orderId: number;
  driverId: number;
  assignedAt: number;
  minutesStalled: number;
  safeToReassign: true;
};

/**
 * Custody-safe pre-pickup stall detector: ONLY inspects `status = 'assigned'` (never `at_pickup`,
 * `in_transit`, `returning`, or `on_hold`, so a parcel already in human custody is NEVER auto-reassigned).
 */
export async function findStalePrePickupAssignments(
  db: Persistence,
  now = Date.now(),
  staleMs = STALE_ASSIGNMENT_MS,
): Promise<StaleAssignmentCandidate[]> {
  const cutoff = now - staleMs;
  const rows = await db.all(
    `SELECT o.id AS order_id, o.driver_id, o.assigned_at, dl.updated_at AS loc_updated_at
     FROM orders o
     LEFT JOIN driver_locations dl ON dl.driver_id = o.driver_id
     WHERE o.status = 'assigned'
       AND o.driver_id IS NOT NULL
       AND o.assigned_at IS NOT NULL
       AND o.assigned_at <= ?
       AND (dl.updated_at IS NULL OR dl.updated_at <= ?)
     ORDER BY o.assigned_at ASC, o.id ASC
     LIMIT 100`,
    cutoff, cutoff,
  );
  return rows.map(r => {
    const assignedAt = Number(r.assigned_at);
    return {
      orderId: Number(r.order_id),
      driverId: Number(r.driver_id),
      assignedAt,
      minutesStalled: Math.floor((now - assignedAt) / 60_000),
      safeToReassign: true as const,
    };
  });
}

/** Count active unpaid-COD orders for a customer to cap fake-order flooding (<= UNPAID_COD_MAX_OPEN). */
export async function countActiveUnpaidCodOrders(db: Persistence, customerId: number): Promise<number> {
  const row = await db.one(
    `SELECT COUNT(*) AS n
     FROM orders
     WHERE customer_id = ?
       AND status IN (${ACTIVE_COD_STATUSES})
       AND (payment_method IS NULL OR payment_method = 'cash')`,
    customerId,
  );
  return Number(row?.n ?? 0);
}

export const exceedsUnpaidCodCap = (activeCodCount: number, maxOpen = UNPAID_COD_MAX_OPEN): boolean =>
  activeCodCount >= maxOpen;

/** Symmetric check: true if either userA blocked userB or userB blocked userA. */
export async function isPairBlocked(db: Persistence, userA: number, userB: number): Promise<boolean> {
  if (userA === userB || !(await pairBlocksTableReady(db))) return false;
  const row = await db.one(
    `SELECT 1 AS blocked FROM user_pair_blocks
     WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
     LIMIT 1`,
    userA, userB, userB, userA,
  );
  return !!row?.blocked;
}

/** Return the set of counterpart user IDs mutually blocked with `userId`. */
export async function blockedCounterpartIds(db: Persistence, userId: number): Promise<Set<number>> {
  const set = new Set<number>();
  if (!(await pairBlocksTableReady(db))) return set;
  const rows = await db.all(
    `SELECT CASE WHEN blocker_id = ? THEN blocked_id ELSE blocker_id END AS other_id
     FROM user_pair_blocks
     WHERE blocker_id = ? OR blocked_id = ?`,
    userId, userId, userId,
  );
  for (const r of rows) set.add(Number(r.other_id));
  return set;
}

export type PairBlockDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: any[]) => Promise<Row[]>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  fail: Fail;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
};

export function registerPairBlockRoutes(route: Register, deps: PairBlockDeps) {
  const { db, one, all, run, fail, limit } = deps;

  route('GET', '/api/me/pair-blocks', async ({ user }) => {
    await limit(`pair-blocks-read:${user.id}`, 60, 60_000);
    if (!(await pairBlocksTableReady(db))) return fail(503, 'pair_blocks_unavailable');
    const rows = await all(
      `SELECT order_id, created_at FROM user_pair_blocks
       WHERE blocker_id = ?
       ORDER BY created_at DESC, order_id DESC
       LIMIT 100`,
      user.id,
    );
    return {
      blocks: rows.map(r => ({
        orderId: Number(r.order_id),
        createdAt: Number(r.created_at),
      })),
    };
  });

  route('POST', '/api/me/pair-blocks', async ({ user, body }) => {
    await limit(`pair-blocks-write:${user.id}`, 20, 10 * 60_000);
    if (!(await pairBlocksTableReady(db))) return fail(503, 'pair_blocks_unavailable');
    const orderId = Number(body?.orderId);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) return fail(400, 'invalid_order_id');
    const order = await one('SELECT id, customer_id, driver_id FROM orders WHERE id = ?', orderId);
    if (!order || order.driver_id == null) return fail(404, 'not_found');
    const customerId = Number(order.customer_id);
    const driverId = Number(order.driver_id);
    let counterpartId: number;
    if (user.id === customerId) counterpartId = driverId;
    else if (user.id === driverId) counterpartId = customerId;
    else return fail(404, 'not_found');
    if (counterpartId === user.id) return fail(400, 'invalid_target');

    const now = Date.now();
    await run(
      `INSERT INTO user_pair_blocks (blocker_id, blocked_id, order_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(blocker_id, blocked_id) DO NOTHING`,
      user.id, counterpartId, orderId, now,
    );
    const saved = await one(
      'SELECT order_id, created_at FROM user_pair_blocks WHERE blocker_id = ? AND blocked_id = ?',
      user.id, counterpartId,
    );
    return {
      blocked: true,
      orderId: saved ? Number(saved.order_id) : orderId,
      createdAt: saved ? Number(saved.created_at) : now,
    };
  });

  route('POST', '/api/me/pair-blocks/remove', async ({ user, body }) => {
    await limit(`pair-blocks-write:${user.id}`, 20, 10 * 60_000);
    if (!(await pairBlocksTableReady(db))) return fail(503, 'pair_blocks_unavailable');
    const orderId = Number(body?.orderId);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) return fail(400, 'invalid_order_id');
    // Match either canonical stored order_id or the same counterpart from another shared order.
    let res = await run(
      'DELETE FROM user_pair_blocks WHERE blocker_id = ? AND order_id = ?',
      user.id, orderId,
    );
    if (!Number(res.changes ?? 0)) {
      const order = await one('SELECT customer_id, driver_id FROM orders WHERE id = ?', orderId);
      if (order && order.driver_id != null) {
        const customerId = Number(order.customer_id);
        const driverId = Number(order.driver_id);
        const counterpartId = user.id === customerId ? driverId : user.id === driverId ? customerId : null;
        if (counterpartId != null && counterpartId !== user.id) {
          res = await run(
            'DELETE FROM user_pair_blocks WHERE blocker_id = ? AND blocked_id = ?',
            user.id, counterpartId,
          );
        }
      }
    }
    if (!Number(res.changes ?? 0)) return fail(404, 'not_found');
    return { removed: true, orderId };
  });
}
