import { activeStatuses, finishedStatuses, type Order, type OrderStatus } from './model.ts';

/** Both server windows include the last millisecond. Only wake a closed order when a window ends. */
export function orderWindows(order: Pick<Order, 'status' | 'updatedAt' | 'completedAt'> & { dispute?: Order['dispute'] }, serverNow: number) {
  const day = 86_400_000;
  const contactEnd = (order.dispute ? order.completedAt ?? order.updatedAt : order.updatedAt) + day + 1;
  const disputeEnd = (order.completedAt ?? order.updatedAt) + 7 * day + 1;
  const recent = serverNow < contactEnd;
  const disputable = finishedStatuses.includes(order.status) && serverNow < disputeEnd;
  const next = Math.min(recent ? contactEnd : Infinity, disputable ? disputeEnd : Infinity);
  return { recent, disputable, next: Number.isFinite(next) ? next : null };
}

type LiveOffer = { driverId?: number | null; price?: number | null };

type LiveOrderState = {
  status: OrderStatus | string;
  updatedAt: number;
  driverId?: number | null;
  assignmentEpoch?: number | null;
  driverTrackingEnded?: boolean;
  offers?: LiveOffer[] | null;
  myOffer?: { price?: number | null } | null;
  safetyHold?: boolean;
  shop?: unknown;
  ride?: { arrivedAt?: number | null; graceUntil?: number | null; graceExtended?: boolean; boardingLocked?: boolean; boardingCode?: string } | null;
  destinationChange?: unknown;
  pendingPickup?: unknown;
  dispute?: { status: string } | null;
};

const stringField = (value: unknown, key: string) => value && typeof value === 'object' && key in value
  ? String((value as Record<string, unknown>)[key] ?? '') : '';

const nestedStringField = (value: unknown, key: string, nestedKey: string) => value && typeof value === 'object' && key in value
  ? stringField((value as Record<string, unknown>)[key], nestedKey) : '';

const offerDigest = (offers: LiveOffer[] | null | undefined) => Array.isArray(offers)
  ? offers.map(o => `${o?.driverId ?? ''}:${o?.price ?? ''}`).join(',')
  : '';

/** `rideState` false: the tag of apps from before stateV=2. Both sides build this string, so it changes only behind that version. */
export function orderLiveStateTag(o: LiveOrderState, rideState = true): string {
  return JSON.stringify([
    o.status,
    o.updatedAt,
    o.driverId ?? '',
    o.assignmentEpoch ?? '',
    o.driverTrackingEnded ? 1 : 0,
    offerDigest(o.offers),
    o.myOffer?.price ?? '',
    o.safetyHold ? 1 : 0,
    stringField(o.shop, 'state'),
    nestedStringField(o.shop, 'change', 'id'),
    stringField(o.destinationChange, 'id'),
    ...(o.pendingPickup ? [stringField(o.pendingPickup, 'id')] : []),
    ...(o.dispute ? [`dispute:${o.dispute.status}`] : []),
    ...(rideState && o.ride ? [`ride:${o.ride.arrivedAt ?? ''}:${o.ride.graceUntil ?? ''}:${o.ride.graceExtended ? 1 : 0}:${o.ride.boardingLocked ? 1 : 0}:${o.ride.boardingCode ?? ''}`] : []),
  ]);
}

type TrackLiveState = {
  status: OrderStatus | string;
  updatedAt: number;
  driver?: { ref?: string | null } | null;
  driverTrackingEnded?: boolean;
  shopState?: string | null;
};

export function trackLiveStateTag(t: TrackLiveState): string {
  return JSON.stringify([t.status, t.updatedAt, t.driver?.ref ?? '', t.driverTrackingEnded ? 1 : 0, t.shopState ?? '']);
}

export function isLiveWatchableStatus(status: OrderStatus | string): boolean {
  return status === 'requested' || status === 'searching' || activeStatuses.includes(status as OrderStatus);
}
