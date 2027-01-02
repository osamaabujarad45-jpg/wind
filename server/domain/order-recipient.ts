import { isOpen, suggestedNextAction, type Order, type User } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

// Shiply-pattern sender parcel tools (SPEC-rea-competitor-analysis.md): after booking, the sender
// can fix the recipient name/phone while the parcel travels, and can ask for the parcel back once
// it is picked up. Money, route and custody flow are untouched; support still decides on held
// parcels (SPEC-delivery-exceptions.md). Additive module: the frozen installed-route inventory
// in docs/implementation/contracts/endpoints.json stays unchanged.
type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>) => unknown;

export const DELIVERY_ATTEMPT_LIMIT = 3;
const isShippingService = (service: string) => service === 'parcel' || service === 'freight';

export type OrderRecipientDeps = {
  serializeResend: (work: () => Promise<Order>) => Promise<Order>;
  deliveryPolicy: (id: number) => Promise<{ attempt: number; allowed: boolean; since: number }>;
  fail: (status: number, message: string) => never;
  text: (value: unknown, max: number, required?: boolean) => string;
  normalizePhone: (value: string) => string | null;
  wakeOrderLive: (orderId: number) => void;
  getOrder: (id: number, viewer: User) => Promise<Order>;
  run: (sql: string, ...args: any[]) => Promise<{ changes: number | bigint }>;
};

export function registerOrderRecipientRoutes(route: Register, deps: OrderRecipientDeps): void {
  route('POST', '/api/orders/:id/recipient', async ({ user, params, body }) => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || !isShippingService(order.service) || !isOpen(order) || order.status === 'returning') deps.fail(409, 'cannot_edit_recipient');
    if (body.recipientName === undefined && body.recipientPhone === undefined) deps.fail(400, 'invalid_input');
    const recipientPhone = body.recipientPhone === undefined ? order.recipientPhone ?? null
      : body.recipientPhone === '' || body.recipientPhone == null ? null
      : deps.normalizePhone(String(body.recipientPhone)) ?? deps.fail(400, 'invalid_phone');
    const recipientName = !recipientPhone ? '' : body.recipientName === undefined ? order.recipientName ?? '' : deps.text(body.recipientName ?? '', 60, false);
    const now = Date.now();
    if (!(await deps.run('UPDATE orders SET recipient_name = ?, recipient_phone = ?, updated_at = ? WHERE id = ? AND service IN (?, ?) AND status NOT IN (?, ?, ?, ?)',
      recipientName, recipientPhone, now, order.id, 'parcel', 'freight', 'completed', 'cancelled', 'returned', 'returning')).changes) deps.fail(409, 'cannot_edit_recipient');
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  });

  route('POST', '/api/orders/:id/return-request', async ({ user, params }) => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || !isShippingService(order.service)) deps.fail(409, 'cannot_request_return');
    if (order.returnRequestedAt && isOpen(order)) return order; // A lost response may replay only while the parcel is open.
    if (!['at_pickup', 'in_transit', 'on_hold'].includes(order.status)) deps.fail(409, 'cannot_request_return');
    const now = Date.now();
    if (!(await deps.run('UPDATE orders SET return_requested_at = ?, updated_at = ? WHERE id = ? AND return_requested_at IS NULL AND service IN (?, ?) AND status IN (?, ?, ?)',
      now, now, order.id, 'parcel', 'freight', 'at_pickup', 'in_transit', 'on_hold')).changes) {
      const saved = await deps.getOrder(order.id, user);
      if (!saved.returnRequestedAt || !isOpen(saved)) deps.fail(409, 'cannot_request_return');
      return saved;
    }
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  });

  // Shiply-pattern resend request: after a failed attempt the sender asks for another try.
  // Support still decides (reattempt or return under SPEC-delivery-exceptions.md); this records
  // the ask idempotently, mirroring return-request. Only reattemptable failure reasons qualify.
  route('POST', '/api/orders/:id/resend-request', async ({ user, params, body }) => deps.serializeResend(async () => {
    const order = await deps.getOrder(Number(params[0]), user);
    if (user.id !== order.customerId || !isShippingService(order.service)) deps.fail(409, 'cannot_resend');
    // Old clients send {}. Pin even their write to the hold we actually read. A lost reply
    // may be replayed in transit, but never acknowledged as an ask for a different hold.
    const observed = await deps.deliveryPolicy(order.id);
    if (body.attempt !== undefined && body.attempt !== observed.attempt) deps.fail(409, 'order_changed');
    if (!observed.allowed) deps.fail(409, 'reattempt_limit');
    if (order.resendRequestedAt && order.resendRequestedAt >= observed.since && isOpen(order)) return order;
    if (order.status !== 'on_hold' || suggestedNextAction(order.exceptionReason) !== 'reattempt' || !order.resendHold) deps.fail(409, 'cannot_resend');
    if (order.resendHold.attempt !== observed.attempt) deps.fail(409, 'order_changed');
    const now = Math.max(Date.now(), observed.since);
    // In older data a resolved ask may still be stamped. Replace it only when it predates
    // this failed delivery. Both engines guard the ordinal and limit again at the mutation.
    if (!(await deps.run(`UPDATE orders SET resend_requested_at = ?, updated_at = ?
      WHERE id = ? AND service IN (?, ?) AND status = ? AND exception_reason = ?
        AND EXISTS (SELECT COUNT(*) FROM security_events
          WHERE order_id = orders.id AND action = 'DELIVERY_EXCEPTION'
          HAVING COUNT(*) = ? AND COUNT(*) < ?
            AND (orders.resend_requested_at IS NULL OR orders.resend_requested_at < MAX(created_at)))`,
      now, now, order.id, 'parcel', 'freight', 'on_hold', order.exceptionReason, observed.attempt, DELIVERY_ATTEMPT_LIMIT)).changes) {
      const saved = await deps.getOrder(order.id, user);
      const latest = await deps.deliveryPolicy(order.id);
      if (latest.attempt !== observed.attempt) deps.fail(409, 'order_changed');
      if (!latest.allowed) deps.fail(409, 'reattempt_limit');
      if (!saved.resendRequestedAt || saved.resendRequestedAt < latest.since || !isOpen(saved)) deps.fail(409, 'cannot_resend');
      return saved;
    }
    deps.wakeOrderLive(order.id);
    return deps.getOrder(order.id, user);
  }));
}
