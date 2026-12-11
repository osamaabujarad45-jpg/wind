import { exceptionNextAction, exceptionReasons, finishedStatuses, type Order, type User } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

// Shiply-pattern sender parcel tools (SPEC-rea-competitor-analysis.md): after booking, the sender
// can fix the recipient name/phone while the parcel travels, and can ask for the parcel back once
// it is picked up. Money, route and custody flow are untouched; support still decides on held
// parcels (SPEC-delivery-exceptions.md). Additive module: the frozen installed-route inventory
// in docs/implementation/contracts/endpoints.json stays unchanged.
type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>) => unknown;

export type OrderRecipientDeps = {
  fail: (status: number, message: string) => never;
  text: (value: unknown, max: number, required?: boolean) => string;
  normalizePhone: (value: string) => string | null;
  wakeOrderLive: (orderId: number) => void;
  getOrder: (id: number, viewer: User) => Promise<Order>;
  run: (sql: string, ...args: any[]) => Promise<{ changes: number | bigint }>;
};

// One closed set everywhere (pre-check, SQL guard and the screen gate): finished, cancelled and
// returning parcels keep their recipient.
const recipientClosed: string[] = [...finishedStatuses, 'cancelled', 'returning'];

export function registerOrderRecipientRoutes(route: Register, deps: OrderRecipientDeps): void {
  route('POST', '/api/orders/:id/recipient', async ({ user, params, body }) => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || order.service !== 'parcel' || recipientClosed.includes(order.status)) deps.fail(409, 'cannot_edit_recipient');
    if (body.recipientName === undefined && body.recipientPhone === undefined) deps.fail(400, 'invalid_input');
    const recipientPhone = body.recipientPhone === undefined ? order.recipientPhone ?? null
      : body.recipientPhone === '' || body.recipientPhone == null ? null
      : deps.normalizePhone(String(body.recipientPhone)) ?? deps.fail(400, 'invalid_phone');
    const recipientName = !recipientPhone ? '' : body.recipientName === undefined ? order.recipientName ?? '' : deps.text(body.recipientName ?? '', 60, false);
    const now = Date.now();
    if (!(await deps.run('UPDATE orders SET recipient_name = ?, recipient_phone = ?, updated_at = ? WHERE id = ? AND service = ? AND status NOT IN (?, ?, ?, ?)',
      recipientName, recipientPhone, now, order.id, 'parcel', 'completed', 'cancelled', 'returned', 'returning')).changes) deps.fail(409, 'cannot_edit_recipient');
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  });

  route('POST', '/api/orders/:id/return-request', async ({ user, params }) => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || order.service !== 'parcel') deps.fail(409, 'cannot_request_return');
    if (order.returnRequestedAt && !finishedStatuses.includes(order.status)) return order; // a resend after a lost reply replays the recorded ask until the order finishes
    if (!['at_pickup', 'in_transit', 'on_hold'].includes(order.status)) deps.fail(409, 'cannot_request_return');
    const now = Date.now();
    if (!(await deps.run('UPDATE orders SET return_requested_at = ?, updated_at = ? WHERE id = ? AND return_requested_at IS NULL AND service = ? AND status IN (?, ?, ?)',
      now, now, order.id, 'parcel', 'at_pickup', 'in_transit', 'on_hold')).changes) {
      const saved = await deps.getOrder(order.id, user);
      if (!saved.returnRequestedAt || finishedStatuses.includes(saved.status)) deps.fail(409, 'cannot_request_return');
      return saved;
    }
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  });

  // Shiply-pattern resend request: after a failed attempt the sender asks for another try.
  // Support still decides (reattempt or return under SPEC-delivery-exceptions.md); this records
  // the ask idempotently, mirroring return-request. Only reattemptable failure reasons qualify.
  route('POST', '/api/orders/:id/resend-request', async ({ user, params }) => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || order.service !== 'parcel') deps.fail(409, 'cannot_resend');
    if (order.resendRequestedAt && !finishedStatuses.includes(order.status)) return order; // replay
    if (order.status !== 'on_hold' || !order.exceptionReason || !(reattemptable as string[]).includes(order.exceptionReason)) deps.fail(409, 'cannot_resend');
    const now = Date.now();
    if (!(await deps.run('UPDATE orders SET resend_requested_at = ?, updated_at = ? WHERE id = ? AND resend_requested_at IS NULL AND service = ? AND status = ?',
      now, now, order.id, 'parcel', 'on_hold')).changes) {
      const saved = await deps.getOrder(order.id, user);
      if (!saved.resendRequestedAt || finishedStatuses.includes(saved.status)) deps.fail(409, 'cannot_resend');
      return saved;
    }
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  });
}

// Exception reasons support may reattempt — derived from the model map so the two never drift.
const reattemptable = exceptionReasons.filter(reason => exceptionNextAction[reason] === 'reattempt');
