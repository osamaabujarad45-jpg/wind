import { newRequestId } from './command-id.ts';
import { inProcess } from './serial-lock.ts';

// Unsent chat messages survive a lost reply and an app restart: each keeps the request id it was first sent with, so a
// resend is replayed by the server (order_messages.request_id) instead of posting twice.
export type Unsent = { requestId: string; orderId: number; assignment?: string; body: string; at: number; afterId: number | null };
export type ChatMessage = { id: number; mine: boolean; body: string; createdAt?: number };
// ponytail: a handful per account keeps the record small for SecureStore (some iOS releases refused ~2 KB+ values)
export const MAX_UNSENT = 5;
export const UNSENT_TTL_MS = 24 * 60 * 60_000; // the server keeps a chat open about a day after the trip
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;

/** The account's own slot: another account on the device never reads it, and sign-out removes it. */
export const outboxKey = (userId: number) => `chatOutbox.${userId}`;

/** A saved outbox: well-formed entries younger than a day (a damaged record must never block the chat). */
export function readOutbox(raw: unknown, now: number): Unsent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((u): u is Unsent => !!u && typeof u === 'object' && typeof u.requestId === 'string' && uuid.test(u.requestId) && id(u.orderId)
    && typeof u.body === 'string' && u.body.trim().length > 0 && u.body.length <= 500 && Number.isSafeInteger(u.at)
    && now - u.at < UNSENT_TTL_MS && (u.afterId === null || Number.isSafeInteger(u.afterId)))
    // A negative cursor cannot prove delivery. Keep the original request ID for a safe resend.
    .map(u => u.afterId !== null && u.afterId < 0 ? { ...u, afterId: null } : u);
}

function mergeOutbox(saved: Unsent[], live: Unsent[], now: number): Unsent[] {
  const merged = new Map<string, Unsent>();
  for (const entry of readOutbox(saved, now)) merged.set(entry.requestId, entry);
  for (const entry of readOutbox(live, now)) merged.set(entry.requestId, entry);
  return [...merged.values()];
}

/** The entry to send. Sending a text that is already waiting unsent for this order retries that entry (same id): a
 *  person repeating it is retrying, and the server then posts it once. A full outbox refuses rather than drop a text.
 *  `afterId` is the newest message id on screen when it was queued, or null when the history was not loaded. */
export function queue(list: Unsent[], orderId: number, body: string, now: number, afterId: number | null, assignment?: string): { list: Unsent[]; entry: Unsent } | null {
  const current = readOutbox(list, now);
  const existing = current.find(u => u.orderId === orderId && u.assignment === assignment && u.body === body);
  if (existing) return { list: current, entry: existing };
  if (current.length >= MAX_UNSENT) return null;
  const entry = { requestId: newRequestId(), orderId, body, at: now, afterId, ...(assignment ? { assignment } : {}) };
  return { list: [...current, entry], entry };
}

export const without = (list: Unsent[], requestId: string) => list.filter(u => u.requestId !== requestId);

/** A refusal of the message itself (chat closed, not yours, invalid): resending can never deliver it.
 *  401, timeouts and 5xx say nothing about an earlier attempt, so the message stays unsent. */
export const undeliverable = (error: unknown) => [400, 403, 404, 409].includes((error as { status?: number } | null)?.status ?? 0);

/** Entries the server already lists as mine, newer than every message that was on screen when they were queued: the
 *  reply was lost but the message landed. An earlier identical message never matches. When history had not loaded yet
 *  (`afterId === null`), reconcile only against a confirmed message stamped at or after the queued send time. */
const matchesAfter = (entry: Unsent, message: ChatMessage) =>
  entry.afterId !== null ? message.id > entry.afterId : typeof message.createdAt === 'number' && message.createdAt >= entry.at;

export function delivered(list: Unsent[], orderId: number, messages: ChatMessage[], assignment?: string) {
  return list.filter(u => u.orderId === orderId && u.assignment === assignment
    && messages.some(m => m.mine && m.body === u.body && matchesAfter(u, m)));
}

export type SendOutcome<T> = { state: 'sent'; list: Unsent[]; reply: T } | { state: 'full'; list: Unsent[] }
  | { state: 'refused' | 'unsent'; list: Unsent[]; error: unknown; durable: boolean };

/** Save, then send. `save` reports whether the record reached storage; a failure keeps the text in memory only.
 *  Pass `latest` so post-await updates apply against the live list instead of overwriting concurrent changes. */
export async function sendText<T>(o: { list: Unsent[]; orderId: number; assignment?: string; body: string; now?: number; afterId: number | null;
  latest?: () => Unsent[]; save: (list: Unsent[]) => Promise<boolean>; post: (entry: Unsent) => Promise<T> }): Promise<SendOutcome<T>> {
  const queued = queue(o.list, o.orderId, o.body, o.now ?? Date.now(), o.afterId, o.assignment);
  if (!queued) return { state: 'full', list: o.list };
  const durable = await o.save(queued.list); // before the request: a reply lost after this point is still recoverable
  const current = () => o.latest ? o.latest() : queued.list;
  try {
    const reply = await o.post(queued.entry);
    const list = without(current(), queued.entry.requestId);
    await o.save(list);
    return { state: 'sent', list, reply };
  } catch (error) {
    if (!undeliverable(error)) return { state: 'unsent', list: current(), error, durable };
    const list = without(current(), queued.entry.requestId);
    await o.save(list);
    return { state: 'refused', list, error, durable };
  }
}

/** Serialized writes, and none until the saved record has been read: a failed read must never be overwritten. */
type OutboxIO = {
  read: () => Promise<string | null>;
  write: (value: string | null) => Promise<void>;
  exclusive?: <T>(run: () => Promise<T>, lock?: string) => Promise<T>;
  canWrite?: () => Promise<boolean> | boolean;
};

export function outboxStore(io: OutboxIO, now: () => number, lockName = 'wind.chat.outbox') {
  let list: Unsent[] = [], ready = false, readFailed = false, active = true, generation = 0, tail: Promise<unknown> = Promise.resolve();
  let loading: Promise<Unsent[]> | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  const removed = new Set<string>();
  const knownOnDisk = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = () => { for (const listener of listeners) listener(); };
  const sameList = (a: Unsent[], b: Unsent[]) => JSON.stringify(a) === JSON.stringify(b);
  const exclusive = <T>(run: () => Promise<T>) => io.exclusive ? io.exclusive(run, lockName) : inProcess(lockName, run);
  const parse = (raw: string | null): unknown[] => {
    if (!raw) return [];
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value : [];
  };
  const requestIds = (raw: unknown[]) => new Set(raw.flatMap(value => {
    const requestId = value && typeof value === 'object' && typeof (value as { requestId?: unknown }).requestId === 'string'
      ? (value as { requestId: string }).requestId : null;
    return requestId && uuid.test(requestId) ? [requestId] : [];
  }));
  const encoded = (entries: Unsent[]) => entries.length ? JSON.stringify(entries) : null;
  const rememberRemoved = (previous: Unsent[], next: Unsent[]) => {
    const nextIds = new Set(next.map(entry => entry.requestId));
    for (const entry of previous) if (!nextIds.has(entry.requestId)) removed.add(entry.requestId);
    for (const entry of next) removed.delete(entry.requestId);
  };
  const scheduleExpiry = () => {
    if (expiryTimer !== null) clearTimeout(expiryTimer);
    if (!list.length) { expiryTimer = null; return; }
    const expiresAt = Math.min(...list.map(entry => entry.at + UNSENT_TTL_MS));
    const delay = Math.min(UNSENT_TTL_MS, Math.max(1_000, expiresAt - now()));
    expiryTimer = setTimeout(() => { expiryTimer = null; prune(); }, delay);
    (expiryTimer as unknown as { unref?: () => void }).unref?.();
  };
  const persist = async (nextList: Unsent[], removals: ReadonlySet<string>) => exclusive(async () => {
    if (!active) return { list, durable: false };
    if (io.canWrite && (!(await io.canWrite()) || !active)) return { list, durable: false };
    const raw = await io.read();
    if (!active) return { list, durable: false };
    if (io.canWrite && (!(await io.canWrite()) || !active)) return { list, durable: false };
    const parsed = parse(raw);
    const diskIds = requestIds(parsed);
    const effectiveRemovals = new Set(removals);
    for (const requestId of knownOnDisk) if (!diskIds.has(requestId)) {
      effectiveRemovals.add(requestId);
      removed.add(requestId);
    }
    const disk = readOutbox(parsed, now());
    const merged = mergeOutbox(disk, nextList, now()).filter(entry => !effectiveRemovals.has(entry.requestId));
    if (!active) return { list, durable: false };
    if (io.canWrite && (!(await io.canWrite()) || !active)) return { list, durable: false };
    await io.write(encoded(merged));
    if (!active) return { list, durable: true };
    knownOnDisk.clear();
    for (const entry of merged) knownOnDisk.add(entry.requestId);
    return { list: merged, durable: true };
  });
  const enqueueWrite = (nextList: Unsent[]): Promise<boolean> => {
    if (!active || !ready || readFailed) return Promise.resolve(false);
    const version = generation;
    const removals = new Set(removed);
    const write = tail.then(async () => {
      if (!active || version !== generation) return false;
      const result = await persist(nextList, removals);
      if (active && version === generation && sameList(nextList, list) && !sameList(result.list, list)) {
        list = result.list;
        publish();
        scheduleExpiry();
      }
      return result.durable;
    }, () => false).then(value => value, () => false);
    tail = write;
    return write;
  };
  const prune = (persist = true) => {
    const next = readOutbox(list, now());
    if (!sameList(next, list)) {
      rememberRemoved(list, next);
      list = next;
      publish();
      if (persist) void enqueueWrite(list);
    }
    scheduleExpiry();
    return list;
  };
  return {
    get list() { return list; },
    get ready() { return ready; },
    get readFailed() { return readFailed; },
    get active() { return active; },
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    async load() {
      if (!active) return list;
      if (loading) return loading;
      const prior = tail;
      const run = prior.then(async () => {
        if (!active) return list;
        const wasReadFailed = readFailed;
        try {
          await exclusive(async () => {
            if (!active) return;
            const raw = await io.read();
            if (!active) return;
            const parsed = parse(raw);
            const diskIds = requestIds(parsed);
            for (const requestId of knownOnDisk) if (!diskIds.has(requestId)) removed.add(requestId);
            for (const requestId of diskIds) knownOnDisk.add(requestId);
            const saved = readOutbox(parsed, now());
            const next = mergeOutbox(saved, list, now()).filter(entry => !removed.has(entry.requestId));
            const changed = !sameList(next, list);
            const serialized = encoded(next);
            const needsPersist = wasReadFailed || raw !== serialized;
            list = next;
            ready = true;
            readFailed = false;
            scheduleExpiry();
            if (changed) publish();
            let persisted = !needsPersist;
            if (needsPersist) {
              const writable = !io.canWrite || await io.canWrite();
              if (!active) return;
              if (writable) {
                await io.write(serialized);
                persisted = true;
              }
            }
            if (!active) return;
            if (persisted) {
              knownOnDisk.clear();
              for (const entry of next) knownOnDisk.add(entry.requestId);
            }
          });
        } catch {
          if (active) { ready = true; readFailed = true; prune(false); publish(); }
        } // unreadable: keep the chat usable in memory, retry the read later, and never overwrite unknown storage
        return list;
      });
      loading = run;
      tail = run.then(() => undefined, () => undefined);
      try { return await run; } finally { if (loading === run) loading = null; }
    },
    save(next: Unsent[]): Promise<boolean> {
      if (!active) return Promise.resolve(false);
      const normalized = readOutbox(next, now());
      rememberRemoved(list, normalized);
      for (const entry of normalized) if (!list.some(previous => previous.requestId === entry.requestId)) knownOnDisk.delete(entry.requestId);
      list = normalized;
      publish();
      scheduleExpiry();
      return enqueueWrite(list);
    },
    async clear(removeStored = true) {
      active = false;
      generation++;
      if (expiryTimer !== null) clearTimeout(expiryTimer);
      expiryTimer = null;
      removed.clear();
      readFailed = false;
      ready = false;
      list = [];
      publish();
      // Wait behind any write already in flight, then fence storage too. This prevents a late old-screen write from
      // resurrecting private text after sign-out removed the durable key.
      const purge = removeStored
        ? tail.then(() => exclusive(() => io.write(null)), () => exclusive(() => io.write(null))).then(() => undefined, () => undefined)
        : tail.then(() => undefined, () => undefined);
      tail = purge;
      await purge;
    },
  };
}

type OutboxStore = ReturnType<typeof outboxStore>;
const accountStores = new Map<string, OutboxStore>();
const accountRetirements = new Map<number, Promise<void>>();
const accountStoreKey = (userId: number, sessionRevision: number) => `${userId}:${sessionRevision}`;

/** All order screens for one signed-in account share one in-memory queue. Without this, navigating between two
 * mounted order screens lets a stale screen overwrite another order's durable pending message. */
export function accountOutboxStore(userId: number, io: OutboxIO, now: () => number, sessionRevision = 0) {
  const key = accountStoreKey(userId, sessionRevision);
  let store = accountStores.get(key);
  if (store?.active) return store;
  const retirement = accountRetirements.get(userId);
  if (retirement) {
    const gated = {
      read: async () => { await retirement; return io.read(); },
      write: async (value: string | null) => { await retirement; return io.write(value); },
      exclusive: async <T>(run: () => Promise<T>, lock?: string) => {
        await retirement;
        return io.exclusive ? io.exclusive(run, lock) : inProcess(lock ?? `wind.chat.outbox.${userId}`, run);
      },
      canWrite: async () => { await retirement; return io.canWrite ? io.canWrite() : true; },
    };
    store = outboxStore(gated, now, outboxKey(userId));
  } else {
    store = outboxStore(io, now, outboxKey(userId));
  }
  accountStores.set(key, store);
  return store;
}

/** Drop the in-memory queue and fence all writes from screens that belonged to a signed-out session. */
export async function clearAccountOutboxStore(userId: number, removeStored = true) {
  const previous = accountRetirements.get(userId) ?? Promise.resolve();
  const stores = [...accountStores.entries()].filter(([key, store]) => key.startsWith(`${userId}:`) && store.active);
  for (const [key, store] of stores) if (accountStores.get(key) === store) accountStores.delete(key);
  const retirements = stores.map(([, store]) => store.clear(removeStored));
  const purge = previous.catch(() => {}).then(() => Promise.all(retirements)).then(() => undefined, () => undefined);
  accountRetirements.set(userId, purge);
  try { await purge; } finally {
    if (accountRetirements.get(userId) === purge) accountRetirements.delete(userId);
  }
}

/** Drop this tab's memory after another tab changed credentials, while leaving the replacement account's saved key alone. */
export async function dropAccountOutboxStore(userId: number, purgeStored?: () => Promise<void>) {
  const previous = accountRetirements.get(userId) ?? Promise.resolve();
  const stores = [...accountStores.entries()].filter(([key, store]) => key.startsWith(`${userId}:`) && store.active);
  for (const [key, store] of stores) if (accountStores.get(key) === store) accountStores.delete(key);
  const retirements = stores.map(([, store]) => store.clear(false));
  const purge = previous.catch(() => {})
    .then(() => Promise.all(retirements))
    .then(() => purgeStored ? purgeStored().catch(() => {}) : undefined)
    .then(() => undefined, () => undefined);
  accountRetirements.set(userId, purge);
  try { await purge; } finally {
    if (accountRetirements.get(userId) === purge) accountRetirements.delete(userId);
  }
}
