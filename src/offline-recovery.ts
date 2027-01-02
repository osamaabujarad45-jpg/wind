import { apiSessionRevision, invalidateApiSessionActions, restoreServerOffset, serverOffset } from './api-client';
import { offlineSummary, readOfflineSummary } from './offline-summary';
import { recoveryStorage } from './recovery-storage';
import { storage } from './storage';
import { effectiveRuntime } from './runtime-config';
import type { AccountMode, Order, Role } from './model';
export type RecoveryActor = { id: number; role: Role; status: string };
let actor: RecoveryActor | null = null;
let shopMode = false;
let checkedRevision: number | undefined;
let unverified = false;
let cacheQueue: Promise<unknown> = Promise.resolve();
const isRecord = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === 'object' && raw !== null;
const isReadableRole = (role: Role) => role === 'customer' || role === 'driver';
const canRead = (owner: RecoveryActor) =>
  owner.status === 'active' && !shopMode && isReadableRole(owner.role);
const sameOwner = (owner: RecoveryActor, record: { actorId: number; role: Role }) =>
  record.actorId === owner.id && record.role === owner.role;
const matches = (owner: RecoveryActor, record: { actorId: number; role: Role }) =>
  canRead(owner) && sameOwner(owner, record);
// Display expiry can shrink on a live runtime override and grow again on cold boot. For scope verification
// consult the protected slot itself; its original envelope lifetime is enforced by recoveryStorage.read.
const isTombstone = (raw: Record<string, unknown>) =>
  Object.keys(raw).length === 1 && raw.invalidated === true;
const emptyScope = (raw: unknown): boolean =>
  raw === null || (isRecord(raw) && isTombstone(raw));
const matchesRawOwner = (owner: RecoveryActor, raw: Record<string, unknown>) =>
  raw.actorId === owner.id && raw.role === owner.role;
const belongsTo = (owner: RecoveryActor, raw: unknown): boolean =>
  isRecord(raw) && raw.schemaVersion === 1 && matchesRawOwner(owner, raw) && canRead(owner);
const isSameActor = (prev: RecoveryActor, next: RecoveryActor | null): boolean =>
  next !== null && next.id === prev.id && next.role === prev.role && next.status === prev.status;
const actorChanged = (next: RecoveryActor | null, shop: boolean): boolean =>
  actor !== null && (!isSameActor(actor, next) || shop !== shopMode);
const isCurrentScope = (scope: { revision: number; next: RecoveryActor; shop: boolean }): boolean =>
  scope.revision === apiSessionRevision() && shopMode === scope.shop && isSameActor(scope.next, actor);
const serverNow = () => Date.now() + serverOffset();
const offlineTtl = (now: number) => effectiveRuntime(now).values.offlineMaxAgeMs;
async function readIncompatibleScope(next: RecoveryActor): Promise<boolean> {
  try {
    const raw = await recoveryStorage.read('summary');
    return !emptyScope(raw) && !belongsTo(next, raw);
  } catch { /* Unreadable is unknown, never verification. */ return true; }
}
async function writeSummaryMarker(marker: { invalidated: true } | null, current: () => boolean): Promise<boolean> {
  try {
    await recoveryStorage.write('summary', marker, marker ? offlineTtl(serverNow()) : 0);
    if (!current()) return false;
    return emptyScope(await recoveryStorage.read('summary'));
  } catch { /* Fail closed unless one operation can be verified. */ return false; }
}
async function clearIncompatibleScope(current: () => boolean): Promise<void> {
  // Atomic replacement and deletion are distinct SecureStore operations. A verified tombstone keeps a
  // fresh process safe even if deletion is unavailable; the second operation also covers failed replacement.
  for (const marker of [{ invalidated: true as const }, null]) {
    if (!current()) return;
    if (await writeSummaryMarker(marker, current)) return;
  }
  if (current()) throw new Error('offline_scope_not_saved');
}
async function reconcileActorScope(scope: { revision: number; next: RecoveryActor; shop: boolean }): Promise<void> {
  const current = () => isCurrentScope(scope);
  if (!current() || checkedRevision === scope.revision) return;
  const incompatible = await readIncompatibleScope(scope.next);
  if (!current()) return;
  if (incompatible) await clearIncompatibleScope(current);
  if (current()) { checkedRevision = scope.revision; unverified = false; }
}
function clearActorState() {
  checkedRevision = undefined; unverified = false;
}
export function configureRecoveryActor(next: RecoveryActor | null, mode?: AccountMode) {
  const shop = mode === 'shop';
  if (actorChanged(next, shop)) invalidateApiSessionActions();
  actor = next; shopMode = shop;
  const revision = apiSessionRevision();
  if (!next) { clearActorState(); return; }
  if (checkedRevision === revision) return;
  unverified = true;
  // A profile switch can retain the same credential. Invalidate an incompatible persisted summary before
  // the next cold launch (which has no /me when offline), but never discard a matching account's orders.
  const run = cacheQueue.then(() => reconcileActorScope({ revision, next, shop }));
  cacheQueue = run.catch(() => { console.warn('wind.offline-summary.reconcile: scope_not_saved'); });
  return run;
}
// Many phones here run an hour off (the clock set by hand around a summer-time change). Records are stamped in server time, so a
// launch without network would read its own as written in the future, or long expired, and delete them.
const CLOCK = 'clockOffset';
let keptOffset: number | undefined;
async function restoreClock() {
  if (keptOffset !== undefined) return;
  const saved = Number(await storage.get(CLOCK).catch(() => null)); // null reads as 0: no difference known
  if (keptOffset !== undefined) return;
  keptOffset = saved;
  restoreServerOffset(saved);
}
const isClockUnchanged = (offset: number) =>
  keptOffset !== undefined && Math.abs(offset - keptOffset) <= 5_000;
async function keepClock() {
  const offset = serverOffset();
  if (isClockUnchanged(offset)) return;
  keptOffset = offset;
  await storage.set(CLOCK, offset ? String(offset) : null).catch(() => {});
}
async function storedOfflineSummary() {
  await restoreClock();
  const now = serverNow();
  return readOfflineSummary(await recoveryStorage.read('summary'), now, offlineTtl(now));
}
const isRevisionOpen = (revision: number) => !unverified && revision === apiSessionRevision();
const isVisibleSummary = (revision: number, summary: Awaited<ReturnType<typeof storedOfflineSummary>>): boolean =>
  isRevisionOpen(revision) && (!(summary && actor) || matches(actor, summary));
export async function savedOfflineSummary() {
  const revision = apiSessionRevision();
  await cacheQueue;
  if (!isRevisionOpen(revision)) return null;
  const previous = await storedOfflineSummary();
  return isVisibleSummary(revision, previous) ? previous : null;
}
type StoredSummary = NonNullable<Awaited<ReturnType<typeof storedOfflineSummary>>>;
const isCurrentWriter = (writer: { owner: RecoveryActor; revision: number }): boolean =>
  writer.revision === apiSessionRevision() && actor !== null && sameOwner(actor, { actorId: writer.owner.id, role: writer.owner.role });
const isRetainable = (previous: StoredSummary | null, owner: RecoveryActor, now: number): previous is StoredSummary =>
  previous !== null && sameOwner(owner, previous) && now - previous.savedAt <= 30 * 60_000;
function retainedOrders(params: { orders: Order[]; previous: StoredSummary | null; owner: RecoveryActor; now: number; replace: boolean }) {
  const { orders, previous, owner, now, replace } = params;
  if (replace || !isRetainable(previous, owner, now)) return [];
  const changed = new Set(orders.map(order => order.id));
  // Orders missing from this fetch are kept only briefly: their status may have moved on without us.
  return previous.orders.filter(order => !changed.has(order.id));
}
const mergeSavedAt = (newest: number, previous: StoredSummary | null, keptCount: number) =>
  keptCount && previous ? Math.min(newest, previous.savedAt) : newest;
async function persistOrderSummaries(params: { owner: RecoveryActor; revision: number; orders: Order[]; replace: boolean }) {
  const { owner, revision, orders, replace } = params;
  if (!isCurrentWriter({ owner, revision }) || unverified) return;
  const previous = await storedOfflineSummary().catch(() => null);
  await keepClock();
  if (!isCurrentWriter({ owner, revision })) return;
  const now = serverNow();
  const newest = offlineSummary(owner.id, owner.role, orders, now);
  const retained = retainedOrders({ orders, previous, owner, now, replace });
  newest.orders = [...newest.orders, ...retained].slice(0, 3);
  newest.savedAt = mergeSavedAt(newest.savedAt, previous, retained.length);
  await recoveryStorage.write('summary', newest, offlineTtl(now));
}
const formatSaveWarning = (error: unknown) =>
  `wind.offline-summary.save: ${(error as Error)?.message ?? 'unknown'}`;
export function cacheOrderSummaries(orders: Order[], replace = false) {
  const owner = actor, revision = apiSessionRevision();
  if (!owner) { console.warn('wind.offline-summary.save: no_actor'); return; }
  if (!canRead(owner)) return;
  const run = cacheQueue.then(() => persistOrderSummaries({ owner, revision, orders, replace }));
  // A failed save leaves the offline screen empty, so it must not be silent: the code only, never the data (C-01).
  cacheQueue = run.catch(error => { console.warn(formatSaveWarning(error)); });
  return cacheQueue;
}
