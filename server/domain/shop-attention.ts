import type { Order, Settings, ShopView, User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';
import { opsAvailable, staffActor, staffRoleOf } from './ops.ts';

const minute = 60_000;
const duties = ['platform_admin', 'support', 'dispatcher'];
const warnings = ['no_captain', 'late', 'handover', 'locked', 'fault'] as const;

function handlesRequests(db: Persistence, user: User) {
  return db.memo(`shopCancellation:${user.id}`, async () => {
    const actor = await staffActor(db, user);
    return actor.role === 'admin' && duties.includes(staffRoleOf(actor) ?? '');
  });
}

export async function cancellationRecipients(db: Persistence) {
  const scoped = await opsAvailable(db);
  const staff = scoped ? "AND COALESCE(staff_role, 'platform_admin') IN (?, ?, ?)" : '';
  const rows = await db.all(`SELECT id FROM users WHERE role = 'admin' AND status = 'active' ${staff}`, ...(scoped ? duties : []));
  return rows.map(row => Number(row.id));
}

async function showRequest(db: Persistence, viewer: User, order: Row, shop: Row) {
  if (shop.cancel_requested_at == null || shop.merchant_state === 'handed_over') return false;
  if (!['requested', 'searching', 'assigned', 'at_pickup'].includes(order.status)) return false;
  return handlesRequests(db, viewer);
}

type RequestView = { viewer: User; role: ShopView['role']; order: Row; shop: Row };

export async function cancellationView(db: Persistence, { viewer, role, order, shop }: RequestView) {
  if (role !== 'merchant') {
    if (role !== 'admin' || !await showRequest(db, viewer, order, shop)) return {};
  }
  return {
    cancelRequestedAt: shop.cancel_requested_at == null ? null : Number(shop.cancel_requested_at),
    cancelRequestReason: shop.cancel_request_reason ?? null,
  };
}

// A server reading a pre-73 PostgreSQL snapshot cannot reference the new column.
async function requestCondition(db: Persistence, viewer: User) {
  if (!await handlesRequests(db, viewer)) return '1 = 0';
  if (db.backend === 'postgres' && !await db.one('SELECT version FROM schema_migrations WHERE version = 73')) return '1 = 0';
  return `s.cancel_requested_at IS NOT NULL AND s.merchant_state <> 'handed_over'
    AND o.status IN ('requested','searching','assigned','at_pickup')`;
}

type Conditions = { lateToReady: string; exceptionSince: string; lockedTries: number };

// One bounded query drives both the dashboard count and the queue. Preserve
// concurrent warnings instead of guessing them from the order's current state.
export async function attentionRows(db: Persistence, viewer: User, wait: Settings, rules: Conditions) {
  const now = Date.now();
  const requested = await requestCondition(db, viewer);
  return db.all(`SELECT * FROM (
    SELECT o.id,
      CASE WHEN ${requested} THEN 1 ELSE 0 END AS requested,
      CASE WHEN o.status = 'searching' AND s.no_captain_alerted_at IS NOT NULL THEN 1 ELSE 0 END AS no_captain,
      CASE WHEN ${rules.lateToReady} THEN 1 ELSE 0 END AS late,
      CASE WHEN s.handover_exception IS NOT NULL AND o.status = 'at_pickup' AND ${rules.exceptionSince} <= ? THEN 1 ELSE 0 END AS handover,
      CASE WHEN o.status = 'at_pickup' AND s.pickup_failures >= ? THEN 1 ELSE 0 END AS locked,
      CASE WHEN o.status IN ('returned','on_hold') AND NOT EXISTS (SELECT 1 FROM shop_faults f WHERE f.order_id = o.id)
        AND o.updated_at < ? THEN 1 ELSE 0 END AS fault
    FROM orders o JOIN shop_orders s ON s.order_id = o.id
  ) flags WHERE requested + no_captain + late + handover + locked + fault > 0
  ORDER BY id DESC LIMIT 100`, now - wait.shopNoCaptainMinutes * minute, now - wait.shopHandoverMinutes * minute,
  rules.lockedTries, now - 2 * 24 * 60 * minute);
}

export function withAttention(orders: Order[], rows: Row[]) {
  const byOrder = new Map(rows.map(row => [Number(row.id), warnings.filter(key => Number(row[key]) === 1)]));
  return orders.flatMap(order => {
    const attention = byOrder.get(order.id);
    if (!attention || !order.shop) return [];
    // A request could have closed between the queue read and projection.
    if (!attention.length && order.shop.cancelRequestedAt == null) return [];
    return [{ ...order, shop: { ...order.shop, attention } }];
  });
}
