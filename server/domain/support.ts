// In-app support inbox (owner decision 22 Nov 2026; SPEC-support-inbox.md). Customers, captains and shops write to Wind
// support inside the app; staff (admin, or a support-scoped staff member) answer, close and tag each conversation so the
// feedback rolls up into improvements. Additive module: the frozen main.ts route inventory requires new routes to own
// their declarations. One open thread per person; a message from someone with none opens one. Callers run under the HTTP
// envelope's transaction, which queuePush requires.
import type { SQLInputValue } from 'node:sqlite';
import { finishedStatuses, type User } from '../../src/model.ts';
import type { Row, WriteResult } from '../db/persistence.ts';

type Fail = (status: number, message: string) => never;
type Ctx = { user: User; params: string[]; body: Row; query: URLSearchParams };
type Register = (method: string, path: string, handler: (ctx: Ctx) => Promise<unknown>) => unknown;
type Deps = {
  one: (sql: string, ...args: SQLInputValue[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: SQLInputValue[]) => Promise<Row[]>;
  run: (sql: string, ...args: SQLInputValue[]) => Promise<WriteResult>;
  fail: Fail;
  text: (value: unknown, max: number, required?: boolean) => string;
  /** Admin role and the support (or platform admin) staff scope. */
  needSupport: (user: User, lock?: boolean) => Promise<void>;
  /** Rate limit by key: throws 429 when exceeded. */
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
  queuePush: (ids: number[], kind: 'support' | 'support_reply' | 'attention', order: number, path?: string) => Promise<void>;
  /** Inside a write's transaction: false once the account is deleted; on PostgreSQL also holds the user row (FOR KEY SHARE)
   *  so a deletion waits for the write to commit, and then blanks and closes it too. */
  holdPerson: (userId: number) => Promise<boolean>;
  /** Support staff to tell about a new conversation (support or platform scope, active). */
  staffIds: () => Promise<number[]>;
  /** True when the order's customer and driver are pair-blocked in either direction. */
  pairBlocked?: (orderId: number, driverId: number) => Promise<boolean>;
  /** Run writes in one transaction (BEGIN IMMEDIATE on SQLite serializes racing first messages). */
  tx: <T>(work: () => Promise<T>) => Promise<T>;
};
const uniqueViolation = (error: unknown) => {
  const e = error as { code?: unknown; message?: unknown };
  return e?.code === '23505' || e?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(String(e.message));
};

export const SUPPORT_TAGS = ['checkpoints', 'eta', 'pricing', 'captain', 'app_bug', 'payment', 'safety', 'other', 'lost_item'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_MAX = 1000;
const PAGE = 50;
const IMPROVEMENT_WINDOW = 30 * 86_400_000;
const LIST_PAGE = 100;
const LIST_MAX = 1000;
const HOUR = 3_600_000, DAY = 24 * HOUR;
const SLA_MS = HOUR;
const LOST_ITEM_WINDOW_MS = DAY;
const LOST_ITEM_EVENT = 'LOST_ITEM_REPORTED';

const contactWindowStart = (order: Row) => {
  const updated = Number(order.updated_at ?? 0);
  const completed = order.completed_at == null ? updated : Number(order.completed_at);
  return Math.min(updated, completed);
};

/** 0599123456 → 059 ••• 3456: lists never show a whole number (admin.md: full number on the person's page only). */
export const maskPhone = (phone: unknown) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length < 7 ? '•••' : `${digits.slice(0, 3)} ••• ${digits.slice(-4)}`;
};
const tagsOf = (value: unknown) => String(value ?? '').split(',').filter(Boolean);
const canonicalTags = (tags: string[]) => SUPPORT_TAGS.filter(tag => tags.includes(tag));
export const positiveId = (value: unknown) => {
  if (typeof value === 'string') {
    if (!/^[1-9]\d*$/.test(value)) return null;
  } else if (typeof value !== 'number') {
    return null;
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) return null;
  return id > 0 ? id : null;
};
const beforeOf = (value: string | null, fail: Fail) => value == null ? undefined : positiveId(value) ?? fail(400, 'invalid_input');
const requestIdOf = (value: unknown, fail: Fail) => {
  if (typeof value !== 'string' || !UUID.test(value)) fail(400, 'invalid_request_id');
  return value as string;
};
const parseTags = (value: unknown, fail: Fail) => {
  if (!Array.isArray(value)) fail(400, 'invalid_input');
  const list = value as unknown[];
  if (list.length > SUPPORT_TAGS.length) fail(400, 'invalid_input');
  if (!list.every(tag => (SUPPORT_TAGS as readonly string[]).includes(tag as string))) fail(400, 'invalid_input');
  return canonicalTags(list as string[]);
};
const slaOf = (t: Row, now: number) => {
  if (t.status !== 'open' || t.last_from !== 'user') return { waitingSince: null, dueAt: null, overdue: false };
  const waitingSince = Number(t.waiting_since ?? t.updated_at);
  const dueAt = waitingSince + SLA_MS;
  return { waitingSince, dueAt, overdue: now >= dueAt };
};
const threadView = (t: Row) => ({ id: t.id, status: t.status, orderId: t.order_id ?? null, lastFrom: t.last_from,
  createdAt: t.created_at, updatedAt: t.updated_at, closedAt: t.closed_at ?? null });
// Tags, closer identity, and SLA metadata are staff triage fields; never expose them to claimants.
const staffView = (t: Row, now = Date.now()) => ({ ...threadView(t), tags: tagsOf(t.tags),
  closedBy: t.closed_by ?? null, closedByName: t.closed_by_name ?? null, ...slaOf(t, now) });
const messageView = (m: Row, viewer: number, staff: boolean) => ({ id: m.id, fromStaff: !!m.from_staff, mine: m.sender_id === viewer, body: m.body,
  orderId: m.order_id ?? null, createdAt: m.created_at,
  ...(staff && m.from_staff ? { senderId: m.sender_id, senderName: m.sender_name ?? null } : {}) });
const personView = (r: Row, full: boolean) => ({ id: r.user_id, name: r.user_name, role: r.user_role, phone: full ? r.user_phone : maskPhone(r.user_phone) });
const threadWithPersonSql = `SELECT t.*, u.name user_name, u.role user_role, u.phone user_phone, cb.name closed_by_name
  FROM support_threads t JOIN users u ON u.id = t.user_id LEFT JOIN users cb ON cb.id = t.closed_by`;
const listOrderSql = (status: 'open' | 'closed') => status === 'open'
  ? "CASE WHEN t.last_from = 'user' THEN 0 ELSE 1 END, COALESCE(t.waiting_since, t.updated_at) ASC, t.id ASC"
  : 't.closed_at DESC, t.id DESC';

async function loadMessagePage(deps: Pick<Deps, 'all'>, threadId: number, viewer: number, before?: number, staff = false) {
  const cols = staff
    ? 'm.id, m.sender_id, m.from_staff, m.body, m.order_id, m.created_at, su.name sender_name'
    : 'm.id, m.sender_id, m.from_staff, m.body, m.order_id, m.created_at';
  const join = staff ? ' LEFT JOIN users su ON su.id = m.sender_id' : '';
  const args = before ? [threadId, before, PAGE + 1] : [threadId, PAGE + 1];
  const rows = await deps.all(`SELECT ${cols} FROM support_messages m${join} WHERE m.thread_id = ?
    ${before ? 'AND m.id < ?' : ''} ORDER BY m.id DESC LIMIT ?`, ...args);
  return { messages: rows.slice(0, PAGE).reverse().map(m => messageView(m, viewer, staff)), more: rows.length > PAGE };
}

async function resolveOwnOrder(deps: Pick<Deps, 'one' | 'fail'>, user: User, orderId: unknown) {
  if (orderId == null) return null;
  const id = positiveId(orderId) ?? deps.fail(400, 'invalid_input');
  const order = await deps.one(`SELECT o.id FROM orders o WHERE o.id = ? AND (o.customer_id = ? OR o.driver_id = ? OR EXISTS
    (SELECT 1 FROM shop_orders s JOIN merchants m ON m.id = s.merchant_id WHERE s.order_id = o.id AND m.owner_user_id = ?))`, id, user.id, user.id, user.id);
  return order ? id : deps.fail(404, 'not_found');
}

type LostItemOrder = { id: number; driverId: number | null };

async function resolveLostItemOrder(deps: Pick<Deps, 'one' | 'fail'>, user: User, orderId: unknown): Promise<LostItemOrder> {
  const id = positiveId(orderId) ?? deps.fail(400, 'invalid_input');
  // TRK-11: only the customer reports a lost item; the captain is the one told, never the reporter.
  const order = await deps.one('SELECT o.id, o.status, o.driver_id, o.updated_at, o.completed_at FROM orders o WHERE o.id = ? AND o.customer_id = ?', id, user.id);
  if (!order) return deps.fail(404, 'not_found');
  if (!finishedStatuses.includes(order.status as (typeof finishedStatuses)[number])) deps.fail(409, 'not_finished');
  if (Date.now() - contactWindowStart(order) > LOST_ITEM_WINDOW_MS) deps.fail(409, 'lost_item_window_closed');
  return { id, driverId: order.driver_id == null ? null : Number(order.driver_id) };
}

async function hasLostItemCase(deps: Pick<Deps, 'one'>, userId: number, orderId: number) {
  return !!await deps.one('SELECT 1 FROM security_events WHERE actor_id = ? AND order_id = ? AND action = ? LIMIT 1',
    userId, orderId, LOST_ITEM_EVENT);
}

async function recordLostItemCase(deps: Pick<Deps, 'run'>, userId: number, orderId: number, now: number) {
  await deps.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    userId, orderId, LOST_ITEM_EVENT, '{}', now);
}

async function shouldPushLostItemCaptain(deps: Pick<Deps, 'pairBlocked'>, userId: number, lostOrder: LostItemOrder) {
  if (lostOrder.driverId == null || lostOrder.driverId === userId) return false;
  return !(deps.pairBlocked && await deps.pairBlocked(lostOrder.id, lostOrder.driverId));
}

async function applyThreadTags(deps: Pick<Deps, 'one' | 'run' | 'fail'>, threadId: number, unique: string[], expectedUnique: string | null) {
  if (expectedUnique === null) {
    await deps.run('UPDATE support_threads SET tags = ? WHERE id = ?', unique.join(','), threadId);
    return;
  }
  const currentRaw = String((await deps.one('SELECT tags FROM support_threads WHERE id = ?', threadId))?.tags ?? '');
  if (canonicalTags(tagsOf(currentRaw)).join(',') !== expectedUnique) deps.fail(409, 'tags_changed');
  const changed = await deps.run('UPDATE support_threads SET tags = ? WHERE id = ? AND tags = ?', unique.join(','), threadId, currentRaw);
  if (!changed.changes) deps.fail(409, 'tags_changed');
}

function inboxRowView(r: Row, last: Row | undefined, now: number) {
  const order = r.order_id == null ? null : { id: r.order_id, service: r.order_service, status: r.order_status, from: r.order_from, to: r.order_to };
  // by code points, so an emoji is never cut in half
  const preview = last ? { body: Array.from(String(last.body)).slice(0, 140).join(''), fromStaff: !!last.from_staff, createdAt: last.created_at } : null;
  return { ...staffView(r, now), person: personView(r, false), waiting: r.last_from === 'user' && r.status === 'open', order, last: preview };
}

export function registerSupportRoutes(route: Register, deps: Deps) {
  const { one, all, run, fail } = deps;
  const page = (threadId: number, viewer: number, before?: number, staff = false) => loadMessagePage(deps, threadId, viewer, before, staff);
  const ownOrder = (user: User, orderId: unknown) => resolveOwnOrder(deps, user, orderId);
  const lostItemOrder = (user: User, orderId: unknown) => resolveLostItemOrder(deps, user, orderId);

  // ---------- the person ----------
  route('GET', '/api/support/thread', async ({ user, query }) => {
    const before = beforeOf(query.get('before'), fail);
    const thread = (await one("SELECT * FROM support_threads WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", user.id))
      ?? (await one('SELECT * FROM support_threads WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id));
    return thread ? { thread: threadView(thread), ...await page(thread.id, user.id, before) } : { thread: null, messages: [], more: false };
  });

  route('POST', '/api/support/messages', async ({ user, body }) => {
    const text = deps.text(body.body, MESSAGE_MAX);
    if (!text.trim()) fail(400, 'invalid_input');
    const requestId = requestIdOf(body.requestId, fail);
    if (body.topic !== undefined && body.topic !== 'lost_item') fail(400, 'invalid_input');
    const lostItem = body.topic === 'lost_item';
    const requestedOrder = body.orderId == null ? null : positiveId(body.orderId) ?? fail(400, 'invalid_input');
    // A resend after a lost reply replays instead of posting twice (checked before the order: it may no longer be theirs).
    const replay = async () => {
      const saved = await one('SELECT m.thread_id, m.body, m.order_id FROM support_messages m WHERE m.sender_id = ? AND m.request_id = ?', user.id, requestId);
      if (!saved) return null;
      if (saved.body !== text) fail(409, 'idempotency_conflict');
      if (requestedOrder !== null && (saved.order_id == null || Number(saved.order_id) !== requestedOrder)) fail(409, 'idempotency_conflict');
      const thread = (await one('SELECT * FROM support_threads WHERE id = ?', saved.thread_id))!;
      return { thread: threadView(thread), ...await page(thread.id, user.id) };
    };
    const earlier = await replay();
    if (earlier) return earlier;
    const orderId = lostItem ? (await lostItemOrder(user, requestedOrder)).id : await ownOrder(user, requestedOrder);
    await deps.limit(deps.limitKey(user.id), 20, 10 * 60_000);
    try { return await deps.tx(() => post(user, text, requestId, orderId, lostItem)); }
    catch (error) {
      // Two sends at once: the loser hit a unique index (same request id, or a second "first" thread). Replay or rejoin.
      if (!uniqueViolation(error)) throw error;
      return (await replay()) ?? deps.tx(() => post(user, text, requestId, orderId, lostItem));
    }
  });

  async function post(user: User, text: string, requestId: string, orderId: number | null, lostItem: boolean) {
    if (!await deps.holdPerson(user.id)) fail(401, 'unauthorized'); // the account was deleted while this send was in flight
    const lostOrder = lostItem ? await lostItemOrder(user, orderId) : null;
    const now = Date.now();
    let thread: Row | undefined;
    let opened = false;
    // Join the open conversation, or open one. Staff may close it between the read and the write (PostgreSQL): the guarded
    // update then changes nothing, and the message opens a fresh conversation instead of landing in a closed one.
    for (let attempt = 0; !thread && attempt < 2; attempt++) {
      const open = await one("SELECT * FROM support_threads WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", user.id);
      if (!open) {
        await run("INSERT INTO support_threads (user_id, order_id, status, tags, last_from, created_at, updated_at, waiting_since) VALUES (?, ?, 'open', '', 'user', ?, ?, ?)",
          user.id, orderId, now, now, now);
        thread = (await one("SELECT * FROM support_threads WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", user.id))!;
        opened = true;
      } else if ((await run(`UPDATE support_threads SET waiting_since = CASE WHEN last_from = 'user' AND waiting_since IS NOT NULL THEN waiting_since ELSE ? END,
        last_from = 'user', updated_at = ?, order_id = COALESCE(order_id, ?) WHERE id = ? AND status = 'open'`, now, now, orderId, open.id)).changes) thread = open;
    }
    if (!thread) return fail(409, 'try_again');
    // Re-read tags after the thread row lock (UPDATE above) so concurrent PostgreSQL sends serialize cleanly.
    const currentTags = lostOrder ? tagsOf((await one('SELECT tags FROM support_threads WHERE id = ?', thread.id))?.tags) : [];
    // One captain push per lost-item case across all threads for this customer and order (prevents spam after close/reopen).
    const newCase = !!lostOrder && !await hasLostItemCase(deps, user.id, lostOrder.id);
    // The message keeps its own order: a second order raised in the same conversation stays visible to staff.
    await run('INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at, request_id, order_id) VALUES (?, ?, 0, ?, ?, ?, ?)',
      thread.id, user.id, text, now, requestId, orderId);
    if (lostOrder) {
      const tags = SUPPORT_TAGS.filter(tag => tag === 'lost_item' || currentTags.includes(tag));
      await run('UPDATE support_threads SET tags = ? WHERE id = ?', tags.join(','), thread.id);
      if (newCase) {
        await recordLostItemCase(deps, user.id, lostOrder.id, now);
        // Reuse the existing 'support' push kind (preserving the locked push text budget and installed-client compatibility).
        if (await shouldPushLostItemCaptain(deps, user.id, lostOrder)) {
          await deps.queuePush([lostOrder.driverId!], 'support', lostOrder.id);
        }
      }
    }
    // A new conversation tells the staff once; follow-ups show in the inbox count instead of a push each.
    if (opened) await deps.queuePush((await deps.staffIds()).filter(id => id !== user.id), 'attention', 0, '/admin/support');
    const fresh = (await one('SELECT * FROM support_threads WHERE id = ?', thread.id))!;
    return { thread: threadView(fresh), ...await page(fresh.id, user.id) };
  }

  // ---------- staff ----------
  route('GET', '/api/admin/support', async ({ user, query }) => {
    await deps.needSupport(user);
    const status = query.get('status') === 'closed' ? 'closed' : 'open';
    const tag = query.get('tag');
    if (tag && !(SUPPORT_TAGS as readonly string[]).includes(tag)) fail(400, 'invalid_input');
    // ?limit= grows by LIST_PAGE when staff ask for more; the app re-queries the whole window on every poll, so rows never go
    // stale or repeat between pages.
    const limit = query.get('limit') == null ? LIST_PAGE : Number(query.get('limit'));
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIST_MAX) fail(400, 'invalid_input');
    const now = Date.now();
    // Open: waiting first, longest-waiting first (waiting_since: the first unanswered message). Closed: most recently closed
    // first. A theme filter matches the Improvements counts: every open conversation, or those closed in the last 30 days.
    const windowed = tag && status === 'closed';
    const rows = await all(`SELECT t.*, u.name user_name, u.role user_role, u.phone user_phone, cb.name closed_by_name, o.service order_service, o.status order_status,
      o.pickup_city order_from, o.dropoff_city order_to FROM support_threads t JOIN users u ON u.id = t.user_id LEFT JOIN users cb ON cb.id = t.closed_by
      LEFT JOIN orders o ON o.id = t.order_id
      WHERE t.status = ? ${tag ? "AND (',' || t.tags || ',') LIKE ?" : ''} ${windowed ? 'AND t.closed_at >= ?' : ''}
      ORDER BY ${listOrderSql(status)}
      LIMIT ?`, ...[status, ...(tag ? [`%,${tag},%`] : []), ...(windowed ? [now - IMPROVEMENT_WINDOW] : []), limit]);
    const lasts = rows.length ? await all(`SELECT thread_id, body, from_staff, created_at FROM support_messages WHERE id IN
      (SELECT MAX(id) FROM support_messages WHERE thread_id IN (${rows.map(() => '?').join(',')}) GROUP BY thread_id)`, ...rows.map(r => r.id as number)) : [];
    const lastBy = new Map(lasts.map(m => [m.thread_id, m]));
    return rows.map(r => inboxRowView(r, lastBy.get(r.id), now));
  });

  const staffThread = async (user: User, id: string) => {
    await deps.needSupport(user);
    const threadId = positiveId(id) ?? fail(404, 'not_found');
    return (await one(`${threadWithPersonSql} WHERE t.id = ?`, threadId)) ?? fail(404, 'not_found');
  };
  const detail = async (user: User, t: Row, before?: number) => {
    const order = t.order_id == null ? null : await one(`SELECT o.id, o.service, o.status, o.pickup_city, o.dropoff_city, d.name driver_name
      FROM orders o LEFT JOIN users d ON d.id = o.driver_id WHERE o.id = ?`, t.order_id);
    const history = await one('SELECT COUNT(*) n FROM orders WHERE customer_id = ? OR driver_id = ?', t.user_id, t.user_id);
    return { ...staffView(t), person: { ...personView(t, true), orders: Number(history?.n ?? 0) },
      order: order ? { id: order.id, service: order.service, status: order.status, from: order.pickup_city, to: order.dropoff_city, captain: order.driver_name ?? null } : null,
      ...await page(t.id, user.id, before, true) };
  };
  const reread = async (user: User, id: number) => detail(user, (await one(`${threadWithPersonSql} WHERE t.id = ?`, id))!);

  route('GET', '/api/admin/support/:id', async ({ user, params, query }) => detail(user, await staffThread(user, params[0]!), beforeOf(query.get('before'), fail)));

  route('POST', '/api/admin/support/:id/reply', async ({ user, params, body }) => {
    const t = await staffThread(user, params[0]!);
    const text = deps.text(body.body, MESSAGE_MAX);
    if (!text.trim()) fail(400, 'invalid_input');
    const requestId = requestIdOf(body.requestId, fail);
    const replay = async () => {
      const saved = await one('SELECT thread_id, body FROM support_messages WHERE sender_id = ? AND request_id = ?', user.id, requestId);
      if (!saved) return null;
      if (saved.thread_id !== t.id || saved.body !== text) fail(409, 'idempotency_conflict');
      return reread(user, t.id as number);
    };
    const earlier = await replay();
    if (earlier) return earlier;
    // Answering a closed conversation reopens it, unless the person has since opened another: answer that one instead.
    if (t.status === 'closed' && await one("SELECT id FROM support_threads WHERE user_id = ? AND status = 'open' AND id <> ?", t.user_id, t.id)) fail(409, 'already_open');
    const now = Date.now();
    try {
      // The thread row first, as a send does: its lock orders a reply and a racing message, so the waiting flag always matches
      // the author of the last message.
      await deps.tx(async () => {
        await deps.needSupport(user, true);
        // The account is gone (deletion closed the conversation and blanked their words): nobody would read the answer.
        if (!await deps.holdPerson(t.user_id as number)) fail(409, 'person_deleted');
        await run("UPDATE support_threads SET last_from = 'staff', waiting_since = NULL, updated_at = ?, status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ?", now, t.id);
        await run('INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at, request_id) VALUES (?, ?, 1, ?, ?, ?)', t.id, user.id, text, now, requestId);
        // Support inbox is account-wide at /support: never pass t.order_id here, or cross-profile / shop-linked order filters drop or misroute the reply.
        await deps.queuePush([t.user_id as number], 'support_reply', 0, '/support');
      });
    } catch (error) {
      if (!uniqueViolation(error)) throw error;
      // The same reply sent twice at once replays; otherwise the person opened a new conversation in the meantime.
      return (await replay()) ?? fail(409, 'already_open');
    }
    return reread(user, t.id as number);
  });

  route('POST', '/api/admin/support/:id/close', async ({ user, params, body }) => {
    const t = await staffThread(user, params[0]!);
    // `seen` (required) is the last message id on the closing screen: a message that arrived after it keeps the conversation
    // open. The check is a separate statement after the row lock, so on PostgreSQL it sees a message committed while the
    // close waited for that lock (a NOT EXISTS inside the UPDATE would read the older snapshot).
    const seen = Number(body.seen);
    if (body.seen == null || !Number.isSafeInteger(seen) || seen < 0) fail(400, 'invalid_input');
    await deps.tx(async () => {
      await deps.needSupport(user, true);
      const closed = await run("UPDATE support_threads SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ? AND status = 'open'", Date.now(), user.id, t.id);
      if (closed.changes && await one('SELECT id FROM support_messages WHERE thread_id = ? AND id > ? LIMIT 1', t.id, seen))
        fail(409, 'new_message'); // rolls the close back (covers both customer messages and racing staff replies)
    }); // no change: another staff member closed it a moment ago, which is the outcome asked for
    return reread(user, t.id as number);
  });

  route('POST', '/api/admin/support/:id/reopen', async ({ user, params }) => {
    const t = await staffThread(user, params[0]!);
    // One open thread per person: reopening an old one while a newer is open would split the conversation.
    if (await one("SELECT id FROM support_threads WHERE user_id = ? AND status = 'open' AND id <> ?", t.user_id, t.id)) fail(409, 'already_open');
    try {
      await deps.tx(async () => {
        await deps.needSupport(user, true);
        if (!await deps.holdPerson(t.user_id as number)) fail(409, 'person_deleted');
        await run("UPDATE support_threads SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ? AND status = 'closed'", t.id);
      });
    }
    catch (error) { if (uniqueViolation(error)) fail(409, 'already_open'); throw error; }
    return reread(user, t.id as number);
  });

  route('POST', '/api/admin/support/:id/tags', async ({ user, params, body }) => {
    const t = await staffThread(user, params[0]!);
    const unique = parseTags(body.tags, fail); // stable order, no duplicates
    const expectedUnique = body.expectedTags === undefined ? null : parseTags(body.expectedTags, fail).join(',');
    await deps.tx(async () => {
      await deps.needSupport(user, true);
      await applyThreadTags(deps, t.id as number, unique, expectedUnique);
    });
    return reread(user, t.id as number);
  });

  // The Improvements view: how many conversations carry each theme, counted over exactly the threads the list filter shows:
  // every open conversation, or those closed in the last 30 days.
  route('GET', '/api/admin/support/tags', async ({ user, query }) => {
    await deps.needSupport(user);
    const rows = query.get('status') === 'closed'
      ? await all("SELECT id, tags FROM support_threads WHERE status = 'closed' AND closed_at >= ? AND tags <> ''", Date.now() - IMPROVEMENT_WINDOW)
      : await all("SELECT id, tags FROM support_threads WHERE status = 'open' AND tags <> ''");
    return SUPPORT_TAGS.map(tag => ({ tag, count: rows.filter(r => tagsOf(r.tags).includes(tag)).length }));
  });

  /** A message Wind sends first (a refused application, for one), inside the caller's transaction. It joins the open conversation or
   *  opens one, so the person can answer it. A question of theirs that still waits for staff keeps waiting. */
  async function writeToPerson(userId: number, staffId: number, body: string) {
    if (!await deps.holdPerson(userId)) fail(409, 'person_deleted');
    const now = Date.now();
    const open = () => one("SELECT id FROM support_threads WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", userId);
    const thread = await open();
    if (thread) await run('UPDATE support_threads SET updated_at = ? WHERE id = ?', now, thread.id);
    else await run("INSERT INTO support_threads (user_id, order_id, status, tags, last_from, created_at, updated_at, waiting_since) VALUES (?, NULL, 'open', '', 'staff', ?, ?, NULL)",
      userId, now, now);
    await run('INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at) VALUES (?, ?, 1, ?, ?)', (thread ?? await open())!.id, staffId, body, now);
    await deps.queuePush([userId], 'support_reply', 0, '/support');
  }

  /** Someone has waited an hour or more for an answer (matching queue ordering when waiting_since is NULL). */
  const waitingLong = async (now: number) => !!await one(`SELECT 1 AS waiting FROM support_threads WHERE status = 'open' AND last_from = 'user'
    AND COALESCE(waiting_since, updated_at) BETWEEN ? AND ? LIMIT 1`, now - 3 * DAY, now - HOUR);
  /** Rings the staff again for messages nobody has answered: at most every three hours, for three days. The caller skips the night. */
  async function remindWaiting(now: number) {
    if (!await waitingLong(now)) return false; // no write lock on a quiet sweep
    return deps.tx(async () => {
      if (!await waitingLong(now)) return false;
      try { await deps.limit('support-reminder:system', 1, 3 * HOUR - 60_000); } catch { return false; }
      await deps.queuePush(await deps.staffIds(), 'attention', 0, '/admin/support');
      return true;
    });
  }
  return { writeToPerson, remindWaiting };
}
