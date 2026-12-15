import { activeStatuses, type OrderStatus } from './model.ts';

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
  destinationChange?: unknown;
  pendingPickup?: unknown;
};

const stringField = (value: unknown, key: string) => value && typeof value === 'object' && key in value
  ? String((value as Record<string, unknown>)[key] ?? '') : '';

const nestedStringField = (value: unknown, key: string, nestedKey: string) => value && typeof value === 'object' && key in value
  ? stringField((value as Record<string, unknown>)[key], nestedKey) : '';

const offerDigest = (offers: LiveOffer[] | null | undefined) => Array.isArray(offers)
  ? offers.map(o => `${o?.driverId ?? ''}:${o?.price ?? ''}`).join(',')
  : '';

export function orderLiveStateTag(o: LiveOrderState): string {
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
