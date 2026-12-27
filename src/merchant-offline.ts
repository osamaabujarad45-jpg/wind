// The shop's offline copy of its active orders, in the same encrypted, expiring store as the customer and captain summary
// (src/offline-recovery.ts). It belongs to one signed-in session; sign-out clears it, and a different account or shop never reads it.
import { apiSessionRevision, serverOffset } from './api-client';
import { merchantSnapshot, readMerchantSnapshot, type MerchantSnapshot } from './merchant-orders.ts';
import type { Order } from './model.ts';
import { recoveryStorage } from './recovery-storage';
import { effectiveRuntime } from './runtime-config';

let queue: Promise<unknown> = Promise.resolve();
const warnSave = (error: unknown) => { console.warn(`wind.merchant-offline.save: ${(error as Error)?.message ?? 'unknown'}`); };

export function cacheMerchantOrders(actorId: number, merchantId: number, orders: readonly Order[]) {
  const revision = apiSessionRevision(), savedAt = Date.now() + serverOffset();
  const capturedMaxAge = effectiveRuntime(savedAt).values.offlineMaxAgeMs;
  // Stamp and copy what was observed, not the later time when a slow earlier encrypted write finishes.
  let snapshot: MerchantSnapshot;
  try { snapshot = merchantSnapshot(actorId, merchantId, orders, savedAt); }
  catch (error) { warnSave(error); return queue; }
  const run = queue.then(async () => {
    if (revision !== apiSessionRevision()) return;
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

export async function savedMerchantOrders(actorId: number, merchantId: number): Promise<MerchantSnapshot | null> {
  const revision = apiSessionRevision(), snapshot = await recoveryStorage.read('merchant-orders');
  if (revision !== apiSessionRevision()) return null;
  const now = Date.now() + serverOffset();
  return readMerchantSnapshot(snapshot, now, effectiveRuntime(now).values.offlineMaxAgeMs, actorId, merchantId);
}
