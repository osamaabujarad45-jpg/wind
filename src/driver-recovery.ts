import { api, ApiError } from './api';
import { apiSessionRevision, serverOffset } from './api-client';
import { commandMatches, driverCommandBody, earlierOutcome, newDriverCommand, otherOrderNotice, readDriverCommand, resumeDriverCommand, settleOtherOrder, type DriverAction, type DriverCommand, type DriverReceipt } from './driver-command';
import { recoveryStorage } from './recovery-storage';
import { effectiveRuntime } from './runtime-config';
import { storage } from './storage';
import type { Order } from './model';
let actionQueue: Promise<unknown> = Promise.resolve();

function samePayload(a: DriverCommand['payload'], b: DriverCommand['payload']) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => JSON.stringify(a[key as keyof typeof a]) === JSON.stringify(b[key as keyof typeof b]));
}

/** One acknowledged action at a time across screens; a failed write can never be presented as saved. */
export function recoverDriverAction(actorId: number, order: Order, action?: DriverAction, payload: DriverCommand['payload'] = {}, allowed: () => boolean = () => true) {
  const revision = apiSessionRevision();
  // The saved command is shared between tabs: without the lock a late reply in one tab clears the command another just saved.
  const run = actionQueue.then(() => storage.exclusive(async () => {
    const valid = () => revision === apiSessionRevision() && allowed();
    if (!valid()) throw new ApiError('session_changed', 401);
    if (!order.recovery) throw new ApiError('driver_recovery_unavailable', 409);
    let saved: DriverCommand | null;
    try { saved = readDriverCommand(await recoveryStorage.read('command')); }
    catch (error) {
      if (valid()) await recoveryStorage.write('command', null, 1);
      if (error instanceof ApiError) throw error;
      throw new ApiError('recovery_storage_unavailable');
    }
    if (!valid()) throw new ApiError('session_changed', 401);
    if (!saved && !action) return { state: 'empty' as const };
    const io = { read: async () => saved, write: (command: DriverCommand | null) => recoveryStorage.write('command', command, effectiveRuntime().values.commandMaxAgeMs), valid,
      receipt: (command: DriverCommand) => api<DriverReceipt>(`/orders/${command.orderId}/actions/${command.requestId}`),
      send: (command: DriverCommand) => api<Order>(`/orders/${command.orderId}/${command.action}`, driverCommandBody(command)),
    };
    // The same tap again after a lost reply is the same action, so its outcome is this action's own. Anything else that was
    // saved, even the same button at a later step, went first and is reported as the earlier one.
    const again = !!saved && saved.action === action && samePayload(saved.payload, payload) && commandMatches(saved, actorId, order);
    let earlier = !!saved && action !== undefined && !again;
    if (saved && action !== undefined && saved.actorId === actorId && saved.orderId !== order.id) {
      const settled = await settleOtherOrder(io, actorId, saved, id => api<Order>(`/orders/${id}?recoveryProtocol=1&capacityProtocol=1&journeyProtocol=1`));
      if (settled.state === 'other_order') return settled;
      if (settled.state !== 'empty') return { state: 'other_settled' as const, notice: otherOrderNotice(settled.state) };
      saved = null; earlier = false; // nothing was reconciled ahead of this action, so it simply goes ahead
    }
    if (saved && action !== undefined && saved.actorId === actorId && saved.orderId === order.id
      && (saved.action !== action || !samePayload(saved.payload, payload))) {
      // A user may correct a rejected proof while the old command is still stored after a lost reply.
      // Reconcile that command first so an applied action is never duplicated. A definitive refusal clears
      // the old intent and lets the newly entered proof create its own request.
      const settled = await resumeDriverCommand(io, actorId, order);
      if (settled.state === 'conflict') {
        await recoveryStorage.write('command', null, 1);
        return earlierOutcome(settled, true);
      }
      if (settled.state === 'applied') return earlierOutcome(settled, true);
      if (settled.state === 'rejected') { saved = null; earlier = false; }
    }
    let unsent = false;
    if (!saved) {
      // Refresh the recovery envelope while keeping the proof tied to the snapshot the Captain saw.
      const fresh = await api<Order>(`/orders/${order.id}?recoveryProtocol=1&capacityProtocol=1&journeyProtocol=1`);
      if (!valid()) throw new ApiError('session_changed', 401);
      if (!fresh.recovery || fresh.driverId !== actorId || fresh.status !== order.status || fresh.assignedAt !== order.assignedAt
        || fresh.recovery.assignmentEpoch !== order.recovery.assignmentEpoch) throw new ApiError('order_changed', 409);
      if (fresh.safetyHold) throw new ApiError('safety_hold', 409);
      if (fresh.proofVersion !== order.proofVersion) throw new ApiError('order_changed', 409);
      if (action === 'shop/handover' && (fresh.shop?.state !== 'ready' || fresh.shop.readySnapshotId !== payload.expectedReadySnapshotId))
        throw new ApiError('order_changed', 409);
      if (payload.code && order.journey?.boarding?.pinRevision !== fresh.journey?.boarding?.pinRevision) throw new ApiError('boarding_challenge_changed', 409);
      const now = Date.now() + serverOffset();
      saved = newDriverCommand(actorId, fresh, action!, payload, now, effectiveRuntime(now).values.commandMaxAgeMs);
      order = fresh; unsent = true;
      await recoveryStorage.write('command', saved, effectiveRuntime(now).values.commandMaxAgeMs);
    }
    // Nobody can have answered a command that never left the phone: on a slow network the receipt read is a whole extra wait.
    const result = await resumeDriverCommand(unsent ? { ...io, receipt: async command => ({ schemaVersion: 1, orderId: command.orderId,
      requestId: command.requestId, state: 'unknown' }) } : io, actorId, order);
    if (result.state === 'conflict') {
      // The fresh snapshot invalidates the old version/assignment; that command cannot change the new state.
      await recoveryStorage.write('command', null, 1);
    }
    return earlierOutcome(result, earlier);
  }, 'wind.driver.command'));
  actionQueue = run.catch(() => undefined);
  return run;
}
