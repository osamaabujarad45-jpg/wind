import { useEffect, useRef, useState } from 'react';
import { api, ApiError, apiSessionRevision } from './api';
import { announce } from './announcements';
import { statusText, type Copy } from './copy';
import type { Order, SafetyKind, User } from './model';

type Viewer = Pick<User, 'id' | 'role'>;

function reportReceipt(order: Order, viewerId: number, c: Copy, revision: number, acknowledged = false) {
  const report = order.safetyReport;
  if (!report) return;
  const filedAt = report.filedAt;
  // Older servers can confirm a send, but their snapshots cannot identify a new report.
  const identifiable = Number.isSafeInteger(filedAt);
  if (!identifiable && !acknowledged) return;
  const detail = report.status === 'resolved' ? c.safetyResolved : order.safetyHold ? c.safetyPaused : '';
  announce([c.safetyReported, detail].filter(Boolean).join('. '), {
    revision, once: identifiable ? `safety:${viewerId}:${order.id}:${filedAt}` : undefined,
  });
}

export function useOrderAnnouncements(order: Order | undefined, viewer: Viewer | undefined, c: Copy) {
  const previous = useRef<{ orderId: number; viewerId: number; phase: string; held: boolean; proposal?: string } | null>(null);
  // The order screen remounts on a profile change. Until then this observer only speaks for its original session.
  const [revision] = useState(apiSessionRevision);
  useEffect(() => {
    if (!order || !viewer || revision !== apiSessionRevision()) return;
    const driver = viewer.role === 'driver' && order.driverId === viewer.id;
    const party = viewer.role === 'customer' && order.customerId === viewer.id || driver;
    const proposal = party && ['assigned', 'at_pickup', 'in_transit'].includes(order.status) ? order.destinationChange?.id : undefined;
    const phase = `${order.status}${order.ride?.arrivedAt != null ? ':arrived' : ''}${order.supportHasGoods || order.driverTrackingEnded ? ':support' : ''}`;
    const held = !!order.safetyHold;
    const before = previous.current;
    previous.current = { orderId: order.id, viewerId: viewer.id, phase, held, proposal };
    const same = before?.orderId === order.id && before.viewerId === viewer.id;
    const status = same && before.phase !== phase ? statusText(c, order, driver) : '';
    const pause = held && (!same || !before.held) && order.safetyReport?.status !== 'open' ? c.safetyPaused : '';
    const destination = same && proposal && before.proposal !== proposal ? driver ? c.destinationDriverRequest : c.destinationWaiting : '';
    announce([status, pause, destination].filter(Boolean).join(' '), { revision });
    // A fresh signed-in order read can confirm a report even after the sender signs out or support resolves it.
    if (party) reportReceipt(order, viewer.id, c, revision);
  }, [order, viewer, c, revision]);
}

export const orderDetailPath = (id: number | string) => `/orders/${id}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1`;

export async function sendSafetyReport(order: Order, viewerId: number, c: Copy, revision: number, body: { kind: SafetyKind; note: string }) {
  if (revision !== apiSessionRevision()) return undefined;
  let next: Order | undefined;
  try {
    next = await api<Order>(`/orders/${order.id}/sos`, body);
  } catch (failure) {
    if (revision !== apiSessionRevision()) return undefined;
    if (failure instanceof ApiError && failure.status && failure.status < 500 && failure.status !== 408) throw failure;
    // A dropped response can precede the commit. Briefly re-read stored state, even after navigation. A later order
    // visit recovers anything still offline. There is no retry of the write and no record of a pending receipt.
    for (const delay of [0, 1000, 3000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (revision !== apiSessionRevision()) return undefined;
      const read = await api<Order>(orderDetailPath(order.id)).catch(() => undefined);
      if (revision !== apiSessionRevision()) return undefined;
      if (!read) break;
      const filedAt = read.safetyReport?.filedAt;
      if (filedAt !== undefined && Number.isSafeInteger(filedAt) && filedAt > (order.safetyReport?.filedAt ?? -Infinity)) {
        next = read;
        break;
      }
    }
    if (!next) throw failure;
  }
  if (revision !== apiSessionRevision()) return undefined;
  reportReceipt(next, viewerId, c, revision, true);
  return next;
}
