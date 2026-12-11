// The city catalogue and the service-area geometry, shared by the app and the API server through src/model.ts
// and by src/pricing-areas.ts. A leaf module: it imports nothing, so the two never form an import cycle.

export const cities = [
  { id: 'ramallah', ar: 'رام الله', en: 'Ramallah', latitude: 31.9038, longitude: 35.2034 },
  { id: 'bireh', ar: 'البيرة', en: 'Al-Bireh', latitude: 31.9107, longitude: 35.2164 },
  { id: 'nablus', ar: 'نابلس', en: 'Nablus', latitude: 32.2211, longitude: 35.2544 },
  { id: 'hebron', ar: 'الخليل', en: 'Hebron', latitude: 31.5326, longitude: 35.0998 },
  { id: 'bethlehem', ar: 'بيت لحم', en: 'Bethlehem', latitude: 31.7054, longitude: 35.2024 },
  { id: 'jenin', ar: 'جنين', en: 'Jenin', latitude: 32.4612, longitude: 35.3005 },
  { id: 'tulkarm', ar: 'طولكرم', en: 'Tulkarm', latitude: 32.3116, longitude: 35.0279 },
  { id: 'qalqilya', ar: 'قلقيلية', en: 'Qalqilya', latitude: 32.1960, longitude: 34.9810 },
  { id: 'jericho', ar: 'أريحا', en: 'Jericho', latitude: 31.8667, longitude: 35.4500 },
  { id: 'salfit', ar: 'سلفيت', en: 'Salfit', latitude: 32.0837, longitude: 35.1808 },
  { id: 'tubas', ar: 'طوباس', en: 'Tubas', latitude: 32.3209, longitude: 35.3693 },
  { id: 'jerusalem', ar: 'القدس', en: 'Jerusalem', latitude: 31.7892, longitude: 35.2377 },
  { id: 'gaza', ar: 'غزة', en: 'Gaza', latitude: 31.5017, longitude: 34.4668 },
  { id: 'deir_albalah', ar: 'دير البلح', en: 'Deir al-Balah', latitude: 31.4183, longitude: 34.3503 },
  { id: 'khan_younis', ar: 'خان يونس', en: 'Khan Younis', latitude: 31.3462, longitude: 34.3063 },
  { id: 'rafah', ar: 'رفح', en: 'Rafah', latitude: 31.2968, longitude: 34.2435 },
] as const;

export type CityId = typeof cities[number]['id'];
// Keep all city IDs in the catalog for stored orders, places, and command recovery.
const inactiveCities = new Set<CityId>(['gaza', 'deir_albalah', 'khan_younis', 'rafah']);
export const serviceCities = cities.filter(item => !inactiveCities.has(item.id));

export type Point = { latitude: number; longitude: number };

// ponytail: 20 km as the crow flies from a served city centre stands in for real service zones; the app and the API share the one bound.
export const SERVICE_KM = 20;
// West Bank border pockets strictly inside infra/osrm/west-bank.geojson (1949 Armistice Line and west of the Jordan River)
// whose villages sit 20–30 km from their nearest governorate seat (Jordan Valley, West Ramallah/Salfit, South Hebron Hills).
export const WEST_BANK_BORDER_POCKETS: readonly (readonly (readonly [number, number])[])[] = [
  [[35.36, 32.02], [35.515, 32.02], [35.515, 32.04], [35.524, 32.06], [35.5334, 32.10], [35.531, 32.107], [35.537, 32.14], [35.545, 32.16], [35.552, 32.18], [35.555, 32.20], [35.556, 32.22], [35.553, 32.25], [35.46, 32.25], [35.36, 32.09]],
  [[35.002, 31.955], [35.04, 31.955], [35.04, 31.99], [35.001, 31.99], [34.997, 31.98], [34.994, 31.965]],
  [[34.902, 31.365], [35.16, 31.365], [35.20, 31.373], [35.242, 31.386], [35.242, 31.455], [34.920, 31.455], [34.902, 31.436]],
];
export const WEST_BANK_POCKET_MAX_KM = 31;

/** Straight-line km (haversine). */
export function crowKm(a: Point, b: Point): number {
  const rad = (deg: number) => deg * Math.PI / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
