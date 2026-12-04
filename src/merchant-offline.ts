// The shop's offline copy of its active orders, in the same encrypted, expiring store as the customer and captain summary
// (src/offline-recovery.ts). It belongs to one signed-in session; sign-out clears it, and a different account or shop never reads it.
import { apiSessionRevision, serverOffset } from './api-client';
import { merchantSnapshot, readMerchantSnapshot, type MerchantSnapshot } from './merchant-orders.ts';
import type { Order } from './model.ts';
import { recoveryStorage } from './recovery-storage';
import { effectiveRuntime } from './runtime-config';

let queue: Promise<unknown> = Promise.resolve();

export function cacheMerchantOrders(actorId: number, merchantId: number, orders: readonly Order[]) {
  const revision = apiSessionRevision();
  const run = queue.then(async () => {
    if (revision !== apiSessionRevision()) return;
    const now = Date.now() + serverOffset();
    await recoveryStorage.write('merchant-orders', merchantSnapshot(actorId, merchantId, orders, now), effectiveRuntime(now).values.offlineMaxAgeMs);
  });
  // A failed save only loses the offline copy: the code, never the data (C-01).
  queue = run.catch(error => { console.warn(`wind.merchant-offline.save: ${(error as Error)?.message ?? 'unknown'}`); });
  return queue;
}

export async function savedMerchantOrders(actorId: number, merchantId: number): Promise<MerchantSnapshot | null> {
  const now = Date.now() + serverOffset();
  return readMerchantSnapshot(await recoveryStorage.read('merchant-orders'), now, effectiveRuntime(now).values.offlineMaxAgeMs, actorId, merchantId);
}
