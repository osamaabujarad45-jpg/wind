import { createHash } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { SESSION_DAY_MS, SESSION_DAYS, SESSION_IDLE_DAYS } from './session-policy.ts';
import { priorityIdentity } from './priority.ts';
import { lockStaffRow, needStaff, staffActor } from './ops.ts';
type Failure = Error & { status: number };
export const isShopRefund = (path: string) => /^\/api\/admin\/orders\/\d+\/shop\/refund$/.test(path);
type Policy = { requirePermanentDriverApproval?: boolean; sessionHash?: string; lockRefundOrder?: (id: number) => Promise<Row> };

async function commandOrder(db: Persistence, policy: Policy, path: string, id: number) {
  if (isShopRefund(path)) return policy.lockRefundOrder?.(id);
  return db.one('SELECT * FROM orders WHERE id=? FOR UPDATE', id);
}

/** The duty each staff command asks for, as in its handler: a saved reply is read back only by someone who still holds it. */
const staffDuties: [RegExp, ...string[]][] = [
  [/^\/api\/admin\/cash\/(?:adjustment|remittance|\d+\/(?:resolve|reverse))$/, 'finance'],
  [/^\/api\/admin\/orders\/\d+\/shop\/(?:refund|unsellable)$/, 'finance'],
  // Resolve: only reattempt and return travel as durable commands (the custody confirmations are refused below).
  [/^\/api\/admin\/orders\/\d+\/(?:shop\/cancel|resolve)$/, 'support', 'dispatcher'],
  [/^\/api\/orders\/\d+\/(?:cancel|scope\/resolve)$/, 'support', 'dispatcher'],
  [/^\/api\/orders\/\d+\/cod\/(?:remit|resolve)$/, 'finance'],
  [/^\/api\/admin\/orders\/\d+\/(?:proof-reset|boarding-reset|arrival\/override|shop\/(?:fault|reset-pickup))$/, 'support'],
  [/^\/api\/admin\/orders\/\d+\/assign$/, 'dispatcher'],
];
const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export async function versionedCommand(db: Persistence, user: { id: number } | null, body: Row, path: string, method: string,
  invoke: () => unknown, fail: (status: number, message: string) => never, isFailure: (error: unknown) => boolean, authorizeOrder: (id: number, allowLapsed?: boolean) => Promise<unknown>,
  policy: Policy = {}) {
  if (body.commandId === undefined) return await invoke();
  if (db.backend !== 'postgres') fail(409, 'durable_protocol_unavailable');
  if (!user) fail(401, 'unauthorized');
  if (typeof body.commandId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.commandId)) fail(400, 'invalid_command_id');
  if (!/^\/api\/(orders(?:\/|$)|jobs\/|admin\/orders\/|admin\/cash(?:\/|$)|driver\/cash(?:\/|$))/.test(path)) fail(400, 'unsupported_command');
  // Ride lifecycle steps replay on their own state (arrival, no-show event, one-shot grace) and take strict bodies with no
  // envelope fields: refuse the envelope before anything is stored rather than record an invalid_input (review 19 Nov).
  if (/^\/api\/orders\/\d+\/(?:arrive|ride\/no-show|ride\/grace-extension)$/.test(path)) fail(400, 'unsupported_command');
  // Staff-duty decisions replay on their own record under the current duty check, never from a saved receipt (Sol R3-M2).
  if (/^\/api\/admin\/orders\/\d+\/(?:block-review|pickup-pay-review|office|shop\/lines\/\d+\/remove)$/.test(path)) fail(400, 'unsupported_command');
  const { commandId, clientRecordedAt: _recorded, payload: nested, ...fields } = body;
  if (nested !== undefined && (!nested || typeof nested !== 'object' || Array.isArray(nested))) fail(400, 'invalid_input');
  const input = nested === undefined ? fields : { ...nested, ...fields };
  if (Object.hasOwn(input, '__proto__')) fail(400, 'invalid_input');
  if ((path === '/api/admin/cash/adjustment' && (input.source === 'payout' || input.intent === 'payout')) ||
    (/^\/api\/admin\/(?:orders\/\d+\/resolve|eligibility\/orders\/\d+\/recovery)$/.test(path)
      && ['confirm_return', 'confirm_office_return', 'confirm_sender_return', 'support_takeover'].includes(input.action))
    || (/^\/api\/admin\/orders\/\d+\/shop\/cancel$/.test(path) && input.action === 'cancel_handover_exception'))
    fail(400, 'unsupported_command');
  const hash = createHash('sha256').update(JSON.stringify(canonical({ path, method, input: priorityIdentity(input) }))).digest('hex');
  await db.one('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', `${user.id}:${commandId}`);
  const saved = await db.one('SELECT * FROM command_results WHERE actor_id=? AND command_id=?', user.id, commandId);
  if (saved) {
    // Idempotency preserves a completed decision, never a revoked permission to its private result.
    // Read after the advisory-lock wait so a role change during that wait is observed too.
    const actor = await db.one('SELECT role,status,approved_at FROM users WHERE id=?',user.id) ?? fail(401,'unauthorized');
    // A customer cancels their own order without a staff duty.
    const duty = actor.role !== 'admin' && path.endsWith('/cancel') ? undefined : staffDuties.find(([pattern]) => pattern.test(path));
    const staff = duty && await staffActor(db, { id: user.id, role: actor.role, status: actor.status }, true);
    // Check the session after both the advisory wait and any staff row wait.
    const now = Date.now();
    if (policy.sessionHash && !await db.one(`SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND created_at>? AND COALESCE(last_seen_at,created_at)>?${staff ? ' FOR KEY SHARE' : ''}`,
      policy.sessionHash, user.id, now - SESSION_DAYS * SESSION_DAY_MS, now - SESSION_IDLE_DAYS * SESSION_DAY_MS)) fail(401,'unauthorized');
    const driverAction = /^\/api\/jobs\//.test(path) || /^\/api\/orders\/\d+\/(?:advance|release|exception)$/.test(path);
    const customerAction = path === '/api/orders' || /^\/api\/orders\/\d+\/offers\/\d+\/accept$/.test(path);
    if ((path.startsWith('/api/admin/') && (actor.role !== 'admin' || actor.status === 'blocked'))
      || ((driverAction || path.startsWith('/api/driver/cash')) && actor.role !== 'driver')
      || (customerAction && actor.role !== 'customer')) fail(403,'forbidden');
    if ((driverAction || customerAction) && actor.status !== 'active')
      fail(403,actor.status === 'pending' ? 'pending_approval' : 'blocked');
    if (driverAction && policy.requirePermanentDriverApproval && !actor.approved_at) fail(403,'pending_approval');
    if (staff) needStaff(staff, fail, ...duty.slice(1) as string[]);
    if (saved.payload_hash !== hash) fail(409, 'idempotency_conflict');
    const response = JSON.parse(saved.response);
    const target = /^\/api\/(?:orders|jobs|admin\/orders)\/(\d+)(?:\/|$)/.exec(path);
    if (saved.http_status !== 200) {
      if (target) await authorizeOrder(Number(target[1]), true);
      fail(saved.http_status, response.error);
    }
    if (target) {
      const order = await db.one('SELECT customer_id,driver_id FROM orders WHERE id=?',Number(target[1])) ?? fail(404,'not_found');
      const releasedReceipt = /^\/api\/orders\/\d+\/release$/.test(path) && response?.ok === true
        && await db.one('SELECT 1 FROM order_releases WHERE order_id=? AND driver_id=?',Number(target[1]),user.id);
      if (!releasedReceipt && actor.role !== 'admin' && order.customer_id !== user.id && order.driver_id !== user.id) {
        // A negotiated offer contains only the actor's own price; its marketplace access still applies (strict: lapsed papers cannot replay-read open orders).
        if (/^\/api\/jobs\/\d+\/offer$/.test(path)) await authorizeOrder(Number(target[1]), false);
        else fail(404,'not_found');
      }
    }
    if (Number.isSafeInteger(response?.redactedOrderId)) return authorizeOrder(response.redactedOrderId, false);
    // A reply scrubbed by the 18 Nov release kept only {id, status} of the deleted customer's order: re-read it the same way.
    if (target && response && Object.keys(response).length === 2 && response.id === Number(target[1]) && typeof response.status === 'string')
      return authorizeOrder(response.id, false);
    return response;
  }
  let response: unknown, error: Failure | undefined;
  try {
    const target = /^\/api\/(?:orders|jobs|admin\/orders)\/(\d+)(?:\/|$)/.exec(path);
    if (target) {
      await lockStaffRow(db, user.id); // before the order; only an administrator's row matches
      await authorizeOrder(Number(target[1]), true);
      const row = await commandOrder(db, policy, path, Number(target[1])) ?? fail(404, 'not_found');
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) fail(400, 'invalid_version');
      if (row.version !== input.expectedVersion) fail(409, 'VERSION_CONFLICT');
      if (input.expectedStatus === undefined) input.expectedStatus = row.status;
    }
    const cashDecision = /^\/api\/driver\/cash\/(\d+)\/confirm$/.exec(path);
    if (/^\/api\/(?:admin|driver)\/cash/.test(path) && input.currency !== 'ILS') fail(400, 'invalid_currency');
    if (cashDecision) {
      // Captain row first, then the handover: the office resolution and the confirm handler take them in that order, and
      // the opposite order here deadlocked against a cashier deciding the same handover (Sol R25-M3).
      await db.one('SELECT id FROM users WHERE id=? FOR UPDATE', user.id);
      const entry = await db.one('SELECT * FROM cash_entries WHERE id=? AND driver_id=? FOR UPDATE', Number(cashDecision[1]), user.id) ?? fail(404, 'not_found');
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) fail(400, 'invalid_version');
      if (input.expectedVersion !== entry.version) fail(409, 'VERSION_CONFLICT');
      if (input.amountCents !== entry.amount_cents) fail(409, 'cash_amount_changed');
    }
    if (input.currency !== undefined && input.currency !== 'ILS') fail(400, 'invalid_currency');
    Object.keys(body).forEach(key => delete body[key]);
    // Define the normalized request fields directly so copying them cannot invoke an inherited setter.
    Object.defineProperties(body, Object.getOwnPropertyDescriptors(input));
    // Shared installed handlers retain every custody, price and proof rule.
    if (body.requestId === undefined) body.requestId = commandId;
    response = await invoke();
  } catch (failure) {
    if (!isFailure(failure)) throw failure;
    error = failure as Failure; response = { error: error.message };
  }
  await db.run('INSERT INTO command_results(actor_id,command_id,payload_hash,http_status,response,created_at) VALUES(?,?,?,?,?,?)',
    user.id, commandId, hash, error?.status ?? 200, JSON.stringify(response), Date.now());
  if (error) throw error;
  return response;
}
