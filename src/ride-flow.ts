import { city, crowKm, SERVICE_KM, type Order, type Point } from './model.ts';
import { serverOffset } from './api-client.ts';
import { locationState } from './location-state.ts';
import { deadlineSeconds } from './api-clock.ts';
import type { Journey } from './journey-contracts.ts';

/** Deadlines are server timestamps; a phone clock change must not expire a valid offer. */
export const secondsUntil = (deadline: number, now: number, journey?: Journey) => deadlineSeconds(deadline, journey, now);

/** An open-board request nobody has taken for five minutes, counted from its last search (server/domain/open-search.ts). */
export const SEARCH_QUIET_MS = 5 * 60_000;
export function searchUnanswered(order: Pick<Order, 'service' | 'status' | 'offers' | 'scheduledFor' | 'updatedAt'>, now: number) {
  return order.status === 'searching' && order.service !== 'shop' && !order.offers?.length
    && now + serverOffset() - Math.max(order.updatedAt, order.scheduledFor ?? 0) >= SEARCH_QUIET_MS;
}

/** Match the server's measured-over-declared precedence and bind the reviewed revision. */
export function capacityCommand(order: Pick<Order, 'measuredScope' | 'declaredScope'>) {
  const revision = order.measuredScope?.requirementsRevision ?? order.declaredScope?.revision;
  return revision === undefined ? {} : { capacityProtocol: 1, expectedRequirementsRevision: revision };
}

/** Additive lifecycle data selects the guarded path; legacy rides keep their flow. */
export function rideStep(order: Pick<Order, 'service' | 'status' | 'ride'>) {
  if (order.service !== 'ride' || !order.ride || !['assigned', 'at_pickup'].includes(order.status)) return 'advance';
  if (order.ride.arrivedAt == null) return 'arrive';
  if (order.status === 'at_pickup' && order.ride.boardingRequired)
    return order.ride.boardingLocked ? 'locked' : 'boarding';
  return 'advance';
}

/** The server's arrival fence (server/domain/ride-lifecycle.ts); a test keeps the two equal. */
export const RIDE_ARRIVAL_RADIUS_METERS = 300, RIDE_ARRIVAL_FIX_MAX_AGE_MS = 120_000;

/** Pickup distance from the driver's latest fix, or null when there is no fix fresh enough to judge by. */
export function arrivalDistanceKm(pickup: Point | null | undefined, fix: Order['driverLocation'], now: number) {
  const age = locationState(fix, now)?.ageSeconds;
  // ponytail: a hint only, never a block; the server may hold a fresher presence fix than this screen polled.
  return pickup && fix && age !== undefined && age * 1000 <= RIDE_ARRIVAL_FIX_MAX_AGE_MS ? crowKm(pickup, fix) : null;
}

/** Calibration knob for a pinned parcel pickup: wider than the ride fence because this only warns. City-level pickups use SERVICE_KM. */
export const PARCEL_PICKUP_FAR_KM = 1;

/** How far a courier is from a parcel's pickup while marking it arrived or collected, or null when near or unknown. A warning, never a block: GPS can be wrong. */
export function parcelPickupFarKm(order: Pick<Order, 'service' | 'status' | 'pickupPoint' | 'pickupCity' | 'driverLocation'>, now: number) {
  if (order.service === 'ride' || !['assigned', 'at_pickup'].includes(order.status)) return null;
  // A city-level pickup (no pin) may be anywhere in that city's service zone: only beyond it is the courier surely not there.
  // Without this a courier 77 km away marked one arrived unasked (A53, 12 Nov).
  const pinned = !!order.pickupPoint, limit = pinned ? PARCEL_PICKUP_FAR_KM : SERVICE_KM;
  const distance = arrivalDistanceKm(order.pickupPoint ?? (order.pickupCity ? city(order.pickupCity) : null), order.driverLocation, now);
  return distance !== null && distance > limit ? distance : null;
}

/** An expired/missing lease cannot silently become a legacy accept command. */
export function dispatchAcceptance(order: Pick<Order, 'dispatch' | 'journey'>, now: number) {
  if (!order.dispatch) return {};
  const offer = order.dispatch.myOffer;
  if (order.dispatch.state !== 'open' || !offer?.leaseNonce || (order.journey ? deadlineSeconds(offer.expiresAt, order.journey, now) <= 0 : offer.expiresAt <= now + serverOffset())) return null;
  return { offerId: offer.offerId, leaseNonce: offer.leaseNonce };
}
