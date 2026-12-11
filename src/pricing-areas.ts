// Shared by the app and the API server (src/model.ts calls the classifier). Keep it free of Node-only imports.
// Imports only the leaf service-area.ts, never model.ts: model.ts imports this module, and an import cycle breaks
// module loaders that cache a module only after it has run (the tests' transpile loaders recurse forever).
import { cities, crowKm, serviceCities, SERVICE_KM, WEST_BANK_BORDER_POCKETS, WEST_BANK_POCKET_MAX_KM, type CityId, type Point } from './service-area.ts';

export type PricingAreaCity = { readonly id: CityId; readonly latitude: number; readonly longitude: number };
export type PricingAreaRing = readonly (readonly [number, number])[];
/**
 * Everything the classifier reads. A pin belongs to its nearest catalogue city (by squared degrees, first city on a tie)
 * when that city is served and the pin is within serviceKm of it, or inside a border pocket and within pocketMaxKm.
 */
export type PricingAreasDataset = {
  version: string;
  provenance: string;
  /** Every catalogue city, served or not, in catalogue order: an unserved nearest city leaves a pin unserved. */
  cities: readonly PricingAreaCity[];
  servedCityIds: readonly CityId[];
  serviceKm: number;
  /** [longitude, latitude] rings. */
  borderPockets: readonly PricingAreaRing[];
  pocketMaxKm: number;
};
export type ParcelCategory = 'same_town' | 'inter_town' | 'needs_pin' | 'unavailable';
export type ParcelClassification = { category: ParcelCategory; datasetVersion: string };
export type ParcelStops = { pickupCity?: CityId; dropoffCity?: CityId; pickupPoint?: Point | null; dropoffPoint?: Point | null };

/** v1 is today's rule, not a new one: model.ts's servedCity (SERVICE_KM, West Bank border pockets) over the same catalogue. */
export const PRICING_AREAS_V1: PricingAreasDataset = {
  version: 'v1',
  provenance: '2026-12 isLocalParcel: same declared served city, both pins in it by servedCity (SERVICE_KM or a West Bank border pocket)',
  cities,
  servedCityIds: serviceCities.map(item => item.id),
  serviceKm: SERVICE_KM,
  borderPockets: WEST_BANK_BORDER_POCKETS,
  pocketMaxKm: WEST_BANK_POCKET_MAX_KM,
};

function inRing(ring: PricingAreaRing, { latitude: lat, longitude: lng }: Point): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** The served city a pin falls in under this dataset, or null. For v1 this equals model.ts's servedCity. */
export function datasetServedCity(dataset: PricingAreasDataset, point: Point): CityId | null {
  const distance = (item: PricingAreaCity) => (item.latitude - point.latitude) ** 2 + (item.longitude - point.longitude) ** 2;
  const near = dataset.cities.reduce((nearest, candidate) => distance(candidate) < distance(nearest) ? candidate : nearest);
  if (!dataset.servedCityIds.includes(near.id)) return null;
  const km = crowKm(near, point);
  return km <= dataset.serviceKm || (dataset.borderPockets.some(ring => inRing(ring, point)) && km <= dataset.pocketMaxKm) ? near.id : null;
}

/**
 * Today's isLocalParcel over a dataset, with the same short-circuit order: pins, then declared cities, then each pin's
 * served city. A served city is never computed when the earlier checks already fail.
 */
export function isSameTownParcel(dataset: PricingAreasDataset, { pickupCity, dropoffCity, pickupPoint, dropoffPoint }: ParcelStops): boolean {
  return pickupPoint != null && dropoffPoint != null && pickupCity !== undefined && pickupCity === dropoffCity
    && datasetServedCity(dataset, pickupPoint) === pickupCity && datasetServedCity(dataset, dropoffPoint) === dropoffCity;
}

/**
 * Classifies a parcel's stops and never throws. Wherever isSameTownParcel returns, `same_town` equals it; the other
 * categories are the reasons it is false. A pin whose served city cannot be computed (malformed coordinates, where
 * isSameTownParcel and the old isLocalParcel throw) counts as covered by no served city, so it is `unavailable`.
 */
export function classifyParcel(dataset: PricingAreasDataset, stops: ParcelStops): ParcelClassification {
  const datasetVersion = dataset.version;
  const { pickupCity, dropoffCity, pickupPoint, dropoffPoint } = stops;
  if (pickupPoint == null || dropoffPoint == null) return { category: 'needs_pin', datasetVersion };
  const served = (point: Point) => { try { return datasetServedCity(dataset, point); } catch { return null; } };
  const pickupServed = served(pickupPoint), dropoffServed = served(dropoffPoint);
  if (pickupCity !== undefined && pickupCity === dropoffCity && pickupServed === pickupCity && dropoffServed === dropoffCity)
    return { category: 'same_town', datasetVersion };
  // A declared city we do not serve, or a pin that no served city covers.
  const isServed = (id: CityId | undefined) => id !== undefined && dataset.servedCityIds.includes(id);
  if (!isServed(pickupCity) || !isServed(dropoffCity) || pickupServed == null || dropoffServed == null)
    return { category: 'unavailable', datasetVersion };
  // Fallthrough: the declared cities differ, or a pin lies in another served town than its declared one.
  return { category: 'inter_town', datasetVersion };
}

/**
 * The category the price uses and the quote records (ticket 11). It keeps today's price and pin contract:
 * - between different declared towns a pinless parcel books at the inter-town fare, so needs_pin is inter_town there;
 *   within one declared town needs_pin stays (the price refuses it, B-PinNeeded);
 * - unavailable (a declared city we do not serve, or a booked pin whose nearest centre is an unserved town) is priced
 *   inter-town today, so it is inter_town here too. Refusing it is an owner decision, not part of this change.
 * `classified` keeps the classifier's own answer for analysis.
 */
export function classifyParcelForPricing(dataset: PricingAreasDataset, stops: ParcelStops): ParcelClassification & { classified: ParcelCategory } {
  const { category: classified, datasetVersion } = classifyParcel(dataset, stops);
  const category = classified === 'unavailable' || (classified === 'needs_pin' && stops.pickupCity !== stops.dropoffCity) ? 'inter_town' : classified;
  return { category, classified, datasetVersion };
}
