# Spec: maps-routing

## Objective

Provide honest, performant maps and routing for booking, private tracking,
driver work and public tracking across the supported Android and web paths.

## Fit with Wind

Keep the same map and address text during a routing outage without making the driver choose a provider.

## Tech stack

MapLibre/OpenFreeMap baseline, optional provider adapters, OSRM route service,
Expo location, WebView map page and the canonical Wind map kit.

## Commands

```text
npm run typecheck
npm test -- --filter=map
npm run test:location
npm run test:scenarios
node scripts/design-check.mjs
```

## Project structure

Map contracts and screens are in `docs/design/system-2026-12/MAP.md`,
`src/map-sheet.tsx`, `src/scene-map.tsx`, `public/map.html` and route helpers.

## Code style

Use one camera owner, one pin-panel height and explicit route source/provider.
Keep coordinate tuples and point objects typed at the boundary. A failed route
shows pins and text. If the renderer fails, a diagram can show only verified
geometry. See [the fallback rules](docs/quality/contracts.md).

## Testing strategy

Test malformed coordinates, route source mismatch, timeout, 403/429, empty
route, camera gestures, attribution, CSP hash, fallback and provider budget.
Verify the physical Android map with the OPPO CPH2127.

## Boundaries

- Always keep map status understandable without the map and preserve provider
  attribution and licensing rules.
- Ask first before enabling paid providers, raising quotas or changing
  geography policy.
- Never draw invented road lines or mix provider content across renderers.

## Success criteria

- No blank map on provider failure.
- First usable map state meets the provisional three-second target on the
  acceptance device and fixture network.
- Route geometry, ETA range, freshness and source are explicit and tested.
- The canonical design map contract and CSP checks pass.

## Provider scope

Keep current providers, quotas and regions. Verify availability on the target.
