import { createHash } from 'node:crypto';
import type { Row } from '../db/persistence.ts';
import { moneyDetailKey, validMoneyDetail, type RefundSettlementMethod } from '../../src/shop-money-rules.ts';
import { confirmedChannel, parseExpectedTermsVersion, payoutTermsReady, requirePayoutTermsReady } from './merchant-payout-terms.ts';
import type { ShopDeps } from './shop.ts';

type Context = Pick<ShopDeps, 'db' | 'fail'>;
type PayoutExpectation = { merchant: Row; actorId: number; merchantId: number; amount: number; reference: string };
type ReceiptKey = { targetId: number; requestId: string };
type MoneyTarget<T> = { kind: 'payout' | 'refund'; actor: { id: number; role: string }; targetId: number; body: Row; confirmSession: () => Promise<void>; ready?: () => Promise<void>; lock: () => Promise<T> };
type Transaction = <T>(work: () => Promise<T>) => Promise<T>;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Read the database clock *after* the target lock, not the start time of a
// transaction which may have waited for a different writer. GET and POST must
// use the same clock even on different API workers.
async function lockedTime(db: Context['db']) {
  const row = await db.one(db.backend === 'postgres'
    ? 'SELECT FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint AS ms'
    : "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS ms");
  const ms = Number(row?.ms);
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('invalid_database_clock');
  return ms;
}

async function checkDeadline({ db, fail }: Context, body: Row) {
  // Installed clients did not send a deadline. Their original replay rules stay intact.
  if (body.acceptUntil === undefined) return;
  if (!Number.isSafeInteger(body.acceptUntil)) fail(400, 'invalid_input');
  if (await lockedTime(db) >= body.acceptUntil) fail(409, 'command_expired');
}

// An installed server requires requestId. Never send that field with the
// guarded protocol, or an old server could accept a write after its deadline.
function guardedId(body: Row, kind: 'payout' | 'refund', fail: ShopDeps['fail']) {
  if (body.requestId !== undefined || !Number.isSafeInteger(body.acceptUntil)) fail(400, 'invalid_input');
  if (!Number.isSafeInteger(body.expectedActorId)) fail(400, 'invalid_input');
  if (kind === 'refund' && !Number.isSafeInteger(body.expectedRefundAgorot)) fail(400, 'invalid_input');
  return body.moneyRequestId;
}

// Settlement-aware refunds use refundRequestId so pre-#07 servers (which accept
// moneyRequestId and ignore settlementMethod) reject them with 400 before writing.
function refundGuardedId(body: Row, fail: ShopDeps['fail']) {
  if (body.moneyRequestId !== undefined || body.requestId !== undefined) fail(400, 'invalid_input');
  if (!Number.isSafeInteger(body.acceptUntil) || !Number.isSafeInteger(body.expectedActorId)) fail(400, 'invalid_input');
  if (!Number.isSafeInteger(body.expectedRefundAgorot)) fail(400, 'invalid_input');
  return body.refundRequestId;
}

function moneyIdFromBody(body: Row, kind: 'payout' | 'refund', fail: ShopDeps['fail']) {
  if (body.refundRequestId !== undefined) {
    if (kind !== 'refund') fail(400, 'invalid_input');
    return refundGuardedId(body, fail);
  }
  return body.moneyRequestId === undefined ? body.requestId : guardedId(body, kind, fail);
}

// Both callers hold the target lock (merchant for payouts, order for refunds).
// Request IDs are normalized to lowercase so case variants share one ledger identity.
export function shopMoneyId(body: Row, actorId: number, kind: 'payout' | 'refund', fail: ShopDeps['fail']): string {
  if (body.expectedActorId !== undefined && body.expectedActorId !== actorId) fail(403, 'forbidden');
  const id = moneyIdFromBody(body, kind, fail);
  if (typeof id !== 'string' || !uuidPattern.test(id)) {
    fail(400, kind === 'payout' ? 'invalid_request_id' : 'invalid_input');
  }
  return id.toLowerCase();
}

function assertReceiptKey(key: ReceiptKey, error: string, fail: ShopDeps['fail']) {
  if (!Number.isSafeInteger(key.targetId) || key.targetId <= 0) fail(400, error);
  if (!uuidPattern.test(key.requestId)) fail(400, error);
}

// On SQLite the additive column exists from startup; on PostgreSQL migration 78 adds it.
export async function refundSettlementReady(db: Context['db']): Promise<boolean> {
  if (db.backend !== 'postgres') return true;
  return db.memo('refundSettlementReady', async () => !!(await db.one('SELECT version FROM schema_migrations WHERE version = 78')));
}

export async function requireRefundSettlementReady({ db, fail }: Context) {
  if (!await refundSettlementReady(db)) fail(503, 'service_unavailable');
}

// An installed client can automatically retry a lost response. These decisions
// depend on mutable state, so the next attempt must see the original refusal.
const durableRefusals = new Set(['insufficient_balance', 'terms_missing', 'terms_stale', 'payout_under_minimum', 'not_due', 'fault_required', 'shop_state', 'order_changed',
  'refund_already_recorded', 'payout_already_recorded', 'settlement_method_unavailable']);

function terminalRefusal(error: unknown): error is Error {
  return error instanceof Error && 'status' in error && error.status === 409 && durableRefusals.has(error.message);
}

function intentHash({ amountAgorot, reference, reason, expectedRefundAgorot, additionalRefund, expectedTermsVersion, settlementMethod }: Row) {
  const fields = [amountAgorot, reference, reason, expectedRefundAgorot, additionalRefund];
  // Preserve hashes of installed commands that predate versioned payout terms or refund settlement choices.
  if (expectedTermsVersion !== undefined) fields.push(expectedTermsVersion);
  if (settlementMethod !== undefined) fields.push(settlementMethod);
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

const hasGuardedId = (body: Row) => body.moneyRequestId !== undefined || body.refundRequestId !== undefined;

function legacyAdminCommand({ actor, targetId, body }: MoneyTarget<unknown>) {
  if (actor.role !== 'admin' || hasGuardedId(body)) return false;
  if (!Number.isSafeInteger(targetId) || targetId <= 0) return false;
  return typeof body.requestId === 'string' && uuidPattern.test(body.requestId);
}

function forbidden(error: unknown) {
  if (!(error instanceof Error) || error.message !== 'forbidden') return false;
  return 'status' in error && error.status === 403;
}

// An installed admin client can retry after losing a 403. Keep the denial
// under the staff lock even if finance duty is granted before the retry.
async function retainDenial({ db }: Context, { actor, kind, targetId, body }: MoneyTarget<unknown>) {
  const id = body.requestId.toLowerCase();
  const ref = kind === 'payout' ? payoutRef(id) : `shop-refund-${refundKey(targetId, id)}`;
  // Never replace an earlier success or a business refusal with a later 403.
  await db.run(`INSERT INTO shop_money_refusals (actor_id, kind, target_id, request_id, payload_hash, error, created_at)
    SELECT ?, ?, ?, ?, ?, 'forbidden', ? WHERE NOT EXISTS
      (SELECT 1 FROM shop_ledger WHERE kind = ? AND LOWER(business_ref) = ?)
    ON CONFLICT DO NOTHING`, actor.id, kind, targetId, id, intentHash(body), Date.now(), kind, ref);
}

async function lockForDecision<T>(target: MoneyTarget<T>): Promise<{ locked: T } | { error: 'forbidden' }> {
  try { return { locked: await target.lock() }; }
  catch (error) {
    if (target.actor.role !== 'admin' || !forbidden(error)) throw error;
    return { error: 'forbidden' };
  }
}

async function applyOrRefuse(db: Context['db'], key: (string | number)[], hash: string, apply: () => Promise<unknown>) {
  try {
    return { value: await db.savepoint(apply) };
  } catch (error) {
    if (!terminalRefusal(error)) throw error;
    await db.run(`INSERT INTO shop_money_refusals (actor_id, kind, target_id, request_id, payload_hash, error, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, ...key, hash, error.message, Date.now());
    return { error: error.message };
  }
}

/** Hold authority and the target lock outside the savepoint. Roll back business
 * effects, persist a refusal and only then let the HTTP layer report it. */
export async function moneyDecision<T>(ctx: Context, transaction: Transaction, target: MoneyTarget<T>,
  apply: (locked: T) => Promise<unknown>) {
  const { actor: { id: actorId }, kind, targetId, body } = target;
  const outcome = await transaction(async () => {
    const attempt = await lockForDecision(target);
    // Logout may have committed while we waited. Pin the original session
    // through the decision, including a replay of an existing receipt or denial.
    await target.confirmSession();
    // Gate schema readiness before retainDenial, saved-refusal lookup, or pre-migration replay.
    if (target.ready) await target.ready();
    if ('error' in attempt) {
      if (legacyAdminCommand(target)) await retainDenial(ctx, target);
      return attempt;
    }
    const key = [actorId, kind, targetId, shopMoneyId(body, actorId, kind, ctx.fail)];
    const hash = intentHash(body);
    const saved = await ctx.db.one(`SELECT error, payload_hash FROM shop_money_refusals
      WHERE actor_id = ? AND kind = ? AND target_id = ? AND request_id = ?`, ...key);
    if (saved) return { error: saved.payload_hash === hash ? String(saved.error) : 'idempotency_conflict' };
    return applyOrRefuse(ctx.db, key, hash, () => apply(attempt.locked));
  });
  if (outcome.error !== undefined) return ctx.fail(outcome.error === 'forbidden' ? 403 : 409, outcome.error);
  return outcome.value;
}

function payoutRef(requestId: string) {
  return `shop-payout-${requestId.toLowerCase()}`;
}

function refundKey(orderId: number, requestId: string) {
  return `${orderId}-${requestId.toLowerCase()}`;
}

export async function readShopMoneyReceipt({ db, fail }: Context, key: ReceiptKey, kind: 'payout' | 'refund') {
  assertReceiptKey(key, kind === 'payout' ? 'invalid_request_id' : 'invalid_input', fail);
  const checkedAt = await lockedTime(db);
  const entry = kind === 'payout' ? await payoutEntry(db, key) : await refundEntry(db, key);
  const refundAgorot = kind === 'refund' && entry ? await refundTotal(db, key.targetId) : undefined;
  return { ...key, kind, checkedAt, entry, refundAgorot };
}

async function refundTotal(db: Context['db'], orderId: number) {
  const total = await db.one("SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE order_id = ? AND kind = 'refund'", orderId);
  return -Number(total!.n);
}

async function payoutEntry(db: Context['db'], key: ReceiptKey) {
  const channel = await payoutTermsReady(db) ? 'payout_channel' : 'NULL AS payout_channel';
  const done = await db.one(`SELECT merchant_id AS target, actor_id, amount_agorot, ${channel}, reference AS detail FROM shop_ledger WHERE kind = 'payout' AND LOWER(business_ref) = ? AND merchant_id = ?`,
    payoutRef(key.requestId), key.targetId);
  const base = receiptEntry(done);
  return base ? { ...base, payoutChannel: done!.payout_channel ?? null, reference: base.detail } : null;
}

async function refundEntry(db: Context['db'], key: ReceiptKey) {
  const method = await refundSettlementReady(db) ? 'settlement_method' : 'NULL AS settlement_method';
  const done = await db.one(`SELECT order_id AS target, actor_id, amount_agorot, ${method}, note AS detail FROM shop_ledger WHERE kind = 'refund' AND business_ref = ? AND order_id = ?`,
    `shop-refund-${refundKey(key.targetId, key.requestId)}`, key.targetId);
  const base = receiptEntry(done);
  return base ? { ...base, settlementMethod: done!.settlement_method ?? null } : null;
}

function receiptEntry(done: Row | undefined) {
  if (!done) return null;
  return { targetId: Number(done.target), actorId: Number(done.actor_id), amountAgorot: -Number(done.amount_agorot), detail: String(done.detail ?? '') };
}

function samePayoutReplay(fail: ShopDeps['fail'], done: Row, expected: PayoutExpectation) {
  if (Number(done.actor_id) !== expected.actorId || Number(done.merchant_id) !== expected.merchantId) fail(409, 'idempotency_conflict');
  if (-Number(done.amount_agorot) !== expected.amount || moneyDetailKey(String(done.reference ?? '')) !== moneyDetailKey(expected.reference)) fail(409, 'idempotency_conflict');
}

async function checkPayoutReference({ db, fail }: Context, { merchantId, reference, amount }: PayoutExpectation) {
  const key = moneyDetailKey(reference);
  const rows = await db.all(`SELECT amount_agorot, reference FROM shop_ledger
    WHERE book = 'merchant' AND merchant_id = ? AND kind = 'payout' AND reference IS NOT NULL`, merchantId);
  const matches = rows.filter(row => moneyDetailKey(String(row.reference)) === key);
  if (matches.some(row => -Number(row.amount_agorot) === amount)) fail(409, 'payout_already_recorded');
  if (matches.length) fail(409, 'idempotency_conflict');
}

// Old servers replay by the exact requestId they received. Preserve it on
// legacy writes. The folded unique index protects simultaneous case variants
// even if the two requests lock different merchants.
export async function recordPayout(ctx: Context, body: Row, payout: PayoutExpectation, payable: () => Promise<number>) {
  const { db, fail } = ctx;
  const { actorId, merchantId, amount, reference } = payout;
  const ref = payoutRef(shopMoneyId(body, actorId, 'payout', fail));
  const done = await db.one("SELECT * FROM shop_ledger WHERE kind = 'payout' AND LOWER(business_ref) = ?", ref);
  if (done) {
    samePayoutReplay(fail, done, payout);
    return false;
  }
  await requirePayoutTermsReady(ctx);
  await checkDeadline(ctx, body);
  if (!validMoneyDetail(reference, 'payout')) fail(400, 'invalid_input');
  const expectedTermsVersion = parseExpectedTermsVersion(body.expectedTermsVersion, fail);
  await checkPayoutReference(ctx, payout);
  const payableAgorot = await payable();
  const now = await lockedTime(db);
  const channel = await confirmedChannel(ctx, { merchant: payout.merchant, amountAgorot: amount,
    expectedTermsVersion, payableAgorot, now });
  const inserted = await db.run(`INSERT INTO shop_ledger
    (book, merchant_id, kind, amount_agorot, note, reference, payout_channel, actor_id, business_ref, created_at)
    VALUES ('merchant', ?, 'payout', ?, 'Payout', ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    merchantId, -amount, reference, channel, actorId, body.requestId === undefined ? ref : `shop-payout-${body.requestId}`, now);
  if (!inserted.changes) fail(409, 'idempotency_conflict');
  return true;
}

type Refund = { orderId: number; actorId: number; amount: number; reason: string; settlementMethod: RefundSettlementMethod };

function sameRefundMethod(persisted: unknown, requested: RefundSettlementMethod, unspecifiedLegacy: boolean) {
  if (persisted == null) return unspecifiedLegacy && requested === 'cash';
  return persisted === requested;
}

function assertRefundReadyToPost(fail: ShopDeps['fail'], refund: Refund) {
  if (refund.amount < 1 || !validMoneyDetail(refund.reason, 'refund')) fail(400, 'invalid_input');
  if (refund.settlementMethod === 'account_credit') fail(409, 'settlement_method_unavailable');
}

function isLegacyRefund(body: Row) {
  return body.refundRequestId === undefined && body.settlementMethod === undefined;
}

async function refundReplay({ db, fail }: Context, key: string, refund: Refund, unspecifiedLegacy: boolean) {
  const { actorId, amount, reason, settlementMethod } = refund;
  const prior = await db.one('SELECT actor_id, amount_agorot, note, settlement_method FROM shop_ledger WHERE business_ref = ?', `shop-refund-${key}`);
  if (!prior) return false;
  if (Number(prior.actor_id) !== actorId) fail(409, 'idempotency_conflict');
  if (-Number(prior.amount_agorot) !== amount || prior.note !== reason) fail(409, 'idempotency_conflict');
  if (!sameRefundMethod(prior.settlement_method, settlementMethod, unspecifiedLegacy)) fail(409, 'idempotency_conflict');
  return true;
}

// Equal partial refunds can be intentional. A matching entry with a different ID
// needs explicit confirmation against the same running total, for all callers.
export async function checkNewRefund({ db, fail }: Context, body: Row, { orderId, amount, reason }: Refund, refunded: number) {
  // Installed clients send only the intent and its ID. They can still send
  // distinct partials, but cannot authorize a repeat without a fresh total.
  const legacy = ['expectedActorId', 'expectedRefundAgorot', 'additionalRefund', 'acceptUntil'].every(field => body[field] === undefined);
  if (!legacy && body.expectedRefundAgorot !== refunded) fail(409, 'order_changed');
  if (!refunded || body.additionalRefund === true) return;
  const prior = await db.all(`SELECT note FROM shop_ledger
    WHERE order_id = ? AND kind = 'refund' AND amount_agorot = ?`, orderId, -amount);
  if (prior.some(row => moneyDetailKey(row.note) === moneyDetailKey(reason))) fail(409, 'refund_already_recorded');
}

/** Replay must precede the running-total guard, even after subsequent refunds. */
export async function prepareRefund(ctx: Context, body: Row, refund: Refund) {
  const key = refundKey(refund.orderId, shopMoneyId(body, refund.actorId, 'refund', ctx.fail));
  if (await refundReplay(ctx, key, refund, isLegacyRefund(body))) return null;
  await checkDeadline(ctx, body);
  assertRefundReadyToPost(ctx.fail, refund);
  const refunded = await refundTotal(ctx.db, refund.orderId);
  return { key, refunded };
}
