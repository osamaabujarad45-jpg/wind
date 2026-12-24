import { apiSessionRevision, invalidateApiSessionActions, restoreServerOffset, serverOffset } from './api-client';
import { offlineSummary, readOfflineSummary } from './offline-summary';
import { recoveryStorage } from './recovery-storage';
import { storage } from './storage';
import { effectiveRuntime } from './runtime-config';
import type { Order, Role } from './model';
export type RecoveryActor = { id: number; role: Role; status: string };
let actor: RecoveryActor | null = null;
let cacheQueue: Promise<unknown> = Promise.resolve();
export function configureRecoveryActor(next: RecoveryActor | null) {
  if (actor && (next?.id !== actor.id || next?.role !== actor.role || next?.status !== actor.status)) invalidateApiSessionActions();
  actor = next;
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
export async function savedOfflineSummary() {
  await restoreClock();
  const now = Date.now() + serverOffset();
  return readOfflineSummary(await recoveryStorage.read('summary'), now, effectiveRuntime(now).values.offlineMaxAgeMs);
}
export function cacheOrderSummaries(orders: Order[], replace = false) {
  const owner = actor, revision = apiSessionRevision();
  if (!owner) { console.warn('wind.offline-summary.save: no_actor'); return; }
  if (owner.status !== 'active' || owner.role === 'admin') return;
  const current = () => revision === apiSessionRevision() && actor?.id === owner.id && actor?.role === owner.role;
  const run = cacheQueue.then(async () => {
    if (!current()) return;
    const previous = await savedOfflineSummary().catch(() => null);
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
