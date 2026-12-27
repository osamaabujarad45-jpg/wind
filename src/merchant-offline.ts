// The shop's offline copy of its active orders, in the same encrypted, expiring store as the customer and captain summary
// (src/offline-recovery.ts). It belongs to one signed-in session; sign-out clears it, and a different account or shop never reads it.
import { apiSessionRevision, apiSessionSigningOut, serverOffset } from './api-client';
import { merchantSnapshot, readMerchantSnapshot, type MerchantSnapshot } from './merchant-orders.ts';
import type { Order } from './model.ts';
import { recoveryStorage } from './recovery-storage';
import { effectiveRuntime, subscribeRuntime } from './runtime-config';

let queue: Promise<unknown> = Promise.resolve();
const warnSave = (error: unknown) => { console.warn(`wind.merchant-offline.save: ${(error as Error)?.message ?? 'unknown'}`); };

export function cacheMerchantOrders(actorId: number, merchantId: number, orders: readonly Order[]) {
  if (apiSessionSigningOut()) return queue;
  const revision = apiSessionRevision(), savedAt = Date.now() + serverOffset();
  const capturedMaxAge = effectiveRuntime(savedAt).values.offlineMaxAgeMs;
  // Stamp and copy what was observed, not the later time when a slow earlier encrypted write finishes.
  let snapshot: MerchantSnapshot;
  try { snapshot = merchantSnapshot(actorId, merchantId, orders, savedAt); }
  catch (error) { warnSave(error); return queue; }
  const run = queue.then(async () => {
    if (revision !== apiSessionRevision() || apiSessionSigningOut()) return;
    const now = Date.now() + serverOffset();
    const maxAge = Math.min(capturedMaxAge, effectiveRuntime(now).values.offlineMaxAgeMs);
    const remaining = Math.floor(maxAge - Math.max(0, now - savedAt));
    if (savedAt > now + 5_000 || remaining <= 0) return;
    // The protected store has its own queue; keep the observation deadline inside the payload too.
    await recoveryStorage.write('merchant-orders', { ...snapshot, expiresAt: savedAt + maxAge }, remaining);
  });
  // A failed save only loses the offline copy: the code, never the data (C-01).
  queue = run.catch(warnSave);
  return queue;
}

const snapshotDeadline = (snapshot: MerchantSnapshot, maxAge: number) =>
  Math.min(snapshot.expiresAt ?? Infinity, snapshot.savedAt + maxAge);

export async function savedMerchantOrders(actorId: number, merchantId: number): Promise<MerchantSnapshot | null> {
  if (apiSessionSigningOut()) return null;
  const revision = apiSessionRevision(), snapshot = await recoveryStorage.read('merchant-orders');
  if (revision !== apiSessionRevision() || apiSessionSigningOut()) return null;
  const now = Date.now() + serverOffset(), maxAge = effectiveRuntime(now).values.offlineMaxAgeMs;
  const saved = readMerchantSnapshot(snapshot, now, maxAge, actorId, merchantId);
  // A legacy copy without its own deadline gets a bounded display lifetime on read; never extend it in memory.
  return saved && { ...saved, expiresAt: snapshotDeadline(saved, maxAge) };
}

export function merchantSnapshotRemainingMs(snapshot: MerchantSnapshot, now = Date.now() + serverOffset()) {
  if (snapshot.savedAt > now + 5_000) return 0;
  return Math.max(0, snapshotDeadline(snapshot, effectiveRuntime(now).values.offlineMaxAgeMs) - now);
}

/** A backgrounded phone may pause its timeout. Recheck the same display deadline on resume or runtime change. */
export function watchSavedMerchantOrders(snapshot: MerchantSnapshot, expire: () => void,
  subscribe: (check: (state: string) => void) => { remove(): void }) {
  let active = true, deadline = Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (!active) return;
    clearTimeout(timer);
    const now = Date.now() + serverOffset(), left = Math.min(deadline - now, merchantSnapshotRemainingMs(snapshot, now));
    deadline = now + left; // a smaller observed lifetime can shorten, not renew, this display
    if (left <= 0) { active = false; expire(); }
    else {
      // A configuration can expire without publishing a new value. Recheck once at that boundary as well.
      const runtimeExpiresAt = effectiveRuntime(now).expiresAt;
      timer = setTimeout(check, Math.min(left, runtimeExpiresAt > now ? runtimeExpiresAt - now : Infinity));
    }
  };
  const subscription = subscribe(state => { if (state === 'active') check(); });
  const unsubscribeRuntime = subscribeRuntime(check);
  check();
  return () => { active = false; clearTimeout(timer); subscription.remove(); unsubscribeRuntime(); };
}
