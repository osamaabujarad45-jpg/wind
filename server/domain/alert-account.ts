// Administrators get no push in production, so one ordinary account's phone rings for safety reports instead. The owner names it
// on the Dashboard; WIND_ALERT_USER_ID stays the fallback for a server set up before that. Stored in `settings`: no migration.
import { normalizePhone } from '../../src/model.ts';
import type { User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

export const ALERT_SETTING_KEY = 'alertAccountId';
/** Blank is off, and a mistyped value is off too: a bad setting must not stop the server. */
export const alertAccountId = (setting = process.env.WIND_ALERT_USER_ID?.trim()) => setting && /^[1-9]\d{0,14}$/.test(setting) ? Number(setting) : null;

export type AlertProblem = 'not_set' | 'not_an_account' | 'missing' | 'administrator' | 'inactive' | 'no_notifications';
export type AlertState = { source: 'dashboard' | 'server' | null; accountId: number | null; name: string | null; phone: string | null; problem: AlertProblem | null };

export async function alertTarget(db: Pick<Persistence, 'one'>): Promise<{ source: AlertState['source']; id: number | null }> {
  const saved = Number((await db.one('SELECT value FROM settings WHERE key = ?', ALERT_SETTING_KEY))?.value ?? 0);
  if (saved > 0) return { source: 'dashboard', id: saved };
  return process.env.WIND_ALERT_USER_ID?.trim() ? { source: 'server', id: alertAccountId() } : { source: null, id: null };
}

type AlertProblemContext = {
  source: AlertState['source'];
  id: number | null;
  account: Row | undefined;
  reachable: (userId: number) => Promise<boolean>;
};

const resolveAlertProblem = async ({ source, id, account, reachable }: AlertProblemContext): Promise<AlertProblem | null> => {
  if (source === null) return 'not_set';
  if (id === null) return 'not_an_account';
  if (!account) return 'missing';
  if (account.role === 'admin') return 'administrator';
  if (account.status !== 'active') return 'inactive';
  if (await reachable(Number(account.id))) return null;
  return 'no_notifications';
};

/** `reachable` says whether this account has a phone or browser that a safety alert can ring. */
export async function alertState(db: Pick<Persistence, 'one'>, reachable: (userId: number) => Promise<boolean>): Promise<AlertState> {
  const { source, id } = await alertTarget(db);
  const account = id === null ? undefined : await db.one("SELECT id, name, phone, role, status FROM users WHERE id = ? AND phone NOT LIKE 'deleted-%'", id);
  const problem = await resolveAlertProblem({ source, id, account, reachable });
  return { source, accountId: id, name: account?.name ?? null, phone: account?.phone ?? null, problem };
}

type Register = (method: string, path: string, handler: (ctx: { user: User; body: Row }) => Promise<unknown>) => unknown;
type Deps = {
  db: Persistence;
  fail: (status: number, message: string) => never;
  needOwner: (user: User, lock?: boolean) => Promise<void>;
  state: () => Promise<AlertState>;
  ring: (accountId: number) => Promise<void>;
  limit: (user: User) => Promise<unknown>;
  tx: <T>(work: () => Promise<T>) => Promise<T>;
};

async function lockAlertTarget(db: Persistence) {
  if (db.backend === 'postgres') await db.one("SELECT pg_advisory_xact_lock(hashtextextended('wind:alert_account',0))");
  return alertTarget(db);
}

function checkAlertTarget(body: Row, current: Awaited<ReturnType<typeof alertTarget>>, fail: Deps['fail']) {
  if (body.expectedAccountId !== current.id || body.expectedSource !== current.source) fail(409, 'settings_changed');
}

function reachableAlertId(state: AlertState, fail: Deps['fail']) {
  if (state.problem || state.accountId === null) fail(409, 'alert_account_unreachable');
  return state.accountId;
}

async function requestedAlertId(db: Persistence, body: Row, fail: Deps['fail']) {
  if (body.phone === null) return null;
  const phone = normalizePhone(String(body.phone ?? '')) ?? fail(400, 'invalid_phone');
  const account = await db.one('SELECT id, role, status FROM users WHERE phone = ?', phone) ?? fail(404, 'alert_account_missing');
  if (account.role === 'admin') fail(409, 'alert_account_admin');
  if (account.status !== 'active') fail(409, 'alert_account_inactive');
  return Number(account.id);
}

async function storeAlertTarget(db: Persistence, id: number | null) {
  if (id === null) await db.run('DELETE FROM settings WHERE key = ?', ALERT_SETTING_KEY);
  else await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ALERT_SETTING_KEY, id);
}

export function registerAlertAccountRoutes(route: Register, { db, fail, needOwner, state, ring, limit, tx }: Deps) {
  route('GET', '/api/admin/alert-account', async ({ user }) => { await needOwner(user); return state(); });
  // A phone number names the account; null takes the Dashboard's choice away.
  route('POST', '/api/admin/alert-account', async ({ user, body }) => {
    await needOwner(user);
    await tx(async () => {
      await needOwner(user, true);
      const current = await lockAlertTarget(db);
      checkAlertTarget(body, current, fail);
      const id = await requestedAlertId(db, body, fail);
      await storeAlertTarget(db, id);
      await db.run("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'ALERT_ACCOUNT_CHANGED', ?, ?)",
        user.id, JSON.stringify({ before: current.id, after: id }), Date.now());
    });
    return state();
  });
  // A real alert, so the owner hears the phone before anyone depends on it.
  route('POST', '/api/admin/alert-account/test', async ({ user }) => {
    await needOwner(user);
    const accountId = reachableAlertId(await state(), fail);
    await limit(user);
    await tx(async () => {
      await needOwner(user, true);
      const target = await lockAlertTarget(db);
      if (target.id !== accountId) fail(409, 'alert_account_unreachable');
      await ring(reachableAlertId(await state(), fail));
    });
    return state();
  });
}
