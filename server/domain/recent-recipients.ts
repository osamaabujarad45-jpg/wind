import type { RecentRecipient, Role, User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

// SHIP-02 (REA ticket 03, owner decision G-S-01, 11 Dec 2026): a sender gets back the recipients of their OWN parcel
// orders of the last 30 days, name and phone, and can remove one for good. This is the sender's own data: the order API's
// contact window (partyPhones in server/main.ts) still governs what captains and other parties see, and is not touched.
// Additive module: the frozen installed-route inventory in docs/implementation/contracts/endpoints.json stays unchanged.
type Register = (method: string, path: string, handler: (ctx: { user: User; body: Row }) => Promise<unknown>) => unknown;

export const RECENT_RECIPIENT_DAYS = 30;
export const RECENT_RECIPIENT_LIMIT = 5;
const DAY = 86_400_000;
// Page size when scanning backwards until five distinct non-hidden phones are found or the 30-day window ends.
const SCAN = 200;

export type RecentRecipientDeps = {
  db: Persistence;
  need: (user: User, ...roles: Role[]) => void;
  needActive: (user: User) => void;
  limit: (key: string, maximum: number, windowMs: number) => Promise<void>;
  identityKey: (kind: string, value: string | number) => string;
  fail: (status: number, message: string) => never;
  normalizePhone: (value: string) => string | null;
  all: (sql: string, ...args: any[]) => Promise<Row[]>;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  run: (sql: string, ...args: any[]) => Promise<{ changes: number | bigint }>;
};

/** The caller's own recent recipients: parcel orders only, inside the window, distinct phones, newest first, removed ones out. */
export async function recentRecipients(deps: Pick<RecentRecipientDeps, 'all' | 'normalizePhone'>, userId: number, now = Date.now()): Promise<RecentRecipient[]> {
  const hidden = new Set((await deps.all('SELECT phone FROM hidden_recipients WHERE user_id = ?', userId)).map(row => String(row.phone)));
  const cutoff = now - RECENT_RECIPIENT_DAYS * DAY;
  const seen = new Set<string>(), out: RecentRecipient[] = [];
  let cursorAt: number | null = null, cursorId: number | null = null;
  while (out.length < RECENT_RECIPIENT_LIMIT) {
    const rows = await deps.all(`SELECT o.id, o.recipient_name, o.recipient_phone, o.created_at FROM orders o
      WHERE o.customer_id = ? AND o.service = 'parcel' AND o.created_at >= ? AND o.recipient_phone IS NOT NULL AND o.recipient_phone <> ''
        AND NOT EXISTS (SELECT 1 FROM hidden_recipients h WHERE h.user_id = o.customer_id AND h.phone = o.recipient_phone)
        ${cursorAt !== null ? 'AND (o.created_at < ? OR (o.created_at = ? AND o.id < ?))' : ''}
      ORDER BY o.created_at DESC, o.id DESC LIMIT ${SCAN}`,
      userId, cutoff, ...(cursorAt !== null ? [cursorAt, cursorAt, cursorId] : []));
    for (const row of rows) {
      const phone = deps.normalizePhone(String(row.recipient_phone));
      if (!phone || seen.has(phone) || hidden.has(phone)) continue;
      seen.add(phone);
      out.push({ name: String(row.recipient_name ?? '').trim().slice(0, 60), phone, lastUsedAt: Number(row.created_at) });
      if (out.length === RECENT_RECIPIENT_LIMIT) break;
    }
    if (rows.length < SCAN) break;
    const last = rows[rows.length - 1]!;
    cursorAt = Number(last.created_at);
    cursorId = Number(last.id);
  }
  return out;
}

export function registerRecentRecipientRoutes(route: Register, deps: RecentRecipientDeps): void {
  const owner = (user: User) => { deps.need(user, 'customer'); deps.needActive(user); };
  const inTx = async <T>(work: () => Promise<T>): Promise<T> => {
    if (deps.db.inTransaction) return work();
    await deps.db.exec(deps.db.backend === 'postgres' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try { const value = await work(); await deps.db.exec('COMMIT'); return value; }
    catch (error) { try { if (deps.db.inTransaction) await deps.db.exec('ROLLBACK'); } catch { /* owner rolls back */ } throw error; }
  };

  route('GET', '/api/me/recipients', async ({ user }) => {
    owner(user);
    await deps.limit(deps.identityKey('recent-recipients', user.id), 120, 10 * 60_000);
    return { recipients: await recentRecipients(deps, user.id) };
  });

  // Hidden for good: the phone is kept (normalized) only to keep it out of this account's suggestions. Idempotent.
  // Serialized against account deletion on the user row so a pre-deletion request cannot re-insert a scrubbed phone.
  route('POST', '/api/me/recipients/remove', async ({ user, body }) => {
    owner(user);
    await deps.limit(deps.identityKey('recent-recipients-remove', user.id), 30, 10 * 60_000);
    const phone = typeof body?.phone === 'string' ? deps.normalizePhone(body.phone) : null;
    if (!phone) deps.fail(400, 'invalid_phone');
    return inTx(async () => {
      const lockClause = deps.db.backend === 'postgres' ? ' FOR UPDATE' : '';
      const current = await deps.one(`SELECT role, status, phone FROM users WHERE id = ?${lockClause}`, user.id);
      const effectiveCustomer = !!current && (current.role === 'customer' || (user.accountMode === 'personal' && current.role === 'driver'));
      if (!effectiveCustomer || current.status !== 'active' || String(current.phone).startsWith('deleted-'))
        deps.fail(401, 'unauthorized');
      await deps.run(`INSERT INTO hidden_recipients (user_id, phone, hidden_at) VALUES (?, ?, ?)
        ON CONFLICT (user_id, phone) DO UPDATE SET hidden_at = excluded.hidden_at`, user.id, phone, Date.now());
      return { ok: true };
    });
  });
}
