import type { SQLInputValue } from 'node:sqlite';
import type { Role } from '../../src/model.ts';

export type OrdersListQueryInput = {
  orderSelect: string;
  activeSql: string;
  historyPage: number;
  role: Role;
  userId: number;
  status: string | null;
  before: string | null;
  activeOnly: boolean;
  journey: boolean;
};

export type OrdersListQuery = {
  sql: string;
  args: SQLInputValue[];
};

type Fail = (status: number, code: string) => never;

type QueryParts = {
  where: string;
  statusClause: string;
  filter: string;
  open: string;
  args: SQLInputValue[];
};

const BEFORE_CURSOR = /^[1-9]\d{0,14}$/;
const DRIVER_RELEASE_EXCLUSION =
  " AND NOT (o.status = 'searching' AND EXISTS (SELECT 1 FROM order_releases x WHERE x.order_id = o.id AND x.driver_id = o.driver_id))";

export function parseBeforeCursor(before: string): number | null {
  return BEFORE_CURSOR.test(before) ? Number(before) : null;
}

function actorScope(role: Role, userId: number): { where: string; args: SQLInputValue[] } {
  if (role === 'admin') return { where: '1 = 1', args: [] };
  if (role === 'driver') return { where: 'o.driver_id = ?', args: [userId] };
  return { where: 'o.customer_id = ?', args: [userId] };
}

function activeOrdersQuery(input: OrdersListQueryInput, parts: QueryParts, fail: Fail): OrdersListQuery {
  if (input.before !== null) fail(400, 'invalid_input');
  const scope = input.role === 'driver' ? `o.status IN (${input.activeSql})` : parts.open;
  return {
    sql: `${input.orderSelect} WHERE ${parts.where}${parts.statusClause} AND ${scope} ORDER BY o.id DESC`,
    args: parts.args,
  };
}

function endedPageQuery(input: OrdersListQueryInput, parts: QueryParts, fail: Fail): OrdersListQuery {
  const id = parseBeforeCursor(input.before!);
  if (id === null) fail(400, 'invalid_input');
  return {
    sql: `${input.orderSelect} WHERE ${parts.where}${parts.filter} AND NOT (${parts.open}) AND o.id < ? ORDER BY o.id DESC LIMIT ${input.historyPage}`,
    args: [...parts.args, id],
  };
}

/** Build the SQLite/PostgreSQL-compatible query for GET /api/orders. */
export function ordersListQuery(input: OrdersListQueryInput, fail: Fail): OrdersListQuery {
  const { where, args } = actorScope(input.role, input.userId);
  const statusClause = input.status ? (args.push(input.status), ' AND o.status = ?') : '';
  const open = `o.status IN ('requested','searching',${input.activeSql})`;
  const releaseClause = input.journey && input.role === 'driver' ? DRIVER_RELEASE_EXCLUSION : '';
  const parts: QueryParts = { where, statusClause, filter: `${statusClause}${releaseClause}`, open, args };

  if (input.activeOnly) return activeOrdersQuery(input, parts, fail);
  // Load more: the next page of ended orders below the oldest one the client holds. Open work is never paged.
  if (input.before !== null) return endedPageQuery(input, parts, fail);

  // First page: every open order, however much newer history there is, plus the newest page of ended ones.
  const newest = `SELECT o.id FROM orders o WHERE ${where}${parts.filter} AND NOT (${open}) ORDER BY o.id DESC LIMIT 1 OFFSET ${input.historyPage - 1}`;
  return {
    sql: `${input.orderSelect} WHERE ${where}${parts.filter} AND (${open} OR o.id >= COALESCE((${newest}), 0)) ORDER BY o.id DESC`,
    args: [...args, ...args],
  };
}
