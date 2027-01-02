import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fchmodSync, fchownSync, fstatSync, fsyncSync, openSync, readFileSync, statSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SQLInputValue } from 'node:sqlite';
import type { Persistence, Row } from '../db/persistence.ts';
import type { ErrorCategory } from './diagnostics.ts';
import { forgetApplications } from './captain-review.ts';
import { destinationAvailable } from './destination-change.ts';
import { measuredCapability } from './eligibility.ts';
import { retireFirebaseEmail } from './firebase-email.ts';
import { payoutTermsReady } from './merchant-payout-terms.ts';
import { pairBlocksTableReady } from './pair-blocks.ts';
import { quotesAvailable } from './quotes.ts';
import { deleteShopMedia } from './shop-media.ts';
import { shopTables } from './shop.ts';

export type DeletionReason = 'admin' | 'self' | 'recorded_later' | 'not_deleted';
export type DeletionEntryType = 'pending' | 'deleted' | 'not_deleted';
export type DeletionEntry = {
  userId: number;
  createdAt: number;
  reason: DeletionReason;
  type?: DeletionEntryType;
  attemptId?: string;
};
export type LedgerEntryStatus = { status: DeletionEntryType; attemptId?: string };
export type LedgerState = {
  isDeleted: (user: Row) => boolean;
  isPending: (user: Row) => boolean;
  hasPending: () => boolean;
};
export type ErasureHoldReason = 'active_orders' | 'cash_outstanding' | 'review_pending';

export type ErasureTarget = {
  userId: number;
  phone?: unknown;
  actorId?: number | null;
};

export type LedgerEnv = {
  env: NodeJS.ProcessEnv;
  backend: Persistence['backend'];
  production: boolean;
};

export type LedgerWrite = {
  ledgerPath: string | null;
  entry: DeletionEntry;
};

export type ErrorLogger = (kind: ErrorCategory, error: unknown) => void;

export type LedgerRead = {
  ledgerPath: string;
  logServerError: ErrorLogger;
  requireExisting?: boolean;
  failOnCorrupt?: boolean;
};

export type QuoteAuthLock = {
  db: Persistence;
  userId: number;
  sessionHash: string | null;
  recheck: () => Promise<{ id: number; role: string; status: string } | null>;
  fail: (status: number, message: string) => never;
};

export type AccountErasureDeps = {
  db: Persistence;
  activeSql: string;
  ledgerPath: string | null;
  logServerError: ErrorLogger;
  cashSettlementPending: (userId: number) => Promise<'cash_outstanding' | 'review_pending' | null>;
  forgetLoginThrottle: (phone: string, email: string | undefined) => Promise<void>;
  serializePhoneIdentity: () => Promise<void>;
  forgetPhoneIdentity: (userId: number, phone: unknown, actorId: number | null) => Promise<void>;
  deleteNativePushTokens: (whereSql: string, ...args: SQLInputValue[]) => Promise<void>;
  wakeOrderLive: (orderId: number, wakeAll?: boolean) => void;
};

type UserScope = {
  db: Persistence;
  userId: number;
  merchantId?: number | null;
};

type ReplayCallbacks = {
  writeTransaction: <T>(work: () => Promise<T>) => Promise<T>;
  erase: (target: ErasureTarget) => Promise<void>;
};

const SCRUB_QUOTES_SQL = `UPDATE quotes SET pickup_note = '', dropoff_note = '', contact = '', pickup_contact = NULL, recipient_name = NULL,
  recipient_phone = NULL, detail = '', pickup_lat = NULL, pickup_lng = NULL, dropoff_lat = NULL, dropoff_lng = NULL, itinerary_hash = ''`;

const SCRUB_ORDERS_SQL = `UPDATE orders SET contact = '', pickup_contact = '', recipient_name = '', recipient_phone = NULL,
  handover_code = NULL, pickup_code = NULL, return_code = NULL, exception_detail = NULL, pickup_note = '', dropoff_note = '', detail = '',
  pickup_lat = NULL, pickup_lng = NULL, booked_pickup_lat = NULL, booked_pickup_lng = NULL, dropoff_lat = NULL, dropoff_lng = NULL,
  share_token_hash = NULL, share_created_at = NULL WHERE customer_id = ?`;

/** Resolve the zero-PII deletion tombstone ledger path for SQLite and PostgreSQL. */
export function resolveDeletionLedgerPath(config: LedgerEnv): string | null {
  const configured = config.env.WIND_DELETION_LEDGER_PATH?.trim();
  if (configured) return configured;
  if (!config.production) return null;
  if (config.backend !== 'sqlite') return null;
  const dbPath = config.env.DB_PATH;
  return dbPath ? resolve(dirname(dbPath), 'deletions.jsonl') : null;
}

function deletionReasonFor(input: { userId: number; actorId: number | null; alreadyDeleted: boolean }): DeletionReason {
  if (input.alreadyDeleted) return 'recorded_later';
  if (input.actorId !== null && input.actorId !== input.userId) return 'admin';
  return 'self';
}

function alreadyRecordedAsDeleted(input: { ledgerPath: string | null; current: Row; logServerError: ErrorLogger }): boolean {
  if (!input.ledgerPath) return false;
  return readDeletionLedger({ ledgerPath: input.ledgerPath, logServerError: input.logServerError })(input.current);
}

function shouldSkipDeletionRecord(input: {
  ledgerPath: string | null;
  current: Row | undefined;
  alreadyDeleted: boolean;
  logServerError: ErrorLogger;
}): input is {
  ledgerPath: string | null;
  current: Row;
  alreadyDeleted: boolean;
  logServerError: ErrorLogger;
} {
  if (!input.current) return false;
  if (input.alreadyDeleted && alreadyRecordedAsDeleted({ ...input, current: input.current })) return false;
  return true;
}

/** Phase 1 (pre-commit): durably append and fsync a pending deletion intent before a PG savepoint releases. */
export function recordPendingDeletion(input: {
  ledgerPath: string | null;
  current: Row | undefined;
  userId: number;
  actorId: number | null;
  alreadyDeleted: boolean;
  logServerError: ErrorLogger;
}): DeletionEntry | undefined {
  if (!input.ledgerPath || !shouldSkipDeletionRecord(input)) return undefined;
  const entry: DeletionEntry = {
    type: 'pending',
    attemptId: randomUUID(),
    userId: input.userId,
    createdAt: Number(input.current.created_at),
    reason: deletionReasonFor(input),
  };
  recordDeletionEntry({ ledgerPath: input.ledgerPath, entry });
  return entry;
}

/** Phase 2 (post-commit): confirm a previously fsynced pending deletion intent after the real PG commit. */
export function confirmPendingDeletion(input: { ledgerPath: string | null; pending: DeletionEntry }): void {
  recordDeletionEntry({ ledgerPath: input.ledgerPath, entry: { ...input.pending, type: 'deleted' } });
}

/** Phase 2 (rollback): cancel a previously fsynced pending deletion intent after a definite DB rollback. */
export function cancelPendingDeletion(input: { ledgerPath: string | null; pending: DeletionEntry }): void {
  if (input.pending.reason === 'recorded_later') return;
  recordDeletionEntry({
    ledgerPath: input.ledgerPath,
    entry: { ...input.pending, type: 'not_deleted', reason: 'not_deleted' },
  });
}

/** Record a deletion tombstone when missing (normal SQLite/direct deletion or crash-retry backfill). */
export function recordDeletionIfMissing(input: {
  ledgerPath: string | null;
  current: Row | undefined;
  userId: number;
  actorId: number | null;
  alreadyDeleted: boolean;
  logServerError: ErrorLogger;
}): DeletionEntry | undefined {
  if (!shouldSkipDeletionRecord(input)) return undefined;
  const entry: DeletionEntry = {
    type: 'deleted',
    userId: input.userId,
    createdAt: Number(input.current.created_at),
    reason: deletionReasonFor(input),
  };
  recordDeletionEntry({ ledgerPath: input.ledgerPath, entry });
  return entry;
}

/** Check whether a user row has already been converted to a deleted-* tombstone. */
export function isDeletedUserRow(row: Row | undefined): boolean {
  return Boolean(row && String(row.phone).startsWith('deleted-'));
}

/** Check whether a table exists in the current SQLite database or PostgreSQL search_path. */
export async function tableExists(db: Persistence, table: { name: string }): Promise<boolean> {
  if (db.backend === 'postgres') {
    return Boolean((await db.one('SELECT to_regclass(?) AS t', table.name))?.t);
  }
  return Boolean(await db.one("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?", table.name));
}

function withCheckedLedgerFd(ledgerPath: string, action: (fd: number) => void): void {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND
    | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const fd = openSync(ledgerPath, flags, 0o600);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.nlink !== 1) throw new Error('The deletion ledger must be a plain file');
    enforceLedgerPermissions({ fd, ledgerPath });
    action(fd);
  } finally {
    closeSync(fd);
  }
}

/** Verify the deletion ledger path is a plain 0600 writable file without appending a tombstone. */
export function validateDeletionLedgerPath(ledgerPath: string | null): void {
  if (!ledgerPath) return;
  withCheckedLedgerFd(ledgerPath, () => {});
}

function writeAllSync(fd: number, data: string): void {
  const buffer = Buffer.from(data, 'utf8');
  let offset = 0;
  while (offset < buffer.length) {
    const written = writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) throw new Error('Short write to deletion ledger');
    offset += written;
  }
}

/** Append and fsync a zero-PII deletion tombstone with strict plain-file and 0600 checks. */
export function recordDeletionEntry(write: LedgerWrite): void {
  if (!write.ledgerPath) return;
  withCheckedLedgerFd(write.ledgerPath, fd => {
    const line = JSON.stringify({ schemaVersion: 2, ...write.entry, deletedAt: Date.now() });
    writeAllSync(fd, `\n${line}`);
    fsyncSync(fd);
  });
}

function enforceLedgerPermissions(file: { fd: number; ledgerPath: string }): void {
  if (process.platform === 'win32') return;
  fchmodSync(file.fd, 0o600);
  if (process.getuid?.() === 0) {
    const folder = statSync(dirname(file.ledgerPath));
    fchownSync(file.fd, folder.uid, folder.gid);
  }
}

function loadLedgerLines(config: LedgerRead): string[] | null {
  if (existsSync(config.ledgerPath)) {
    return readFileSync(config.ledgerPath, 'utf8').split('\n');
  }
  if (config.requireExisting) {
    throw Object.assign(new Error(`Deletion ledger missing during backup restore: ${config.ledgerPath}`), { code: 'ENOENT' });
  }
  return null;
}

/** Parse full deletion ledger state, including unresolved 2-phase pending intents. */
export function readDeletionLedgerState(config: LedgerRead): LedgerState {
  const lines = loadLedgerLines(config);
  const states = new Map<string, LedgerEntryStatus>();
  if (lines) {
    for (const line of lines) {
      if (!line.trim()) continue;
      applyLedgerLine(states, { line, logServerError: config.logServerError, failOnCorrupt: config.failOnCorrupt });
    }
  }
  return {
    isDeleted: (user: Row) => states.get(`${user.id}:${user.created_at}`)?.status === 'deleted',
    isPending: (user: Row) => states.get(`${user.id}:${user.created_at}`)?.status === 'pending',
    hasPending: () => [...states.values()].some(entry => entry.status === 'pending'),
  };
}

/** Parse who left, keyed by userId and createdAt so reused IDs after restore cannot collide. */
export function readDeletionLedger(config: LedgerRead): (user: Row) => boolean {
  return readDeletionLedgerState(config).isDeleted;
}

function classifyLedgerEntry(parsed: Record<string, unknown>): LedgerEntryStatus {
  const attemptId = typeof parsed.attemptId === 'string' && parsed.attemptId ? parsed.attemptId : undefined;
  if (parsed.type === 'pending') return { status: 'pending', attemptId };
  if (parsed.type === 'deleted') return { status: 'deleted', attemptId };
  if (parsed.type === 'not_deleted' || parsed.reason === 'not_deleted') return { status: 'not_deleted', attemptId };
  return { status: 'deleted', attemptId };
}

function isStaleAttemptRollback(prev: LedgerEntryStatus, next: LedgerEntryStatus): boolean {
  if (next.status !== 'not_deleted') return false;
  if (!next.attemptId || !prev.attemptId) return false;
  return prev.status === 'pending' && next.attemptId !== prev.attemptId;
}

function shouldIgnoreLedgerTransition(prev: LedgerEntryStatus | undefined, next: LedgerEntryStatus): boolean {
  if (!prev) return false;
  if (prev.status === 'deleted') return next.status === 'pending' || (next.status === 'not_deleted' && Boolean(next.attemptId));
  return isStaleAttemptRollback(prev, next);
}

function applyLedgerLine(
  states: Map<string, LedgerEntryStatus>,
  input: { line: string; logServerError: ErrorLogger; failOnCorrupt?: boolean },
): void {
  try {
    const parsed = JSON.parse(input.line) as Record<string, unknown>;
    const { userId, createdAt } = parsed;
    if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(createdAt)) throw new Error('incomplete');
    const key = `${userId}:${createdAt}`;
    const next = classifyLedgerEntry(parsed);
    if (shouldIgnoreLedgerTransition(states.get(key), next)) return;
    states.set(key, next);
  } catch (error) {
    if (input.failOnCorrupt) {
      throw Object.assign(new Error('deletion_ledger_corrupt', { cause: error }), { code: 'DELETION_LEDGER_CORRUPT' });
    }
    input.logServerError('deletion_ledger_corrupt_line', error);
  }
}

/** Scrub personal fields from quotes belonging to deleted customers while keeping fares immutable. */
export async function scrubDeletedQuotesForDb(db: Persistence, scope?: { customerId?: number }): Promise<number> {
  const customerId = scope?.customerId;
  const target = customerId === undefined
    ? "customer_id IN (SELECT id FROM users WHERE phone LIKE 'deleted-%')"
    : 'customer_id = ?';
  const due = `SELECT id FROM quotes WHERE ${target} AND (contact <> '' OR pickup_note <> '' OR dropoff_note <> '' OR detail <> ''
    OR pickup_lat IS NOT NULL OR pickup_lng IS NOT NULL OR dropoff_lat IS NOT NULL OR dropoff_lng IS NOT NULL
    OR pickup_contact IS NOT NULL OR recipient_phone IS NOT NULL OR recipient_name IS NOT NULL OR itinerary_hash <> '')
    LIMIT 200`;
  const params = customerId === undefined ? [] : [customerId];
  if (db.backend === 'sqlite') {
    return Number((await db.run(`${SCRUB_QUOTES_SQL} WHERE id IN (${due})`, ...params)).changes);
  }
  const pgUpdate = SCRUB_QUOTES_SQL.replace('UPDATE quotes SET', 'UPDATE quotes q SET');
  return Number((await db.run(`WITH due AS (${due} FOR UPDATE SKIP LOCKED) ${pgUpdate} FROM due WHERE q.id = due.id`, ...params)).changes);
}

/** Determine the exact, truthful hold reason blocking account deletion, or null if eligible. */
export async function findErasureHold(deps: AccountErasureDeps, target: ErasureTarget): Promise<ErasureHoldReason | null> {
  const driverHold = await findDriverSettlementHold(deps, target);
  if (driverHold) return driverHold;
  if (await hasActiveOrderCustody(deps, target)) return 'active_orders';
  const reviewHold = await findOpenReviewHold({ db: deps.db, userId: target.userId });
  if (reviewHold) return reviewHold;
  const merchant = await inspectOwnedMerchant(deps, target);
  if (merchant.hold) return merchant.hold;
  if (deps.db.backend === 'postgres') {
    return findPostgresFinancialHold({ db: deps.db, userId: target.userId, merchantId: merchant.merchantId });
  }
  return null;
}

type ReviewCheck = { table: string; sql: string; args: (userId: number) => SQLInputValue[]; postgresOnly?: boolean };

const REVIEW_HOLD_CHECKS: ReviewCheck[] = [
  {
    table: 'order_disputes',
    sql: `SELECT 1 FROM order_disputes d
     LEFT JOIN orders o ON o.id = d.order_id
     WHERE d.status = 'open' AND (d.customer_id = ? OR o.driver_id = ?)
     LIMIT 1`,
    args: userId => [userId, userId],
  },
  {
    table: 'safety_incidents',
    sql: `SELECT 1 FROM safety_incidents s
     LEFT JOIN orders o ON o.id = s.order_id
     WHERE s.status <> 'resolved' AND (s.reporter_id = ? OR o.customer_id = ? OR o.driver_id = ?)
     LIMIT 1`,
    args: userId => [userId, userId, userId],
  },
  {
    table: 'support_cases',
    postgresOnly: true,
    sql: `SELECT 1 FROM support_cases c
     LEFT JOIN orders o ON o.id = c.order_id
     WHERE c.status NOT IN ('resolved','closed')
       AND (c.reporter_id = ? OR c.owner_id = ? OR o.customer_id = ? OR o.driver_id = ?)
     LIMIT 1`,
    args: userId => [userId, userId, userId, userId],
  },
];

async function findOpenReviewHold(scope: UserScope): Promise<ErasureHoldReason | null> {
  for (const check of REVIEW_HOLD_CHECKS) {
    if (check.postgresOnly && scope.db.backend !== 'postgres') continue;
    if (!(await tableExists(scope.db, { name: check.table }))) continue;
    if (await scope.db.one(check.sql, ...check.args(scope.userId))) return 'review_pending';
  }
  return null;
}

async function findDriverSettlementHold(deps: AccountErasureDeps, target: ErasureTarget): Promise<ErasureHoldReason | null> {
  const pending = await deps.cashSettlementPending(target.userId);
  if (pending) return pending;
  const pendingRemittance = await deps.db.one(
    "SELECT 1 FROM cash_entries WHERE driver_id = ? AND kind = 'remittance' AND status = 'pending' LIMIT 1",
    target.userId,
  );
  return pendingRemittance ? 'cash_outstanding' : null;
}

async function hasActiveOrderCustody(deps: AccountErasureDeps, target: ErasureTarget): Promise<boolean> {
  const row = await deps.db.one(
    `SELECT id FROM orders WHERE (customer_id = ? OR driver_id = ?) AND status IN ('requested','searching',${deps.activeSql}) LIMIT 1`,
    target.userId, target.userId,
  );
  return Boolean(row);
}

async function inspectOwnedMerchant(
  deps: AccountErasureDeps,
  target: ErasureTarget,
): Promise<{ merchantId: number | null; hold: ErasureHoldReason | null }> {
  if (!(await shopTables(deps.db))) return { merchantId: null, hold: null };
  const lockSql = deps.db.backend === 'postgres' ? ' FOR UPDATE' : '';
  const owned = await deps.db.one(`SELECT id FROM merchants WHERE owner_user_id = ?${lockSql}`, target.userId);
  if (!owned) return { merchantId: null, hold: null };
  const merchantId = Number(owned.id);
  const openShopOrder = await deps.db.one(
    `SELECT 1 FROM shop_orders s JOIN orders o ON o.id = s.order_id WHERE s.merchant_id = ? AND o.status IN ('requested','searching',${deps.activeSql}) LIMIT 1`,
    merchantId,
  );
  if (openShopOrder) return { merchantId, hold: 'active_orders' };
  const ledgerBalance = await deps.db.one(
    "SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE book = 'merchant' AND merchant_id = ?",
    merchantId,
  );
  if (Number(ledgerBalance?.n ?? 0) > 0) return { merchantId, hold: 'cash_outstanding' };
  return { merchantId, hold: null };
}

async function findPostgresFinancialHold(scope: UserScope): Promise<ErasureHoldReason | null> {
  if (await hasUnsettledCashReceipt(scope)) return 'cash_outstanding';
  if (await hasUnsettledMerchantCod(scope)) return 'cash_outstanding';
  if (await hasUnsettledPaymentIntent(scope)) return 'cash_outstanding';
  if (await hasUnsettledRefund(scope)) return 'cash_outstanding';
  if (await hasPendingFinancialApproval(scope)) return 'review_pending';
  return null;
}

async function hasUnsettledCashReceipt(scope: UserScope): Promise<boolean> {
  if (!(await tableExists(scope.db, { name: 'cash_receipts' }))) return false;
  return Boolean(await scope.db.one(
    "SELECT 1 FROM cash_receipts WHERE (driver_id = ? OR collector_id = ? OR customer_id = ?) AND status NOT IN ('settled','returned') LIMIT 1",
    scope.userId, scope.userId, scope.userId,
  ));
}

async function hasUnsettledMerchantCod(scope: UserScope): Promise<boolean> {
  if (!(await tableExists(scope.db, { name: 'merchant_cod' }))) return false;
  const userCod = await scope.db.one(
    `SELECT 1 FROM merchant_cod
     WHERE (collector_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))
       AND (status IN ('expected','partial','collected') OR collected_minor > remitted_minor)
     LIMIT 1`,
    scope.userId, scope.userId,
  );
  if (userCod) return true;
  if (scope.merchantId == null) return false;
  return Boolean(await scope.db.one(
    `SELECT 1 FROM merchant_cod
     WHERE order_id IN (SELECT order_id FROM shop_orders WHERE merchant_id = ?)
       AND (status IN ('expected','partial','collected') OR collected_minor > remitted_minor)
     LIMIT 1`,
    scope.merchantId,
  ));
}

async function hasUnsettledPaymentIntent(scope: UserScope): Promise<boolean> {
  if (!(await tableExists(scope.db, { name: 'payment_intents' }))) return false;
  return Boolean(await scope.db.one(
    `SELECT 1 FROM payment_intents
     WHERE (actor_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))
       AND status IN ('created','pending')
     LIMIT 1`,
    scope.userId, scope.userId,
  ));
}

async function hasUnsettledRefund(scope: UserScope): Promise<boolean> {
  if (!(await tableExists(scope.db, { name: 'refunds' }))) return false;
  return Boolean(await scope.db.one(
    `SELECT 1 FROM refunds
     WHERE (actor_id = ? OR intent_id IN (
       SELECT id FROM payment_intents WHERE actor_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?)
     )) AND status IN ('requested','approved')
     LIMIT 1`,
    scope.userId, scope.userId, scope.userId,
  ));
}

async function hasPendingFinancialApproval(scope: UserScope): Promise<boolean> {
  if (!(await tableExists(scope.db, { name: 'financial_approvals' }))) return false;
  const userApproval = await scope.db.one(
    "SELECT 1 FROM financial_approvals WHERE status = 'pending' AND subject_type IN ('user','driver','captain','cash_adjustment') AND subject_id = ? LIMIT 1",
    String(scope.userId),
  );
  if (userApproval) return true;
  if (scope.merchantId == null) return false;
  return Boolean(await scope.db.one(
    "SELECT 1 FROM financial_approvals WHERE status = 'pending' AND subject_type = 'merchant' AND subject_id = ? LIMIT 1",
    String(scope.merchantId),
  ));
}

/** Lock the customer and session rows in deleteAccount's order before committing an in-flight quote. */
export async function lockActiveCustomerForQuote(input: QuoteAuthLock): Promise<void> {
  if (!input.sessionHash) input.fail(401, 'unauthorized');
  if (input.db.backend === 'postgres') {
    await input.db.one('SELECT id FROM users WHERE id = ? FOR SHARE', input.userId);
    await input.db.one('SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash = ? FOR SHARE', input.userId, input.sessionHash);
  }
  const current = await input.recheck();
  if (!current || current.id !== input.userId) input.fail(401, 'unauthorized');
  if (current.role !== 'customer') input.fail(403, 'forbidden');
  if (current.status !== 'active') input.fail(403, 'account_pending');
}

/** Idempotently scrub all personal data, public links, tokens, retained copies, and sessions for one account. */
export async function scrubAccountData(deps: AccountErasureDeps, target: ErasureTarget): Promise<void> {
  const scope: UserScope = { db: deps.db, userId: target.userId };
  await scrubMerchantOwnership(scope);
  await scrubUserIdentity(deps, target);
  await scrubOrdersAndLinks(deps, target);
  await scrubPlacesAndSocial(scope);
  await scrubCredentialsAndPush(deps, target);
  await scrubVehiclesAndMessages(scope);
  await scrubRetainedCopiesAndSessions(scope);
}

async function scrubMerchantOwnership(scope: UserScope): Promise<void> {
  if (!(await shopTables(scope.db))) return;
  await deleteShopMedia(scope.db, scope.userId);
  const clearPayout = await payoutTermsReady(scope.db)
    ? `, payout_channel = NULL, payout_frequency = NULL, payout_min_agorot = NULL, payout_account_ref = NULL,
      payout_terms_verified_at = NULL, payout_terms_version = payout_terms_version + CASE WHEN payout_channel IS NULL THEN 0 ELSE 1 END`
    : '';
  await scope.db.run(
    `UPDATE merchants SET status = 'paused', phone = NULL, licence_no = '—', updated_at = ?${clearPayout}
      WHERE owner_user_id = ?`,
    Date.now(), scope.userId,
  );
  await scope.db.run(
    "UPDATE orders SET pickup_contact = '' WHERE id IN (SELECT s.order_id FROM shop_orders s JOIN merchants m ON m.id = s.merchant_id WHERE m.owner_user_id = ?)",
    scope.userId,
  );
}

async function scrubUserIdentity(deps: AccountErasureDeps, target: ErasureTarget): Promise<void> {
  const { db } = deps;
  const email = (await db.one('SELECT email FROM users WHERE id = ?', target.userId))?.email as string | null | undefined;
  await deps.forgetLoginThrottle(String(target.phone ?? ''), email?.toLowerCase());
  await db.run(
    `UPDATE users SET name = '—', phone = ?, email = NULL, phone_verified_at = NULL, email_verified_at = NULL, entra_oid = NULL,
      approved_at = NULL, consent_at = NULL, consent_version = NULL, password = '', status = 'blocked', vehicle = NULL, plate = NULL,
      heading_city = NULL, heading_until = NULL, captain_state = NULL WHERE id = ?`,
    `deleted-${target.userId}`, target.userId,
  );
  await db.run('DELETE FROM captain_profiles WHERE user_id = ?', target.userId);
  await forgetApplications(db, target.userId);
  await deps.forgetPhoneIdentity(target.userId, target.phone, target.actorId ?? null);
}

async function scrubOrdersAndLinks(deps: AccountErasureDeps, target: ErasureTarget): Promise<void> {
  const { db } = deps;
  const sharedOrders = await db.all('SELECT id FROM orders WHERE customer_id = ? AND share_token_hash IS NOT NULL', target.userId);
  await db.run(SCRUB_ORDERS_SQL, target.userId);
  for (const order of sharedOrders) deps.wakeOrderLive(Number(order.id), true);
  await db.run('DELETE FROM pickup_changes WHERE customer_id = ?', target.userId);
  if (await destinationAvailable(db)) {
    await db.run("UPDATE destination_changes SET original = '[]', dropoff_note = '', dropoff_lat = NULL, dropoff_lng = NULL WHERE customer_id = ?", target.userId);
  }
  await db.run('DELETE FROM order_offers WHERE driver_id = ?', target.userId);
  await revokeOpenDispatchOffers({ db, userId: target.userId });
}

async function revokeOpenDispatchOffers(scope: UserScope): Promise<void> {
  if (scope.db.backend !== 'postgres') return;
  if (!(await tableExists(scope.db, { name: 'dispatch_offers' }))) return;
  await scope.db.run(
    "UPDATE dispatch_offers SET state = 'revoked', responded_at = COALESCE(responded_at, ?) WHERE driver_id = ? AND state = 'open'",
    Date.now(), scope.userId,
  );
}

async function scrubPlacesAndSocial(scope: UserScope): Promise<void> {
  const { db, userId } = scope;
  const now = Date.now();
  await db.run('DELETE FROM driver_locations WHERE driver_id = ?', userId);
  await db.run('DELETE FROM saved_places WHERE user_id = ?', userId);
  if (await tableExists(db, { name: 'place_code_shares' })) {
    await db.run('DELETE FROM place_code_shares WHERE owner_user_id = ?', userId);
  }
  if (await pairBlocksTableReady(db)) {
    await db.run('DELETE FROM user_pair_blocks WHERE blocker_id = ? OR blocked_id = ?', userId, userId);
  }
  await db.run('DELETE FROM hidden_recipients WHERE user_id = ?', userId);
  await db.run(
    "INSERT INTO place_suggestion_audit (suggestion_id, actor_id, action, reason, created_at) SELECT id, NULL, 'hide', 'account_deleted', ? FROM place_suggestions WHERE author_id = ? AND status = 'pending'",
    now, userId,
  );
  await db.run(
    "UPDATE place_suggestions SET status = 'hidden', review_reason = 'account_deleted', name_ar = '—', name_en = '', phone = '', website = '', hours = '', note = '', lat = 0, lng = 0, reviewed_at = ?, updated_at = ? WHERE author_id = ? AND status = 'pending'",
    now, now, userId,
  );
  await db.run('UPDATE place_suggestions SET author_id = NULL WHERE author_id = ?', userId);
  await db.run('UPDATE place_suggestion_audit SET actor_id = NULL WHERE actor_id = ?', userId);
  await db.run('UPDATE place_withdrawals SET created_by = NULL WHERE created_by = ?', userId);
  await db.run('UPDATE place_withdrawals SET restored_by = NULL WHERE restored_by = ?', userId);
  await db.run('UPDATE place_withdrawal_audit SET actor_id = NULL WHERE actor_id = ?', userId);
}

async function scrubCredentialsAndPush(deps: AccountErasureDeps, target: ErasureTarget): Promise<void> {
  const { db } = deps;
  await db.run('DELETE FROM email_codes WHERE user_id = ?', target.userId);
  await retireFirebaseEmail(db, target.userId);
  await db.run('DELETE FROM recovery_email_proofs WHERE user_id = ?', target.userId);
  await db.run('DELETE FROM push_subscriptions WHERE user_id = ?', target.userId);
  await deps.deleteNativePushTokens('user_id = ?', target.userId);
  await scrubBackendPushAndGrants({ db, userId: target.userId });
}

async function scrubBackendPushAndGrants(scope: UserScope): Promise<void> {
  if (scope.db.backend === 'sqlite') {
    await scope.db.run('DELETE FROM push_outbox WHERE user_id = ?', scope.userId);
    return;
  }
  await purgePostgresOutbox(scope);
  await scrubPostgresPrivateObjects(scope);
}

async function purgePostgresOutbox(scope: UserScope): Promise<void> {
  if (!(await tableExists(scope.db, { name: 'outbox' }))) return;
  if (!(await tableExists(scope.db, { name: 'domain_events' }))) return;
  await scope.db.run(
    `DELETE FROM outbox
     WHERE status IN ('pending','processing')
       AND event_id IN (
         SELECT id FROM domain_events
         WHERE actor_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?)
       )`,
    scope.userId, scope.userId,
  );
}

async function scrubPostgresPrivateObjects(scope: UserScope): Promise<void> {
  if (await tableExists(scope.db, { name: 'private_object_reads' })) {
    await scope.db.run(
      'DELETE FROM private_object_reads WHERE subject_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?)',
      scope.userId, scope.userId,
    );
  }
  if (!(await tableExists(scope.db, { name: 'private_objects' }))) return;
  const now = Date.now();
  await scope.db.run(
    `UPDATE private_objects
     SET retention_until = LEAST(retention_until, ?), updated_at = ?
     WHERE (uploader_id = ? OR order_id IN (SELECT id FROM orders WHERE customer_id = ?))
       AND retention_until > ?
       AND order_id IN (SELECT id FROM orders WHERE status IN ('completed','cancelled','returned'))`,
    now, now, scope.userId, scope.userId, now,
  );
}

async function scrubVehiclesAndMessages(scope: UserScope): Promise<void> {
  const { db, userId } = scope;
  const now = Date.now();
  await scrubVehicles(scope, { now });
  await db.run('UPDATE referral_codes SET active = 0 WHERE user_id = ?', userId);
  await db.run("UPDATE checkpoint_reports SET note = '' WHERE reporter_id = ?", userId);
  await db.run('DELETE FROM checkpoint_confirmations WHERE user_id = ?', userId);
  await db.run("UPDATE order_messages SET body = '—' WHERE sender_id = ?", userId);
  await db.run("UPDATE support_messages SET body = '—' WHERE sender_id = ?", userId);
  await db.run("UPDATE support_threads SET status = 'closed', closed_at = ? WHERE user_id = ? AND status = 'open'", now, userId);
  await db.run("UPDATE order_disputes SET reason = '—' WHERE customer_id = ?", userId);
  await db.run("UPDATE safety_incidents SET note = '', lat = NULL, lng = NULL WHERE reporter_id = ?", userId);
}

async function scrubVehicles(scope: UserScope, clock: { now: number }): Promise<void> {
  if (scope.db.backend === 'sqlite') {
    await scope.db.run(
      `UPDATE driver_doc_vehicles SET plate = 'deleted-' || id, state = 'suspended', updated_at = ?
       WHERE plate NOT LIKE 'deleted-%' AND id IN (SELECT vehicle_id FROM driver_doc_eligibility WHERE driver_id = ?)`,
      clock.now, scope.userId,
    );
    return;
  }
  if (!(await measuredCapability(scope.db))) return;
  await scope.db.run(
    `UPDATE vehicles v SET plate = 'deleted-' || v.id, state = 'suspended', revision = v.revision + 1, updated_at = ?
     WHERE v.plate NOT LIKE 'deleted-%'
       AND v.id IN (SELECT vehicle_id FROM driver_vehicles WHERE driver_id = ? UNION SELECT vehicle_id FROM driver_eligibility WHERE driver_id = ?)
       AND NOT EXISTS (
         SELECT 1 FROM (SELECT driver_id, vehicle_id FROM driver_vehicles UNION SELECT driver_id, vehicle_id FROM driver_eligibility) d
         JOIN users u ON u.id = d.driver_id
         WHERE d.vehicle_id = v.id AND d.driver_id <> ? AND u.phone NOT LIKE 'deleted-%'
       )`,
    clock.now, scope.userId, scope.userId, scope.userId,
  );
}

async function scrubRetainedCopiesAndSessions(scope: UserScope): Promise<void> {
  if (scope.db.backend === 'postgres') {
    await scrubPostgresCommandResults(scope);
  }
  await scrubQuotesForCustomer(scope);
  await scope.db.run("DELETE FROM subscriptions WHERE user_id = ? AND status = 'pending'", scope.userId);
  await scope.db.run('DELETE FROM sessions WHERE user_id = ?', scope.userId);
}

async function scrubQuotesForCustomer(scope: UserScope): Promise<void> {
  if (scope.db.backend === 'postgres' && !(await quotesAvailable(scope.db))) return;
  while ((await scrubDeletedQuotesForDb(scope.db, { customerId: scope.userId })) === 200) {
    /* scrub in bounded batches */
  }
}

async function scrubPostgresCommandResults(scope: UserScope): Promise<void> {
  if (!(await tableExists(scope.db, { name: 'command_results' }))) return;
  await scope.db.run('DELETE FROM command_results WHERE actor_id = ?', scope.userId);
  await scope.db.run(
    `WITH order_replies AS MATERIALIZED (
      SELECT actor_id, command_id, CASE WHEN pg_input_is_valid(response, 'jsonb') THEN response::jsonb END AS body
      FROM command_results WHERE http_status = 200 AND response LIKE '%"pickupCity"%'
    )
    UPDATE command_results c SET response = json_build_object('redactedOrderId', o.id)::text
    FROM orders o JOIN order_replies r ON r.body ->> 'id' = o.id::text
    WHERE (o.customer_id = ? OR o.driver_id = ?) AND r.body ->> 'pickupCity' IS NOT NULL
      AND c.actor_id = r.actor_id AND c.command_id = r.command_id`,
    scope.userId, scope.userId,
  );
}

async function runRestoreReplay(
  deps: AccountErasureDeps,
  callbacks: ReplayCallbacks,
  state: LedgerState,
): Promise<number> {
  if (state.hasPending()) {
    throw Object.assign(new Error('deletion_ledger_pending_unresolved'), { code: 'DELETION_LEDGER_PENDING_UNRESOLVED' });
  }
  return replayRestoredBackup(deps, callbacks, state.isDeleted);
}

/** Replay the deletion ledger on startup after a SQLite or PostgreSQL backup restore, then reconcile tombstones. */
export async function replayDeletedAccounts(deps: AccountErasureDeps, callbacks: ReplayCallbacks): Promise<number> {
  const restored = await tableExists(deps.db, { name: 'deletion_replay' });
  if (!deps.ledgerPath) {
    if (restored) throw new Error('Deletion ledger path is required during backup restore');
    return 0;
  }
  let erased = 0;
  try {
    const state = readDeletionLedgerState({
      ledgerPath: deps.ledgerPath,
      logServerError: deps.logServerError,
      requireExisting: restored,
      failOnCorrupt: restored,
    });
    if (restored) erased = await runRestoreReplay(deps, callbacks, state);
    await reconcileLedgerEntries(deps, state);
  } catch (error) {
    if (restored) throw error;
    deps.logServerError('deletion_ledger_failed', error);
  }
  return erased;
}

async function replayRestoredBackup(
  deps: AccountErasureDeps,
  callbacks: ReplayCallbacks,
  left: (user: Row) => boolean,
): Promise<number> {
  let erased = 0;
  await callbacks.writeTransaction(async () => {
    await deps.serializePhoneIdentity();
    for (const user of await deps.db.all('SELECT id, phone, created_at FROM users ORDER BY id')) {
      if (!left(user)) continue;
      const userId = Number(user.id);
      const open = await deps.db.all(
        `SELECT id FROM orders WHERE (customer_id = ? OR driver_id = ?) AND status IN ('requested','searching',${deps.activeSql})`,
        userId, userId,
      );
      if (open.length) {
        console.error(`Wind API: orders ${open.map(o => o.id).join(', ')} are open for an account that was deleted later; support must close them`);
      }
      await callbacks.erase({ userId, phone: user.phone, actorId: null });
      if (!String(user.phone).startsWith('deleted-')) erased++;
    }
    await deps.db.run('DROP TABLE deletion_replay');
  });
  return erased;
}

async function reconcileLedgerEntries(deps: AccountErasureDeps, state: LedgerState): Promise<void> {
  for (const user of await deps.db.all('SELECT id, phone, created_at FROM users ORDER BY id')) {
    const gone = String(user.phone).startsWith('deleted-');
    if (state.isPending(user)) {
      console.error(`Wind API: account ${user.id} has an unresolved pending deletion intent in the ledger; reconcile before restoring`);
      continue;
    }
    if (gone && !state.isDeleted(user)) {
      recordDeletionEntry({
        ledgerPath: deps.ledgerPath,
        entry: { type: 'deleted', userId: Number(user.id), createdAt: Number(user.created_at), reason: 'recorded_later' },
      });
    }
    if (!gone && state.isDeleted(user)) {
      console.error(`Wind API: account ${user.id} is in the deletion ledger but still open; check whether its deletion finished`);
    }
  }
}
