// Saved places in shop checkout: a customer who pinned Home or Work for a ride or a parcel can reuse that pin and note for a
// delivery in one tap. Only places pinned inside the shop's own town qualify (the same-town rule, DLV-02).
import { servedCity, type CityId, type Point, type SavedPlace } from './model.ts';

export type ShopPlaceChoice = { id: number; label: SavedPlace['label']; point: Point; note: string };
const order: Record<SavedPlace['label'], number> = { home: 0, work: 1, other: 2 };

export function shopPlaceChoices(saved: readonly SavedPlace[] | null | undefined, town: CityId): ShopPlaceChoice[] {
  return (saved ?? []).flatMap(place => place.point && place.city === town && servedCity(place.point) === town
    ? [{ id: place.id, label: place.label, point: place.point, note: place.note }] : [])
    .sort((a, b) => order[a.label] - order[b.label] || a.id - b.id).slice(0, 4);
}

/** The chip whose pin and note are the ones now in the form. */
export const selectedShopPlace = (choices: readonly ShopPlaceChoice[], point: Point | null, note: string) =>
  point ? choices.find(choice => choice.point.latitude === point.latitude && choice.point.longitude === point.longitude && choice.note === note)?.id ?? null : null;
