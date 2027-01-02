// T25: administrator resolution for pending cash handovers (additive module: the frozen main.ts route
// inventory requires new routes to own their declarations). A pending handover its driver cannot confirm (blocked,
// gone) stays resolvable. A disputed one is final and moves no money:
// the office records a corrected remittance.
// Every resolution names its actor, reason and optional evidence reference, and the CAS shares the driver's own
// predicate so a double tap or a racing driver decision moves
// the entry exactly once. Callers run under the HTTP envelope's transaction, which queuePush requires.
import type { SQLInputValue } from 'node:sqlite';
import type { User } from '../../src/model.ts';
import type { Row, WriteResult } from '../db/persistence.ts';
import { holdsPhoneNumber } from './phone-identity.ts';

// Clean structured office/safe receipt IDs (e.g. SAFE-2026-114) contain year+sequence digits;
// all other evidenceRef values run through the full holdsPhoneNumber detector (landlines, international, Arabic-Indic, fullwidth).
const STRUCTURED_RECEIPT_REF = /^[A-Za-z]{2,12}-(?:19|20)\d{2}-\d{1,6}$/;

type Fail = (status: number, message: string) => never;
type RouteContext = { user: User; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: RouteContext) => Promise<unknown>) => unknown;
type Deps = {
  one: (sql: string, ...args: SQLInputValue[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: SQLInputValue[]) => Promise<Row[]>;
  run: (sql: string, ...args: SQLInputValue[]) => Promise<WriteResult>;
  fail: Fail;
  need: (user: User, role: 'admin') => void;
  text: (value: unknown, max: number, required?: boolean) => string;
  cashEntry: (r: Row) => Row;
  // T30: a resolution that confirms the handover settles it in the same envelope transaction.
  postCashJournal: (entryId: number) => Promise<void>;
  lockCashDriver: (driverId: number) => Promise<void>;
  balance: (driverId: number) => Promise<{ owedCents: number; pendingCents: number }>;
  settle: <T>(work: () => Promise<T>) => Promise<T>;
  needCashFinance: (user: User, lock?: boolean) => Promise<void>;
  uuid: RegExp;
  queuePush: (ids: number[], kind: 'cash', order: number, path?: string) => Promise<void>;
};

const manual = "kind = 'adjustment' AND amount_cents > 0 AND order_id IS NULL AND (source IS NULL OR source = 'payout')";

const findReversal = async (deps: Deps, entryId: number) => {
  const events = await deps.all("SELECT detail FROM security_events WHERE action = 'CASH_REVERSED'");
  for (const event of events) {
    try {
      const detail = JSON.parse(String(event.detail));
      if (Number(detail.entryId) === entryId) return Number(detail.reversalId);
    } catch { /* malformed audit rows do not match a reversal */ }
  }
  return null;
};

const readReversalMap = async (deps: Deps) => {
  const events = await deps.all("SELECT detail FROM security_events WHERE action = 'CASH_REVERSED'");
  const reversals = new Map<number, number>();
  for (const event of events) {
    try {
      const detail = JSON.parse(String(event.detail));
      if (!Number.isSafeInteger(Number(detail.entryId))) continue;
      if (!Number.isSafeInteger(Number(detail.reversalId))) continue;
      reversals.set(Number(detail.entryId), Number(detail.reversalId));
    } catch { /* malformed audit rows do not match a reversal */ }
  }
  return reversals;
};

type ResolveInput = { decision: 'confirm' | 'dispute'; reason: string; evidenceRef: string | null };
const validateResolveInput = (deps: Deps, body: Row): ResolveInput => {
  if (!['confirm', 'dispute'].includes(body.decision)) deps.fail(400, 'invalid_input');
  const decision = body.decision as ResolveInput['decision'];
  const reason = deps.text(body.reason, 500);
  if (reason.length < 5) deps.fail(400, 'invalid_input');
  if (holdsPhoneNumber(reason)) deps.fail(400, 'invalid_input');
  const evidenceRef = body.evidenceRef == null ? null : deps.text(body.evidenceRef, 200);
  if (!evidenceRef) return { decision, reason, evidenceRef };
  if (STRUCTURED_RECEIPT_REF.test(evidenceRef)) return { decision, reason, evidenceRef };
  if (holdsPhoneNumber(evidenceRef)) deps.fail(400, 'invalid_input');
  return { decision, reason, evidenceRef };
};

const handleResolveCash = async (deps: Deps, ctx: RouteContext): Promise<unknown> => deps.settle(async () => {
  const { user, params, body } = ctx;
  deps.need(user, 'admin');
  await deps.needCashFinance(user, true);
  const { decision, reason, evidenceRef } = validateResolveInput(deps, body);
  const entry = (await deps.one("SELECT * FROM cash_entries WHERE id = ? AND kind = 'remittance'", Number(params[0]))) ?? deps.fail(404, 'not_found');
  await deps.lockCashDriver(entry.driver_id);
  if (!(await deps.run("UPDATE cash_entries SET status = ?, decided_at = ?, resolved_by = ?, resolution_note = ? WHERE id = ? AND status = 'pending'",
    decision === 'confirm' ? 'confirmed' : 'disputed', Date.now(), user.id,
    evidenceRef ? `${reason} | evidence: ${evidenceRef}` : reason, entry.id)).changes)
    deps.fail(409, 'already_decided');
  await deps.queuePush([entry.driver_id as number], 'cash', 0, '/driver/earnings');
  if (decision === 'confirm') await deps.postCashJournal(entry.id as number);
  return deps.cashEntry((await deps.one('SELECT * FROM cash_entries WHERE id = ?', entry.id))!);
});

type ReverseInput = { reason: string; requestId: string };
const validateReverseInput = (deps: Deps, body: Row): ReverseInput => {
  const reason = deps.text(body.reason, 500);
  if (reason.length < 5) deps.fail(400, 'invalid_input');
  if (holdsPhoneNumber(reason)) deps.fail(400, 'invalid_input');
  if (typeof body.requestId !== 'string') deps.fail(400, 'invalid_request_id');
  if (!deps.uuid.test(body.requestId)) deps.fail(400, 'invalid_request_id');
  return { reason, requestId: body.requestId };
};

const handleReverseCash = async (deps: Deps, ctx: RouteContext): Promise<unknown> => deps.settle(async () => {
  const { user, params, body } = ctx;
  deps.need(user, 'admin');
  await deps.needCashFinance(user, true);
  const { reason, requestId } = validateReverseInput(deps, body);
  const entry = (await deps.one(`SELECT * FROM cash_entries WHERE id = ? AND ${manual}`, Number(params[0]))) ?? deps.fail(404, 'not_found');
  await deps.lockCashDriver(entry.driver_id);
  const done = await findReversal(deps, Number(entry.id));
  const saved = await deps.one('SELECT * FROM cash_entries WHERE request_id = ?', requestId);
  // The same press sent again after a lost reply reads back the entry it already made.
  if (saved) {
    if (Number(saved.id) === done && saved.recorded_by === user.id) return deps.cashEntry(saved);
    deps.fail(409, 'idempotency_conflict');
  }
  if (done !== null) deps.fail(409, 'cash_already_reversed');
  if (!(await deps.one("SELECT 1 FROM users WHERE id = ? AND role = 'driver' AND phone NOT LIKE 'deleted-%'", entry.driver_id))) deps.fail(404, 'not_found');
  // Taking back a charge or a payout both lower what the captain owes, so neither may fall below a handover still waiting.
  const { owedCents, pendingCents } = await deps.balance(entry.driver_id);
  if (pendingCents > 0 && owedCents - pendingCents < Number(entry.amount_cents)) deps.fail(409, 'remittance_pending');
  const now = Date.now();
  const id = Number((await deps.run(`INSERT INTO cash_entries (driver_id, kind, amount_cents, note, status, recorded_by, created_at, request_id)
    VALUES (?, 'adjustment', ?, ?, 'confirmed', ?, ?, ?)`, entry.driver_id, -Number(entry.amount_cents), reason, user.id, now, requestId)).lastInsertRowid);
  await deps.run("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'CASH_REVERSED', ?, ?)",
    user.id, JSON.stringify({ entryId: Number(entry.id), reversalId: id, reason }), now);
  await deps.queuePush([entry.driver_id as number], 'cash', 0, '/driver/earnings');
  await deps.postCashJournal(id);
  return deps.cashEntry((await deps.one('SELECT * FROM cash_entries WHERE id = ?', id))!);
});

export function registerCashOpsRoutes(route: Register, deps: Deps): void {
  route('GET', '/api/admin/cash/pending', async ({ user }) => {
    deps.need(user, 'admin');
    await deps.needCashFinance(user);
    return (await deps.all(`SELECT c.*, u.name user_name, u.phone user_phone, u.status user_status FROM cash_entries c JOIN users u ON u.id = c.driver_id
      WHERE c.kind = 'remittance' AND c.status = 'pending' ORDER BY c.id DESC LIMIT 100`))
      .map(r => ({ ...deps.cashEntry(r), userName: r.user_name, userPhone: r.user_phone, userStatus: r.user_status }));
  });

  route('POST', '/api/admin/cash/:id/resolve', ctx => handleResolveCash(deps, ctx));

  // A charge or payout typed for the wrong captain or amount is taken back whole by one entry of the opposite sign that names it.
  // It forgives nothing: the captain's balance returns to where it was, so it needs no second approver, unlike a credit typed on
  // its own. The audit row links the two entries, and both stay on the captain's statement.
  route('GET', '/api/admin/cash/:id/adjustments', async ({ user, params }) => {
    deps.need(user, 'admin');
    await deps.needCashFinance(user);
    const rows = await deps.all(`SELECT * FROM cash_entries WHERE driver_id = ? AND ${manual} ORDER BY id DESC LIMIT 20`, Number(params[0]));
    const reversals = await readReversalMap(deps);
    return rows.map(row => ({ ...deps.cashEntry(row), reversedBy: reversals.get(Number(row.id)) ?? null }));
  });
  route('POST', '/api/admin/cash/:id/reverse', ctx => handleReverseCash(deps, ctx));
}
