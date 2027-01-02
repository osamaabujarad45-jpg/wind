// P0-G (E27): Durable post-commit push notification outbox for SQLite.
// Intents are persisted inside the caller's order/cash/support transaction so a crash after COMMIT
// never loses a critical notification, and drained with lease recovery, freshness validation,
// exponential backoff, and operator dead-letter visibility.
import { createHash, randomUUID } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { driverDocumentRefusal } from './eligibility.ts';
import { isUrgentPushKind, nativeSuppression, PUSH_KINDS } from './native-push.ts';
import { needStaff, staffActor } from './ops.ts';
import { suppressAdminPush } from './owner-control.ts';
import { SESSION_DAY_MS, SESSION_DAYS, SESSION_IDLE_DAYS } from './session-policy.ts';

type PushKind = (typeof PUSH_KINDS)[number];

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;

export type SqliteOutboxSummary = {
  pending: number;
  processing: number;
  review: number;
  oldestPendingAgeSeconds: number;
  failedLast24h: number;
};

export type DeliveryOutcome =
  | { state: 'delivered' }
  | { state: 'obsolete'; reason: string }
  | { state: 'retry'; reason: string };

export type SqliteOutboxRow = {
  id: number;
  dedup_key: string;
  order_id: number;
  assignment_epoch: number;
  user_id: number;
  transport: 'webpush' | 'native';
  destination: string;
  kind: PushKind;
  path: string | null;
  change_id: number | null;
  shop_step: string | null;
  occurred_at: number;
  expires_at: number;
  attempts: number;
  lease_owner: string;
};

export type SqliteOutboxDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: any[]) => Promise<Row[]>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  offerTtlMs: number;
  releaseBeforeMs: number;
  deliverWeb: (row: SqliteOutboxRow, ttlSeconds: number, urgent: boolean) => Promise<DeliveryOutcome>;
  deliverNative: (row: SqliteOutboxRow, ttlSeconds: number, urgent: boolean) => Promise<DeliveryOutcome>;
  maxAttempts?: number;
  leaseMs?: number;
};

const REPEATABLE_KINDS = new Set<string>(['message', 'chat', 'support', 'support_reply', 'cash', 'plan', 'attention', 'admin_unassigned', 'office']);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

type OutboxTarget = { userId: number; transport: 'webpush' | 'native'; destination: string };
type OutboxContext = { changeId?: number; shopStep?: string | null; eventRef?: string };
type FreshnessResult<T> = { value?: T; reason: string | null };

const buildOutboxSlot = ({ kind, order, context, orderRow }: {
  kind: PushKind;
  order: number;
  context: OutboxContext;
  orderRow: Row | undefined;
}): { assignmentEpoch: number; slot: string } => {
  const assignmentEpoch = Number(orderRow?.assignment_epoch ?? 0);
  // A second ring for an unchanged request is a new notice, not a repeat of the first.
  const orderUpdatedAt = Math.max(Number(orderRow?.updated_at ?? 0), kind === 'job' ? Number(orderRow?.job_alerted_at ?? 0) : 0);
  if (context.eventRef != null) return { assignmentEpoch, slot: context.eventRef };
  if (order === 0) return { assignmentEpoch, slot: randomUUID() };
  if (REPEATABLE_KINDS.has(kind) && context.changeId == null) return { assignmentEpoch, slot: randomUUID() };
  return { assignmentEpoch, slot: `${orderUpdatedAt}:${context.changeId ?? 0}:${context.shopStep ?? ''}` };
};

const insertOutboxTarget = async ({ run, target, order, assignmentEpoch, kind, path, context, now, expiresAt, slot }: {
  run: SqliteOutboxDeps['run'];
  target: OutboxTarget;
  order: number;
  assignmentEpoch: number;
  kind: PushKind;
  path: string | undefined;
  context: OutboxContext;
  now: number;
  expiresAt: number;
  slot: string;
}): Promise<boolean> => {
  const destKey = target.transport === 'webpush' ? `wp:${sha256(target.destination)}` : `nt:${target.destination}`;
  const dedupKey = `${order}:${assignmentEpoch}:${kind}:${target.userId}:${destKey}:${slot}`;
  const res = await run(
    `INSERT OR IGNORE INTO push_outbox (
            dedup_key, order_id, assignment_epoch, user_id, transport, destination,
            kind, path, change_id, shop_step, occurred_at, expires_at, attempts, next_attempt_at, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'pending')`,
    dedupKey, order, assignmentEpoch, target.userId, target.transport, target.destination,
    kind, path ?? null, context.changeId ?? null, context.shopStep ?? null, now, expiresAt, now,
  );
  return Number(res.changes ?? 0) > 0;
};

const SAFE_REASON = new Set<string>([
  'attempts_exhausted', 'expired_ttl', 'invalid_kind', 'user_ineligible', 'role_revoked',
  'order_missing', 'superseded_epoch', 'superseded_state', 'superseded_shop_step',
  'schedule_window_closed', 'document_invalid', 'order_cancelled', 'party_revoked',
  'subscription_or_target_missing', 'token_missing_or_suppressed', 'target_unauthorized',
  'device_not_registered', 'network_error', 'expo_error', 'delivery_error', 'dismissed_by_admin',
  'provider_http_4xx', 'provider_http_5xx',
]);
/** Structural zero-PII enforcement: only fixed reason codes or provider_http_NNN ever persist or surface to admins. */
export function sanitizeOutboxReason(raw: unknown): string {
  if (typeof raw !== 'string') return 'delivery_error';
  if (SAFE_REASON.has(raw) || /^provider_http_[1-5]\d\d$/.test(raw)) return raw;
  return 'delivery_error';
}

export function outboxTtlSeconds(kind: PushKind, offerTtlMs: number): number {
  if (kind === 'job' || kind === 'location_silent') return 300;
  if (kind === 'offer') return Math.max(60, Math.round(offerTtlMs / 1000));
  return 3600;
}

export function outboxBackoffMs(attempts: number, jitter = Math.random()): number {
  const base = Math.min(300_000, 1_000 * (2 ** Math.max(0, attempts - 1)));
  return Math.round(base * (1 + 0.25 * Math.max(0, Math.min(1, jitter))));
}

export class SqlitePushOutbox {
  private readonly deps: SqliteOutboxDeps;
  private readonly maxAttempts: number;
  private readonly leaseMs: number;
  private activeDrain: Promise<number> | null = null;
  private nudgeAgain = false;
  private paused = false;

  constructor(deps: SqliteOutboxDeps) {
    this.deps = deps;
    this.maxAttempts = deps.maxAttempts ?? 8;
    this.leaseMs = deps.leaseMs ?? 30_000;
  }

  /** Test seam: pause automatic post-commit nudges to rehearse crash-after-commit recovery. */
  setPaused(paused: boolean) { this.paused = paused; }

  /** Stop scheduling further nudges and wait for any active detached drain before closing persistence. */
  async drainAndStop(): Promise<void> {
    this.paused = true;
    this.nudgeAgain = false;
    while (this.activeDrain) await this.activeDrain;
  }

  /** Persist push intents atomically inside the caller's active SQLite transaction (or its own BEGIN IMMEDIATE). */
  async enqueue(
    userIds: number[],
    kind: PushKind,
    order: number,
    path: string | undefined,
    context: { changeId?: number; shopStep?: string | null; eventRef?: string } = {},
  ): Promise<number> {
    if (!userIds.length) return 0;
    const { db, one, all, run, offerTtlMs } = this.deps;
    const uniqueIds = [...new Set(userIds)];
    const loadTargets = async () => {
      const ids = uniqueIds.map(() => '?').join(',');
      const now = Date.now(), createdFloor = now - SESSION_DAYS * SESSION_DAY_MS, idleFloor = now - SESSION_IDLE_DAYS * SESSION_DAY_MS;
      const [webSubs, nativeTokens] = await Promise.all([
        all(`SELECT p.user_id, p.endpoint FROM push_subscriptions p WHERE p.user_id IN (${ids}) AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = p.user_id AND (p.auth_session_hash IS NULL OR s.token_hash = p.auth_session_hash) AND s.created_at > ? AND COALESCE(s.last_seen_at, s.created_at) > ?)`, ...uniqueIds, createdFloor, idleFloor),
        all(`SELECT user_id, token_hash, prefs_json, disabled_at FROM native_push_tokens WHERE user_id IN (${ids}) AND disabled_at IS NULL`, ...uniqueIds),
      ]);
      const targets: { userId: number; transport: 'webpush' | 'native'; destination: string }[] = [];
      for (const s of webSubs) {
        targets.push({ userId: Number(s.user_id), transport: 'webpush', destination: String(s.endpoint) });
      }
      for (const t of nativeTokens) {
        if (!nativeSuppression(t.prefs_json, kind, t.disabled_at)) {
          targets.push({ userId: Number(t.user_id), transport: 'native', destination: String(t.token_hash) });
        }
      }
      return targets;
    };
    const writeTargets = async (targets: { userId: number; transport: 'webpush' | 'native'; destination: string }[]) => {
      if (!targets.length) return 0;
      const now = Date.now();
      const ttlMs = outboxTtlSeconds(kind, offerTtlMs) * 1000;
      const expiresAt = now + ttlMs;
      const orderRow = order > 0 ? await one('SELECT assignment_epoch, updated_at, job_alerted_at FROM orders WHERE id = ?', order) : undefined;
      const { assignmentEpoch, slot } = buildOutboxSlot({ kind, order, context, orderRow });
      let inserted = 0;
      for (const target of targets) {
        if (await insertOutboxTarget({ run, target, order, assignmentEpoch, kind, path, context, now, expiresAt, slot })) inserted++;
      }
      return inserted;
    };
    if (db.inTransaction) return writeTargets(await loadTargets());
    const targets = await loadTargets();
    if (!targets.length) return 0;
    return db.scope(async () => {
      await db.exec('BEGIN IMMEDIATE');
      try {
        const n = await writeTargets(targets);
        await db.exec('COMMIT');
        return n;
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
  }

  /** Reclaim expired in-flight leases left behind by a crashed process before draining. */
  async recoverExpiredLeases(now = Date.now()): Promise<number> {
    const res = await this.deps.run(
      `UPDATE push_outbox SET status = 'pending', lease_owner = NULL, lease_until = NULL
       WHERE status = 'processing' AND lease_until <= ?`,
      now,
    );
    return Number(res.changes ?? 0);
  }

  /** Latency hint after COMMIT: drains via persistence.detached so tests can await completion cleanly. */
  nudge(): void {
    if (this.paused) return;
    if (this.activeDrain) { this.nudgeAgain = true; return; }
    const runDrain = this.deps.db.detached(async () => {
      try {
        do {
          this.nudgeAgain = false;
          await this.drainBatch();
        } while (this.nudgeAgain && !this.paused);
      } finally {
        this.activeDrain = null;
      }
    });
    this.activeDrain = runDrain.then(() => 0, () => 0);
  }

  /** Claim up to `limit` due rows under a short BEGIN IMMEDIATE lock (zero network I/O inside lock). */
  async claimBatch(limit = 8, now = Date.now()): Promise<SqliteOutboxRow[]> {
    const { db, one, all, run } = this.deps;
    return db.scope(async () => {
      // Avoid acquiring a SQLite write lock on every 2s background sweep when nothing is due, expired, or exhausted.
      const due = await one(
        `SELECT 1 FROM push_outbox
         WHERE status IN ('pending','processing')
           AND (lease_until IS NULL OR lease_until <= ?)
           AND (attempts >= ? OR expires_at <= ? OR next_attempt_at <= ?)
         LIMIT 1`,
        now, this.maxAttempts, now, now,
      );
      if (!due) return [];
      await db.exec('BEGIN IMMEDIATE');
      try {
        await run(
          `UPDATE push_outbox SET status = 'review', lease_owner = NULL, lease_until = NULL, last_error = 'attempts_exhausted'
           WHERE status IN ('pending','processing') AND attempts >= ? AND (lease_until IS NULL OR lease_until <= ?)`,
          this.maxAttempts, now,
        );
        await run(
          `UPDATE push_outbox SET status = 'obsolete', lease_owner = NULL, lease_until = NULL, last_error = 'expired_ttl'
           WHERE status IN ('pending','processing') AND expires_at <= ? AND (lease_until IS NULL OR lease_until <= ?)`,
          now, now,
        );
        const rows = await all(
          `SELECT * FROM push_outbox
           WHERE status IN ('pending','processing') AND next_attempt_at <= ?
             AND (lease_until IS NULL OR lease_until <= ?) AND attempts < ?
           ORDER BY next_attempt_at, id LIMIT ?`,
          now, now, this.maxAttempts, limit,
        );
        if (!rows.length) {
          await db.exec('COMMIT');
          return [];
        }
        const owner = randomUUID();
        const leaseUntil = now + this.leaseMs;
        const claimed: SqliteOutboxRow[] = [];
        for (const r of rows) {
          const updated = await run(
            `UPDATE push_outbox SET status = 'processing', attempts = attempts + 1, lease_owner = ?, lease_until = ?
             WHERE id = ? AND status IN ('pending','processing') AND (lease_until IS NULL OR lease_until <= ?)`,
            owner, leaseUntil, r.id, now,
          );
          if (Number(updated.changes ?? 0) > 0) {
            claimed.push({
              id: Number(r.id),
              dedup_key: String(r.dedup_key),
              order_id: Number(r.order_id),
              assignment_epoch: Number(r.assignment_epoch),
              user_id: Number(r.user_id),
              transport: r.transport as 'webpush' | 'native',
              destination: String(r.destination),
              kind: r.kind as PushKind,
              path: r.path == null ? null : String(r.path),
              change_id: r.change_id == null ? null : Number(r.change_id),
              shop_step: r.shop_step == null ? null : String(r.shop_step),
              occurred_at: Number(r.occurred_at),
              expires_at: Number(r.expires_at),
              attempts: Number(r.attempts) + 1,
              lease_owner: owner,
            });
          }
        }
        await db.exec('COMMIT');
        return claimed;
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
  }

  /** Validate freshness & authorization outside any lock (mirroring server/worker.ts validate). */
  private async freshnessReason(row: SqliteOutboxRow, now: number): Promise<string | null> {
    if (!PUSH_KINDS.includes(row.kind)) return 'invalid_kind';
    if (row.expires_at <= now) return 'expired_ttl';
    const userCheck = await this.checkUserFreshness(row);
    if (userCheck.reason) return userCheck.reason;
    const orderCheck = await this.checkOrderFreshness(row, userCheck.value!, now);
    if (orderCheck.reason) return orderCheck.reason;
    if (!orderCheck.value) return null;
    const shopReason = await this.checkShopStepFreshness(row, orderCheck.value);
    if (shopReason) return shopReason;
    return null;
  }

  private async checkUserFreshness(row: SqliteOutboxRow): Promise<FreshnessResult<Row>> {
    const { one } = this.deps;
    const user = await one(
      `SELECT id, role, status FROM users WHERE id = ? AND (status = 'active'
         OR (status = 'pending' AND role = 'driver' AND ? = 'support_reply' AND ? = '/support'))`,
      row.user_id, row.kind, row.path,
    );
    if (!user) return { reason: 'user_ineligible' };
    if (suppressAdminPush(user.role)) return { reason: 'user_ineligible' };
    if (row.path?.startsWith('/admin') && user.role !== 'admin') return { reason: 'role_revoked' };
    if (row.path?.startsWith('/driver') && user.role !== 'driver') return { reason: 'role_revoked' };
    return { value: user, reason: null };
  }

  private async checkOrderFreshness(row: SqliteOutboxRow, user: Row, now: number): Promise<FreshnessResult<Row>> {
    if (!(row.order_id > 0)) return { reason: null };
    const order = await this.deps.one('SELECT id, service, status, customer_id, driver_id, scheduled_for, job_alerted_at, assignment_epoch FROM orders WHERE id = ?', row.order_id);
    if (!order) return { reason: 'order_missing' };
    if (Number(order.assignment_epoch ?? 0) !== row.assignment_epoch) return { reason: 'superseded_epoch' };
    if (row.kind === 'job' || row.kind === 'offer') {
      const reason = await this.checkJobOrOfferFreshness(row, order, user, now);
      if (reason) return { reason };
      return { value: order, reason: null };
    }
    const reason = await this.checkOrderPartyFreshness(row, order, user);
    if (reason) return { reason };
    return { value: order, reason: null };
  }

  private async checkJobOrOfferFreshness(row: SqliteOutboxRow, order: Row, user: Row, now: number): Promise<string | null> {
    const { db, releaseBeforeMs } = this.deps;
    if (order.status !== 'searching') return 'superseded_state';
    if (order.scheduled_for != null) {
      if (Number(order.scheduled_for) <= now) return 'schedule_window_closed';
      if (order.job_alerted_at == null && Number(order.scheduled_for) > now + releaseBeforeMs) return 'schedule_window_closed';
    }
    if (row.kind !== 'job') return null;
    if (user.role !== 'driver') return 'role_revoked';
    if (await driverDocumentRefusal(db, row.user_id, now)) return 'document_invalid';
    return null;
  }

  private checkSearchingOrderFreshness(order: Row): string | null {
    if (order.status !== 'searching') return 'superseded_state';
    return null;
  }

  private checkOfferAcceptedFreshness(row: SqliteOutboxRow, order: Row): string | null {
    if (order.status !== 'assigned') return 'superseded_state';
    if (Number(order.driver_id) !== row.user_id) return 'superseded_state';
    return null;
  }

  private async checkOrderPartyFreshness(row: SqliteOutboxRow, order: Row, user: Row): Promise<string | null> {
    if (row.kind === 'unaccepted' || row.kind === 'released') return this.checkSearchingOrderFreshness(order);
    if (row.kind === 'location_silent') return this.checkLocationFreshness(row, order);
    if (row.kind === 'offer_accepted') return this.checkOfferAcceptedFreshness(row, order);
    return this.checkGeneralOrderFreshness(row, order, user);
  }

  private async checkLocationFreshness(row: SqliteOutboxRow, order: Row): Promise<string | null> {
    if (!['assigned', 'at_pickup', 'in_transit'].includes(String(order.status))) return 'superseded_state';
    if (Number(order.driver_id) !== row.user_id) return 'superseded_state';
    if (await this.deps.one('SELECT 1 FROM driver_locations WHERE driver_id = ? AND updated_at > ?', row.user_id, row.occurred_at)) return 'superseded_state';
    return null;
  }

  private checkCancelledOrderFreshness(row: SqliteOutboxRow, order: Row): string | null {
    if (order.status !== 'cancelled') return null;
    if (row.kind === 'cancelled') return null;
    if (order.service === 'shop' && row.kind === 'shop_update') return null;
    return 'order_cancelled';
  }

  private async checkGeneralOrderFreshness(row: SqliteOutboxRow, order: Row, user: Row): Promise<string | null> {
    const cancelledReason = this.checkCancelledOrderFreshness(row, order);
    if (cancelledReason) return cancelledReason;
    if (user.role === 'admin') return null;
    if (row.user_id === Number(order.customer_id)) return null;
    if (row.user_id === Number(order.driver_id)) return null;
    // Dual-role accounts (driver + merchant owner) own shops while users.role is 'driver': authorize by ownership.
    const merchantOwner = order.service === 'shop'
      && await this.deps.one('SELECT 1 FROM shop_orders s JOIN merchants m ON m.id = s.merchant_id WHERE s.order_id = ? AND m.owner_user_id = ?', order.id, row.user_id);
    if (!merchantOwner) return 'party_revoked';
    return null;
  }

  private async checkShopStepFreshness(row: SqliteOutboxRow, order: Row): Promise<string | null> {
    if (row.shop_step === null) return null;
    const shopOrder = await this.deps.one('SELECT merchant_state FROM shop_orders WHERE order_id = ?', order.id);
    const liveState = shopOrder ? String(shopOrder.merchant_state ?? '') : '';
    // Suppress delayed notices whose shop step moved on (except merchant_order edits reaching a just-accepted order unless terminal).
    if (!shopOrder) return 'superseded_shop_step';
    if (liveState === row.shop_step) return null;
    if (row.kind !== 'merchant_order') return 'superseded_shop_step';
    if (['rejected', 'expired', 'handed_over'].includes(liveState)) return 'superseded_shop_step';
    return null;
  }

  private async settleRow(row: SqliteOutboxRow, outcome: DeliveryOutcome, now = Date.now()): Promise<void> {
    const { run } = this.deps;
    if (outcome.state === 'delivered') {
      await run(
        `UPDATE push_outbox SET status = 'delivered', delivered_at = ?, lease_owner = NULL, lease_until = NULL, last_error = NULL
         WHERE id = ? AND lease_owner = ? AND status = 'processing'`,
        now, row.id, row.lease_owner,
      );
      return;
    }
    const safeReason = sanitizeOutboxReason(outcome.reason);
    if (outcome.state === 'obsolete') {
      await run(
        `UPDATE push_outbox SET status = 'obsolete', lease_owner = NULL, lease_until = NULL, last_error = ?
         WHERE id = ? AND lease_owner = ? AND status = 'processing'`,
        safeReason, row.id, row.lease_owner,
      );
      return;
    }
    const backoff = outboxBackoffMs(row.attempts);
    const nextAt = now + backoff;
    if (row.attempts >= this.maxAttempts || nextAt >= row.expires_at) {
      await run(
        `UPDATE push_outbox SET status = 'review', lease_owner = NULL, lease_until = NULL, last_error = ?
         WHERE id = ? AND lease_owner = ? AND status = 'processing'`,
        safeReason, row.id, row.lease_owner,
      );
      return;
    }
    await run(
      `UPDATE push_outbox SET status = 'pending', next_attempt_at = ?, lease_owner = NULL, lease_until = NULL, last_error = ?
       WHERE id = ? AND lease_owner = ? AND status = 'processing'`,
      nextAt, safeReason, row.id, row.lease_owner,
    );
  }

  /** One commit for the claimed batch, not one for each phone: a commit waits for the disk, and a job alert rings up to 100
   * captains. Every delivery has answered by now (they give up after 10 s, well inside the lease). */
  private async settleBatch(rows: SqliteOutboxRow[], outcomes: DeliveryOutcome[], now: number): Promise<void> {
    const { db } = this.deps;
    await db.scope(async () => {
      await db.exec('BEGIN IMMEDIATE');
      try {
        for (const [index, row] of rows.entries()) await this.settleRow(row, outcomes[index]!, Math.max(now, Date.now()));
        await db.exec('COMMIT');
      } catch (error) { await db.exec('ROLLBACK'); throw error; }
    });
  }

  /** Drain all currently due batches (respecting `now` override for deterministic testing). */
  async drainBatch(now = Date.now(), maxBatches = 16): Promise<number> {
    let processed = 0;
    for (let batch = 0; batch < maxBatches; batch++) {
      const claimed = await this.claimBatch(8, now);
      if (!claimed.length) break;
      const outcomes = await Promise.all(claimed.map(row => this.deps.db.scope(async (): Promise<DeliveryOutcome> => {
        const currentNow = Math.max(now, Date.now());
        const invalid = await this.freshnessReason(row, currentNow);
        if (invalid) return { state: 'obsolete', reason: invalid };
        const remainingSeconds = Math.max(1, Math.ceil((row.expires_at - currentNow) / 1000));
        const urgent = isUrgentPushKind(row.kind);
        let outcome: DeliveryOutcome;
        try {
          if (row.transport === 'webpush') {
            const subs = await this.deps.all('SELECT * FROM push_subscriptions WHERE user_id IN (?)', row.user_id);
            outcome = subs.some(s => String(s.endpoint) === row.destination)
              ? await this.deps.deliverWeb(row, remainingSeconds, urgent)
              : { state: 'obsolete', reason: 'subscription_or_target_missing' };
          } else {
            outcome = await this.deps.deliverNative(row, remainingSeconds, urgent);
          }
        } catch {
          outcome = { state: 'retry', reason: 'delivery_error' };
        }
        return outcome;
      })));
      await this.settleBatch(claimed, outcomes, now);
      processed += claimed.length;
    }
    return processed;
  }

  async summary(now = Date.now()): Promise<SqliteOutboxSummary> {
    const row = await this.deps.one(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
         COALESCE(SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END), 0) AS processing,
         COALESCE(SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END), 0) AS review,
         MIN(CASE WHEN status = 'pending' THEN occurred_at END) AS oldest_pending,
         COALESCE(SUM(CASE WHEN status = 'review' AND occurred_at >= ? THEN 1 ELSE 0 END), 0) AS failed_24h
       FROM push_outbox`,
      now - 86_400_000,
    );
    const oldest = row?.oldest_pending == null ? null : Number(row.oldest_pending);
    return {
      pending: Number(row?.pending ?? 0),
      processing: Number(row?.processing ?? 0),
      review: Number(row?.review ?? 0),
      oldestPendingAgeSeconds: oldest == null ? 0 : Math.max(0, Math.floor((now - oldest) / 1000)),
      failedLast24h: Number(row?.failed_24h ?? 0),
    };
  }

  async prune(now = Date.now()): Promise<void> {
    await this.deps.run("DELETE FROM push_outbox WHERE status IN ('delivered','obsolete') AND occurred_at < ?", now - 7 * 86_400_000);
    await this.deps.run("DELETE FROM push_outbox WHERE status = 'review' AND occurred_at < ?", now - 30 * 86_400_000);
  }
}

export function registerOutboxAdminRoutes(
  route: Register,
  deps: { db: Persistence; one: (sql: string, ...args: any[]) => Promise<Row | undefined>; all: (sql: string, ...args: any[]) => Promise<Row[]>; run: (sql: string, ...args: any[]) => Promise<any>; fail: Fail; need: (user: any, ...roles: any[]) => void },
): void {
  const { db, one, all, run, fail } = deps;

  route('GET', '/api/admin/outbox/review', async ({ user }) => {
    deps.need(user, 'admin');
    needStaff(await staffActor(db, user), fail, 'platform_admin');
    if (db.backend !== 'sqlite') return { items: [] };
    // Redacted operator projection: never expose phone numbers, endpoints, tokens, or proof codes.
    const rows = await all(
      `SELECT id, order_id AS orderId, transport, kind, attempts, occurred_at AS occurredAt, expires_at AS expiresAt, last_error AS lastError
       FROM push_outbox WHERE status = 'review' ORDER BY occurred_at DESC, id DESC LIMIT 100`,
    );
    return { items: rows.map(r => ({ ...r, lastError: r.lastError == null ? null : sanitizeOutboxReason(r.lastError) })) };
  });

  route('POST', '/api/admin/outbox/:id/dismiss', async ({ user, params }) => {
    deps.need(user, 'admin');
    if (db.backend !== 'sqlite') fail(409, 'sqlite_outbox_only');
    const id = Number(params[0]);
    if (!Number.isSafeInteger(id) || id < 1) fail(400, 'invalid_input');
    const now = Date.now();
    await db.exec('BEGIN IMMEDIATE');
    try {
      needStaff(await staffActor(db, user, true), fail, 'platform_admin');
      const existing = (await one("SELECT id, order_id, kind FROM push_outbox WHERE id = ? AND status = 'review'", id)) ?? fail(404, 'not_found');
      await run("UPDATE push_outbox SET status = 'obsolete', last_error = 'dismissed_by_admin', lease_owner = NULL, lease_until = NULL WHERE id = ?", id);
      await run(
        `INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'OUTBOX_REVIEW_DISMISSED', ?, ?)`,
        user.id, Number(existing.order_id) > 0 ? Number(existing.order_id) : null, JSON.stringify({ outboxId: id, kind: existing.kind }), now,
      );
      await db.exec('COMMIT');
      return { ok: true, id };
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });
}
