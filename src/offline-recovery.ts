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
const canRead = (owner: RecoveryActor) => owner.status === 'active' && !shopMode && (owner.role === 'customer' || owner.role === 'driver');
const matches = (owner: RecoveryActor, record: { actorId: number; role: Role }) =>
  canRead(owner) && record.actorId === owner.id && record.role === owner.role;
// Display expiry can shrink on a live runtime override and grow again on cold boot. For scope verification
// consult the protected slot itself; its original envelope lifetime is enforced by recoveryStorage.read.
const emptyScope = (raw: unknown) => raw === null || (typeof raw === 'object' && raw !== null
  && Object.keys(raw).length === 1 && 'invalidated' in raw && raw.invalidated === true);
function belongsTo(owner: RecoveryActor, raw: unknown) {
  return !!raw && typeof raw === 'object' && 'schemaVersion' in raw && raw.schemaVersion === 1
    && 'actorId' in raw && raw.actorId === owner.id && 'role' in raw && raw.role === owner.role && canRead(owner);
}
export function configureRecoveryActor(next: RecoveryActor | null, mode?: AccountMode) {
  const shop = mode === 'shop';
  if (actor && (next?.id !== actor.id || next?.role !== actor.role || next?.status !== actor.status || shop !== shopMode)) invalidateApiSessionActions();
  actor = next; shopMode = shop;
  const revision = apiSessionRevision();
  if (!next) { checkedRevision = undefined; unverified = false; return; }
  if (checkedRevision === revision) return;
  unverified = true;
  // A profile switch can retain the same credential. Invalidate an incompatible persisted summary before
  // the next cold launch (which has no /me when offline), but never discard a matching account's orders.
  const current = () => revision === apiSessionRevision() && actor?.id === next.id && actor.role === next.role && actor.status === next.status && shopMode === shop;
  const run = cacheQueue.then(async () => {
    if (!current() || checkedRevision === revision) return;
    let incompatible = true;
    try {
      const raw = await recoveryStorage.read('summary');
      incompatible = !emptyScope(raw) && !belongsTo(next, raw);
    } catch { /* Unreadable is unknown, never verification. */ }
    if (!current()) return;
    if (incompatible) {
      // Atomic replacement and deletion are distinct SecureStore operations. A verified tombstone keeps a
      // fresh process safe even if deletion is unavailable; the second operation also covers failed replacement.
      let safe = false;
      for (const marker of [{ invalidated: true }, null]) {
        if (!current()) return;
        try {
          const ttl = effectiveRuntime(Date.now() + serverOffset()).values.offlineMaxAgeMs;
          await recoveryStorage.write('summary', marker, marker ? ttl : 0);
          if (!current()) return;
          safe = emptyScope(await recoveryStorage.read('summary'));
        } catch { /* Fail closed unless one operation can be verified. */ }
        if (safe) break;
      }
      if (current() && !safe) throw new Error('offline_scope_not_saved');
    }
    if (current()) { checkedRevision = revision; unverified = false; }
  });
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
async function keepClock() {
  const offset = serverOffset();
  if (keptOffset !== undefined && Math.abs(offset - keptOffset) <= 5_000) return;
  keptOffset = offset;
  await storage.set(CLOCK, offset ? String(offset) : null).catch(() => {});
}
async function storedOfflineSummary() {
  await restoreClock();
  const now = Date.now() + serverOffset();
  return readOfflineSummary(await recoveryStorage.read('summary'), now, effectiveRuntime(now).values.offlineMaxAgeMs);
}
export async function savedOfflineSummary() {
  const revision = apiSessionRevision();
  await cacheQueue;
  if (unverified || revision !== apiSessionRevision()) return null;
  const previous = await storedOfflineSummary();
  if (unverified || revision !== apiSessionRevision() || (previous && actor && !matches(actor, previous))) return null;
  return previous;
}
export function cacheOrderSummaries(orders: Order[], replace = false) {
  const owner = actor, revision = apiSessionRevision();
  if (!owner) { console.warn('wind.offline-summary.save: no_actor'); return; }
  if (!canRead(owner)) return;
  const current = () => revision === apiSessionRevision() && actor?.id === owner.id && actor?.role === owner.role;
  const run = cacheQueue.then(async () => {
    if (!current() || unverified) return;
    const previous = await storedOfflineSummary().catch(() => null);
    await keepClock();
    if (!current()) return;
    const now = Date.now() + serverOffset();
    const newest = offlineSummary(owner.id, owner.role, orders, now);
    const changed = new Set(orders.map(order => order.id));
    // Orders missing from this fetch are kept only briefly: their status may have moved on without us.
    const retained = !replace && previous?.actorId === owner.id && previous.role === owner.role && now - previous.savedAt <= 30 * 60_000
      ? previous.orders.filter(order => !changed.has(order.id)) : [];
    newest.orders = [...newest.orders, ...retained].slice(0, 3);
    if (retained.length && previous) newest.savedAt = Math.min(newest.savedAt, previous.savedAt);
    await recoveryStorage.write('summary', newest, effectiveRuntime(now).values.offlineMaxAgeMs);
  });
  // A failed save leaves the offline screen empty, so it must not be silent: the code only, never the data (C-01).
  cacheQueue = run.catch(error => { console.warn(`wind.offline-summary.save: ${(error as Error)?.message ?? 'unknown'}`); });
  return cacheQueue;
}
