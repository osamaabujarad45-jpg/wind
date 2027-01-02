# Wind Pilot-to-Perfection Plan · 30 December 2026

Owner-requested expansion plan added on 30 December 2026 from three read-only empirical audits (`subq-savant-1.5` `max` for live data pulling and codebase measurement; every cited file, line, and legal boundary verified in code by Overall Lead Gemini 4 Neon). **Implementation rule (owner instruction, 30 Dec 2026):** all code, schema, UI, worker, and test implementation is executed by **GPT 6.3 Astra** (`codex_hub`, `serviceTier: "priority"`), designed/signed off by **Claude Opus 5.6** (`low`), and independently reviewed by **Gemini Helium** (Pro) — never implemented by SubQ 1.5.

For the live branch `HEAD`, PR #382 check state, and active `HOLD` gates, always read the single canonical pointer [WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md](./WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md). Do not duplicate live SHAs here.

---

## 1. Strict Pilot-Today Go/No-Go Checklist (Before Inviting Real Customers)

Code coverage across Wind's 3-in-1 surface (Ride + Send/Parcel + Food/Shop + Captain + Merchant + Admin) is unusually thorough, but **live production** (`docs/operations/deploy.md`) is still on release `20261224004430` (`master a1391f40`, web `1.1.20`, APK `1.1.20 vc79`), while the release branch carries Wind 6 Monochrome, `1.1.22`, PostgreSQL migration `70` (`DLV-06` per-order minimum), hardened `MER-07` FIFO shop payout, Duet PRs `#394`–`#401`, and the OPPO Home clip fix.

Do **not** open real customer invitations until every Go/No-Go item below is closed (or explicitly waived in writing by the owner):

| # | Gate | Why it blocks Pilot Today | Concrete action / pass condition |
| --- | --- | --- | --- |
| **G1** | **Merge & deploy reviewed candidate** | Live server runs `1.1.20` (missing `MER-07` FIFO, `DLV-06` minimum snapshot, Wind 6, map/location recovery) | Follow `docs/operations/deploy.md`; run `node scripts/check-deployment.mjs --origin <live>` (`10/10`), `/api/health` (`ok:true`), `/api/ready` (`{"ok":true,"schema":3}`). |
| **G2** | **Fresh `1.1.22 vc82` consumer APK & OPPO walk** | Signed `vc81` (`7e3bff6e…`) was cut before Duet `#397`–`#401` and Slice D's OPPO Home `SearchPill` fix | Cut fresh `production-apk` (`vc82`), verify manifest/signer (`5947bab0…`)/29 permissions/16 KB `.so`, install on physical OPPO `CPH2127`, walk Ride + Send + Shop (`D01`–`D15`), confirm zero bottom clip on Home, lost-reply accept (`P0 C`), and manual 200% Arabic TalkBack. |
| **G3** | **Captain background GPS decision (`app.config.js:39`, `eas.json:13-40`)** | Consumer APK (`ps.wind.app`) blocks background/FGS location permissions; captains lose GPS if screen locks or app backgrounds | **Owner choice today:** (a) build & sign `captain-production-apk` (`ps.wind.app.captain`, requires `GOOGLE_SERVICES_CAPTAIN_JSON`) and verify background fixes on OPPO; **or** (b) operate pilot on consumer APK with explicit captain instruction to keep Wind open (`c.keepWindOpen`) and test one locked-phone trip. |
| **G4** | **Safety alert phone (`P0 F`, `server/domain/alert-account.ts`)** | Unset in recorded live env; production suppresses admin pushes, so SOS reports only show on Dashboard | Set non-admin active alert phone in Admin → Settings (`AlertAccountSettings`) + `WIND_ALERT_USER_ID` fallback + name backup responder; run `POST /api/admin/alert-account/test` and one test SOS. |
| **G5** | **Push delivery proof (`P0 G`) & SMS decision** | `WIND_EXPO_PUSH_ENABLED=1` is live, but locked-phone receipt for merchant/captain/customer is unproven; no SMS provider active | Deliver real push to locked Android phone for merchant order, captain job, and customer assigned; verify `/api/admin/outbox/review` empty; record owner decision on SMS vs WhatsApp share for pilot. |
| **G6** | **Live runtime flags (`WIND_SQLITE_QUOTES`, `WIND_SQLITE_DRIVER_DOCS`)** | Both unset in live snapshot: quotes off hides Dashboard "arrived on time" (`admin/index.tsx:270`) and disables locked quotes; docs unset skips paper checks for captains without rows | Record explicit owner decision for both flags before pilot launch; verify live tariffs in `/api/me` (`rideBase 8`, `ridePerKm 1.1` vs older `docs/PILOT.md` text). |
| **G7** | **Live operational readiness & counted drawer (`P0 E`)** | Live DB/shop/captain/backup state must be verified on actual VM | Confirm ≥1 approved, licensed, published Tulkarm shop with items & today's hours; ≥1 active online captain per line under cash cap; fresh `/data/backups/last-ok` (`backupStale: false`); execute 1 real test order per line (Ride, Parcel, Shop) and run `node scripts/shift-reconcile.mjs --db /data/wind.db --from ... --to ... --drawer-delta-cents <counted> --json` to `0` agorot unexplained. |
| **G8** | **Optional Day-0 quick win: Arabic map labels (`public/map.html:165,848`)** | Currently `62.5%` z12 / `59.7%` z14 Arabic coverage; `30.2%` of z14 named features have Arabic `name` without `name:ar` and are blank; tapped `placeName` checks `name:en` before `name` in Arabic mode | Tiny low-risk patch (Phase M0.1 below) recovers z14 Arabic labels `59.7% -> 89.9%` with zero Latin/Hebrew leak before cutting `vc82` & server deploy. |

---

## 2. Pillar 1 — 4× More Accurate & 10× Faster Maps + Complete Legal West Bank Coverage

### 2.1 Measured Baseline (30 Dec 2026) vs Quantified Targets

All baseline metrics below were empirically measured on 30 Dec 2026 against live Geofabrik OSM PBF (`123,136,487 B`, SHA-256 `fd016959…`), live Overture Maps `release/2026-12-16.0` on S3, live Microsoft Global ML Buildings (`RegionName=WestBank`, 6 quadkeys, `68,119,692 B`), live `tiles.openfreemap.org` endpoints, and Wind's shipped `server/data/places-ps.json.gz` clipped strictly to `infra/osrm/west-bank.geojson`:

| Area | Measured Baseline (30 Dec 2026) | Target (4× Accuracy / 10× Speed) | Verification Command / Harness |
| --- | --- | --- | --- |
| **Cold map `ready`** | `17,165–24,223 ms` on 400 kbps / 400–2,000 ms RTT (`provider-failures.md:26`); web Home tappable `4,548 ms` median | **`<= 2,000 ms` p50 / `<= 2,500 ms` p95** on OPPO 4G (~10× faster); web Home tappable `<= 1,200 ms` | `scripts/f0-baseline.mjs`, `scripts/check-web-speed.mjs`, new `scripts/map-perf-audit.mjs` |
| **Tile / style / glyph RTT** | `tiles.openfreemap.org`: style 43 KB (`116 ms`), TileJSON 19 KB (`146 ms`), sprite 77 KB (`139–201 ms`), Arabic glyphs 96 KB (`191 ms`), z14 tiles 30–200 KB (**`148–1,856 ms`**) | Self-hosted PMTiles + style/glyphs/sprites via Caddy on Israel Central VM: **tile p50 `<= 80 ms`, p95 `<= 150 ms`**, metadata p95 `<= 30 ms`, zero calls to `tiles.openfreemap.org` | `curl -w "%{time_total} %{size_download}"` corpus benchmark + DevTools/HAR zero-3p check |
| **Shared `MapHost` reuse** | Android customer tabs only (`src/map-host.tsx:13-18`); web & iOS reboot page per screen | **>= 95% reuse** across Home → Book → Order on Android & web; `<= 1` boot per session; pan/zoom p95 frame `<= 18 ms` | `map_host_boot_total`/`reuse_total`, `tests/map-host-3d.test.mjs`, OPPO `dumpsys gfxinfo` |
| **West Bank localities** | `412/467` non-settlement GeoNames in top-5 (**`88.2%`**), `430/467` any (`92.1%`), `46/467` missing locality within 1 km; Hebron **`63.1%`** (`53/84`) | **`>= 97%`** locality@5, **`>= 99%`** any@5, every governorate **`>= 90%`**; 100% of PCBS 580 / OCHA 850 / UNRWA 19 crosswalked | `node scripts/places-audit.mjs --recall` + new `scripts/pcbs-coverage-audit.mjs` |
| **Arabic map labels** | z12 (190 tiles): `12,324/19,711` (`62.5%`) have `name:ar`; z14 (6 cities): `2,436/4,081` (`59.7%`), with **`1,231` (`30.2%`)** having Arabic `name` without `name:ar`; fresh OSM POIs: `26.9%` Arabic-only `name` | **Phase M0:** `>= 89.9%` z14 via Arabic-script `name` fallback (`public/map.html:165,848`); **Phase M1:** `>= 95%` via OSM/PCBS/OCHA/Overture enrichment; **zero** Latin/Hebrew leak in Arabic UI | New `scripts/tile-label-audit.mjs` (`@mapbox/vector-tile` + `pbf`) + `tests/map.test.mjs` |
| **Buildings** | Wind own index: **`0`**; OSM: `171,148` ways; Overture `2026-12-16.0`: **`539,453`** (`295` heights, `1,322` floors); Microsoft WestBank: **`665,482`** (`632,314` conf `>= 0.7`); **Google Open Buildings v3: `0` in West Bank (verified 404 on S2 cell `151`)** | Conflated PMTiles building layer (`Overture` -> `Microsoft >5m` -> `OSM >5m`) covering `>= 95%` of union inside `west-bank.geojson`; archive `<= 150 MB` | New `scripts/geo-coverage-audit.mjs` + `pmtiles show` |
| **Stores / POIs** | Wind served: `26,165` named (`6,482` shops; `2,048` contacts `7.8%`); OSM named POIs: `17,818`; Overture Places strictly inside West Bank: **`17,058`** (`10,399` Arabic primary, `14,119` phones, `5,432` websites) | Merge OSM + Overture Places + Wind merchants + approved community suggestions (150 m folded-name dedupe); `>= 95%` valid Overture places searchable; contacts gated behind rights/privacy review | `scripts/places-audit.mjs` + `scripts/geo-coverage-audit.mjs` |
| **Streets & reverse geocode** | OSM: `89,711` highways (`10,431` named); `build-places-index.mjs:196` uses `STEP = 0.0012` (~130 m) vs `pinLabel` 120 m match radius → gaps; area reverse-geocode median `1,050 m` | Reduce street `STEP <= 0.0005` (~55 m); reverse-geocode POI p50 `<= 10 m`, street p50 `<= 30 m`, area p50 `<= 250 m`; self-hosted wider geocoder (Photon/Nominatim) p95 `<= 150 ms` | New `scripts/reverse-geocode-audit.mjs` + `scripts/run-tests.mjs --filter=place` |

### 2.2 Strict Legal / ToS Boundary (Non-Negotiable)

- **FORBIDDEN:** Scraping, caching, storing, or redistributing Google Maps Places/tiles/routes or Apple Maps data (explicitly prohibited by Google Maps Platform ToS §3.2.3 and Apple Maps Terms). Keep Google Routes display-only proxy (`server/domain/google-routing.ts`) and optional Google renderer strictly transient and compliant.
- **LEGAL & AUTHORIZED SOURCES ONLY:** OpenStreetMap (ODbL 1.0, Geofabrik pinned PBF), Overture Maps Foundation (ODbL / CDLA-Permissive-2.0, `release/2026-12-16.0` on S3), Microsoft Global ML Building Footprints (`RegionName=WestBank`, ODbL), UN OCHA HDX / UNRWA (CC BY 4.0 / public), Wind merchant catalog & verified community suggestions (`place-contributions.ts`). PCBS / GeoMOLG / MTDE postcode feeds remain subject to written permission (`docs/operations/map-data.md`).
- **Google Open Buildings v3 note:** Verified `0` coverage in West Bank (region is outside Google Open Buildings v3 footprint); do not allocate effort to it — use **Overture Buildings + Microsoft WestBank + OSM**.

### 2.3 Self-Hosted 10× Speed Architecture

1. **Zero-daemon PMTiles on existing Israel Central VM (`infra/vm-israel/Caddyfile`):** Serve immutable content-hashed `/tiles/west-bank-<sha256>.pmtiles`, `/tiles/style-<sha256>.json`, `/tiles/fonts/{fontstack}/{range}.pbf` (~350 KB total for Noto Sans Latin + Arabic), and `/tiles/sprites/wind.{json,png}` (77 KB) via Caddy `file_server` with HTTP `Range`/`206` support and `Cache-Control: public, max-age=31536000, immutable`. Adds ~0 MB VM RAM.
2. **Planetiler build pipeline:** Pin `ghcr.io/onthegomap/planetiler` building `west-bank-<sha256>.pmtiles` (OpenMapTiles schema + conflated building/POI layers, maxzoom 14–15, gate `<= 150 MB`).
3. **Client (`public/map.html`):** Vendor `pmtiles` protocol, switch `STYLE_URL` to `/tiles/style-<sha256>.json`, drop `tiles.openfreemap.org` from `preconnect` and CSP (`server/main.ts:251-260`, recompute inline script SHA-256 per `MAP.md:70-73`). Note: current cold Brotli wire is `308–324 KB` vs `330 KB` budget (`scripts/check-scenarios.mjs:1486`); lazy-load `pmtiles` or update budget explicitly with recorded baseline (never silently weaken).
4. **Shared `MapHost` parity:** Extend `HOST_PLATFORMS` (`src/map-host.tsx:13-18`) to `'web'` with pre-warming and `map_ready`/`map_failed` instrumentation.
5. **Self-hosted wider search:** Co-locate Photon or self-hosted Nominatim behind `GEOCODER_URL` (`server/domain/place-search.ts:57`) only after measuring `free -m` on the 4 GB VM (separate small instance if RAM is tight).

---

## 3. Pillar 2 — 4× More Accurate Distance, ETA & Pricing Engine

### 3.1 Measured Proxy Baseline & Code Bugs Verified

Evaluating Wind's 105-case corpus (`77` inside West Bank routes) against public OSRM on 30 Dec 2026 (proxy baseline; live production has only 10 orders and `0` calibrated ETA samples — **no "4× accurate" claim is allowed until `>= 50` real GPS trips are measured**):

- **`distanceKm = crowKm × 1.3` (`src/model.ts:436-438`) error:** median `10.7%`, mean **`15.2%`**, p90 **`32.9%`**, max **`66.3%`** (actual road/straight ratio median `1.338`, p90 `1.939`, max `3.906`; Jerusalem outskirts worst `43.1%` mean / `66.3%` max; Hebron–Jenin `−₪43` fare error).
- **Fallback ETA (`km × 1.2` = 50 km/h) error:** median `21.1%`, mean **`27.1%`**, p90 **`53.8%`**.
- **Fallback ride fare error (`₪8 + ₪1.10/km`):** mean abs **`₪3.12`**, signed `−₪2.42`, max `−₪43`, only `48/77` within `₪1`.
- **Verified code defects to fix:**
  1. **Slow-checkpoint double-count when `perMinute > 0`** (`server/main.ts:3252,3260` + `src/model.ts:533`): `trip.minutes` already adds `slow × 15` via `route-quality.ts`, and `recommend()` adds `slow × 15` again in `delayMinutes`. Zero impact at default `perMinute = 0`, must fix before enabling time pricing.
  2. **Closed-checkpoint ETA vs price divergence** (`route-quality.ts:5-7` vs `server/main.ts:3259-3260`): ETA omits un-avoidable closed delay while `recommend()` adds `closed × 30` to `delayMinutes`. Unify to one policy.
  3. **Three inconsistent fallback speeds:** `50 km/h` on `×1.3` (`main.ts:3252`), `50 km/h` (`model.ts:533`), vs `30 km/h` straight-line (`dispatch.ts:68`).
  4. **Missing telemetry:** `quotes.graph_version` is always `null` (`quotes.ts:254-260`); OSRM hit/fallback/error rates are not counted; `summarizeEtaCalibration()` (`server/domain/eta-calibration.ts`) has zero production callers.

### 3.2 Target Engine Architecture (Phased)

- **Phase M0 (Pilot Day 1, zero new infra):**
  1. Land Arabic map fallback (`public/map.html:165,848`, `src/map-math.ts:164-166`) + recomputed CSP hash + tests.
  2. Add additive `route_predictions` table (SQLite + PG parity) logging `(order_id, quote_id, stage, provider, graph_version, km, seconds, estimated, slow_checkpoints, closed_checkpoints, created_at)` plus OSRM hit/fallback/cache/detour counters in `/api/admin/routing`.
  3. Run `node scripts/route-corpus-audit.mjs --osrm http://127.0.0.1:5000` on VM to replace public proxy with true Wind OSRM baseline; fix slow-checkpoint double-count (guarded by unit test at `perMinute > 0`) and reduce `build-places-index.mjs:196` `STEP` from `0.0012` to `<= 0.0005`.
- **Phase M1 (Pilot Week 1):** Refresh OSRM MLD graph from pinned Geofabrik PBF, populate `graph_version` from `BUILD-MANIFEST` into routes & quotes, deploy self-hosted PMTiles + Caddy + merged OSM/Overture/Microsoft/PCBS place index + web `MapHost`.
- **Phase M2 (After `>= 50` real golden GPS trips, `>= 3` per governorate):**
  1. **OSRM MLD Live Traffic Overlay:** Aggregate existing 3 s active-trip captain `/api/location` fixes (`accuracy <= 50 m`, `3 s <= dt <= 120 s`, `5–100 km/h`, zero user/order PII) into anonymous `road_speed_samples(segment_key, hour_bucket, day_type)` -> emit `traffic.csv` (`nodeA,nodeB,speed_kmh`) -> run staged `osrm-customize --segment-speed-file traffic.csv` every 15–30 min with atomic symlink swap / `osrm-datastore --only-metric`.
  2. **Per-Checkpoint EMA Delay:** Replace static `SLOW_MINUTES = 15` with GPS-observed crossing-time EMA (clamped `0–60 min`, default `15 min` until `n >= 10`).
  3. **Corridor-Specific Fallback Matrix:** Precompute OSRM city-pair & PCBS centroid `roadFactor` + `avgSpeedKmh` table, replacing flat `×1.3` and `km × 1.2` (target fallback distance MAPE `<= 5%`, ETA `<= 15%`).
  4. **Golden 50-Trip CI Gate (`tasks/routes-golden.json` + `scripts/route-accuracy-audit.mjs`):** Enforce OSRM distance MAPE `<= 2.5%` (4× better than `15.2%`), ETA MAE `<= 2 min` / MAPE `<= 10%` / `>= 80%` within ±5 min, fare error `<= ₪1` on `>= 95%` of trips. Any tariff formula change requires explicit owner approval + dual non-writer money review.

---

## 4. Pillar 3 — Expanded Live Measurements (D11–D16) & 3-in-1 Completeness

### 4.1 New Operational Measurement Dimensions (Beyond Release-Quality D1–D10)

Keep existing D1–D10 (`tasks/plan.md`) as **release-candidate quality dimensions** (still governed by anti-gaming rules & `<= 8.5` cap while `HOLD`). Add **D11–D16** as **live operational pilot dimensions**, served via read-only `GET /api/admin/pilot-metrics?from&to` + CLI `scripts/pilot-metrics.mjs` (same zero-PII pattern as `scripts/shift-reconcile.mjs`; full runnable SQLite SQL archived in private research bundle `C:\w\wind-private-evidence\2026-12-30\subq-research\subq-3in1-audit.md`):

| Dim | Operational Domain | Key Metrics & Pilot Targets | Minimum Day-1 Instrumentation Gaps to Close |
| --- | --- | --- | --- |
| **D11** | **Dispatch Liquidity & Conversion** | Ride/Parcel search→accept `>= 90%`; Shop accept `>= 85%`; time-to-accept p50 `<= 3m` / p95 `<= 10m` (Shop p95 `<= 4m`); 0 stuck searches >60m; captain online→busy `0.4–0.9`; customer cancel `< 10%`; driver release `< 5%`; zero-supply heatmap | Log `CAPTAIN_ONLINE`/`OFFLINE` in `session-mode.ts:87-95,132-150`; log `OFFER_SUBMITTED` before offers clear on accept; 1-min supply snapshot. |
| **D12** | **Routing, Map & ETA Ground Truth** | Trip-time MAE `<= 180s` (then `<= 120s` in M2), arrived-on-time `>= 80%`, AR place-search hit `>= 70%`, 100% Arabic POI labels, `map_ready` p95 `<= 3,000 ms` / failure `< 2%`, estimated-route share `< 5%`, 100% arrivals `<= 300 m` | Persist `POST /api/runtime/diagnostics` (`runtime-readiness.ts:148-158`) into bounded table; emit remaining 5/7 declared categories (`map_ready`, `map_failed`, `command_pending`, `command_recovered`, `intro_released` from `src/client-diagnostics.ts:3`); enable `WIND_SQLITE_QUOTES=1` or store `route_predictions`. |
| **D13** | **Merchant Ops & Fulfillment** | Accept p95 `<= 4m`; merchant reject/expire `<= 5%`; prep-time on-time `>= 80%`; consent approval `>= 70%` / expired `<= 10%`; 0 no-captain alerts; handover exception `<= 3%`; 0 unexplained broken seals; 100% fault recorded `< 2d`; refunds `<= 2%` | Already queryable from `shop_orders`, `shop_lines`, `shop_changes`, `shop_handover_checks`, `shop_seals`, `shop_faults`, `shop_ledger`; surface `/api/admin/shop/attention` count on Admin Dashboard. |
| **D14** | **Cash Integrity, Drawer & Abuse** | 0 captains owing >24h; total exposure `< 50%` cap; cash-cap hits `< 1/day`; short/over door `< 2%` (0 unexplained); 0 pending/disputed remittances at close; **daily `shift-reconcile.mjs` drawer variance = `0` agorot**; 0 locked proof codes at close; ADM-11 collusion/concentration watch | Log `CASH_CAP_REFUSED` in `guardCashCap` (`server/main.ts:5721-5725`); add `oldestUnremittedAt` to `/api/admin/cash`; schedule daily `shift-reconcile.mjs` cron. |
| **D15** | **Network Resilience & Field Observability** | Push delivery `>= 97%` (jobs/offers p95 `<= 10s`); push open rate measured (`>= 50%`); API reconnect `<= 2` polls; crash-free sessions `>= 99%`; 0 in-transit location silence gaps `> 5m`; battery/data per shift recorded; 100% captain APK flavor visibility | Emit `CrashGuard` (`src/crash-guard.tsx:13`) + notification tap event (`src/native-push.ts`); send `appFlavor` in `/api/push/native/register`. |
| **D16** | **Support, Disputes & Trust Loop** | First staff response p95 `< 30m`; 0 threads waiting `> 1h`; 100% disputes resolved `< 24h`; 100% lost-item cases tagged with outcome; rating completion `>= 40%`; D7 repeat retention `>= 25%`; 0 safety incidents open `> 15m`; complaints `< 10 / 100` orders | Add closed-outcome tag on `lost_item` support threads; wire D16 SQL into `/api/admin/pilot-metrics`. |

### 4.2 3-in-1 Completeness Gaps & Real-App Competitor Rule Filter (`AGENTS.md` 11 Dec)

Verified gaps across Ride, Send/Parcel, Shop, Captain, and Admin (every addition passes the 11 Dec Competitor Rule — solves a real cash-first/West-Bank problem, reuses existing screens/kit, zero `docs/design/text-budget.json` growth):

- **Week 1 High-Priority Fixes (P1, GPT 6.3 Astra):**
  1. `GET /api/admin/pilot-metrics` + `scripts/pilot-metrics.mjs` + persisted client diagnostics (`map_ready`/`map_failed`/`CrashGuard`) + `CASH_CAP_REFUSED` audit + daily `shift-reconcile.mjs`.
  2. **Shop destination edit before accept (SRS §4.3a gap):** Extend `POST /api/orders/:id/shop/edit` (`server/domain/shop.ts:820-879`) while `status='requested' && merchant_state IS NULL` to allow same-town `dropoffCity`/`dropoffPoint` with minimum/ceiling recheck, reusing `ShopEditor` fields.
  3. **`PAY-09` admin review action:** Wire existing `POST /api/admin/users/:id/shop-review` (`server/domain/shop.ts:1990-2003`) to one action in Admin Users so support can lift a customer's cash-shop pause in-app.
  4. **Customer post-delivery refund/dispute visibility:** Show read-only fault/refund/dispute status inside existing `ShopCustomerPanel` (`src/shop-ui.tsx:175-297`).
- **Explicitly Deferred / Policy-Gated (P2 / Wind 6 — DO NOT bloat Pilot Day 1):**
  - Parcel goods COD (`SHIP-12`, PG-only `WIND_GOODS_COD`), parcel fragile/weight fields (free-text `detail` covers pilot; freight disabled live), Ride boarding PIN on SQLite (`RIDE-07`, trip code at end remains active — document owner waiver or implement on SQLite), scheduled shop delivery (`DLV-16`), Group Order, customer↔merchant chat (`NTF-05`), shop promo codes (`CON-06` intentionally off), merchant staff PINs, ADM-07/08/11 admin screens.
- **Explicitly Rejected Anti-Patterns (11 Dec Rule):** Surge pricing, neon promo banners / urgency tags / AI sparkles / upsells, ad/attribution SDKs (`NFR-04`), stored wallets/cards (`G-PAY`), extra navigation tabs or duplicate service flows.

---

## 5. Pillar 4 — Minimal User Traffic Input & Owner-Toggleable Telegram / WhatsApp Bot

### 5.1 Part A — Minimal, High-Validity User Traffic Input (1–2 Taps, Zero Clutter)

Grounded in existing `src/app/roads.tsx`, `server/main.ts:4390-4494`, `src/corridor-reliability.ts`, and `docs/design/text-budget.json`:

1. **Backward-compatible 4-state UI on 3 stored DB statuses:** Keep `checkpoint_reports.status IN ('open','slow','closed')` and add additive columns (`level IN ('','light','heavy')`, `direction IN ('both','inbound','outbound')`, `lat`, `lng`, `accuracy`, `speed_kmh`, `geo_bucket`, `weight`, `source`, `source_ref_hash`, `request_id`). Visible buttons: `سالك` / `Open` (`open`), `أزمة خفيفة` / `Light traffic` (`slow+light`), `أزمة خانقة` / `Heavy traffic` (`slow+heavy`), `مغلق / حاجز` / `Closed` (`closed`).
2. **1–2 tap UX (no new tab or screen):**
   - Lift customer 403 at `server/main.ts:4426` & `src/app/roads.tsx:48` so **every active signed-in user** (customer, captain, admin) can report; keep `needActive(user)` and 10-min/checkpoint + 30/h cooldowns + idempotent `requestId`.
   - One shared `FilterChips` direction picker at the top of `Roads` (default `both` -> **1 tap** to report; directional report = **2 taps**).
   - **1-tap "Still accurate?" (`POST /api/roads/:id/confirm`):** `✓ ما زال` (`Still`) / `✗ تغيّر` (`Changed`) on active reports (not own report, 1 vote/user/report, extends freshness up to 2h hard cap).
   - **Silent GPS quick-prompt:** Only if foreground location permission is ALREADY granted (never prompts on open) and user is `<= 2 km` from a pinned checkpoint, show 1 `Plate` ("Near {name}: road status?") with the 4 buttons. Optional Phase 2 captain live-trip slow-movement `Banner` (`< 15 km/h` for 90 s within 2 km of a checkpoint, max 1/15 min).
   - **Text budget invariant:** Every new copy key must stay `<= 7 words`, zero new `reason=` props in `roads.tsx`, and total `copyWords` must **never** exceed `docs/design/text-budget.json` (`16,119` words; trim dead copy if needed and verify with `node scripts/design-check.mjs`).
3. **Server-side Validity, Trust & Anti-Abuse (`src/road-consensus.ts`):**
   - Never trust client-claimed role/speed/weight. Server buckets GPS (`crowKm`, accuracy `<= 500 m`, age `<= 60 s`): `on_site (<= 2 km)`, `nearby (<= 10 km)`, `remote (> 10 km)`, `unknown` (missing GPS still accepted at lower weight).
   - Weight matrix: Admin `3.0`; Captain on live trip (`activeStatuses` + `driver_locations` `< 5m`) `3.0 / 2.0 / 1.0`; Active captain `2.0 / 1.5 / 0.7`; Active customer `1.5 / 1.0 / 0.5`; Bot Tier 1 trusted `2.0`; Bot Tier 2 corroborated `min(2.0, 0.8 × n)` (`n >= 2` independent sources in 20 min); Flagged reporter (2+ contradictions against `on_site` consensus in 24h) `× 0.1` for 24h.
   - Exponential decay `τ = 15 min`, stale downgrade after `30 min`, hard expiry `2 h`. **Safety rule:** never show green `Open` when stale/empty or when any fresh `on_site`/live-captain `slow`/`closed` report exists; conflicts (`second >= 0.7 × top`) surface `uncertain = true` (`غير مؤكد` / `Unconfirmed`) with the **more restrictive** status winning. Zero reporter identity ever returned in API responses; coordinates scrubbed on account deletion and pruned after 30 days.

### 5.2 Part B — Owner-Toggleable Telegram & WhatsApp Traffic Group Bot

1. **Legal & ToS-Compliant Ingestion Only:**
   - **Telegram (Primary — Official & Free):** Official Telegram Bot API (`getUpdates` long-poll — **zero inbound port**) added by owner/partner to authorized traffic groups (BotFather `/setprivacy` disabled) or channels (bot as admin). Unofficial userbots (MTProto) are **NOT** recommended (account ban risk).
   - **WhatsApp (Compliant Forward Bridge):** Meta Official WhatsApp Business Cloud API webhook (`GET` verify token + `POST` `X-Hub-Signature-256` HMAC-SHA256 on raw body) where trusted volunteers/admins/captains forward traffic updates to Wind's official WhatsApp Business number. **NEVER** bundle unofficial WhatsApp Web scrapers (`Baileys` / `whatsapp-web.js`) into Wind's core API (Meta ToS violation, permanent number ban).
2. **Process Isolation (Zero-Touch Core API):**
   - Separate daemon `server/traffic-bot-worker.ts` (`wind-traffic-bot.service` on loopback `:4010`), sharing SQLite WAL / PostgreSQL via `runtimePersistence()`. Core `server/main.ts` only adds a bounded HMAC-verifying forwarder for WhatsApp webhook (`1.5 s` timeout, always returns `200 EVENT_RECEIVED` so worker outage never harms rides/orders) and reads active `traffic_bot_signals` in `roads()` ONLY when `mode === 'live'`.
3. **Deterministic West Bank Arabic/Arabizi Parser (`src/traffic-parse.ts` + `server/data/traffic-entities.json`):**
   - `< 2 ms` deterministic pipeline using existing `foldPlace()` + Arabic clitic stripping across 29 starter West Bank checkpoints (Qalandia, Container, Huwara, Za'tara, Atara, Jabara, Anabta-Einav, Shavei Shomron, Deir Sharaf, Al-Hamra, Tayasir, Beit El/DCO, Tunnel, Al-Nashash, Gush Etzion, Jaba', Mikhmas, Ayoun al-Haramiya, Sarra, Beit Furik, Awarta, Tulkarm/Qalqilya/Jenin/Al-Bireh entrances, Shufa, Avnei Hefetz, Taybeh, Allenby) + ambiguity guards (`النفق`, `صرة`).
   - Hard-reject gates BEFORE entity matching: duplicates, staleness (`> 30 min` / `البارحة` / `قبل ساعة`), **questions (`?`/`؟`/`كيف`/`شو وضع`/`حدا بعرف` -> `rejected_question`)**, negation windows (`مش سالك -> slow/heavy`, `ما في أزمة -> open`), unsafe security chatter (`إطلاق نار`/`اشتباك` -> `rejected_unsafe_content`).
   - Anti-rumour corroboration: Tier 1 publishes at confidence `>= 0.75` if uncontested; Tier 2 requires `>= 2` independent `source_ref_hash` sources in 20 min (`>= 3` to clear a closure to `open`). Optional owner-toggleable bounded LLM fallback (`<= 200/day`, stripped text only, confidence capped at `0.6`, always requires Tier 2 corroboration).
4. **Zero PII Stored:** Never persist raw message text, sender phones, `@handles`, display names, group titles, or media. Store only salted `HMAC-SHA256` hashes (`WIND_TRAFFIC_HASH_SECRET`), structured parsed enums/confidence, and sanitized error codes. Prune events after 7 days and signals after 30 days. Update `server/privacy.html` / `server/terms.html` with owner/legal approval before flipping `live`.
5. **Owner Control & 1-Tap Kill Switch (PostgreSQL Migration 71 + SQLite parity):**
   - Single source of truth `traffic_bot_settings.mode IN ('off','shadow','live')`, default **`'off'`**. Switching to `off` or `shadow` atomically sets `traffic_bot_signals.active = 0` and invalidates corridor board immediately.
   - `platform_admin`-only routes (`/api/admin/traffic-bot/{status,mode,sources,events}`) + new `src/app/admin/traffic.tsx` (in desktop rail & phone More/Settings) + **Admin Dashboard health card & 1-tap red kill switch** (`src/app/admin/index.tsx`).

---

## 6. Recommended Execution Order (GPT 6.3 Astra Implementation Slices)

| Phase | Slice | Implementation Owner | Design / Code Review Gate |
| --- | --- | --- | --- |
| **Today (Pilot Go/No-Go)** | Close `G1`–`G7` (deploy reviewed candidate, owner inputs `P0 F`/`P0 G`/captain GPS/flags, cut `vc82`, OPPO walk & `0`-agorot drawer) + optional `G8` Arabic `map.html` fallback (`59.7% -> 89.9%`) | Lead + GPT 6.3 Astra (`medium`) for `G8` | Opus 5.6 (`low`) + Helium Pro + `test.ps1` + live smoke checks |
| **Week 1 — Slice T1** | **D11–D16 Pilot Metrics & Instrumentation** (`GET /api/admin/pilot-metrics`, `scripts/pilot-metrics.mjs`, persisted diagnostics + 5 missing categories, `CASH_CAP_REFUSED`, `route_predictions` + `/api/admin/routing`, slow-checkpoint double-count fix, `STEP <= 0.0005`) | GPT 6.3 Astra (`high`) | Dual non-writer (persistence/money): Helium Pro + SubQ 1.5 (`max`) |
| **Week 1 — Slice T2** | **Minimal User Traffic Input (Part A)** (`src/road-consensus.ts`, `roads.tsx` 4-state + direction + 1-tap confirm + silent GPS nudge, SQLite + PG migration 71 Part 1, `roads.test.mjs`, `check-readiness.mjs`) | GPT 6.3 Astra (`high`) | Opus 5.6 (`low`) spec + PNG + Helium Pro + SubQ 1.5 (`max`) (migration 71) |
| **Week 1 — Slice T3** | **Self-Hosted PMTiles + 10× Map Speed + Merged West Bank Places** (OSM + Overture `2026-12-16.0` + Microsoft WestBank + PCBS/OCHA/UNRWA, Caddy `/tiles/*`, `pmtiles` client, web `MapHost`, perf/coverage audit scripts) | GPT 6.3 Astra (`high`) | Opus 5.6 (`low`) + Helium Pro + `check-scenarios`/`check-web-speed`/OPPO `f0-baseline` |
| **Week 2 — Slice T4** | **Owner-Toggleable Telegram & WhatsApp Traffic Bot (Part B)** (`src/traffic-parse.ts`, 29-checkpoint lexicon, `server/domain/traffic-bot.ts`, `server/traffic-bot-worker.ts`, WhatsApp HMAC webhook forwarder, `src/app/admin/traffic.tsx` + Dashboard kill switch, SQLite + PG migration 71/72) | GPT 6.3 Astra (`xhigh`) | Opus 5.6 (`low`) + dual non-writer (auth/persistence/deploy): Helium Pro + SubQ 1.5 (`max`) |
| **Week 2 — Slice T5** | **3-in-1 P1 Polish & 4× ETA Calibration** (shop destination edit before accept, `PAY-09` admin review UI, customer refund status; after `>= 50` golden GPS trips: OSRM MLD `--segment-speed-file`, per-checkpoint EMA, corridor fallback matrix, `tasks/routes-golden.json` CI gate) | GPT 6.3 Astra (`high`) | Opus 5.6 (`low`) + dual non-writer for shop/money/pricing paths |

---

## 7. Open Owner Decisions Needed Before Coding T2–T5

1. **Pilot Today (`G3`, `G4`, `G6`):** Confirm captain APK strategy (`captain-production-apk` vs consumer APK keep-open), alert phone account + backup responder (`P0 F`), `WIND_SQLITE_QUOTES`, and `WIND_SQLITE_DRIVER_DOCS`.
2. **Arabic `map.html` Quick Win (`G8`):** Approve landing the 3-line Arabic `name` fallback (`59.7% -> 89.9%` z14 Arabic labels) right before cutting `vc82` & deploying today?
3. **Traffic Bot Policy (Slice T4):** Confirm (a) Telegram sources are partner-authorized groups/channels via Official Bot API (not userbot); (b) bot-derived statuses stay unlabelled to riders (source visible to `platform_admin` only); (c) privacy/terms wording approval before enabling `live` mode.
4. **External Geo Permissions & VM Sizing (Slice T3):** Confirm VM disk/RAM headroom for ~150 MB PMTiles + optional self-hosted Photon/Nominatim, and status of written permission for PCBS/GeoMOLG/MTDE feeds.
