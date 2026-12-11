// Shared by the app and the API server (src/model.ts calls the classifier). Keep it free of Node-only imports.
import { servedCity, SERVICE_KM, serviceCities, type CityId, type Point } from './model.ts';

export type PricingAreaCity = { id: CityId; latitude: number; longitude: number };
export type PricingAreasDataset = { version: string; provenance: string; serviceKm: number; servedCities: readonly PricingAreaCity[] };
export type ParcelCategory = 'same_town' | 'inter_town' | 'needs_pin' | 'unavailable';
export type ParcelClassification = { category: ParcelCategory; datasetVersion: string };
export type ParcelStops = { pickupCity?: CityId; dropoffCity?: CityId; pickupPoint?: Point | null; dropoffPoint?: Point | null };

/** v1 is today's rule, not a new one: same declared served city and both pins in it (SERVICE_KM, border pockets included). */
export const PRICING_AREAS_V1: PricingAreasDataset = {
  version: 'v1',
  provenance: '2026-12 isLocalParcel: same declared served city, both pins within SERVICE_KM of its centre',
  // Getters, not values: model.ts imports this module and this module imports model.ts, so reading the
  // city list while model.ts is still evaluating would hit the temporal dead zone.
  get serviceKm() { return SERVICE_KM; },
  get servedCities() { return serviceCities; },
};

/** Classifies a parcel's stops. `same_town` is exactly today's isLocalParcel; the other categories are the reasons it is false. */
export function classifyParcel(dataset: PricingAreasDataset, { pickupCity, dropoffCity, pickupPoint, dropoffPoint }: ParcelStops): ParcelClassification {
  const datasetVersion = dataset.version;
  const isServed = (id: CityId | undefined) => id !== undefined && dataset.servedCities.some(item => item.id === id);
  // Same expression as the pre-classifier isLocalParcel, in the same order.
  if (pickupPoint != null && dropoffPoint != null && pickupCity !== undefined && pickupCity === dropoffCity
    && servedCity(pickupPoint) === pickupCity && servedCity(dropoffPoint) === dropoffCity)
    return { category: 'same_town', datasetVersion };
  // The old rule only looked at pins once both existed, so a missing pin reads as needs_pin first.
  if (pickupPoint == null || dropoffPoint == null) return { category: 'needs_pin', datasetVersion };
  // A declared city we do not serve, or a pin that no served city covers.
  if (!isServed(pickupCity) || !isServed(dropoffCity) || servedCity(pickupPoint) == null || servedCity(dropoffPoint) == null)
    return { category: 'unavailable', datasetVersion };
  return { category: 'inter_town', datasetVersion };
}
