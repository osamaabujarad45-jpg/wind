import { useEffect, useRef, useState } from 'react';
import { api, ApiError, apiSessionRevision } from './api';
import { deadlineSeconds } from './api-clock';
import { announce } from './announcements';
import { statusText, type Copy } from './copy';
import type { Order, SafetyKind, User } from './model';

type Viewer = Pick<User, 'id' | 'role'>;
type ReceiptNotice = { order: Order; viewerId: number; c: Copy; revision: number; acknowledged?: boolean };
type AnnouncementState = { orderId: number; viewerId: number; phase: string; held: boolean; proposal?: string; pickup?: string };

const ACTIVE_TRIP_STATUSES = ['assigned', 'at_pickup', 'in_transit'];

function reportReceipt({ order, viewerId, c, revision, acknowledged = false }: ReceiptNotice) {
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

const isDriverViewer = (order: Order, viewer: Viewer) =>
  viewer.role === 'driver' && order.driverId === viewer.id;

const isOrderParty = (order: Order, viewer: Viewer) =>
  (viewer.role === 'customer' && order.customerId === viewer.id) || isDriverViewer(order, viewer);

const activeDestinationProposal = (order: Order, party: boolean) =>
  party && ACTIVE_TRIP_STATUSES.includes(order.status) ? order.destinationChange?.id : undefined;

function hasNoArrivalOrWait(order: Order): boolean {
  if (order.ride?.arrivedAt != null) return false;
  if (order.journey?.waiting?.waitingEndsAt != null) return false;
  return order.ride?.graceUntil == null;
}

function activePendingPickup(order: Order, party: boolean): string | undefined {
  if (!party || order.status !== 'assigned') return undefined;
  if (order.safetyHold || order.pickupPoint == null) return undefined;
  if (!order.pendingPickup || !hasNoArrivalOrWait(order)) return undefined;
  return deadlineSeconds(order.pendingPickup.expiresAt, order.journey, Date.now()) > 0
    ? String(order.pendingPickup.id) : undefined;
}

const arrivedSuffix = (order: Order) => order.ride?.arrivedAt != null ? ':arrived' : '';
const supportSuffix = (order: Order) => order.supportHasGoods || order.driverTrackingEnded ? ':support' : '';
const orderPhase = (order: Order): string => `${order.status}${arrivedSuffix(order)}${supportSuffix(order)}`;

type MessageContext = { next: AnnouncementState; before: AnnouncementState | null; order: Order; driver: boolean; c: Copy; same: boolean };

const statusPart = ({ same, before, next, order, driver, c }: MessageContext) =>
  same && before?.phase !== next.phase ? statusText(c, order, driver) : '';

const pausePart = ({ same, before, next, order, c }: MessageContext) =>
  next.held && (!same || !before?.held) && order.safetyReport?.status !== 'open' ? c.safetyPaused : '';

type RequestPartParams = { same: boolean; value: string | undefined; prevValue: string | undefined; labels: [string, string]; driver: boolean };

const changedRequestPart = ({ same, value, prevValue, labels, driver }: RequestPartParams) =>
  same && value && prevValue !== value ? (driver ? labels[0] : labels[1]) : '';

function buildAnnouncementMessage(params: Omit<MessageContext, 'same'>): string {
  const { next, before, driver, c } = params;
  const same = before?.orderId === next.orderId && before.viewerId === next.viewerId;
  const ctx: MessageContext = { ...params, same };
  const destination = changedRequestPart({ same, value: next.proposal, prevValue: before?.proposal, labels: [c.destinationDriverRequest, c.destinationWaiting], driver });
  const pickup = changedRequestPart({ same, value: next.pickup, prevValue: before?.pickup, labels: [c.pickupDriverRequest, c.pickupWaiting], driver });
  return [statusPart(ctx), pausePart(ctx), destination, pickup].filter(Boolean).join(' ');
}

function toAnnouncementState(order: Order, viewer: Viewer, party: boolean): AnnouncementState {
  return {
    orderId: order.id,
    viewerId: viewer.id,
    phase: orderPhase(order),
    held: !!order.safetyHold,
    proposal: activeDestinationProposal(order, party),
    pickup: activePendingPickup(order, party),
  };
}

export function useOrderAnnouncements(order: Order | undefined, viewer: Viewer | undefined, c: Copy) {
  const previous = useRef<AnnouncementState | null>(null);
  // The order screen remounts on a profile change. Until then this observer only speaks for its original session.
  const [revision] = useState(apiSessionRevision);
  useEffect(() => {
    if (!order || !viewer) return;
    if (revision !== apiSessionRevision()) return;
    const driver = isDriverViewer(order, viewer);
    const party = isOrderParty(order, viewer);
    const next = toAnnouncementState(order, viewer, party);
    const before = previous.current;
    previous.current = next;
    announce(buildAnnouncementMessage({ next, before, order, driver, c }), { revision });
    // A fresh signed-in order read can confirm a report even after the sender signs out or support resolves it.
    if (party) reportReceipt({ order, viewerId: viewer.id, c, revision });
  }, [order, viewer, c, revision]);
}

export const orderDetailPath = (id: number | string) => `/orders/${id}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1`;

function isClientRejection(failure: unknown): boolean {
  if (!(failure instanceof ApiError) || !failure.status) return false;
  return failure.status < 500 && failure.status !== 408;
}

function hasNewerSafetyReport(read: Order, priorFiledAt: number | undefined): boolean {
  const filedAt = read.safetyReport?.filedAt;
  if (filedAt === undefined || !Number.isSafeInteger(filedAt)) return false;
  return filedAt > (priorFiledAt ?? -Infinity);
}

const waitDelay = (delay: number) => new Promise<void>(resolve => { setTimeout(resolve, delay); });
const isRevisionCurrent = (revision: number) => revision === apiSessionRevision();
const fetchOrderQuietly = (orderId: number) => api<Order>(orderDetailPath(orderId)).catch(() => undefined);

async function probeSafetyOnce(params: { order: Order; revision: number; delay: number }): Promise<{ done: boolean; next?: Order; stale: boolean }> {
  if (params.delay) await waitDelay(params.delay);
  if (!isRevisionCurrent(params.revision)) return { done: true, stale: true };
  const read = await fetchOrderQuietly(params.order.id);
  if (!isRevisionCurrent(params.revision)) return { done: true, stale: true };
  if (!read) return { done: true, stale: false };
  const confirmed = hasNewerSafetyReport(read, params.order.safetyReport?.filedAt);
  return confirmed ? { done: true, next: read, stale: false } : { done: false, stale: false };
}

async function confirmSafetyReport(params: { order: Order; revision: number }): Promise<{ next?: Order; stale: boolean }> {
  // A dropped response can precede the commit. Briefly re-read stored state, even after navigation. A later order
  // visit recovers anything still offline. There is no retry of the write and no record of a pending receipt.
  for (const delay of [0, 1000, 3000]) {
    const attempt = await probeSafetyOnce({ ...params, delay });
    if (attempt.done) return attempt;
  }
  return { stale: false };
}

async function recoverSafetyFailure(params: { order: Order; revision: number; failure: unknown }): Promise<Order | undefined> {
  if (!isRevisionCurrent(params.revision)) return undefined;
  if (isClientRejection(params.failure)) throw params.failure;
  const recovered = await confirmSafetyReport(params);
  if (recovered.stale) return undefined;
  if (!recovered.next) throw params.failure;
  return recovered.next;
}

export async function sendSafetyReport(order: Order, viewerId: number, c: Copy, revision: number, body: { kind: SafetyKind; note: string }) {
  if (!isRevisionCurrent(revision)) return undefined;
  let next: Order | undefined;
  try {
    next = await api<Order>(`/orders/${order.id}/sos`, body);
  } catch (failure) {
    next = await recoverSafetyFailure({ order, revision, failure });
  }
  if (!next || !isRevisionCurrent(revision)) return undefined;
  reportReceipt({ order: next, viewerId, c, revision, acknowledged: true });
  return next;
}
