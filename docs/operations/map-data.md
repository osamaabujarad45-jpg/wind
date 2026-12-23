# Map Data, National Postcode & Aerial Orthophoto Operations

This runbook documents Wind's server-side map data proxies: the Palestinian national postcode service (MTDE), the parallel place-search merge, and the GeoMOLG 2024 aerial orthophoto tile proxy.

## Open item for the owner (required before growing beyond the pilot)

> **Action required:** Obtain written permission from both the **Palestinian Ministry of Telecommunications and Digital Economy (MTDE)** (`postcode.palestine.ps`) and **GeoMOLG** (`orthophotos.geomolg.ps`) before scaling beyond the small pilot. Neither site currently publishes formal terms of use or API quotas.

## 1. National Postcode Service (`server/domain/postcode.ts`)

### Upstream (public anonymous GET only)
- Base URL: `POSTCODE_URL` (defaults to `https://postcode.palestine.ps/api/postalcode`, must be `https:` in production).
- Endpoints called:
  - `GET /reverse-geocode/postal?latitude=&longitude=`
  - `GET /reverse-geocode/place?latitude=&longitude=`
  - `GET /search?key=<7-digits>` (exact `row.postal === digits` match only; fuzzy hits are discarded)
  - `GET /smart-autocomplete?q=<query>` (finite served-area place rows only; postal-only rows skipped)
- **Never called:** `create-building`, `update-building`, `delete-building`, `pending`, `sync`, or any map tile key.
- **Privacy:** Only generic `User-Agent: Wind/1.0 (delivery app; small pilot)` is sent upstream. No user ID, name, token, cookie, or client IP is forwarded. Coordinates are never logged.

### Wind API endpoints
| Endpoint | Auth | Per-user rate limit | Behaviour |
| --- | --- | --- | --- |
| `GET /api/places/postcode?at=lat,lng&lang=ar\|en` | Signed-in user | 120 / 10 min | Returns `{ postcode: 'P3000233' \| null, landmark, metres }`. Outside `servedCity` or West Bank box answers `null` without calling upstream. Rejects buildings farther than 60 m. |
| `GET /api/places/by-postcode?code=P3000233&lang=ar\|en` | Signed-in user | 60 / 10 min | Parses ASCII & Arabic-Indic digits, lowercase `p`, spaces/dashes (`src/postcode.ts`). Returns `{ postcode, latitude, longitude, town }` or `404 not_found` (`503 postcode_unavailable` when disabled/down). |
| `GET /api/places/search?q=...&lang=ar\|en&near=...` | Signed-in user | 60 / 10 min | Queries Nominatim (`GEOCODER_URL`) and `smart-autocomplete` in parallel (2.5 s best-effort cap). Merges served-area hits, drops folded-name duplicates within 120 m, ranks by `near`. Autocomplete failure never fails search. |

### Safeguards & limits
- `redirect: 'error'` on all upstream fetches.
- Timeout: `3.5 s` for postcode reverse/lookup, `2.5 s` for `smart-autocomplete`.
- Response body cap: `32 KB` (stream-enforced before JSON parsing).
- Concurrency cap: at most **4** upstream requests in flight across the entire server, with single-flight deduplication per cache key.
- In-memory LRU cache (max 4,000 entries, coordinates keyed at 5 decimals):
  - Hit: **30 days**
  - Null / not found: **1 day**
  - Error: **60 seconds**
- Circuit breaker: **5 consecutive failures** open the breaker for **2 minutes**, then half-open probes recovery automatically.

### Switch
Off unless the server environment has `WIND_POSTCODE=on`, so tests, CI, restore drills and dry runs never reach the ministry's service. Production sets it in `/etc/wind-api.env`. To stop it, remove the line and restart `wind-api`:
- `GET /api/places/postcode` immediately returns `{ postcode: null, landmark: '', metres: null }` with zero upstream traffic (client `<PostcodeLine>` renders nothing).
- `GET /api/places/by-postcode` returns `503 postcode_unavailable`.
- `GET /api/places/search` skips `smart-autocomplete` and serves Nominatim results alone.

## 2. Aerial Orthophoto Tile Proxy (`server/domain/aerial.ts`)

### Upstream (public anonymous GET only; never any token)
- Base URL: `AERIAL_URL` (defaults to `https://orthophotos.geomolg.ps/adaptor/rest/services/Orthophotos_WB_2024_15cm_tif_PG1923/MapServer/export`, must be `https:` in production).
- Queries `bbox=<minx,miny,maxx,maxy>&bboxSR=3857&imageSR=3857&size=512,512&format=jpg&f=image`.
- Displayed in `public/map.html` only in pin mode when the user enables the Photo toggle (off by default, remembered on device), rendered under roads and labels with `"GeoMOLG 2024"` in the map credits. Map CSP allows only `'self'` for aerial tiles.

### Wind API endpoint
| Endpoint | Auth | Rate limit | Caching |
| --- | --- | --- | --- |
| `GET /api/map/aerial/{z}/{x}/{y}.jpg` | Public (no cookie) | 600 / 10 min per IP | `Cache-Control: public, max-age=2592000, immutable` |

### Safeguards & limits
- Zoom strictly limited to **z 15–19**; tiles outside the served West Bank area return `404` without calling upstream.
- `redirect: 'error'`, **6 s** timeout, **400 KB** stream body cap.
- Validates both `Content-Type: image/jpeg` and JPEG magic bytes (`FF D8 FF`) before caching or serving.
- Concurrency cap: at most **6** upstream tile requests in flight across the server, with single-flight per `z/x/y`.
- In-memory byte-budgeted LRU cache: **48 MB**.
- Returns `404` when upstream has no tile or fails; `public/map.html` automatically falls back to the normal vector style with no alarming error message.

### Kill switch
Set `WIND_AERIAL=off` in the server environment and restart `wind-api`:
- `GET /api/map/aerial/{z}/{x}/{y}.jpg` immediately returns `404` with zero upstream traffic.
- Clients with the Photo toggle on silently fall back to the standard vector map.
