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
export function registerAlertAccountRoutes(route: Register, { db, fail, needOwner, state, ring, limit, tx }: Deps) {
  route('GET', '/api/admin/alert-account', async ({ user }) => { await needOwner(user); return state(); });
  // A phone number names the account; null takes the Dashboard's choice away.
  route('POST', '/api/admin/alert-account', async ({ user, body }) => {
    await needOwner(user);
    await tx(async () => {
      await needOwner(user, true);
      let id: number | null = null;
      if (body.phone !== null) {
        const phone = normalizePhone(String(body.phone ?? '')) ?? fail(400, 'invalid_phone');
        const account = await db.one('SELECT id, role, status FROM users WHERE phone = ?', phone) ?? fail(404, 'alert_account_missing');
        if (account.role === 'admin') fail(409, 'alert_account_admin');
        if (account.status !== 'active') fail(409, 'alert_account_inactive');
        id = Number(account.id);
      }
      const { id: before } = await alertTarget(db);
      if (id === null) await db.run('DELETE FROM settings WHERE key = ?', ALERT_SETTING_KEY);
      else await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ALERT_SETTING_KEY, id);
      await db.run("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'ALERT_ACCOUNT_CHANGED', ?, ?)",
        user.id, JSON.stringify({ before, after: id }), Date.now());
    });
    return state();
  });
  // A real alert, so the owner hears the phone before anyone depends on it.
  route('POST', '/api/admin/alert-account/test', async ({ user }) => {
    await needOwner(user);
    const current = await state();
    if (current.problem || current.accountId === null) fail(409, 'alert_account_unreachable');
    await limit(user);
    await tx(async () => { await needOwner(user, true); await ring(current.accountId!); });
    return state();
  });
}
