import { revokeReferralReward } from './referral-rewards.ts';
import { needStaff, staffActor } from './ops.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Persistence, Row } from '../db/persistence.ts';
import { activeMarket } from '../../src/market-pack.ts';
import { canSettleWithRail, validatePaymentAmountMinor } from '../../src/payment-rails.ts';
import { cashCeilingMinor, defaultSettings, paymentSettlementStates, type OrderPaymentSettlement, type PaymentSettlementState } from '../../src/model.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; body: Row; params: string[]; req: IncomingMessage };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>, isPublic?: boolean) => unknown;
type Outcome = 'pending' | 'captured' | 'failed' | 'voided' | 'timeout';
type Result = { outcome: Outcome; providerRef: string };
export interface PaymentsProvider {
  create(id: string, amountMinor: number): Promise<Result>;
  query(id: string): Promise<Result>;
  capture(id: string): Promise<Result>;
  void(id: string): Promise<Result>;
  refund(id: string, amountMinor: number, idempotencyKey: string): Promise<Result>;
}
export class FakePaymentsProvider implements PaymentsProvider {
  outcome: Outcome; queryOutcome: Outcome; calls = 0;
  constructor(outcome: Outcome = 'pending', queryOutcome: Outcome = 'captured') { this.outcome = outcome; this.queryOutcome = queryOutcome; }
  async create(id: string, _amountMinor: number) { this.calls++; return { outcome: this.outcome, providerRef: `fake:${id}` }; }
  async query(id: string) { return { outcome: this.queryOutcome, providerRef: `fake:${id}` }; }
  async capture(id: string) { return { outcome: this.outcome, providerRef: `fake:${id}` }; }
  async void(id: string) { return { outcome: 'voided' as const, providerRef: `fake:${id}` }; }
  async refund(id: string, _amountMinor: number, _idempotencyKey: string) { return { outcome: this.outcome, providerRef: `fake:${id}` }; }
}
export const COD_LIMIT_MINOR = 1000000;
// No payment provider is wired yet. The BoP slice adds its config together with the real
// provider class, so a stray WIND_BOP_* env var can never look like a live enable switch;
// only the test fake can turn payments on, and every other case reaches the 409 gate.
export function paymentsConfig(env: NodeJS.ProcessEnv = process.env) {
  return { testFake: env.NODE_ENV === 'test' && env.WIND_PAYMENTS_TEST_ONLY === '1' };
}
export async function paymentsAvailable(db: Persistence) {
  if (db.backend !== 'postgres') return false;
  const tables = await db.one("SELECT to_regclass('payment_intents') AS intents, to_regclass('schema_migrations') AS migrations");
  return !!(tables?.intents && tables.migrations && await db.one('SELECT version FROM schema_migrations WHERE version=17'));
}
/** ADM-12: goods COD the door still collects on top of the fare (agorot). Every later fare write adds it before the ceiling check. */
export async function codGoodsMinor(db: Persistence, orderId: number) {
  if (!(await paymentsAvailable(db))) return 0;
  return Number((await db.one("SELECT goods_minor FROM merchant_cod WHERE order_id=? AND status <> 'returned'", orderId))?.goods_minor ?? 0);
}
export async function codGoodsMinorBatch(db: Persistence, orderIds: number[]) {
  const out = new Map<number, number>();
  if (!orderIds.length || !(await paymentsAvailable(db))) return out;
  const rows = await db.all(
    `SELECT order_id, goods_minor FROM merchant_cod WHERE status <> 'returned' AND order_id IN (${orderIds.map(() => '?').join(',')})`,
    ...orderIds,
  );
  for (const row of rows) {
    const minor = Number(row.goods_minor ?? 0);
    if (minor > 0) out.set(Number(row.order_id), minor);
  }
  return out;
}
/** A payment_intents row as the order DTO's settlement (Horizon 2 Pillar 5); an unknown status or amount is no evidence. */
export function settlementFromIntent(row: Row | null | undefined): OrderPaymentSettlement | null {
  if (!row || !(paymentSettlementStates as readonly unknown[]).includes(row.status)) return null;
  const amountMinor = Number(row.amount_minor), updatedAt = Number(row.updated_at);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  return { state: row.status as PaymentSettlementState, amountMinor,
    currency: typeof row.currency === 'string' && row.currency ? row.currency : 'ILS', updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0 };
}
/** Read-only: the order's payment intent, only where payments exist (PostgreSQL with migration 17); otherwise null. */
export async function orderPaymentSettlement(db: Persistence, orderId: number) {
  if (!(await paymentsAvailable(db))) return null;
  return settlementFromIntent(await db.one('SELECT status, amount_minor, currency, updated_at FROM payment_intents WHERE order_id=? ORDER BY updated_at DESC LIMIT 1', orderId));
}
export async function orderPaymentSettlementBatch(db: Persistence, orderIds: number[]) {
  const out = new Map<number, OrderPaymentSettlement>();
  if (!orderIds.length || !(await paymentsAvailable(db))) return out;
  const rows = await db.all(
    `SELECT order_id, status, amount_minor, currency, updated_at FROM payment_intents WHERE order_id IN (${orderIds.map(() => '?').join(',')}) ORDER BY updated_at`,
    ...orderIds,
  );
  for (const row of rows) { const settlement = settlementFromIntent(row); if (settlement) out.set(Number(row.order_id), settlement); }
  return out;
}
/**
 * The order DTO's `paymentSettlement` field: only for the order's parties and admins, and only for a non-cash rail, so every
 * cash order's DTO stays exactly as before. No intent (or SQLite) omits the field; the client then shows the rail unconfirmed.
 */
export async function paymentSettlementField(db: Persistence, order: { id: number; payment_method?: unknown }, visible: boolean,
  batch?: Map<number, OrderPaymentSettlement>): Promise<{ paymentSettlement?: OrderPaymentSettlement }> {
  if (!visible || order.payment_method == null || order.payment_method === 'cash') return {};
  const settlement = batch ? batch.get(Number(order.id)) ?? null : await orderPaymentSettlement(db, Number(order.id));
  return settlement ? { paymentSettlement: settlement } : {};
}
type Verifier = (event: Row, signature: string | undefined) => boolean | Promise<boolean>;
export class Payments {
  private db: Persistence;
  private fail: Fail;
  private provider: PaymentsProvider | null;
  private verify: Verifier;
  private configuredMarket?: string | null;
  constructor(db: Persistence, fail: Fail, provider: PaymentsProvider | null = null, verify: Verifier = () => false, configuredMarket?: string | null) { this.db = db; this.fail = fail; this.provider = provider; this.verify = verify; this.configuredMarket = configuredMarket; }
  private async gate() { if (!(await paymentsAvailable(this.db))) this.fail(409, 'payments_unavailable'); }
  // G-COD (SRS §G): creating goods COD requires the flag. Existing COD can still be read, collected, remitted and resolved.
  private codWrites() { if (process.env.WIND_GOODS_COD !== 'on') this.fail(409, 'cod_unavailable'); }
  private async providerGate() { await this.gate(); if (!this.provider) this.fail(409, 'payments_unavailable'); return this.provider!; }
  private async tx<T>(work: () => Promise<T>): Promise<T> { return this.db.scope(async () => { if (this.db.inTransaction) return work(); await this.db.exec('BEGIN'); try { const value = await work(); await this.db.exec('COMMIT'); return value; } catch (error) { return this.db.rollbackAfterError(error); } }); }
  private async order(actor: Actor, id: number, lock = false) { const row = await this.db.one(`SELECT * FROM orders WHERE id=?${lock ? ' FOR UPDATE' : ''}`, id) ?? this.fail(404, 'not_found'); if (actor.role !== 'admin' && actor.id !== Number(row.customer_id) && actor.id !== Number(row.driver_id)) this.fail(403, 'forbidden'); return row; }
  private owner(actor: Actor, order: Row) { if (actor.role !== 'admin' && !(actor.role === 'customer' && actor.id === Number(order.customer_id))) this.fail(403, 'forbidden'); }
  private driver(actor: Actor, order: Row) { if (actor.role !== 'admin' && !(actor.role === 'driver' && actor.id === Number(order.driver_id))) this.fail(403, 'forbidden'); }
  async createIntent(actor: Actor, orderId: number, body: Row) {
    const provider = await this.providerGate();
    if (this.db.inTransaction) this.fail(409, 'payment_in_transaction');
    const id = randomUUID(), now = Date.now(), ref = `order:${orderId}:payment`;
    const prior = await this.tx(async () => {
      // Account deletion takes the user row before scrubbing orders. Acquire the intent's FK lock in that order.
      if (!await this.db.one("SELECT id FROM users WHERE id=? AND status <> 'blocked' FOR KEY SHARE", actor.id)) this.fail(401, 'unauthorized');
      const order = await this.order(actor, orderId, true);
      this.owner(actor, order);
      if (order.service === 'shop' || order.payment_method === 'cash' || ['cancelled', 'returned'].includes(order.status)) this.fail(409, 'order_not_payable');
      const market = activeMarket(this.configuredMarket);
      const amountCheck = validatePaymentAmountMinor(body.amountMinor, market);
      if (!amountCheck.ok) this.fail(400, 'invalid_amount');
      const orderCurrency = typeof order.currency === 'string' && order.currency ? order.currency : 'ILS';
      if (orderCurrency !== amountCheck.currency) this.fail(409, 'currency_mismatch');
      if (Number(order.price_minor) - Number(order.discount_minor ?? 0) !== amountCheck.amountMinor) this.fail(409, 'amount_mismatch');
      // Refuse before the provider can charge. Recheck on capture as well, after the external call.
      await this.settlementGate(orderId, 'card');
      const created = await this.db.one("INSERT INTO payment_intents(id,business_ref,order_id,quote_id,amount_minor,currency,status,provider,actor_id,created_at,updated_at) VALUES(?::uuid,?,?,?::uuid,?,?,'pending','fake',?,?,?) ON CONFLICT(business_ref) DO NOTHING RETURNING *", id, ref, orderId, order.quote_id ?? null, amountCheck.amountMinor, amountCheck.currency, actor.id, now, now);
      if (created) return null;
      const existing = (await this.db.one('SELECT * FROM payment_intents WHERE business_ref=?', ref))!;
      if (Number(existing.amount_minor) !== amountCheck.amountMinor || existing.currency !== amountCheck.currency) this.fail(409, 'idempotency_conflict');
      return existing;
    });
    if (prior) return prior;
    this.db.clearTransactionGuard(); // reserved under their authority; the provider's answer is recorded whatever happens to it
    let result: Result; try { result = await provider.create(id, body.amountMinor); } catch { result = { outcome: 'timeout', providerRef: '' }; }
    await this.db.run('INSERT INTO payment_attempts(id,intent_id,provider_ref,outcome,created_at) VALUES(?::uuid,?::uuid,?,?,?)', randomUUID(), id, result.providerRef || null, result.outcome, Date.now());
    if (result.outcome === 'captured') {
      await this.tx(async () => {
        const current = await this.db.one('SELECT status FROM payment_intents WHERE id=?::uuid FOR UPDATE', id);
        if (current?.status !== 'pending') return;
        await this.settlementGate(orderId, 'card');
        await this.db.run("UPDATE payment_intents SET provider_ref=?,status='captured',updated_at=? WHERE id=?::uuid", result.providerRef || null, Date.now(), id);
      });
    } else {
      await this.db.run("UPDATE payment_intents SET provider_ref=?,status=CASE WHEN status='pending' AND ? IN ('failed','voided') THEN ? ELSE status END,updated_at=? WHERE id=?::uuid", result.providerRef || null, result.outcome, result.outcome, Date.now(), id);
    }
    return (await this.db.one('SELECT * FROM payment_intents WHERE id=?::uuid', id))!;
  }
  /** T31: one settlement authority per order. A card capture and a cash collection exclude each other while
   * the card money stands (a full refund releases the order back to cash), and the per-order advisory lock
   * makes a concurrent capture/cash race pick exactly one winner. New intents are refused for dead orders in
   * createIntent; recording a capture the provider already made must stay open on a cancelled/returned order
   * (it is the safe, refundable direction — like the ledger's cash return), so no order-status check lives here. */
  async settlementGate(orderId: number, direction: 'card' | 'cash') {
    if (this.db.backend !== 'postgres') return;
    await this.db.run("SELECT pg_advisory_xact_lock(hashtextextended('wind_settlement:' || ?, 0))", orderId);
    if (direction === 'card') {
      const cash = await this.db.one('SELECT collected_minor FROM cash_receipts WHERE order_id=?', orderId);
      const order = await this.db.one('SELECT collected_cents FROM orders WHERE id=?', orderId);
      const cod = await this.db.one('SELECT collected_minor FROM merchant_cod WHERE order_id=?', orderId);
      const collected = Math.max(0, Number(cash?.collected_minor ?? 0), Number(order?.collected_cents ?? 0), Number(cod?.collected_minor ?? 0));
      const decision = canSettleWithRail('card', { cashCollectedMinor: collected, digitalCapturedMinor: 0, digitalRefundedMinor: 0 });
      if (!decision.allowed) this.fail(409, 'settlement_conflict');
    } else {
      // A provider may already have charged a pending intent, including after a timeout.
      const card = await this.db.one("SELECT id FROM payment_intents WHERE order_id=? AND status IN ('created','pending','captured','partially_refunded')", orderId);
      const decision = canSettleWithRail('cash', { cashCollectedMinor: 0, digitalCapturedMinor: card ? 1 : 0, digitalRefundedMinor: 0 });
      if (!decision.allowed) this.fail(409, 'settlement_conflict');
    }
  }
  private async recordQueryResult(intent: Row, result: Result) {
    const update = () => this.db.run("UPDATE payment_intents SET status=?,provider_ref=?,updated_at=? WHERE id=?::uuid AND status='pending'",
      result.outcome, result.providerRef, Date.now(), intent.id);
    if (result.outcome === 'captured') {
      await this.tx(async () => {
        // Match the webhook's lock order. A refund or webhook may have moved the row while the provider was responding.
        const current = await this.db.one('SELECT status FROM payment_intents WHERE id=?::uuid FOR UPDATE', intent.id);
        if (current?.status !== 'pending') return;
        await this.settlementGate(Number(intent.order_id), 'card');
        await update();
      });
    } else if (['failed', 'voided'].includes(result.outcome)) await update();
    return await this.db.one('SELECT * FROM payment_intents WHERE id=?::uuid', intent.id);
  }
  async getIntent(actor: Actor, orderId: number) {
    const provider = await this.providerGate();
    this.owner(actor, await this.order(actor, orderId));
    const intent = await this.db.one('SELECT * FROM payment_intents WHERE order_id=?', orderId) ?? null;
    if (!intent || intent.status !== 'pending') return intent;
    return this.recordQueryResult(intent, await provider.query(String(intent.id)));
  }
  async query(actor: Actor, orderId: number) {
    return await this.getIntent(actor, orderId) ?? this.fail(404, 'not_found');
  }
  async applyProviderEvent(event: Row, signature?: string) {
    if (!(await this.verify(event, signature))) this.fail(401, 'invalid_signature');
    await this.providerGate();
    if (typeof event.provider !== 'string' || event.provider !== 'fake' || typeof event.providerEventId !== 'string' || !event.providerEventId || typeof event.intentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(event.intentId) || typeof event.eventType !== 'string') this.fail(400, 'invalid_event');
    return this.tx(async () => {
      const intent = await this.db.one('SELECT * FROM payment_intents WHERE id=?::uuid FOR UPDATE', event.intentId) ?? this.fail(404, 'not_found');
      const inserted = await this.db.one('INSERT INTO payment_events(id,provider,provider_event_id,intent_id,event_type,payload_sha256,received_at) VALUES(?::uuid,?,?,?::uuid,?,?,?) ON CONFLICT(provider,provider_event_id) DO NOTHING RETURNING *', randomUUID(), event.provider, event.providerEventId, event.intentId, event.eventType, createHash('sha256').update(JSON.stringify(event)).digest('hex'), Date.now());
      if (!inserted) return { event: await this.db.one('SELECT * FROM payment_events WHERE provider=? AND provider_event_id=?', event.provider, event.providerEventId), applied: false };
      // Refund states are set only by refund(), which keeps cumulative refund rows authoritative; webhook events never move them.
      const transitions: Record<string, string[]> = { created: ['pending'], pending: ['captured','failed','voided'], captured: [], partially_refunded: [] };
      const applied = (transitions[intent.status] ?? []).includes(event.eventType);
      if (applied && event.eventType === 'captured') await this.settlementGate(Number(intent.order_id), 'card'); // T31
      // Compare-and-set: a duplicate or out-of-order event can never move a row that already left intent.status.
      if (applied) await this.db.run('UPDATE payment_intents SET status=?,updated_at=? WHERE id=?::uuid AND status=?', event.eventType, Date.now(), intent.id, intent.status);
      return { event: inserted, applied };
    });
  }
  async refund(actor: Actor, intentId: string, amount: number, reason: string, requestId?: string) {
    const provider = await this.providerGate(); needStaff(await staffActor(this.db, actor), this.fail, 'finance');
    if (!Number.isSafeInteger(amount) || amount <= 0 || typeof reason !== 'string' || reason.trim().length < 5) this.fail(400, 'invalid_input');
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(requestId))) this.fail(400, 'invalid_input');
    if (this.db.inTransaction) this.fail(409, 'refund_in_transaction');
    const reservation: { prior?: Row; id?: string; businessRef?: string } = await this.tx(async () => {
      needStaff(await staffActor(this.db, actor, true), this.fail, 'finance');
      if (requestId) { const prior = await this.db.one('SELECT * FROM refunds WHERE business_ref=?', `refund:${requestId}`); if (prior) { if (String(prior.intent_id) !== intentId || Number(prior.amount_minor) !== amount) this.fail(409, 'idempotency_conflict'); return { prior }; } }
      const intent = await this.db.one('SELECT * FROM payment_intents WHERE id=?::uuid FOR UPDATE', intentId) ?? this.fail(404, 'not_found');
      if (requestId) { const prior = await this.db.one('SELECT * FROM refunds WHERE business_ref=?', `refund:${requestId}`); if (prior) { if (String(prior.intent_id) !== intentId || Number(prior.amount_minor) !== amount) this.fail(409, 'idempotency_conflict'); return { prior }; } }
      if (!['captured','partially_refunded'].includes(intent.status)) this.fail(409, 'payment_not_captured');
      const total = Number((await this.db.one("SELECT COALESCE(sum(amount_minor),0) AS total FROM refunds WHERE intent_id=?::uuid AND status IN ('requested','approved','completed')", intentId))!.total);
      if (total + amount > Number(intent.amount_minor)) this.fail(400, 'refund_exceeds_capture');
      const id = randomUUID(), businessRef = `refund:${requestId ?? id}`;
      const inserted = await this.db.one("INSERT INTO refunds(id,intent_id,business_ref,amount_minor,reason,status,actor_id,created_at) VALUES(?::uuid,?::uuid,?,?,?,'requested',?,?) ON CONFLICT(business_ref) DO NOTHING RETURNING *", id, intentId, businessRef, amount, reason.trim(), actor.id, Date.now());
      if (!inserted) { const prior = (await this.db.one('SELECT * FROM refunds WHERE business_ref=?', businessRef))!; if (String(prior.intent_id) !== intentId || Number(prior.amount_minor) !== amount) this.fail(409, 'idempotency_conflict'); return { prior }; }
      return { id, businessRef };
    });
    if (reservation.prior) return reservation.prior;
    this.db.clearTransactionGuard();
    let result: Result; try { result = await provider.refund(intentId, amount, reservation.businessRef!); } catch { result = { outcome: 'timeout', providerRef: '' }; }
    return this.recordRefund(intentId, reservation.id!, 'requested', result);
  }
  /** The reserved row stays `requested` until a definitive provider outcome; nothing terminal ever moves again. */
  private async recordRefund(intentId: string, refundId: string, from: 'requested' | 'approved', result: Result) {
    const next = result.outcome === 'captured' ? 'completed' : ['failed','voided'].includes(result.outcome) ? 'rejected' : null;
    return this.tx(async () => {
      if (!next) {
        if (from === 'approved') await this.db.run("UPDATE refunds SET status='requested' WHERE id=?::uuid AND status='approved'", refundId);
        return (await this.db.one('SELECT * FROM refunds WHERE id=?::uuid', refundId))!;
      }
      const moved = await this.db.run('UPDATE refunds SET status=? WHERE id=?::uuid AND status=?', next, refundId, from);
      if (next === 'completed' && Number(moved.changes) > 0) {
        await this.applyRefundTotal(intentId);
      }
      return (await this.db.one('SELECT * FROM refunds WHERE id=?::uuid', refundId))!;
    });
  }
  private async applyRefundTotal(intentId: string) {
    // Share the order lock with completion before it tests eligibility or issues a referral benefit.
    await this.db.one(`SELECT o.id FROM orders o JOIN payment_intents p ON p.order_id = o.id
      WHERE p.id = ?::uuid FOR NO KEY UPDATE OF o`, intentId);
    const intent = (await this.db.one('SELECT order_id, amount_minor FROM payment_intents WHERE id=?::uuid FOR UPDATE', intentId))!;
    const total = Number((await this.db.one("SELECT COALESCE(sum(amount_minor),0) AS total FROM refunds WHERE intent_id=?::uuid AND status='completed'", intentId))!.total);
    const full = total >= Number(intent.amount_minor);
    await this.db.run("UPDATE payment_intents SET status=?,updated_at=? WHERE id=?::uuid AND status IN ('captured','partially_refunded')",
      full ? 'refunded' : 'partially_refunded', Date.now(), intentId);
    if (full) await revokeReferralReward(this.db, intent);
  }

  /**
   * Bounded sweep for refunds stuck after an uncertain provider call. A claim is a compare-and-set
   * (`requested` -> `approved`), so one worker owns the retry; it reuses the stored business ref as
   * the provider idempotency key, and releases the claim only on a definitive answer.
   * shortcut: two conflicting definitive answers for the same key are settled by whichever lands
   * first; upgrade to a provider statement feed if a PSP ever answers both ways.
   */
  async reconcileRefunds(limit = 20, staleMs = 60_000) {
    const provider = this.provider;
    if (!provider || !(await paymentsAvailable(this.db))) return 0;
    const stale = await this.db.all("SELECT id,intent_id,business_ref,amount_minor FROM refunds WHERE status='requested' AND created_at<=? ORDER BY created_at LIMIT ?", Date.now() - staleMs, limit);
    let settled = 0;
    for (const row of stale) {
      const claimed = await this.db.run("UPDATE refunds SET status='approved' WHERE id=?::uuid AND status='requested'", row.id);
      if (Number(claimed.changes) < 1) continue;
      let result: Result; try { result = await provider.refund(String(row.intent_id), Number(row.amount_minor), String(row.business_ref)); } catch { result = { outcome: 'timeout', providerRef: '' }; }
      const refund = await this.recordRefund(String(row.intent_id), String(row.id), 'approved', result);
      if (['completed','rejected'].includes(String(refund.status))) settled++;
    }
    return settled;
  }
  async refundOrder(actor: Actor, orderId: number, body: Row) { await this.providerGate(); needStaff(await staffActor(this.db, actor), this.fail, 'finance'); const intent = await this.db.one('SELECT id FROM payment_intents WHERE order_id=?', orderId) ?? this.fail(404, 'not_found'); return this.refund(actor, String(intent.id), body.amountMinor, body.reason, body.requestId); }
  async createCod(actor: Actor, orderId: number, body: Row) {
    await this.gate(); this.codWrites();
    return this.tx(async () => {
      const order = await this.order(actor, orderId, true); this.owner(actor, order);
      // A shop order collects its goods through the shop ledger; a second COD would be a second collection at the door.
      if (['searching', 'cancelled', 'completed', 'returned'].includes(order.status) || order.service === 'shop') this.fail(409, 'cod_unavailable');
      if (typeof body.beneficiary !== 'string' || !body.beneficiary.trim() || !Number.isSafeInteger(body.goodsMinor) || body.goodsMinor < 0 || body.goodsMinor > COD_LIMIT_MINOR || !Number.isSafeInteger(body.remittanceDueAt) || body.remittanceDueAt <= 0) this.fail(400, 'invalid_input');
      const ceiling = Number((await this.db.one("SELECT value FROM settings WHERE key = 'orderCashCeiling'"))?.value ?? defaultSettings.orderCashCeiling);
      // ADM-12: goods COD collects the fare plus the goods at the door, under the per-order cash ceiling.
      // The order row is locked so a concurrent fare change (destination, release) sees this COD or waits for it.
      if (Math.round(Number(order.price) * 100) + body.goodsMinor > cashCeilingMinor(ceiling)) this.fail(409, 'over_cash_ceiling');
      await this.settlementGate(orderId, 'cash');
      const id = randomUUID(); const row = await this.db.one("INSERT INTO merchant_cod(id,order_id,beneficiary,goods_minor,status,remittance_due_at,created_at) VALUES(?::uuid,?,?,?,'expected',?,?) ON CONFLICT(order_id) DO NOTHING RETURNING *", id, orderId, body.beneficiary.trim(), body.goodsMinor, body.remittanceDueAt, Date.now()); if (!row) this.fail(409, 'cod_exists'); await this.codEvent(id, 'expected', actor.id, null); return row; });
  }
  private async codEvent(id: string, action: string, actor: number, amount: number | null) { await this.db.run('INSERT INTO merchant_cod_events(id,cod_id,action,actor_id,amount_minor,created_at) VALUES(?::uuid,?::uuid,?,?,?,?)', randomUUID(), id, action, actor, amount, Date.now()); }
  async getCod(actor: Actor, orderId: number) { await this.gate(); await this.order(actor, orderId); return await this.db.one('SELECT * FROM merchant_cod WHERE order_id=?', orderId) ?? null; }
  /** Collection closes with the order, so a delivery cannot finish while its goods cash was never recorded. The caller holds the order row. */
  async needCodRecorded(orderId: number) {
    if (!(await paymentsAvailable(this.db))) return;
    if (await this.db.one("SELECT 1 AS open FROM merchant_cod WHERE order_id=? AND status='expected' AND goods_minor>0", orderId)) this.fail(409, 'cod_uncollected');
  }
  async collectCod(actor: Actor, orderId: number, body: Row) {
    await this.gate(); return this.tx(async () => {
      const order = await this.order(actor, orderId, true); this.driver(actor, order); if (order.service === 'shop') this.fail(409, 'cod_unavailable');
      if (!Number.isSafeInteger(body.amountMinor) || body.amountMinor <= 0) this.fail(400, 'invalid_amount');
      if (body.requestId != null && (typeof body.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.requestId))) this.fail(400, 'invalid_input');
      const row = await this.db.one('SELECT * FROM merchant_cod WHERE order_id=? FOR UPDATE', orderId) ?? this.fail(404, 'not_found');
      const prior = body.requestId && await this.db.one("SELECT amount_minor,actor_id FROM merchant_cod_events WHERE cod_id=?::uuid AND action IN ('partial','collected') AND request_id=?", row.id, body.requestId);
      if (prior) {
        if (Number(prior.amount_minor) !== body.amountMinor || Number(prior.actor_id) !== actor.id) this.fail(409, 'idempotency_conflict');
        return row;
      }
      if (['searching', 'cancelled', 'completed', 'returned'].includes(order.status) || !['expected','partial'].includes(row.status)) this.fail(409, 'cod_unavailable');
      const total = Number(row.collected_minor) + body.amountMinor;
      if (total > Number(row.goods_minor) || total > COD_LIMIT_MINOR) this.fail(400, 'invalid_amount');
      await this.settlementGate(orderId, 'cash');
      const status = total === Number(row.goods_minor) ? 'collected' : 'partial';
      await this.db.run('UPDATE merchant_cod SET collected_minor=?,collector_id=?,status=? WHERE id=?::uuid', total, actor.id, status, row.id);
      await this.db.run('INSERT INTO merchant_cod_events(id,cod_id,action,actor_id,amount_minor,request_id,created_at) VALUES(?::uuid,?::uuid,?,?,?,?,?)', randomUUID(), row.id, status, actor.id, body.amountMinor, body.requestId ?? null, Date.now());
      return (await this.db.one('SELECT * FROM merchant_cod WHERE id=?::uuid', row.id))!;
    });
  }
    // T32: remittance moves everything collected but not yet remitted — from a partial collection as well as
  // a full one — so the outstanding remainder (goods − collected, plus collected − remitted) stays explicit.
  // A repeat without new collection has nothing to move; a replayed command identity returns the row once.
  async remitCod(actor: Actor, orderId: number, body: Row) {
    await this.gate(); needStaff(await staffActor(this.db, actor), this.fail, 'finance');
    if (typeof body.payoutRef !== 'string' || !body.payoutRef.trim() || !body.payoutRef.isWellFormed()
      || body.payoutRef.trim().length > 200) this.fail(400, 'invalid_input');
    if (body.requestId != null && (typeof body.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.requestId))) this.fail(400, 'invalid_input');
    const payoutRef = body.payoutRef.trim();
    return this.tx(async () => {
      needStaff(await staffActor(this.db, actor, true), this.fail, 'finance');
      const row = await this.db.one('SELECT * FROM merchant_cod WHERE order_id=? FOR UPDATE', orderId) ?? this.fail(404, 'not_found');
      if (body.requestId) {
        const prior = await this.db.one("SELECT id FROM merchant_cod_events WHERE cod_id=?::uuid AND action='remitted' AND request_id=?",
          row.id, body.requestId);
        if (prior) {
          // Preserve the event identity for older API builds; the paired audit binds new commands to their reference.
          const audit = await this.db.one("SELECT detail FROM security_events WHERE order_id=? AND action='COD_REMITTED' AND detail::jsonb->>'requestId'=?",
            orderId, body.requestId);
          if (!audit) return row; // events from before reference binding retain their installed replay behavior
          const original = JSON.parse(audit.detail).payoutRef;
          if (original !== payoutRef) this.fail(409, 'idempotency_conflict');
          return { ...row, payout_ref: original };
        }
      }
      if (!['partial', 'collected'].includes(row.status)) this.fail(409, 'cod_unavailable');
      const outstanding = Number(row.collected_minor) - Number(row.remitted_minor);
      if (outstanding <= 0) this.fail(409, 'cod_unavailable');
      const fullyRemitted = Number(row.collected_minor) === Number(row.goods_minor);
      await this.db.run('UPDATE merchant_cod SET remitted_minor=?, status=?, payout_ref=? WHERE id=?::uuid',
        Number(row.remitted_minor) + outstanding, fullyRemitted ? 'remitted' : 'partial', payoutRef, row.id);
      await this.db.run('INSERT INTO merchant_cod_events(id,cod_id,action,actor_id,amount_minor,request_id,created_at) VALUES(?::uuid,?::uuid,?,?,?,?,?)',
        randomUUID(), row.id, 'remitted', actor.id, outstanding, body.requestId ?? null, Date.now());
      await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'COD_REMITTED',?,?)",
        actor.id, orderId, JSON.stringify({ requestId: body.requestId, payoutRef }), Date.now());
      return (await this.db.one('SELECT * FROM merchant_cod WHERE id=?::uuid', row.id))!;
    });
  }
  // T32: the exception authority — finance marks goods returned (or a dispute resolved) with a reason; the
  // outstanding is explicitly closed and the row reaches a terminal state instead of waiting forever.
  async resolveCod(actor: Actor, orderId: number, body: Row) { await this.gate(); needStaff(await staffActor(this.db, actor), this.fail, 'finance'); if (body.decision !== 'returned' || typeof body.reason !== 'string' || body.reason.trim().length < 5 || body.reason.trim().length > 500) this.fail(400, 'invalid_input'); return this.tx(async () => { needStaff(await staffActor(this.db, actor, true), this.fail, 'finance'); const row = await this.db.one('SELECT * FROM merchant_cod WHERE order_id=? FOR UPDATE', orderId) ?? this.fail(404, 'not_found'); if (['returned', 'remitted'].includes(row.status)) this.fail(409, 'cod_unavailable'); if (Number(row.collected_minor) > Number(row.remitted_minor)) this.fail(409, 'cod_outstanding'); await this.db.run("UPDATE merchant_cod SET status='returned' WHERE id=?::uuid", row.id); await this.db.run('INSERT INTO merchant_cod_events(id,cod_id,action,actor_id,amount_minor,created_at) VALUES(?::uuid,?::uuid,?,?,?,?)', randomUUID(), row.id, 'returned', actor.id, Number(row.goods_minor) - Number(row.collected_minor), Date.now()); await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'COD_RETURNED',?,?)", actor.id, orderId, JSON.stringify({ reason: body.reason.trim() }), Date.now()); return (await this.db.one('SELECT * FROM merchant_cod WHERE id=?::uuid', row.id))!; }); }
}
export function createPayments(db: Persistence, fail: Fail, env: NodeJS.ProcessEnv = process.env) { const config = paymentsConfig(env); return config.testFake ? new Payments(db, fail, new FakePaymentsProvider(), (_event, signature) => signature === 'test-signature', env.WIND_MARKET) : new Payments(db, fail, null, () => false, env.WIND_MARKET); }
export function registerPaymentsRoutes(route: Register, service: Payments) {
  route('POST', '/api/orders/:id/payments', ctx => service.createIntent(ctx.user, Number(ctx.params[0]), ctx.body));
  route('GET', '/api/orders/:id/payments', ctx => service.getIntent(ctx.user, Number(ctx.params[0])));
  route('POST', '/api/orders/:id/payments/refund', ctx => service.refundOrder(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/payments/webhook', ctx => service.applyProviderEvent(ctx.body, typeof ctx.req.headers['x-payment-signature'] === 'string' ? ctx.req.headers['x-payment-signature'] : undefined), true);
  route('POST', '/api/orders/:id/cod', ctx => service.createCod(ctx.user, Number(ctx.params[0]), ctx.body));
  route('GET', '/api/orders/:id/cod', ctx => service.getCod(ctx.user, Number(ctx.params[0])));
  route('POST', '/api/orders/:id/cod/collect', ctx => service.collectCod(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/orders/:id/cod/remit', ctx => service.remitCod(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/orders/:id/cod/resolve', ctx => service.resolveCod(ctx.user, Number(ctx.params[0]), ctx.body));
}
