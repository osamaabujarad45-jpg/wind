export const restrictionRoute = [[35, 32], [35.01, 32]];
// One long straight segment, like the pickup-to-dropoff fallback when OSRM has no route.
export const fallbackRoute = [[35.05, 31.2], [35.35, 32.6]];

const line = coordinates => JSON.stringify({ type: 'LineString', coordinates });

export const restrictionFixtures = [
  { restriction_key: 'crossing', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.005, 31.99], [35.005, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'near-miss', version: 1, state: 'restricted', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35, 32.00108], [35.01, 32.00108]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'far-miss', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35, 32.004], [35.01, 32.004]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'forward', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.004, 31.99], [35.006, 32.01]]), direction: 'forward', confirmed_prohibition: 1 },
  { restriction_key: 'backward', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.006, 32.01], [35.004, 31.99]]), direction: 'backward', confirmed_prohibition: 1 },
  { restriction_key: 'vehicle-scoped', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify(['truck']), geometry: line([[35.006, 31.99], [35.006, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'expired', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.007, 31.99], [35.007, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1, valid_from: 0, valid_until: 1 },
  { restriction_key: 'superseded', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.008, 31.99], [35.008, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'superseded', version: 2, state: 'open', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.008, 31.99], [35.008, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 0 },
  { restriction_key: 'expired-latest', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.009, 31.99], [35.009, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  { restriction_key: 'expired-latest', version: 2, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.009, 31.99], [35.009, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 1, valid_from: 0, valid_until: 1 },
  // About 190 m and 210 m north of the route (WGS84 meridional degree ~110.87 km at 32 N):
  // PostGIS keeps the first and drops the second; the SQLite path must agree.
  { restriction_key: 'near-190', version: 1, state: 'restricted', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35, 32.001714], [35.01, 32.001714]]), direction: 'bidirectional', confirmed_prohibition: 0 },
  { restriction_key: 'far-210', version: 1, state: 'closed', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35, 32.001894], [35.01, 32.001894]]), direction: 'bidirectional', confirmed_prohibition: 1 },
  // A newer version for another service must not hide the older version for this service.
  { restriction_key: 'other-service', version: 1, state: 'restricted', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.003, 31.99], [35.003, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 0 },
  { restriction_key: 'other-service', version: 2, state: 'open', services: JSON.stringify(['ride']), vehicle_classes: JSON.stringify([]), geometry: line([[35.003, 31.99], [35.003, 32.01]]), direction: 'bidirectional', confirmed_prohibition: 0 },
  // 120 m west of the geodesic midpoint of fallbackRoute, but ~225 m from its straight lon/lat
  // chord: PostGIS geography keeps it, so the SQLite path must too (it is far from restrictionRoute).
  { restriction_key: 'geodesic-bow', version: 1, state: 'restricted', services: JSON.stringify(['parcel']), vehicle_classes: JSON.stringify([]), geometry: line([[35.197587, 31.899588], [35.197587, 31.900588]]), direction: 'bidirectional', confirmed_prohibition: 0 },
].map(row => ({ valid_from: Date.now() - 10_000, valid_until: Date.now() + 1_000_000, ...row }));

export const expectedCrossingIds = ['backward', 'crossing', 'expired-latest', 'forward', 'near-190', 'near-miss', 'other-service', 'superseded', 'vehicle-scoped'];

export function sqliteFixtureDb(rows = restrictionFixtures) {
  return {
    backend: 'sqlite',
    async all(_sql, ...params) {
      const now = Number(params[0]);
      return rows.filter(row => row.valid_from <= now && row.valid_until > now).map(row => ({ ...row, restriction_direction: row.direction }));
    },
  };
}
