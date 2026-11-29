import type { User } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[] }) => Promise<unknown>) => unknown;
type Deps = {
  need: (user: User, role: 'customer') => void;
  fail: (status: number, message: string) => never;
  uuid: RegExp;
  one: (sql: string, ...params: [number, string, number, string]) => Promise<Row | undefined>;
};

/** Read both outcomes in one snapshot, giving a committed order precedence. */
export function readBookingReceipt(one: Deps['one'], userId: number, requestId: string) {
  return one(`SELECT order_id, payload_hash, NULL AS rejection, 0 AS receipt_order FROM order_commands WHERE user_id = ? AND request_id = ?
    UNION ALL SELECT NULL, payload_hash, error, 1 FROM order_command_rejections WHERE user_id = ? AND request_id = ?
    ORDER BY receipt_order LIMIT 1`, userId, requestId, userId, requestId);
}

/** Exact, account-owned receipts recover lost replies without matching mutable order details. */
export function registerBookingReceiptRoutes(route: Register, deps: Deps) {
  route('GET', '/api/orders/commands/([^/]+)', async ({ user, params }) => {
    deps.need(user, 'customer');
    if (!deps.uuid.test(params[0])) deps.fail(400, 'invalid_request_id');
    const receipt = await readBookingReceipt(deps.one, user.id, params[0]);
    if (receipt?.order_id != null) return { orderId: Number(receipt.order_id) };
    return { orderId: null, ...(receipt && { rejection: receipt.rejection }) };
  });
}
