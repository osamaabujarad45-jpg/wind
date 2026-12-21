# Self-Hosted Geo Pipeline Evaluation: PMTiles + Valhalla

**21 Dec 2026: removed, no caller.** `src/geo-pipeline.ts`, its check script and the admin probe are gone from the code; the evaluation below is kept as history.

Status: **Evaluation & fail-closed foundation (`src/geo-pipeline.ts`)** — not yet activated in production. Production remains on OSRM MLD (`wind-osrm`) + baseline MapLibre tiles until every gate below passes and the owner authorizes cutover.

## 1. Why evaluate PMTiles + Valhalla for Wind (Palestine / West Bank)

| Layer | Current production | Self-hosted target | Primary benefit for Wind |
| --- | --- | --- | --- |
| Vector tiles | Third-party hosted vector tiles | Single static `west-bank.pmtiles` served by Caddy via HTTP Range requests | Zero third-party tile quota/outage risk, predictable Arabic `name:ar` rendering (`SYSTEM.md §7` rule 5), ~0 MiB extra tile-server RAM |
| Road routing | OSRM MLD (`osrm-backend:v26.6.1`, `&alternatives=3` checkpoint heuristic) | Valhalla (`costing: "auto"`, per-request `exclude_polygons`) | Native per-request avoidance of live closed checkpoints (`POST /admin/roads` / live checkpoint reports) without rebuilding the road graph |

## 2. Regional Footprint & VM Resource Budget (`B2ts_v2`, Israel Central)

- **Extract bounding box:** `WEST_BANK_REQUIRED_BBOX = [34.85, 31.25, 35.60, 32.60]` (West Bank and Jordan Valley served corridors; wider regional extracts that contain this box pass validation).
- **PMTiles archive (`west-bank.pmtiles`):** ~35–55 MiB generated offline in CI/sandbox via Planetiler/Protomaps (zoom `0–15`). Served directly from static storage by existing Caddy with `Accept-Ranges: bytes` and immutable SHA-256 filename; **0 MiB** dedicated tile-server process memory.
- **Valhalla routing tiles:** ~110–150 MiB tar/directory for Palestine + Israel road graph; `valhalla_service` RSS ~250–400 MiB (vs ~120–180 MiB for OSRM MLD).
- **Host sizing note:** On a 1 GiB `B2ts_v2` VM already hosting `wind-api`, Caddy, and OSRM, running OSRM and Valhalla simultaneously would exceed RAM headroom. Keep OSRM active on the 1 GiB host; only enable Valhalla on a >= 2 GiB host (or dedicated routing container) after a memory + latency soak.

## 3. Fail-Closed Contracts (`src/geo-pipeline.ts`)

1. **`validatePmtilesManifest`**: rejects any manifest missing HTTPS/loopback URL, `.pmtiles` suffix, 64-hex SHA-256, `<= 512 MiB` size cap, zoom `<= 15` (`maxZoom >= 14`), full `WEST_BANK_REQUIRED_BBOX` coverage, `arabicLabelsVerified === true` (`SYSTEM.md §7` rule 5), or `spriteComplete === true` (`SYSTEM.md §7` rule 6).
2. **`buildValhallaCostingRequest`**: builds deterministic 6-vertex closed GeoJSON exclusion rings (`50..500 m` radius, max 32 checkpoints) around closed checkpoints with `use_ferry: 0`, `use_tolls: 0`, `language: 'ar-PS' | 'en-US'`.
3. **`selectGeoStack`**: defaults to `osrm_mld` + `baseline_vector`, and falls back automatically with explicit `fallbackReasons` whenever PMTiles fails validation/reachability or Valhalla fails health checks.

## 4. Mandatory Gates Before Production Cutover

1. Build `west-bank.pmtiles` in the remote Docker sandbox and verify `arabicLabelsVerified` (no Latin fallback in Arabic UI) and zero `styleimagemissing` warnings on MapLibre Web + Android.
2. Benchmark Valhalla `/route` P95 latency and peak RSS with 32 simultaneous `exclude_polygons` checkpoints against OSRM MLD on identical West Bank OD pairs (Ramallah–Nablus, Bethlehem–Hebron, Tulkarm–Qalqilya).
3. Update `public/map.html` CSP `sha256` hash (`tests/booking-map-feedback.test.mjs`) if tile URL/protocol changes.
4. Complete physical OPPO `CPH2127` acceptance (AR/EN, Day/Night, 200% text, TalkBack) and obtain explicit owner approval before changing live VM services or spending.
