# Implementation plan: finish Wind / Fastship

## Release-gate closure plan · 27 December 2026

### Overview

The unified Wind 5 release branch is `codex/wind5-quality-1226` (Wind 4 `184880a3` integrated at `afa7d658`, 2,035 tracked files). See [the current evidence](evidence.md#wind-5-five-wave-checkpoint) and [the single live handoff](../docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md). Keep the release on **HOLD** while RG-04 and RG-06 through RG-09 remain open.

### Pilot-to-Perfection expansion plan · 30 December 2026

An empirical, implementation-ready addendum has been added in **[WIND-PILOT-TO-PERFECTION-PLAN-2026-12-30.md](../docs/operations/WIND-PILOT-TO-PERFECTION-PLAN-2026-12-30.md)** covering four owner-requested pillars backed by live West Bank dataset measurements (OSM PBF, Overture Maps `2026-12-16.0`, Microsoft Global ML Buildings `WestBank`, OpenFreeMap tile RTTs, and the 105-case route corpus):

1. **Strict Pilot-Today Go/No-Go checklist (`G1`–`G8`):** merge/deploy latest candidate (live is still `1.1.20`), fresh `1.1.22 vc82` OPPO walk, captain background-GPS flavor decision (`ps.wind.app.captain` vs consumer keep-open), safety alert phone (`P0 F`), locked-phone push proof (`P0 G`), `WIND_SQLITE_QUOTES` / `WIND_SQLITE_DRIVER_DOCS` decisions, counted-drawer `0`-agorot reconciliation (`P0 E`), and optional Day-0 Arabic `map.html` fallback (`59.7% -> 89.9%` z14 Arabic labels).
2. **Maps 4× Accuracy & 10× Speed + Legal West Bank Coverage:** self-hosted PMTiles + glyphs/sprites via Caddy on the Israel Central VM (target cold ready `<= 2,000 ms`, tile p95 `<= 150 ms`), legal conflation of OSM + Overture (`539,453` buildings, `17,058` places) + Microsoft WestBank (`665,482` buildings; Google Open Buildings v3 verified `0` in West Bank) + PCBS/OCHA/UNRWA localities, shared web `MapHost`, and zero scraping of Google/Apple Maps.
3. **4× Distance, ETA & Pricing Calibration + Live Operational Dimensions `D11`–`D16`:** `route_predictions` + OSRM counters, OSRM MLD `--segment-speed-file` live traffic overlay, per-checkpoint EMA delay, corridor-specific fallback matrix, 50-trip golden GPS corpus gate, plus six live pilot dimensions (`D11` Dispatch Liquidity, `D12` Routing/Map/ETA Ground Truth, `D13` Merchant Ops, `D14` Cash Integrity/Drawer/Abuse, `D15` Network Resilience/Observability, `D16` Support/Disputes/Trust) and 3-in-1 P1 gap closures filtered by the 11 Dec Competitor Rule.
4. **Minimal 1–2 Tap User Traffic Input & Owner-Toggleable Telegram/WhatsApp Bot:** 4-state UI on 3 stored statuses (`level`/`direction`), GPS proximity & role trust weighting (`src/road-consensus.ts`), 1-tap `Still`/`Changed` confirmations, plus an isolated `server/traffic-bot-worker.ts` daemon using Official Telegram Bot API long-polling and Official WhatsApp Business Cloud API forward bridge, 29-checkpoint West Bank Arabic/Arabizi parser rejecting questions, zero PII persisted, and an Admin Dashboard `off`/`shadow`/`live` 1-tap kill switch.

**Execution split (owner rule, 30 Dec 2026):** `subq-savant-1.5` (`max`) is used for read-only data pulling/research and fallback reviews only; **GPT 6.3 Astra** (`codex_hub`, `priority`) owns all code/schema/UI implementation, **Claude Opus 5.6** (`low`) owns design specs/sign-off, and **Gemini Helium** (Pro) owns independent code reviews.

### Active journey focus

At pickup approach, ride start and return, give the captain an automatic view along the remaining road. The rider should see the vehicle and next stop together. This solves a specific problem on short screens in towns where the stop label and landmark matter. Use the existing trip sheet, turn sign, safety controls, navigation action and Recenter. Keep north up and let a gesture pause following. Restore map context for stale or off-route fixes, shared runs and holds. See [the map rules](../docs/design/system-2026-12/MAP.md).

1. Reuse the existing MapLibre page and OSRM response on baseline Android and web. Keep Apple Maps on iOS and optional Google rendering separate.
2. Verify turns, approach to the stop, exploration, Recenter, signal loss and recovery in Arabic and English. Include night, large text, small phones and a side sheet.
3. Preserve service provenance, closures and routing budgets. No new cloud resource, paid SDK or per-fix route request is needed for this view.
4. On a physical OPPO with a passenger operating the test app, measure first guidance, leg changes, detour recovery, external navigation return and battery use.
5. Compare both ends of a controlled field trip. Confirm turns against real streets, count unnecessary interactions and verify the actual request volume before considering heading-up or voice guidance.

### Wind 5 to Wind 6 roadmap: hands-on app study, 10/10 scorecard and big-picture blueprint

Keep all proven strengths of Wind 4 inside Wind 5, score every dimension out of 10 with executed evidence (aiming for 10/10), and keep **Wind 6** strictly gated until Wind 5 meets its score and release-gate targets. Any lead agent resuming this repository continues from the ordered execution queue below without re-planning.

#### 1. Hands-on real-app study protocol (ordered before Wind 5 final scoring)

Benchmark claims must come from **live, inside-the-app captures on physical OPPO `CPH2127`** (never emulators, never Play Store thumbnails from outside), filtered through the **11 December 2026 Competitor Rule** in `AGENTS.md`. Raw screenshots stay untracked under `.scratch/oppo-app-study/` and are never committed.

| Role | App | Android Package ID | In-App Flows to Capture on Physical OPPO `CPH2127` |
| --- | --- | --- | --- |
| **Navigation** | Google Maps | `com.google.android.apps.maps` | Route preview with detours & inline ETA pill; active turn-by-turn heading-up vs north-up; primary + secondary ("then") turn card; POI suppression; pan -> Recenter; Android PiP mini-nav; offline corridor download & signal-loss UX |
| **Navigation** | Waze | `com.waze` | Home/Work/`+ New` quick chips; 1-tap floating crowd-report button & hazard sheet (maps to Wind checkpoints); night glare contrast; vehicle-type selector; GPS-loss feedback |
| **Navigation** | Organic Maps / OsmAnd *(optional)* | `app.organicmaps` / `net.osmand` | Offline corridor rendering speed & storage size; Arabic street-name clarity on `CPH2127` |
| **Ride-Hailing** | Uber / Uber Driver | `com.ubercab` / `com.ubercab.driver` | Pickup pin drag stability; ride tier selector; live car + next-stop framing; in-trip safety shield & trip share; cancel sheet; driver offer density & post-trip rating tags |
| **Ride-Hailing** | Careem | `com.careem.acma` | Arabic RTL layout & numeral handling; saved places & landmark pin flow; scheduled ride picker; cash vs wallet clarity; captain chat/call actions; rating feedback tags |
| **Ride-Hailing** | inDrive | `sinet.startup.inDriver` | Competing driver offers list (price/ETA/rating/vehicle density & countdown); counter-offer flow; city-to-city corridor tab (departure window, seats, luggage) |
| **Shared / Carpool Intercity** | BlaBlaCar / Poparide | `com.comuto` / `com.poparide.android` | Intercity search A->B + date + seats; competing offers cards (departure window, pickup/dropoff stops, seats left, price per seat); driver trust cues; seat stepper; driver publish-a-ride flow; cancel policy |
| **Shop & Delivery** | Talabat / Wolt / HAAT | `com.talabat` / `com.wolt.android` / *(verify HAAT pkg)* | Delivery pin out-of-area & far-from-GPS guards; 3D category rail; store list density (`rating · ETA · fee`); storefront sticky header, in-store search, section tabs & **Group Order**; item modifier/variant sheet; rush/closed states; substitution consent |
| **Merchant Admin** | Talabat Partner / Square / Shopify *(capture >=2)* | *(verify installed pkg)* | Loud new-order alert & accept/prep-time picker; rush-hour busy/pause toggle; 1-tap item out-of-stock snooze; variant/modifier editor; weight/substitution trigger; daily settlement summary; staff PIN roles |

> **Apple Maps (physical iPhone required):** Apple Maps has no Android app and cannot be evaluated on OPPO `CPH2127` or emulated. Track it separately as requiring a physical iPhone (iOS >=17) for turn-banner polish, 3D tone, Live Activities, and Arabic kerning.

##### Initial verified pattern ledger from physical OPPO `CPH2127` captures (27 Dec 2026)

| Pattern & Source App (local `.scratch/oppo-app-study/` ref) | Real Wind User Problem? | Fits Existing Screen / `src/wind-kit.tsx`? | Text-Budget & Complexity Impact | Decision | Reason (11 Dec Rule) | Target |
| --- | --- | --- | --- | --- | --- | --- |
| Primary + compact secondary ("ثم") turn chip, zero POI clutter, compact bottom HUD (`gmaps-04-live-nav.png`) | Yes — captain glanceability at turns/roundabouts | Yes — `order/[id].tsx` top `nav` sign + `public/map.html` | 0 new explanations | `ADAPT` | Fits Wind 5 road-sign identity; Wind 5 already hides POIs in focus mode (`bb78db1e`); evaluate secondary turn chip & heading-up after field trip | `W5 / W6` |
| Inline route ETA pill on route preview + offline corridor download prompt (`gmaps-01-route-preview.png`) | Yes — weak cellular corridors (Tulkarm–Nablus–Ramallah) | Yes — `book.tsx` route preview & offline corridor cache | Minimal; no new tabs | `ADAPT` | Solves West Bank signal drops without cluttering map (reject Google's noisy Area A polygon overlay) | `W6` |
| Saved Home / Work / `+ New` chips directly under SearchPill (`waze-05-map.png`) | Yes — daily student/worker repeat commutes | Yes — Home sheet below `SearchPill` + `places.tsx` | 0 explanations; 1-word chips | `ADAPT` | Cuts repeat booking taps for commuters & addressless landmarks | `W6` |
| 1-tap floating hazard/checkpoint report trigger (`waze-05-map.png`, `waze-06-report-sheet.png`) | Yes — live West Bank checkpoint status | Yes — `roads.tsx` / active trip map control strip (keep Wind's GPS-independent corridor reporting, better than Waze's GPS lock-out) | 0 explanations | `ADAPT` | Faster crowd-sourced checkpoint accuracy without leaving the trip | `W6` |
| Far-from-GPS delivery confirmation guard (`talabat-06-pin-amman.png`) | Yes — prevents booking to wrong town on addressless maps | Yes — `book.tsx` / `shop/cart.tsx` pin confirm | Short 1-line warning only when far | `ADAPT` | Prevents real costly cash-order mistakes | `W6` |
| Group Order ("سلة واحدة لطلبات الجميع") + sticky in-store search & underline section tabs (`talabat-10-storefront.png`, `talabat-12-menu-items.png`) | Yes — shared office/student/family shop orders & long menus | Yes — `shop/[id].tsx` + `shop/cart.tsx` | Reuses existing tabs & cart bar | `ADAPT` | Natural Wind 6 shared-economy counterpart to Shared Rides | `W6` |
| Item sheet: large photo, name, price, one quantity control, add button carrying the total (HAAT Tulkarm store, `haat-08-item.png`) | Yes — a clear price before adding | Already in Wind: `src/shop-item-sheet.tsx` | 0 | `ADOPT` (met) | Same pattern; Wind also handles options, weights and large text | `W5` done |
| Store card in Tulkarm: delivery time and fee, today's hours, rating count in one row (HAAT, `haat-guest-05-tulkarm-storefront.png`: 26–36 min, ₪9) | Yes — cost and wait before opening the menu | Yes — `ShopFacts` on `shop/[id].tsx` | 0 new explanations | `ADAPT` | Compare Wind's fee and time row with this local benchmark; leave out trophy and flame badges | `W5-S3` |
| Closed store still lets the customer fill the cart for opening time (HAAT, same capture) | Yes — evening planning for a morning order | Partly — `shop/[id].tsx` blocks adding while closed | One line when closed | `DEFER` | Needs price and stock rechecks at opening; decide with the W6 store work | `W6-04` |
| Neon discount/promo banner stacks, urgency tags ("لمدة محدودة"), AI sparkle button, "pro" upsells (`gmaps-04`, `talabat-08`, `talabat-10`, `talabat-12`) | No — adds clutter and pressure | N/A | Violates anti-slop & text budget | `REJECT` | Violates 11 Dec Competitor Rule (no upsells, pressure nudges, or busy UI) | `—` |

#### 2. Wind 5 10/10 evidence-backed scorecard

**Current candidate (live pointer):** For the current `codex/wind5-quality-1226` HEAD, PR #382 check status, verified remote logs, and open `HOLD` gates, always read the single canonical handoff [WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md](../docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md) and the newest entry in [tasks/evidence.md](evidence.md). Do not duplicate live candidate SHAs here.

**Historical baseline (27 Dec 2026):** the scores below were set at HEAD `bb78db1e` (`1.1.21`) and have not been rescored for `1.1.22`. They reflect **executed evidence on disk at that baseline** (when PR #382 was **HOLD**; see the canonical handoff above for live status). Anti-gaming rules: (1) every score delta cites a commit SHA, command, exit code, runtime/device ID and artifact pointer in `tasks/evidence.md`; (2) thumbnails, emulators, synthetic harnesses and historical APKs (`1.1.20` vc80 / public vc79) never raise native/field/provider scores; (3) never weaken `text-budget.json`, `REMAKE_RESIZE`, `windBaseTile` or runner checks; (4) scores >=9.0 require independent non-writer verification (two routes for auth/money/persistence/deploy); (5) any open `HOLD` gate (`RG-04`..`RG-09`) or `V7`/`V8` caps its owning dimension at **<=8.5/10**.

| # | Dimension | Baseline (27 Dec) | Verified Basis & Open Gaps | 10/10 Exit Criteria |
| --- | --- | --- | --- | --- |
| 1 | **Maps & Active Journey** | **7.5 / 10** | `256/256` real-user UI, `36/36` tile controls, `8/8` AR/EN journey replay (`1,249`-pt Ramallah–Nablus road), `useRoad` bounded ETA reload (`bb78db1e`); **open:** `RG-04` physical hardware pixel proof, OPPO active-journey field trip, `V7` 711 dp recheck | Zero blank tiles across all 32 transient cases + hardware frames; OPPO field trip confirms turns, leg focus, Recenter, detour recovery, and route budget |
| 2 | **Ride / Send / Shop Core** | **7.5 / 10** | `318/318` suites, `4/4` contracts, PG 18.6 + PG 16.4 (`22`), `6/6` parcel-lifecycle, Lanes A–E + Buy Again fix; **open:** `RG-07` native `D01–D15` on signed `1.1.22` (`vc81+`), `RG-08B` controlled field flow, `check-scenarios` map-download recovery & `check-customer-location` alignment, `P0 A` C73 decision | One durable outcome & replay-safe resend across every booking/accept/handover/cancel/consent/return path on physical OPPO + staging; `D01–D15` signed off |
| 3 | **Arabic RTL & Typography** | **8.5 / 10** | `IBMPlexSansArabic` `4/4` web-font parity, `design-rtl-motion`, `type-face`, `16/16` Night shots + AR/EN PNG audits, zero clipped final `ي` dots, `ProfileMark` + `Banner` 200% fixes; **open:** OPPO native TalkBack + 200% Arabic check, `V8` iOS standalone safe area | Zero clipped Arabic glyphs/dots across 320/390/711 dp and 200% scale on physical hardware; `isolate()` + `aloud()` everywhere; Arabic-only map labels |
| 4 | **Performance & Wire Speed** | **8.0 / 10** | Mixed booking p95 `161.18 ms`, 2,500-order soak p95 `121.77 ms` (0 errors), RFC `acceptsEncoding` + `Vary`, `<330 KB` map wire budget; **open:** OPPO field cold-start, FPS, battery %/hr during active journey, `check-web-speed` on `bb78db1e` | Cold start, sheet FPS, map handover, battery %/hr, and wire bytes measured on OPPO over throttled mobile data; API p95 <=200 ms; 0 high/critical audit issues |
| 5 | **Offline & Durability** | **7.0 / 10** | Read-only write refusal, pre/post-commit process-kill convergence, schema-3 integrity copy, post-commit outbox; **open:** `RG-06A` physical mid-write cut proof, `RG-06B` integrated backup->restore->rollback drill, `RG-08A` real provider delivery/outage | Refused writes never report success; abrupt physical-cut leaves 0 lost/duplicate rows; integrated backup->restore->rollback verified with digests; live staging provider + outage proven |
| 6 | **Store & Merchant UX** | **7.0 / 10** | Merchant 4 tabs + order detail, `ShopSwap`, rush/closed enforcement, `hadVariant` Buy Again fix; **open:** merchant admin competitor study, OPPO native merchant walkthrough (new-order alert, packing, substitution consent, settlement) | Full merchant accept->prep->substitute (`DLV-06`)->pack (`MER-03`)->rush/pause->settlement (`MER-04`) verified on physical OPPO with 0 text-budget growth |
| 7 | **Captain Workflow & Earnings** | **7.5 / 10** | Driver 4 tabs, atomic decline, presence epoch fence, mid-shift doc expiry, shift report `0` exceptions (`#360`), glare-free Night earnings (`bb78db1e`); **open:** OPPO lost-reply accept, `P0 E` counted-drawer shift reconcile, published-APK captain walk | Full online->offer->pickup->active journey->handover->cash->earnings walk on OPPO with lost-reply replay; counted drawer matches to `0` agorot; 0 overlaps at 320/390/711 dp |
| 8 | **Admin Ops** | **8.0 / 10** | Admin mobile + wide rail, owner treasury (`#327`), failed-push outbox & intake pause (`#326`), `authz-matrix` isolation, `support.tsx` paging/StrictMode fixes; **open:** `P0 F` `WIND_ALERT_USER_ID` + backup responder, `RG-08A` staging alerts, phone admin spot check | All privileged writes dual-guarded & audited; owner money reconciles to `0` agorot; primary + backup responder live on staging; 0 dead ends |
| 9 | **Visual Craft / Vibe / Taste** | **8.0 / 10** | Canonical Wind 5 ("the sign") + Wind 4 3D service models in Wind 5 colors, Day/Night star contrast (`7.10:1`/`10.82:1`), glare-free Night `onSignSoft` (`9.08:1`, `bb78db1e`), `48dp` grip, `0` text-budget growth; **open:** full side-by-side taste benchmark after remaining competitor captures | Unmistakable calm Palestinian road-sign identity across Day & Night; zero AI-slop cards/gradients/clutter; full kit/token parity; `text-budget.json` <= baseline |
| 10 | **Accessibility** | **7.5 / 10** | `48dp` targets, `design-rtl-motion`, contrast pairs, `Banner` 320dp/200%, `pinCoordinatesSpoken`; **open:** physical OPPO **TalkBack** at 200% across all roles, `V7` tablet recheck, `V8` standalone insets | Full TalkBack walkthrough passes across all roles with live announcements; reduced motion honored; 0 clipped text at 200% on 320/390/711 dp; >=4.5:1 text & >=3:1 non-text contrast |

#### 3. Wind 6 big-picture product & logic blueprint (strictly gated on Wind 5 goal)

Do not begin Wind 6 code until Wind 5 clears `RG-04`..`RG-09` and meets its Section 2 scorecard targets (>=9.0/10 across all 10 dimensions, 10/10 on shipped pilot scope, zero open HOLD gates). Wind 6 extends `RIDE-13`, `DLV`/`MER`, `DRV`, `MAP`, and `PAY-05` without breaking integer-agorot ledger conservation or adding top-level tab bloat (keep Customer 3 tabs, Captain 4 tabs, Merchant 4 tabs, Admin 5 mobile / 10 rail).

1. **Shared Rides & Scheduled Intercity Seat Marketplace** *(host: `roads.tsx`, `book.tsx`, `order/[id].tsx`, `driver/index.tsx`, `driver/trips.tsx`)*:
   - **Data model:** `corridors`, `corridor_stops`, `scheduled_trips` (`total_seats 1..7`, `seats_held`, `seats_booked`, `price_per_seat_minor`, `depart_window_start/end`, `co_rider_pref`, `version`), `recurring_trip_rules`, `seat_holds` (idempotent + TTL sweep), `seat_bookings` (per-rider boarding PIN & dropoff code, cash collected, variance reason), `trip_route_events`.
   - **Invariants:**
     - *Last-seat race* (e.g., Tulkarm->Ramallah 06:00–07:00, 4 seats x ₪30, multiple competing driver offers): PostgreSQL `SELECT ... FOR UPDATE` + `CHECK (seats_booked + seats_held <= total_seats)` + idempotent `seat_holds`; 100-contender race proves zero oversell; losing callers receive deterministic `409 seats_unavailable` plus nearest competing offers.
     - *Driver cancel with 3/4 booked seats:* Atomic trip cancel -> transitions all bookings to `cancelled_driver` -> durable outbox notices -> auto-queries competing offers within +-45 min on the same corridor -> records fairness audit (never auto-fines cash riders).
     - *Co-rider no-show:* Server-owned arrival within 300 m (`RIDE-06`) + visible grace countdown (5 min default); `no_show` keeps 0 fee while cash-only (`RIDE-09`), pays captain for boarded riders only, and flags repeat abusers for support review.
     - *Mid-trip checkpoint detour:* Single recomputed OSRM detour, preserves upfront `price_per_seat_minor` (`RIDE-03`), pushes updated ETA to all boarded/waiting co-riders and `safety_contacts`, stamps `checkpoint_delay_windows`.
     - *Cash split & commission:* Per-booking `round_half_even` commission in integer agorot; trip summary equals exact sum of per-booking rows (`0` agorot drift across all 6 `PAY-05` books); group booking (1 payer paying cash for 3 seats) maps cleanly to one receipt and exact captain cash book.
     - *Safety & trust:* Enforces mutual `pair_blocks` across shared vehicles; hides other riders' phones and exact home pins (shows first name/initial, verified badge, and stop names only); supports women-only filter when enabled.
2. **Store Admin & Merchant Growth Platform** *(host: `merchant/index.tsx`, `merchant/catalogue.tsx`, `merchant/shop.tsx`, `shop/[id].tsx`, `shop/cart.tsx`)*:
   - **Data model:** `shop_item_variants`, `shop_inventory_holds`, `shop_rush_controls` (`normal/busy/paused`, `added_prep_min`, `auto_resume_at`), `shop_promos` (capped `budget_minor`), `merchant_staff` (`owner/manager/packer/viewer` with PIN switch), `merchant_settlement_periods`, plus customer **Group Order** (`الطلب الجماعي` — one shared cart & delivery fee).
   - **Invariants:** Atomic stock holds prevent overselling the last item; `busy` adds prep minutes to new quotes only; `paused` stops new intake without dropping accepted orders (`MER-02`); post-accept stockout/weight deltas strictly follow `DLV-06` consent-before-change.
3. **User Settings & Personalization** *(host: `account.tsx`, `places.tsx`, `profile.tsx`)*:
   - **Data model:** `user_preferences`, `saved_corridors` (e.g., `Tulkarm->Ramallah Sun–Thu 06:15` student commute presets + Home/Work/`+ New` quick chips), `booking_presets`, `safety_contacts` (auto-share rides/intercity), `trusted_captains` (positive preference only; never bypasses papers, cash-cap, or `pair_blocks`).
4. **Driver Ratings, Fairness & Workflow** *(host: `receipt/[id].tsx`, `driver/earnings.tsx`, `driver/index.tsx`)*:
   - **Data model:** `structured_ratings` (stars + structured tags + auditable exclusion flags), `checkpoint_delay_windows`, `driver_demand_buckets` (corridor demand vs online supply), `driver_return_legs` (smart return-leg matching to cut deadhead miles).
   - **Fairness invariant:** Verified `checkpoint_delay_windows`, road closures, system outages, or late merchants automatically exclude **timeliness/ETA** penalties only — safety, conduct, and vehicle tags always count and remain auditable.
5. **Next-Gen Maps Accuracy, Feel & Vibe** *(host: `public/map.html`, `roads.tsx`, `order/[id].tsx`)*:
   - **Data model:** `corridor_crowd_signals` (Waze-informed 1-tap checkpoint open/slow/closed/detour with expiry & confirmations), optional `corridor_tile_packs` (only if field data warrants offline tile packs).
   - **Scope:** After W5 field-trip battery/request telemetry passes, evaluate optional heading-up toggle, compact secondary ("ثم") turn chip, smoother road-snapped gliding, Android PiP mini-nav, and offline corridor stop/geometry resilience (+ physical iPhone Apple Maps study when hardware is available).
6. **Big-picture use cases covered:** Recurring student/worker daily commute alerts (cash-per-boarding, no prepayment lock-in); mixed corridor passenger + sealed urgent parcel run (after `DLV-24` safety proof); checkpoint-ripple automatic re-matching & return-leg suggestions; Ramadan/Eid store rush-hour resilience with `packer` staff PINs; family/elder proxy booking with landmark pin + auto-shared safety trail; multi-vehicle 6+ rider group split; low-signal corridor resilience without fake live markers.

#### 4. Non-stop multi-agent execution order

Execute sequentially (one remote Docker job at a time on `dnfo0d` Node `v24.12.0`, one writer per file, physical OPPO `CPH2127` for native work, independent non-writer review before every commit/merge/deploy):
- **Phase W5-A (Hands-On App Study):** `W5-S1` verify OPPO & installed apps -> `W5-S2` complete remaining deep in-app flows (BlaBlaCar, inDrive, Careem/Uber, HAAT, >=2 Merchant Admin apps; Apple Maps noted as iPhone-only) -> `W5-S3` finalize Competitor Pattern Ledger & update canonical design docs for any `W5` `ADOPT`/`ADAPT` item.
- **Phase W5-B (Wind 5 Release Gates & 10/10 Goal):** `W5-R1` (`RG-04` hardware pixel proof + `V7`/`V8`) -> `W5-R2` (`RG-06A` physical mid-write cut + PG16/PG18 + audit on latest HEAD) -> `W5-R3` (`RG-06B` integrated backup/restore/rollback drill) -> `W5-R4` (`RG-07` signed `1.1.22` `vc81+` + 4 QA APKs on Android worker, OPPO `D01–D15`, active-journey field trip, TalkBack 200%, stop Android worker after builds) -> `W5-R5` (`RG-08A/B` owner inputs `P0 A/F/G`, staging provider/outage, controlled field flow, `P0 E` counted-drawer reconcile) -> `W5-R6` (`RG-09` final 10/10 scorecard update, dual independent approvals, PR #382 merge & live rollout per `docs/operations/deploy.md`).
- **Phase W6 (Strictly Gated on W5-R6):** `W6-01` SRS + design-system spec PR -> `W6-02` Shared Rides DB/domain + 100-contender last-seat race -> `W6-03` Shared Rides UI -> `W6-04` Store Admin & Group Order -> `W6-05` User Settings, Saved Corridors & Safety Contacts -> `W6-06` Fair Ratings & Driver Return-Leg Workflow -> `W6-07` Maps v6 (heading-up, crowd signals, offline corridor) -> `W6-08` Full cloud + PG 18/16 + OPPO `CPH2127` field acceptance & rollout.

**Owner direction and work split · 27 December 2026 (evening).** The owner's target is about 9.9/10 on every scorecard dimension of Wind 5, keeping the best of Wind 4, and then Wind 6. The rules in Section 2 still decide each score: an open HOLD gate caps its dimension at 8.5, and 9.0 or more needs independent verification.

| Who | Owns now | How the work comes back |
| --- | --- | --- |
| Lead (Claude Opus) | Integration, `scripts/check-*.mjs`, `src/ui.tsx`, `public/map.html`, order screen, W5-S2/S3 app study, W5-R4, reviews and merges | Commits on `codex/wind5-quality-1226` after an independent review |
| Claude Duet | W5-R2 (RG-06A), W5-R3 (RG-06B), then W5-R1 and the queue in [`DUET-JOBS.md`](DUET-JOBS.md) | Draft PRs from `duet/<job>` into the branch, questions on issue #383 |
| Dot | Merchant offline expiry, Buy Again after cleared options, support history, profile sharing, evidence integrity | Patches that the lead applies, checks and commits |

Files leased to one of them stay with them until they return the work. Lead queue after the Wave 2 candidate: Duet and Dot returns, app study, then the signed build and OPPO acceptance.

This section extends the unfinished plan below. It keeps the earlier T, C, P and Q tasks intact and preserves the release-gate sequence. The release decision stays HOLD until every required evidence tier is complete.

### Working decisions

- Use the exact candidate reference and a clean remote workspace for every gate. Keep the dirty local checkout out of release evidence.
- Run one remote Docker job at a time. Record the runtime, workspace, command, exit status, logs and artifact identity for every gate.
- Treat missing files, line endings and sandbox conditions as separate evidence classes. Restore only reviewed candidate inputs and review every source change before integration.
- Keep tile readiness separate from settled geometry. A ready flag requires full exposed-area coverage through the controlled fixture and the full resize matrix.
- Use the physical OPPO CPH2127 for native acceptance. Browser, synthetic, emulator and historical APK results cannot close that gate.
- Apply the canonical Wind design system and anti-slop rules to any UI change. Use the existing kit, one clear hero and primary action, restrained copy, and evidence-backed states. Cosmetic refreshes stay out of this closure pass.
- Keep credentials, private evidence, real-user data and generated archives outside tracked planning and evidence files.

### Ordered release-gate tasks

#### RG-01: Prove candidate integrity and package completeness

**Description** Confirm that the unified `2,035`-file branch (`codex/wind5-quality-1226` merged with `origin/master` `184880a3` at `afa7d658`, superseding the incomplete `1,223`-file archive) matches the reviewed source identity and classify every required fixture, asset, operational script and generated file before running another full gate.

**Acceptance criteria**

- [x] The candidate identity, archive hash, file count, source tree and remote workspace are recorded together. (Unified full-history `codex/wind5-quality-1226` merged with `184880a3` at `afa7d658`, 2,035 files = 2,020 tracked at `afa7d658` + 15 new product/art/test files, `/home/agent/workspace/wind-unified-1227`.)
- [x] Every required file named by the runner and release checks is present or has an explicit owner and blocker. (All 30 OSRM, locality, pricing, map, Bicep, and operational scripts present natively in Git history.)
- [x] The 318-entry runner inventory has no orphan or duplicate registration, and its limits are recorded. (Expanded cleanly from 316 to 318 with Lanes C & D; zero orphans/duplicates.)

**Verification** Compare the clean archive or tree with `git ls-tree`, run `node scripts/run-tests.mjs --list`, inspect required fixture paths, and record the exact exit statuses in `tasks/evidence.md`.

**Dependencies** None.

**Files likely touched** `tasks/evidence.md`, a candidate manifest under `tasks/`, and the coordination memory when the result changes the release status.

**Estimated scope** Small.

#### RG-02: Obtain or record the required runtime and Docker worker

**Description** Check every configured remote sandbox for Node 24.12.0, prepared Linux dependencies and the pinned Docker engine. Keep the primary stopped-worker condition visible and avoid installs or provisioning during the check.

**Acceptance criteria**

- [x] A reachable worker reports Node 24.12.0 and the required vendor links, or the exact environment blocker is recorded. (`sbx_001m7sknp49sr4g8bytx182r0z2` / `dnfo0d`, `/home/agent/node24/bin/node` `v24.12.0`, Docker `postgis/postgis:18-3.6`, Chromium `134.0.6998.35`.)
- [x] The worker has enough space and memory for one isolated job and no unrelated job is disturbed.
- [x] The candidate run is labeled with the actual runtime instead of inheriting a historical version.

**Verification** Run `git wind-docker info`, `git wind-docker ps`, the configured SSH checks, `node --version`, vendor-link checks and a disposable Docker readiness command. Record the worker identity and exit status.

**Dependencies** RG-01.

**Files likely touched** `tasks/evidence.md` and `docs/operations/WIND5-DOT-MEMORY.md` when the environment state changes.

**Estimated scope** Small.

#### RG-03A: Reconcile candidate asset provenance

**Description** Resolve missing candidate fixtures, assets and operational scripts on a clean candidate copy. Restore an input only when its source identity and hash are proven.

**Acceptance criteria**

- [x] OSRM, locality, pricing, map, backup, restore, install, deployment and operational inputs required by the selected gates are present with recorded provenance. (Merged natively from `origin/master` `184880a3` at `afa7d658`.)
- [x] Every restored file has a source reference and hash in the evidence register.
- [x] No threshold, runner, test expectation or release scope is weakened to make the candidate pass.

**Verification** Use `git apply --check` or a clean source copy, compare the required paths with the reviewed tree, and record the manifest and focused path checks in Docker.

**Dependencies** RG-01 and RG-02.

**Files likely touched** Candidate fixtures, operational scripts and `tasks/evidence.md`.

**Estimated scope** Small. Split asset groups when more than five files are required.

#### RG-03B: Reconcile generated representations

**Description** Rebuild the generated token and schema representations on the candidate and resolve line-ending drift without changing behavior or test intent.

**Acceptance criteria**

- [x] Design tokens and SQLite schema representations match their canonical generators byte-for-byte where required. (`design-tokens.test.mjs`, `native-runtime.test.mjs` `1.1.21`, and `map-security.test.mjs` LF CSP hash all PASS on Node `v24.12.0`, historical 27 Dec run. On 28 Dec `design-tokens` and `native-runtime` passed again for `1.1.22`, hash `c00c66fc…`.)
- [x] Semantic equality is recorded for any representation whose line ending changes.
- [x] The design-token, SQLite quote and contract checks pass on the candidate runtime. (`check-contracts.mjs` 4/4 PASS.)

**Verification** Run the repository generators and semantic comparisons in Docker, then execute `design-tokens`, SQLite quote and contract suites with the actual runtime recorded.

**Dependencies** RG-03A.

**Files likely touched** `design/tokens.json`, schema representations, focused tests and `tasks/evidence.md`.

**Estimated scope** Small.

#### RG-04: Clear strict tile readiness

**Description** Reproduce the 32-case resize gate with delayed, empty, cached, failed and full-area tile fixtures. Trace the first painted exposed strip, request status and generation identity before changing code.

**Acceptance criteria**

- [ ] All 32 required transient cases pass with full exposed-area coverage.
- [ ] A ready flag cannot remain true for an empty, stale, failed or partial visible area.
- [ ] Any product correction is minimal, uses the existing map seams, and has a regression case for the reproduced failure.

**Verification** Run the controlled tile fixture and the full EN/AR resize matrix on the exact candidate in Docker. Record per-case results, backing size, request status, first paint and failure reason.

**Dependencies** RG-02 and RG-03B.

**Files likely touched** Map lifecycle source, tile fixture, focused map tests and `tasks/evidence.md` only when a defect is reproduced.

**Estimated scope** Medium.

#### RG-05A: Run the complete registered cloud matrix

**Description** Execute all 318 registered entries on Node 24.12.0 in one clean remote workspace. Keep unit, contract, persistence, browser, export, load, audit and operational results distinct.

**Acceptance criteria**

- [x] Every registered suite exits zero or has a named, reproducible blocker with the owning gate. (`318/318` PASS on Node `v24.12.0` + PG `18.6` `PGPORT=55473`.)
- [x] App and server typechecks, lint, design, contracts, PostgreSQL 18 and 16, export, load and audit results are recorded separately in [the evidence register](evidence.md#wind-5-five-wave-checkpoint).
- [x] No partial shard, focused filter or historical result is presented as a full-matrix pass.

**Verification** Use the project runner one job at a time with the required Node version, dedicated databases and isolated ports. Preserve logs and exit codes in private evidence, then summarize sanitized results in `tasks/evidence.md`.

**Dependencies** RG-03B (RG-04 tracked in parallel as an isolated open gate).

**Files likely touched** `tasks/evidence.md` and test or source files only when a reproduced failure is assigned as a separate fix.

**Estimated scope** Medium. This task records the matrix and makes no source fix.

#### RG-05B: Classify and recheck matrix failures

**Description** Classify every RG-05A failure by candidate omission, generated drift, sandbox contention, source regression or external gate. Re-run one bounded domain at a time after its cause is addressed.

**Acceptance criteria**

- [x] Every failed entry has a reproducible command, owner, evidence path and next action. (`runtime-dependencies.test.mjs` leftover `.expo` symlink contention diagnosed and rerun cleanly to PASS; `RG-04` 4 paint-1 `711→375` `windBaseTile` frames isolated and kept under RG-04.)
- [x] Required fixes have a fresh review before their affected suites are rerun.
- [x] A focused rerun is never promoted to a full-matrix result.

**Verification** Use the recorded RG-05A logs, run each bounded recheck in Docker, and update `tasks/evidence.md` with exit status and runtime.

**Dependencies** RG-05A.

**Files likely touched** `tasks/evidence.md` and one bounded source or test scope per child task.

**Estimated scope** Small per failure domain.

#### RG-06A: Close persistence and durable-cut gates

**Description** Exercise durable order identity, total persistent I/O refusal, abrupt physical-cut recovery and PostgreSQL parity on disposable infrastructure.

**Acceptance criteria**

- [ ] A refused durable write cannot be reported as a successful order or payment.
- [ ] Restart and abrupt-cut recovery preserve the documented durability and replay guarantees.
- [ ] PostgreSQL parity and persistence results are separated by database version and environment.

**Verification** Run the persistence suites with isolated PostgreSQL sidecars and disposable storage. Record the exact storage failure injection, recovery result, database version and artifact digest.

**Dependencies** RG-03B and RG-05B.

**Files likely touched** Persistence tests and `tasks/evidence.md`.

**Estimated scope** Medium. Persistence changes require two independent reviewers before integration.

#### RG-06B: Close backup, restore and rollback operations

**Description** Run backup, restore, rollback and deployment-script checks against disposable infrastructure with the required operational inputs.

**Acceptance criteria**

- [ ] Backup and restore complete with verified artifact digests.
- [ ] Rollback returns the disposable service to the recorded checkpoint.
- [ ] Deployment scripts pass their guards and leave the disposable environment clean.

**Verification** Run the operational suites and packaged dry run in Docker, record the target, checkpoint, digest and exit status, and avoid production mutation.

**Dependencies** RG-03A and RG-05B.

**Files likely touched** Operational scripts, release runbook evidence and `tasks/evidence.md`.

**Estimated scope** Small. Deployment changes require two independent reviewers before integration.

#### RG-07: Prove the exact physical OPPO artifact

**Description** Build or obtain a signed QA artifact from the exact candidate, verify its manifest and signer, install it on physical OPPO CPH2127, and run the supported D01–D15 parcel matrix.

**Acceptance criteria**

- [ ] The package, revision, version, signer, role and SHA-256 match the candidate manifest before install.
- [ ] Native Arabic and English map, keyboard, permissions, retry, reconnect, accessibility, notification, background and safe-area cases have evidence or a named blocker.
- [ ] Browser and historical APK evidence stays separate from this artifact-bound result.

**Verification** Use the remote Docker build and the connected physical phone. Run the project phone check with the explicit serial and `adb reverse` for the test backend. Never use an emulator or simulator.

**Dependencies** RG-03B, RG-05B and the available physical device.

**Files likely touched** `tasks/evidence.md`, `tasks/device-matrix.md` if the matrix needs a new tracked record, and private artifact metadata.

**Estimated scope** Medium.

#### RG-08A: Verify provider identity and approved staging delivery

**Description** Run provider identity, approved channel delivery, outage and alert checks against an owner-approved staging target. Production inspection follows the runbook and remains read-only unless the owner separately authorizes a production mutation.

**Acceptance criteria**

- [ ] Provider identity and channel delivery are recorded on the staging target with an explicit outage behavior.
- [ ] The staging target, revision and rollback path are recorded without copying secrets or real-user data.

**Verification** Use the current runbook and approved staging fixtures. Record target, revision, request IDs and rollback path without copying secrets.

**Dependencies** RG-06B and RG-07, plus required staging credentials and target access.

**Files likely touched** `tasks/evidence.md`, `docs/operations/deploy.md` references and release records.

**Estimated scope** Small.

#### RG-08B: Verify the controlled parcel field flow

**Description** Run one approved controlled parcel journey using the candidate artifact and staging target. Prove one durable outcome, actor isolation and recovery after a lost response.

**Acceptance criteria**

- [ ] One controlled journey records exactly one durable outcome and no duplicate write.
- [ ] A second actor cannot see another actor's private payload.
- [ ] The pilot scope, service flags and support owner match the written decision.

**Verification** Use the physical artifact where a native step is required, approved staging fixtures, and the current runbook. Record the candidate, target, request IDs and recovery result without copying secrets or real-user data.

**Dependencies** RG-07 and RG-08A.

**Files likely touched** `tasks/evidence.md` and release records.

**Estimated scope** Small.

#### RG-09: Final independent review and release decision

**Description** Assemble the candidate evidence ledger, review every changed logical scope and make the release decision from current evidence. Keep anti-slop review focused on user-visible problems and the canonical Wind system.

**Acceptance criteria**

- [ ] Each required reviewer returns `APPROVED` or `LGTM` for the final relevant diff, with a second route for authentication, money, persistence and deployment changes.
- [ ] The release record names the candidate, branch, checks, device/build identity, deployment revision or blocker, rollback path and next concrete task.
- [ ] Release is promoted only when all required gates pass. Otherwise the decision remains HOLD with exact blockers.

**Verification** Run `git diff --check`, review the staged diff, re-run affected gates after every required finding, update the evidence ledger and coordination memory, then verify the branch and remote revision.

**Dependencies** RG-01 through RG-08B.

**Files likely touched** `tasks/evidence.md`, release/deployment records and `docs/operations/WIND5-DOT-MEMORY.md`.

**Estimated scope** Small.

### Checkpoints

- **Checkpoint A after RG-01 and RG-02**. Candidate identity and runtime are either proven or blocked with exact environment evidence.
- **Checkpoint B after RG-03A, RG-03B and RG-04**. Required inputs are complete and tile readiness is green, or every remaining defect has an assigned child task.
- **Checkpoint C after RG-05A and RG-05B**. The registered matrix and every failure classification are current on the same candidate.
- **Checkpoint D after RG-06A and RG-06B**. Persistence, backup and rollback evidence are current on the same candidate.
- **Checkpoint E after RG-07, RG-08A and RG-08B**. Physical, provider and controlled-field evidence are current and tied to the candidate artifact.
- **Checkpoint F after RG-09**. The release record contains a truthful decision and no stale readiness claim.

### Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Node 24.12.0 remains unavailable | Required matrix cannot run | Check configured workers without installing or provisioning, record the blocker and keep independent evidence work moving |
| Candidate archive omits reviewed files | Tests and release package are not representative | Build a clean provenance manifest before restoring anything |
| Tile readiness is declared from a partial fixture | Map can appear ready while exposed pixels are empty | Require full-area delayed, empty and failure fixtures plus the 32-case matrix |
| Historical APK evidence is reused | Native behavior is attributed to the wrong source | Require candidate-bound manifest, signer and digest before install |
| Storage or provider failures are inferred from unit tests | Money and order claims can be wrong in production | Use disposable persistence and approved staging/provider checks with explicit failure injection |
| Cosmetic polish expands scope | Generated-looking UI and extra regressions | Apply the canonical Wind system and anti-slop review, changing only reproduced user-impact defects |

### Open questions

- Resolved (27 Dec 2026): Node `v24.12.0` is prepared on `sbx_001m7sknp49sr4g8bytx182r0z2` (`/home/agent/node24/bin/node`) and full repository inputs are natively merged from `origin/master` `184880a3` into `codex/wind5-quality-1226`.
- Which exposed regions have verified pixel coverage during live map changes, beyond the settled-render signal?
- Which owner-approved staging provider and alert channel can support `RG-08A`/`RG-08B` live-provider checks?
- When will the candidate-bound signed `1.1.22` (`vc81+`) APK manifest be built and verified for physical OPPO `CPH2127` (`RG-07`)?

## Current execution order · 20 December 2026

Start with the [Wind v5.1 plan](wind-v5.1-plan.md), [58-requirement audit](wind-v5.1-audit.md) and [active queue](todo.md). These set priorities and evidence boundaries for the older work below. The audited source is `a50ceeec`. The last recorded web/API deployment is `33801bf9`. C73 selects parcel-only SQLite. C75 and pilot invitations remain blocked.

First close the welcome and tariff scope mismatch, establish eligibility on the pilot database and resolve carrier/payment applicability. Keep working booking receipts and custody protections under regression. Complete release-specific field, provider and recovery checks before P67 and P68.

## Earlier implementation plan

Prepared 29 October 2026 against clean baseline `85b5a3a`. Task tracker: [todo.md](todo.md). Agent start prompt: [HANDOFF.md](HANDOFF.md). This is a planning deliverable, not implementation or production authorization.

## Objective and scope

Finish known app defects, integrate reliable maps, complete required provider/backend work, improve mobile usability and prepare an evidenced release. Preserve existing parcel, customer, driver, recipient and administrator behavior. “All issues” means all presently discovered issues plus newly reproduced regressions encountered during execution; it is not a claim that a read-only audit found every possible bug.

The next agent must work one small task at a time. The default product is Arabic-first parcel delivery. Rides/freight, digital payments, goods payouts, new evidence uploads, pooling and other expansion stay explicitly gated until their contracts and operating requirements are met. T53–T55 produce specifications and implement/defer decisions, then add implementation child tasks for approved scope. They must never be marked as completed product features merely because a specification exists.

This extends the earlier incomplete plan for the same app-completion work. Original plan and checklist contents are retained below their new sections. Do not delete old unchecked items or pretend historical verification applies to a new candidate.

## What was actually checked

- Read package/config, existing plans, release readiness, feature inventory, review, handoff, maps research, test runners and selected source implementations.
- Current package: Expo `~57.0.31`, React Native `0.86.3`, react-native-maps `1.27.2`; npm lockfile exists, no Bun lockfile was observed. Use npm/npx until repository state changes.
- Current map split: web MapLibre, Android hosted MapLibre WebView, iOS native Apple map. Existing maps are implemented; provider operations and Google integration are separate work.
- Read source confirms unbounded-age last-known pickup GPS, synchronous password hashing/malformed-hash exception risk, blanket searching-driver scope access, pending/timeout refund rejection, import-only ledger journals, and partial-COD terminal limitations.
- Existing reports show many landed fixes. The former nolock/GPS-grace/WEB_ROOT issues were fixed in `2b61fc4`; retain their regressions.
- SSH to `k5` was refused: `Permission denied (publickey,password,keyboard-interactive)`.
- **Local fallback** `npm run lint` and `npm run typecheck` passed; typecheck includes app and server configurations.
- ADB was absent from PATH; the installed SDK executable at `C:/Users/osama/AppData/Local/Android/Sdk/platform-tools/adb.exe` listed `R5CTB0FJP9Z`, model `SM_A5360`, state `device`.
- No device interaction, full test suite, provider delivery, cloud mutation, live order or field route validation was performed for this plan.

Evidence tiers must remain distinct: source review; deterministic fixture; isolated integration; physical browser; native binary; real provider; supervised field pilot. Passing one does not substitute for another.

## Decisions for the implementing agent

1. **Keep SDK 57 during completion.** Validate with Expo Doctor and SDK-compatible installs. Major upgrades require their own bounded migration, benefit, compatibility proof and rollback plan. No dependency replacement merely because a newer release exists.
2. **Preserve server authority.** Money is integer minor units where the contract requires it; quote/commission/eligibility/checkpoint policy is not derived from map display data. Do not casually change legacy units: inspect the specific boundary.
3. **Maps have independent rendering and routing capabilities.** Represent source/provider on route data. Preserve existing OSRM price/feasibility/checkpoint behavior. Google display routes are a separate adapter; old clients keep current route endpoints.
4. **Baseline first, Google opt-in.** Android/web retain MapLibre; iOS retains Apple baseline. Google native and web are planned, but production enablement requires restricted keys, covered geography, cost controls and platform acceptance. A kill switch cannot enable a renderer absent from the binary.
5. **No dishonest fallback.** When road routing fails, show pins and explicit estimate/unavailability; no invented road line, fake ETA or implicit public OSRM service. Keep servedCity rejection and the shared 20 km bound until an explicit service-policy change.
6. **Google content stays within allowed presentation.** Do not draw Google Routes/Places content on MapLibre or Apple maps. Switching to baseline clears Google overlays and requests independently sourced baseline data. Do not assume the converse prohibition: whether independent OSRM geometry may appear on Google is a distinct policy/product question; this plan uses separate provider paths to avoid ambiguity.
7. **Public tracking defaults to baseline.** Avoid charging a Google request for every anonymous 15-second ETA poll. Any optional Google public path has separate authorization, quotas and provenance handling.
8. **No unreviewed Google cache.** Do not reuse OSRM route LRU rules, store raw Google bodies in logs, or make blanket claims about allowed retention. Check current agreement and specific content class. Provider-generated address data is not automatically ordinary user-entered data.
9. **Repair dormant money/privacy defects before PostgreSQL activation.** The older handoff deferred them; this broader completion plan schedules isolated fixes while keeping production gates closed. Current runtime has a restricted `WIND_POSTGRES_STAGING` branch; do not claim PG is completely unreachable, or that it is already production-ready.
10. **Avoid unrelated rewrites.** Keep Expo Router in `src/app`; components/domain helpers stay outside it. Modify existing seams before inventing frameworks, generic repositories or global state systems.
11. **Financial controls fail closed.** Proposed policy requires a second approver for forgiveness; unsupported backend must reject approval-required actions. Policy thresholds remain draft until owner acceptance. Do not silently accept a per-call cap as equivalent control.
12. **Separate readiness scopes.** Android parcel pilot can be assessed independently from optional cards or iOS. A missing physical iPhone blocks iOS acceptance, not truthful reporting of passed Android checks. T49 records per-platform sub-status, allowing Android-specific release descendants when their required criteria pass.

## Provider contract to write before UI changes (T03/T06)

Document the existing route tuple order before adding adapters: `[longitude, latitude]` geometry versus `{latitude, longitude}` point objects. Specify km/minutes units, bounded line length, malformed coordinate rejection, and current checkpoint fields. Preserve consumer compatibility through optional additions or a separate endpoint.

Recommended new capability concepts (names are proposals, not existing APIs): renderer family; available platform renderers baked into the binary; route provider/source; configured versus currently healthy; explicit unavailable reason. A response for another order/driver/stop/provider must never update current state. Define cancellation/late-response tests.

Paid route calls need a trigger table: initial meaningful preview, destination change, significant movement while foreground, authorized retry. Rerender, stationary poll, background timer and anonymous link refresh are not independent reasons to bill. Specify finite global/per-user budgets and simultaneous-request handling with fake-provider assertions. Monetary budget values and projected traffic need operator approval before actual service activation.

Do not add Google Places casually while implementing search. T16 delivers local searchable choices. An approved Places enhancement needs separate proxy, session-token lifecycle/field-mask cost review, attribution, allowed storage, out-of-area confirmation, quotas and renderer compatibility tasks.

## Execution order and dependencies

The checklist is a topologically ordered backlog, not a command to run every phase concurrently. Default: choose the lowest numbered eligible required task; if blocked on access, record it and continue unrelated eligible work.

| Workstream | Tasks | Completion meaning |
|---|---|---|
| Establish truth | T01–T03 | Current finding register and map decision/corpus |
| Maps | T04–T16 | Baseline reliability, provider separation, platform renderers, booking/tracking and local search |
| Existing app correctness | T17–T26 | Authentication, uncertain booking, limits, subscription/cash controls and transitions |
| Gated backend correctness | T27–T34 | Scope privacy, refund/ledger/COD invariants, destination parity and import rehearsal |
| Providers and mobile quality | T35–T45 | Identity/email/push/dispatch, battery, accessibility, performance and supported dependencies |
| Operational release | T46–T52 | Recovery, diagnostics, docs, exact binary, staged cutover, pilot and store package |
| Explicit expansion | T53–T55 | Specifications/disposition, followed by approved implementation children |

Ordered task index:
- [ ] T01: Reconcile the baseline
- [ ] T02: Reproduce the remaining review findings
- [ ] T03: Agree the map contract and regional corpus
- [ ] T04: Fresh pickup location fallback
- [ ] T05: Reliable baseline road routing
- [ ] T06: Provider-aware route contract
- [ ] T07: Google routing proxy
- [ ] T08: Paid routing budgets
- [ ] T09: Google native build setup
- [ ] T10: Android Google renderer
- [ ] T11: iOS map parity
- [ ] T12: Google web renderer
- [ ] T13: Booking map integration
- [ ] T14: Private tracking integration
- [ ] T15: Public tracking privacy and cost
- [ ] T16: Local address search enhancement
- [ ] T17: Malformed password hash handling
- [ ] T18: Asynchronous bounded password hashing
- [ ] T19: Uncertain booking recovery
- [ ] T20: Booking idempotency contract
- [ ] T21: Marketplace abuse limits
- [ ] T22: Subscription concurrency
- [ ] T23: Cash adjustment control policy
- [ ] T24: Cash approval persistence
- [ ] T25: Cash recovery and approval UI
- [ ] T26: Order transition race review
- [ ] T27: Declared-scope authorization
- [ ] T28: Refund uncertain outcomes
- [ ] T29: Live order ledger posting
- [ ] T30: Live cash ledger posting
- [ ] T31: Single settlement authority
- [ ] T32: Partial COD resolution
- [ ] T33: PostgreSQL destination-change parity
- [ ] T34: Import and cutover rehearsal
- [ ] T35: Verified identity readiness
- [ ] T36: Email recovery activation preparation
- [ ] T37: Native notification completion
- [ ] T38: Presence and dispatch readiness
- [ ] T39: Driver render and battery budget
- [ ] T40: Booking interaction polish
- [ ] T41: Sensitive administration UX
- [ ] T42: Arabic accessibility and copy
- [ ] T43: Query-performance debt
- [ ] T44: Test harness debt
- [ ] T45: Dependency and SDK upgrade audit
- [ ] T46: Backups and recovery operations
- [ ] T47: Production diagnostics and service policy
- [ ] T48: Reconcile capabilities and docs
- [ ] T49: Native artifact and physical-device matrix
- [ ] T50: Staged cutover rehearsal
- [ ] T51: Controlled parcel pilot
- [ ] T52: Store and public-release package
- [ ] T53: Pickup evidence enhancement specification
- [ ] T54: COD and digital-payment rollout specification
- [ ] T55: Future services and enhancement disposition

The detailed task checklist is authoritative for status; this index is navigation. Checkpoints occur after each three tasks and at final acceptance. If a task spans more than one focused session or five files, split it before editing. For example, provider credentials, adapter tests and phone acceptance can be separate children, but the parent stays open until all required children pass.

Safe future parallel work, only if requested: independent documentation/evidence and isolated test authoring after contracts are fixed. Serialize changes to `server/main.ts`, schemas, `src/copy.ts`, `src/road.tsx`, package lock and shared test ports. This planning turn spawned no agents.

## Existing findings: carry-forward map

| Historical issue | Current treatment |
|---|---|
| SQLite nolock/WAL crash, GPS assignment-grace mismatch, production WEB_ROOT guard, 17 km boundary test | Fixed in 2b61fc4; preserve tests, not new implementation tasks |
| IaC bindings, CI PostgreSQL gate, test orphan detection, settings bounds, nearest trusted-hop limiter, audit rows, courier unblock guard | Reported landed; T01 checks source and current evidence before reopening |
| Reschedule owner assertion, home search/font minimum height, staging migration search_path | Reported fixed; preserve regressions |
| Old Railway deployment blocker | Superseded for active Azure origin according to readiness report; legacy data export/access remains an explicit inventory question |
| Old native build/device requirement | Some physical evidence exists for previous artifacts; T49 still requires exact new candidate |
| P2 #1–#5 refund, ledger, COD, payment method, scope | T27–T32; prepare fixes in isolated PG, keep production gates |
| P2 #6/#7 admin password/edit audit | Audit rows landed; T01 additionally disposition plaintext temporary-password behavior and recovery design |
| P2 #9/#10 password CPU and malformed hash | Source-confirmed; T17–T18 |
| P2 #11 pending remittance / #14 forgiveness | T23–T25 |
| P2 #12 subscriptions / #13 board starvation | T21–T22; pagination already landed, do not confuse pagination with abuse limits |
| P2 #15 destination PG / #16 image CI / #17 idempotency | T33; T01 verifies existing image job; T20 |
| P3 proof-lock reattempt, rating, schedule, first-order promo | T26; reproduction before changing correct guards |
| P3 sessions index and per-row queries | T43 |
| P3 pending booking, action confirmations, opposing subscription submits | T19/T22/T41 |
| P3 Arabic large text, inline copy, landmark reset, schedule recalculation/freshness | T04/T40/T42 |
| P3 cold-start push, repeated secure reads/provider rerenders | T37/T39 |
| P3 fixed waits, duplicate imports/contracts, wall-clock regression tests, schema cleanup, shared ports | T44; split additional files into explicit children |
| P3 release version number | EAS remote numbering already chosen; T49 verifies exact artifact, never adds stale local code |
| P3 no-dependency claim, push/COD/destination docs, VAPID/urgency, cash formula | T37/T48; cash formula must match discounts and journal semantics |
| P3 unused SQLite tables, routes without clients, nonexistent spec paths, stale screenshots | T01/T48 classify each; T42 refreshes visual evidence; remove nothing without proven non-use |

T01 must expand this grouped map into one row per actual assertion in the historical report, including items embedded in prose. Counts in old reviews are not an acceptance oracle. Each row needs current source, status, task, verification, and reason if rejected/deferred. A code-presence claim is not a passing test.

## Command playbook

Commands below are known repository commands, not promises that they were all run here.

1. Capture `git status --short`, `git rev-parse HEAD`, Node/npm versions. Do not reset, clean, stash or overwrite another agent's files.
2. Try `ssh -o BatchMode=yes -o ConnectTimeout=8 k5 exit`. If authorized remote workspace is available, verify matching revision/dirty diff, Node and lockfile before running there. Never imply local results came from k5. Authentication refusal blocks remote work only; local checks are an explicitly labelled fallback.
3. Use `npm ci` only when dependency installation is necessary and safe for the current work. Do not regenerate lockfile casually. Use `npx expo install <package>` for Expo/native dependencies, not generic npm add.
4. Run `npm run lint`, then `npm run typecheck`; latter covers both app and server. Run shell commands separately so a later success cannot hide an earlier failure.
5. Focused main-suite example: `npm run test -- --filter=route`. Persistence example: `npm run test:persistence -- --filter=payments`. Confirm the filter selected intended files; a short substring can select more than one.
6. Persistence runner uses isolated PostgreSQL support. Read `scripts/local-postgres.mjs`, `tests/support/pg-test-server.mjs` and `docs/implementation/local-database.md` before setting `WIND_TEST_DATABASE_URL`. Never point tests at production or turn off SSL guards to make staging work.
7. Full code checkpoint: `npm test`, `npm run test:persistence`, `npm run test:contracts`, `npx expo-doctor`, sequentially. Verify new tests are registered; .mjs test files are JavaScript, not TS.
8. `npm run test:scenarios` builds the web export in `.expo/location-review-web` with the correct localhost API. Then run `npm run test:location`, `npm run test:access`, `npm run test:jobs-ui`, `npm run test:readiness` sequentially after confirming each script's prerequisites. Shared port 4188 and export directory cannot be used by two runs at once.
9. Diagnostic browser fixtures do not replace mobile acceptance. For physical Chrome, inspect `scripts/check-android-browser.mjs` before using `npm run test:android-browser`; manage only test-owned tab/forward mappings.
10. Native sandbox: read `scripts/start-phone-tests.ps1`, `scripts/build-phone-tests.ps1`, `scripts/phone-test-server.mjs`; API binds loopback port 4191. Use explicit serial and `adb reverse tcp:4191 tcp:4191`; browser scenario backend uses 4188. Never expose synthetic test credentials to a public API.
11. Device check: `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices -l`. If A53 is absent/unauthorized, stop device acceptance and request attachment/access. Continue independent planning/unit work. Never launch emulator/simulator or clear phone Chrome profile.
12. Platform export syntax: `npx expo export --platform android --output-dir .expo/verify-android`, likewise ios/web with separate directories. Use intended API env; never reuse a cached bundle from a different origin. JS export proves bundling only, not native compilation.
13. EAS `npx eas-cli@latest build --profile preview --platform android` is an outward build request and belongs after required approval. Production version numbers are remotely managed. Inspect archive, signing, environment, SHA and installation; no source edits under generated native directories.
14. Load testing `npm run test:load` runs alone against disposable fixtures; not on production VM. Compare same host/fixture/parameters. Full checks need not be repeated after documentation-only edits unless new concerns justify it.

## Physical acceptance matrix

Copy into T49's device matrix and record artifact hash and evidence per case:

- D01 fresh install and update install, launch, splash and correct API origin.
- D02 Arabic/English, RTL, large font, TalkBack, keyboard/safe areas.
- D03 customer registration/sign-in/recovery/logout and session revocation.
- D04 driver registration/approval/block/unblock with custody preserved.
- D05 pickup GPS grant/deny/timeout/stale cache; manual pickup/dropoff; service boundary.
- D06 both selected map modes: actual tiles, marker/heading/accuracy, pin gestures, retry, attribution.
- D07 quote/promo/schedule, expiry, changed destination, uncertain booking replay.
- D08 driver eligibility/jobs pagination/offer accept/release, concurrent acceptance.
- D09 pickup/proof failure/lock/support recovery and completed delivery.
- D10 background/locked-screen tracking, battery restrictions, reconnect/relaunch, stop after final job.
- D11 multi-parcel runs, return/on-hold, shared-run ETA suppression.
- D12 recipient link open/revoke/expire; stale clock/network; no residual private marker.
- D13 notification foreground/background/cold start, revoked order, account switch.
- D14 receipts/rating/chat/support/dispute and cash remittance/approval; synthetic funds only.
- D15 offline transitions, provider 403/429/timeout, version compatibility and rollback presentation.

Single physical phone can exercise role apps sequentially and concurrency at API level. It cannot alone establish two simultaneous physical-device field positions; label that limit and obtain another physical device for a multi-device pilot if required. iPhone acceptance remains a separate physical-device gate.

## Access and outward-action register

No access is required to write this plan or implement fixture-backed adapters. The agent should prepare code/config/tests first and request only what's necessary for the next blocked step.

| Needed input | Blocks | Independent work still possible |
|---|---|---|
| Authorized k5 account/key | Remote test/GPU execution | Explicit local fallback checks and docs |
| Google project/billing/restricted keys and budget | Live Google routes/native/web activation | Fake proxy tests, renderer contracts, baseline maps |
| Local operating-area/checkpoint confirmation | Service/field acceptance | Boundary regression and corpus preparation |
| Approved identity/phone/email accounts and sending domain | Real proof delivery/recovery | Adapter tests and capability UI |
| EAS/FCM/APNs/signing, physical iPhone, Play service account as applicable | Platform-specific delivery/store gates | Android/source validation and distribution preparation |
| Real monitored support, enabled service scope, money approval policy | Public operating readiness | Fail-closed proposed configuration |
| Authorized legacy Railway export if data matters | Legacy-data completeness | Current Azure staging/fixture import |
| Explicit deployment/commit/push/store/payment/live-message approval | Relevant outward action only | Complete reviewable candidate, diff and tests first |

If a secret is needed, request it using the secure secret tool rather than asking for plaintext in chat. Never put credentials into tasks files.

## Definition of done and failure handling

A task completes when all its criteria, relevant failure paths and common gates have recorded evidence. No test may use live customer data or weaken authentication/idempotency to make fixtures easier. Fixtures must assert externally observable behavior; money/concurrency/privacy changes deserve adversarial tests, whereas low-impact copy edits need no mirrored tests.

Every evidence entry: task ID; revision plus dirty diff identity; source finding; implementation; exact command; exit; execution host; fixture/staging/native/field tier; artifact paths; limitations; next step. Report fixes as issue → change → verification.

Keep parent open for missing device/provider evidence. Do not call a release “ready” from health endpoints, exports or historical suite counts. If an external gate blocks one branch, continue unrelated tasks instead of repeatedly requesting the same approval.

Before release: reconcile required issue register, all relevant platform criteria, money/custody totals, restore/rollback, provider delivery and monitored support. Then show the concrete image/binary/config/diff and ask final approval for the outward step. Do not automatically publish because a checklist is green.

## Continuation plan — union checkpoint, design audit and release closure

This continuation extends the existing plan in place. It uses the verified descendant checkpoints `16fa1d3b7d4b2334b4088c0aa7d9519c399a1c41` and `978b4d3685cc5497fc13a80ebedefb2d79284648` as the implementation source, with the current feature branch as the parent. The untracked `REA-HANDOFF.md` remains owner material and is preserved. The mobile UI review follows the canonical Wind design system and applies the taste-skill visual quality criteria where they fit a native app. Browser-site rules are not used to override the Wind system.

### C56 — Adopt the verified union candidate

Cherry-pick the two direct descendant commits onto the active feature branch, resolve any overlap without touching owner files, and record the resulting source revision. Preserve the reviewable history instead of rewriting the shared branch.

Acceptance requires the retry, ETA, browser-harness, maps, GPS, place-search and phone-harness changes to be present at one candidate revision, with `REA-HANDOFF.md` still untracked and untouched.

Verification uses `git diff --check`, source manifests, focused route, recipient, location, place-search, map and phone-evidence suites, then the Docker cloud gate.

### C57 — Reconcile the remaining review findings

Walk the union candidate against the latest independent review findings. Verify sender retry eligibility and support visibility, displayed-fix ETA invalidation, browser locator correctness, phone artifact provenance checks, and map/GPS privacy boundaries. Fix only findings reproduced in the candidate and add regression coverage for each change.

The candidate must not report a successful retry at the three-failure ceiling, display an ETA for a replaced or expired fix, accept a stale phone XML dump, or treat browser harness evidence as native evidence.

Verification runs focused unit and HTTP suites on SQLite and PostgreSQL, the five browser gates sequentially, and the phone-harness tests without claiming handset coverage.

### C58 — Native design-system and accessibility audit

Review every changed screen and map overlay against `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`, `.agents/skills/wind-design/SKILL.md`, and the requested taste-skill criteria. Walk the source inventory for loading, empty, offline, error, permission and expiry states. Preserve required Arabic copy, Readex faces, 44 px targets, map camera ownership, provider attribution, reduced motion and screen-reader names. Change only concrete defects and update the design system when a new shared pattern is required.

Acceptance requires the design checker and token tests to pass without increasing the text budget, screen captures to be readable in Arabic and English at 390 and 320 widths, and no local component to replace an existing kit component.

Verification uses `node scripts/design-check.mjs`, `node tests/design-tokens.test.mjs`, `node tests/design-theme.test.mjs`, `node tests/type-face.test.mjs`, `npm run screens`, and the affected focused suites in the Docker cloud sandbox.

### C59 — Full candidate verification in the dedicated cloud sandbox

Run one serialized clean-checkout gate from the candidate revision in the existing dedicated Docker cloud worker. Reuse no earlier result for changed paths. Record lint, app and server typechecks, design, contracts, unit, PostgreSQL 18 persistence, PostgreSQL 16 parity, browser gates, load, audit, export and packaged dry-run evidence.

Acceptance requires every requested phase to exit zero on the exact candidate revision, with failures classified instead of hidden and no production data or credentials in the workspace.

### C60 — Physical Android acceptance when an exact artifact is available

Use only a signed QA artifact built from the candidate revision, with a recorded package, role, version, signer, digest and isolated backend run. Keep the production package and existing sessions intact. Exercise the D01–D15 matrix that the device can support, including Arabic and English map flows, permission denial, GPS/ETA freshness, reconnect, retry, accessibility and screenshots.

If the machine lacks an already-authorized Android build toolchain or exact artifact, record the smallest blocker and keep all handset checks open. Never accept SDK terms, install an unproven APK, or substitute browser evidence.

### C61 — Release evidence and operational handoff

Update the evidence register with the exact candidate revision, reviewer verdicts, cloud run, design results, artifact provenance, device results and blocked gates. Reconcile the active deployment target, backup, rollback and protected integration requirements from the runbook without changing production.

Acceptance requires no stale claim that an export, browser run or old APK is a native or release result. Deployment, store submission, payment activation and production data operations remain gated by their documented credentials and target checks.

### Final continuation checkpoint

- [x] C56 and C57 are complete with independent review evidence. Codex Hub's maximum-effort final review approved the complete candidate after the phone provenance fix.
- [x] C58 design and accessibility checks pass without a text-budget increase. Design/static checks pass, the localized parcel handover and pickup-pin actions are covered, the narrow ride row stays inside the 8 px screen gutter, and the dedicated cloud `npm run screens` run exits 0 after saving 146 Arabic/English captures.
- [x] C59 cloud verification is green on the current candidate source. The dedicated worker's final rerun of `npm test` with `Integration gate: 229 suites passed` and exit 0 includes the signer normalization, Windows PowerShell 5.1 guard, screen/layout, typecheck and accessibility changes. PostgreSQL 18/16 persistence, load and audit evidence are reused because those paths are unchanged. The packaged dry run and Expo web/iOS/Android exports were rerun on the current working tree and recorded separately.
- [x] C60 has a concrete artifact/toolchain blocker and leaves native handset checks open.
- [x] C61 records every remaining gate and does not claim release readiness prematurely.

## Pilot-readiness continuation — controlled 50-user launch

The historical T01–T55 checklist remains authoritative and is not bulk-closed by this continuation. The tasks below classify that backlog against a controlled pilot and create the smallest next steps that can be completed without production credentials, live customer data, or an unverified native artifact. A pilot is ready only when every required task below has evidence and every blocked task has an owner, artifact, or provider decision recorded.

### P62 — Build the pilot gap register

Map every open historical task and every requirement in `docs/requirements/` to one of four states: implemented with current evidence, actionable code/test work, blocked by an external owner/provider/device gate, or deferred with a written reason. Reconcile the intended pilot service lines with actual backend capability before invitations. Link each row to the source file, existing regression, exact next verification command, and the pilot impact. Do not treat a source-presence claim or an old suite count as evidence.

Acceptance requires no open item without a state, owner or next step, one authoritative pilot service scope, and no duplicate task that conflicts with the historical checklist. Verification is a read-only source/test inventory plus `git diff --check`.

### P63 phase — Close account and onboarding blockers

Exercise customer and driver registration, sign-in, session revocation, recovery, pending approval, blocked-account and account-switch paths against isolated fixtures. Fix only reproduced failures in the existing seams, with Arabic and English copy and privacy-safe errors. Keep self-service identity mode, operator approval and recovery-provider activation explicit.

Acceptance requires one account cannot see another account's pending or recovery state, malformed credentials fail closed, lost responses are recoverable without duplicates, and every unavailable recovery method offers a truthful next step. Verification uses the focused auth, registration, account-profile, recovery and booking-recovery suites on SQLite and PostgreSQL where applicable.

Child slices are P63.1 registration/session privacy, P63.2 recovery and uncertain-booking replay, and P63.3 driver approval/document eligibility. Each slice is limited to its own source seam and focused tests.

Checkpoint P63 requires the three slices to pass their focused checks, with no device/provider claim promoted from fixture evidence.

### P64 phase — Close core journey and money-safety blockers

Exercise ride, parcel send, shop, cash collection, custody, proof, return, support and uncertain-booking journeys. Verify quote expiry, changed destinations, retry/idempotency, exact-cash rules, handover proof, disputed outcomes and cancellation/refund boundaries. Any digital-payment or COD expansion remains behind its documented rollout gate.

Acceptance requires every money or custody transition to be idempotent and auditable, a failed or uncertain request to show a recoverable state, and no UI path to claim success before server authority. Verification uses the affected unit, HTTP, contracts and persistence suites plus deterministic failure fixtures.

Child slices are P64.1 parcel/ride/shop journey recovery, P64.2 cash/custody/settlement reconciliation, and P64.3 quote, destination and payment-boundary failures. Service lines remain disabled when their authoritative backend path is unavailable.

Checkpoint P64 requires the core journey slices to pass on their intended backend, with money and custody totals reconciled in an isolated fixture.

### P65 phase — Close operations, reliability and privacy gates

Verify notifications, reconnect and relaunch behavior, driver presence/dispatch, GPS and ETA freshness, support/admin authority, telemetry, rate limits, backups, restore and rollback rehearsal. Keep provider, production, live-message and backup credentials outside the test workspace.

Acceptance requires stale or revoked data to disappear, retry budgets to be bounded, operational failures to be observable with a correlation identifier, and a tested restore to support one isolated business journey. Verification uses the relevant cloud suites, load budget, audit threshold and runbook evidence.

Child slices are P65.1 notifications/reconnect/presence, P65.2 telemetry/rate limits and privacy retention, and P65.3 backup/restore/rollback rehearsal. Production targets and provider credentials stay outside child worktrees.

Checkpoint P65 requires the reliability slices and isolated restore rehearsal to pass before pilot invitations.

### P66 phase — Complete design and physical preflight

Walk every pilot-critical screen through the Wind design system and the wind-design skill inventory, covering loading, empty, offline, error, permission, expiry, Arabic/English, RTL, large text, spoken labels, reduced motion and 44 px targets. Prepare the exact signed QA artifact manifest and the connected-device matrix without installing anything until package, role, version, signer, digest, revision and isolated backend all match.

Acceptance requires design/token/type-face checks, localized screen captures at 390 and 320 widths, and a device gate that fails closed when the artifact or authorized Android toolchain is absent. Verification uses the dedicated cloud worker for software checks and the connected physical OPPO only for an authorized exact artifact.

Child slices are P66.1 design/accessibility inventory and screen captures, and P66.2 exact APK manifest/device preflight. P66.2 cannot install or launch until every provenance field matches.

Checkpoint P66 requires software design gates to pass and the device blocker to be either cleared with exact evidence or recorded with its owner and next action.

### P67 — Rehearse the controlled 50-user pilot

Define a role-balanced cohort, invitation and support process, operating-area and feature flags, daily reconciliation, incident severity, stop criteria, rollback path and feedback capture. Run the rehearsal entirely on isolated fixtures or a separately approved staging target. Include representative customer, driver, recipient, shop and support roles, reconnect/offline cases, Arabic/English usage, and synthetic cash reconciliation.

Acceptance requires a named pilot owner and support owner, a cohort and consent record, a start/stop checklist, a rollback rehearsal, and a written distinction between synthetic rehearsal evidence and field evidence. No real payment, SMS, production order or live provider activation is implied.

### P68 — Final readiness decision

Re-run the affected checks on the exact candidate, reconcile reviewer verdicts and evidence paths, and produce a readiness table with pass, blocked, deferred and untested states. Release, store submission, production deployment, payment activation and live messaging remain separate owner decisions.

Acceptance requires no unresolved required defect, no stale evidence claim, a concrete artifact and target revision, and explicit blockers for native, provider, operational or regional gates. The result may be “pilot blocked” even when software gates are green.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Old review contradicts newer code | T01 source/commit/evidence register; preserve history |
| Shared checkout changes during work | Status/diff before each task; no reset or unrelated edits |
| Google call amplification or data mixing | Separate provider provenance, fake-call budget tests, restricted keys, kill switch |
| Regional routes cross operationally impossible roads | Representative corpus, checkpoint policy and supervised local field validation |
| Unknown refund outcome or ledger drift | Reservation/reconciliation, atomic journals, stable business references, independent totals |
| PostgreSQL gate opened before parity | Keep gated until full import/cutover/restore and feature acceptance |
| UI passes web but fails native background | Exact-binary A53 tests, real lock-screen behavior and separate iPhone gate |
| “All enhancements” becomes endless rewrite | Required release path versus explicit expansion specifications and child tasks |
| Backup depends on original workstation | Independent key recovery, unattended alerts, restore rehearsal |
| Concurrent suites create misleading failures | Sequential shared-port/DB/load gates and preserved logs |

## Primary references checked for this plan

- [Expo SDK 57](https://docs.expo.dev/versions/v57.0.0/) and [Expo documentation index](https://docs.expo.dev/llms.txt): use versioned pages before API changes.
- [SDK 57 react-native-maps](https://docs.expo.dev/versions/v57.0.0/sdk/map-view/): recommends 1.27.2 and documents native key configuration.
- [Google Routes policies](https://developers.google.com/maps/documentation/routes/policies): map presentation, attribution and caching restrictions.
- [Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies): content presentation, storage restrictions and place-ID exception.
- [Google Routes coverage](https://developers.google.com/maps/documentation/routes/coverage): provider reference, not proof of specific West Bank route feasibility.

Re-read current provider terms/security/pricing and exact SDK APIs when implementing; do not copy unverified snippets or cost estimates from earlier research.

---

# Preserved original plan


# Current review — 21 October 2026

Exercise the customer, driver, recipient and administrator stories on an isolated
local API; fix reproduced failures; validate maps on desktop and the connected
Android browser; run unit/API tests, lint, typecheck, Expo Doctor and native exports.
Results and remaining release checks: [QA report](../docs/QA-2026-10-21.md).

# Historical plan: courier-run-eta (SPEC-courier-run-eta.md, loop 19)

1. Server: orders carry sharedRun (driver has other active orders); /track eta returns no minutes/approach on a run.
2. Client: useRoad skips the driver leg on a run; order page and public page show the run line (en+ar).
3. Tests in tests/parcels.test.mjs, mutation-checked; tsc, lint, npm test, screens.
4. Phone check (web app in the A53's Chrome against the local demo server), ship.

## Candidate verification continuation — 17 December 2026

HEAD `0ec1ee44` is a new UI, map-bridge and performance candidate. It changes 62 files, including shared layout primitives, booking and map surfaces, persistence runtime/provider helpers, phone export tooling and regression tests. The prior P62–P68 plan remains open and authoritative. Its cloud evidence cannot be reused for changed paths. The untracked owner files `Microsoft/`, `REA-HANDOFF.md`, `audit-scan.txt` and `selfIdentity.plist` stay untouched.

This continuation adds verification and release-preparation slices only. It does not enable Google, payments, PostgreSQL production, live identity providers, a new service line or a public pilot. A task may close only with evidence from the exact candidate revision and the required evidence tier.

### C69 — Reconcile the current candidate diff

Inventory the 0ec1ee44 diff against the design system, route/provider contracts, persistence boundaries and affected regression suites. Classify each changed file as covered, requiring a focused test, or requiring device/provider evidence. Record findings in `tasks/evidence.md` and update the pilot gap register without closing historical tasks by implication.

Acceptance requires every changed logical scope to have a verification command, an evidence tier and an owner for any external blocker. No generated artifact or owner file is modified.

Verification uses `git diff 0ec1ee44^..0ec1ee44`, `git diff --check`, design inventory and focused test discovery. This is a read-only evidence slice.

Dependencies: None.

### C70 — Verify map, sheet and booking interaction regressions

Run focused map lifecycle, map cancellation, booking controls, road approach, trip-search race, personal-home and screen-layout suites against the candidate. Exercise web exports at narrow and wide widths, including map-sheet closed, peek and expanded states, map failure, retry and stale-selection paths. Keep provider provenance, camera ownership and Arabic/English copy assertions intact.

Acceptance requires no overlap or hidden action at supported widths, no stale map or offer panel after cancellation, no late response replacing a new selection, and no design text-budget increase.

Verification runs focused suites, `node scripts/design-check.mjs`, token tests and the cloud web export. Physical Android D05/D06 remains a separate gate in C74.

Dependencies: C69.

Likely files: `src/map-bridge.ts`, `src/map-sheet.tsx`, `src/scene-map.tsx`, `src/app/book.tsx`, affected tests.

### C71 — Measure performance and bundle claims

Reproduce the claimed bundle reduction and render-churn improvements on the candidate. Capture export size, cold-start proxy, map readiness, booking p95 and representative rerender counts using existing scripts and fixtures. Separate deterministic local measurements from physical-device measurements.

Acceptance requires the reported improvement to be reproducible, budgets in `docs/quality/performance.md` to match measured evidence, and no regression in map readiness, booking latency or accessibility rendering.

Verification runs `npm run test:load`, relevant scenario/performance suites, web exports and the cloud gate. Phone timing stays blocked until an exact signed artifact is available.

Dependencies: C69, C70.

Likely files: `docs/quality/performance.md`, `scripts/`, `tests/perf-and-ios-pwa.test.mjs`, `tasks/evidence.md`.

### C72 — Recheck changed runtime and provider seams

Review candidate changes in persistence/runtime initialization, telemetry, phone-provider handling, worker behavior and phone-web export. Confirm runtime selection, push/provider failures, telemetry redaction and export origin remain fail-closed and compatible with SQLite, PostgreSQL 18 and the browser harness.

Acceptance requires no production database or provider is contacted by tests, unsupported configuration fails clearly, sensitive payloads remain absent from logs, and old clients retain the established endpoint contract.

Verification runs affected unit, contracts, persistence, audit and export suites sequentially in the cloud sandbox.

Dependencies: C69.

Likely files: `server/db/persistence.ts`, `server/db/runtime.ts`, `server/domain/phone-provider.ts`, `server/domain/telemetry.ts`, `server/worker.ts`, `scripts/export-phone-web.mjs`.

### C73 — Freeze the controlled-pilot scope and gap register

Resolve the inconsistency between historical three-line documents and the current pilot register. Produce one authoritative decision table for parcel-only or a verified multi-line target, with each capability marked implemented, blocked, deferred or excluded. Record the owner's parcel-only selection explicitly, and link every release-blocking row to its owner and next evidence command.

Acceptance requires one authoritative decision record, no dead entry point for an excluded capability, explicit money/custody authority, and no invitation plan before the selected scope's provider, operations and native gates are named.

Verification is a read-only reconciliation of `tasks/pilot-gap-register.md`, `docs/CURRENT-WORK.md`, readiness checks and requirements documents, recorded in `tasks/evidence.md`.

Dependencies: C69, P62, P64, P65.

Likely files: `tasks/pilot-gap-register.md`, `tasks/evidence.md`, authoritative current-work documentation.

### C74 — Clear or record the exact Android acceptance blocker

Obtain or identify the signed QA artifact and authorized physical OPPO `CPH2127` session for the candidate. Verify package, version, signer, digest, source revision, isolated backend and install/update provenance before launching it. Run only supported D01–D15 cases that the artifact and device permit.

Acceptance requires native evidence for each passed case and an explicit owner, artifact or access dependency for each blocked case. Browser screenshots and old APKs remain separate evidence tiers.

Verification uses `npm run phone:check` and the physical-device matrix. No emulator, simulator or Chrome-profile reset is allowed.

Dependencies: C70, C71, C73.

Likely files: `tasks/evidence.md`, `docs/quality/device-matrix.md`, phone harness files only if a reproduced defect exists.

### C74.1 — Run readiness against the selected parcel-only scope

The readiness harness MUST accept the selected service list without enabling an excluded line. `WIND_READINESS_SERVICES=parcel` runs parcel readiness paths and skips freight-specific offer and safety stages. The historical expanded regression remains the default when the variable is unset.

Acceptance requires the parcel-only readiness path to pass its browser and API checks, the expanded default path to retain its existing checks, and no production service configuration to be changed by the harness.

Verification runs `WIND_READINESS_SERVICES=parcel npm run test:readiness`, the default `npm run test:readiness`, `node --check scripts/check-readiness.mjs`, lint and typecheck. Cloud readiness is run over SSH on the synchronized worker and recorded separately from native acceptance.

Dependencies: C73, C74 preflight.

Likely files: `scripts/check-readiness.mjs`, `tests/account-delete-ui.test.mjs`, `tasks/evidence.md`.

### C75 — Final candidate gate and delivery decision

Run the complete serialized cloud verification on the exact candidate after required fixes and evidence updates. Obtain independent read-only reviews of the final logical scopes, resolve required findings, and prepare the release record with revision, checks, artifact identity, deployment target, backup, rollback and pilot decision.

Acceptance requires lint, app/server typechecks, design, contracts, unit, PostgreSQL 18 persistence, PostgreSQL 16 parity, browser/export, load, audit, readiness and available native/provider gates to be recorded. The outcome may remain pilot-blocked. Deployment, store submission, payment activation and live messaging require documented owner gates.

Verification follows `docs/operations/deploy.md` and the Docker cloud runner, one job at a time, with no production mutation during rehearsal.

Dependencies: C71, C72, C73, C74, P67, P68.

Likely files: `tasks/evidence.md`, release and deployment records.

Status on 18 December 2026: the synchronized exact-candidate Docker run passed 249 integration suites, and direct SSH cloud readiness passed both the parcel-only and expanded modes. Local lint, app/server typecheck and diff checks passed. The final delivery decision is recorded as blocked because C74, live provider, SQLite operations and P67/P68 evidence remain unavailable.

### Candidate continuation checkpoint

- [ ] C69–C72 classify and verify every changed logical scope.
- [ ] C73 records one controlled-pilot service scope and all blockers.
- [ ] C74 records exact native evidence or the smallest actionable blocker.
- [x] C75 completes the available final cloud gate and records a blocked delivery decision without claiming readiness prematurely.

## Review and priority update — 17 December 2026

The C69–C75 sequence is directionally correct, but four gaps need to be explicit before execution.

- C69 needs a concrete output. A changed-file list alone cannot show that behavior is covered. It must produce a candidate coverage matrix with one row per logical scope, its changed source/test files, focused command, evidence tier, and unresolved owner or provider dependency.
- C71 names bundle and rerender claims without pinning a baseline, measurement source, or repeat count. Measurements must compare the candidate with `0ec1ee44^` using the same export settings and fixture load, and report raw values alongside any budget verdict.
- C73 asks for an approved pilot scope even though approval is an owner decision. The task can prepare the reconciled options and blocker record, but it cannot mark a scope approved without that decision.
- C74 combines artifact provenance, device access and execution. The provenance preflight should happen first and should leave the task blocked when any identity field or authorized device is missing.

### Priority order

1. **C69.1 — Build the candidate coverage matrix.** This is the first actionable task and requires no provider, device, deployment or owner decision.
2. **C72 — Recheck changed runtime and provider seams.** These changes can affect persistence, telemetry and provider safety, so they should be verified before relying on UI evidence.
3. **C70 — Verify map, sheet and booking interactions.** Run the focused web and unit checks after the changed runtime boundaries are classified.
4. **C71 — Measure performance and bundle claims.** Use the C70 result and a pinned parent baseline.
5. **C73 — Prepare the pilot-scope decision record.** Treat owner approval as an explicit blocker when unresolved.
6. **C74 — Run artifact provenance preflight, then physical acceptance if unblocked.** Do not build or install an unverified artifact to clear the task.
7. **C75 — Run final gates and delivery review.** This remains last because it depends on all candidate evidence and the older P67/P68 pilot work.

### C69.1 — Build the candidate coverage matrix

- [x] Capture current HEAD, parent `0ec1ee44^`, dirty paths and the exact 62-file candidate diff.
- [x] Group changes into UI/layout, map/booking, runtime/provider, tooling and test-only scopes. Identify each changed test's production behavior and its source caller.
- [x] For every logical scope, record the focused command, evidence tier, expected result and unresolved blocker in `tasks/candidate-0ec1ee44-matrix.md` or the designated evidence register. Use the correct filename before writing.
- [x] Exclude `Microsoft/`, `REA-HANDOFF.md`, `audit-scan.txt` and `selfIdentity.plist` from candidate scope and record that they were preserved.
- [x] Do not mark a scope covered solely because a test file changed. Coverage requires a passing behavior check or a documented external blocker.

**Verification:** `git rev-parse HEAD`; `git status --short`; `git diff --name-status 0ec1ee44^..0ec1ee44`; `git diff --check`; focused test discovery. This task is read-only apart from the evidence matrix.

**Dependencies:** None.

**Estimated scope:** Small to medium, one evidence file.

### Revised checkpoint after C69.1

- [x] All 62 candidate files are accounted for by logical scope.
- [x] C72, C70, C71, C73 and C74 each have a precise command and evidence tier.
- [x] Owner decisions and unavailable device/provider gates are recorded as blockers, not silently treated as passes.

## Systematic quality and enhancement plan — 18 December 2026

This section is the next planning wave for the user's request to find and resolve defects and worthwhile enhancements across the UI, frontend, API, backend and databases. It extends the existing plan and leaves all incomplete historical items open. The coverage matrix is maintained in [tasks/systematic-quality-audit.md](systematic-quality-audit.md).

### Non-negotiable execution contract

1. Start with Q0 and take the lowest-numbered eligible task. Do not skip a row because a nearby screen or test passed.
2. Keep each implementation slice small enough to review and revert atomically. A task touching more than five logical files or spanning more than one focused session must be split into child tasks before editing.
3. Every defect follows reproduce, minimize, root-cause, regression test, focused fix, affected cloud/device verification, atomic commit and evidence reconciliation.
4. Every enhancement records the user problem, Wind design-system section, affected callers, API/schema impact, privacy/security impact, performance budget, rollout flag, rollback path and evidence tier before implementation.
5. Use Cloud A and Cloud B only for isolated workspaces and independent jobs. Serialize shared ports, databases, migrations, backups, device sessions and evidence-file writes.
6. The physical acceptance target is the connected OPPO `CPH2127`. No emulator is allowed. C74 remains blocked until candidate-bound role APKs pass provenance checks.
7. The selected pilot remains parcel-only SQLite. Ride, shop, live providers, production PostgreSQL, payment activation and invitation traffic remain gated decisions.
8. A task can be `passed`, `blocked`, `deferred`, `excluded` or `untested`. `blocked` is never silently converted to `passed` by a lower evidence tier.

### Common acceptance contract for every Q task

- The task names its exact candidate revision and baseline where comparison is required.
- All applicable routes, roles, states and device conditions are enumerated in the matrix.
- Focused tests pass, or every failure has a reproducible command, owner, next action and stop condition.
- Evidence is redacted and linked from `tasks/evidence.md`.
- `git diff --check` passes and no unrelated owner files are changed.
- A rollback or revert rule is recorded before a change is enabled.

### Ordered work packages

#### Q0 — Establish governance, baselines and evidence truth

**Description:** Freeze the candidate/parent pair, inspect the dirty worktree, verify available cloud workers and the OPPO session, and create the evidence ledger and resource-lock register.

**Strict acceptance:** `0ec1ee444cd962769b724c53a12038f5777796b2` and its parent are recorded. Existing uncommitted owner files are listed and excluded. Cloud A, Cloud B and the OPPO are identified without mutating production or resetting device data. Every subsequent artifact has a candidate SHA and evidence tier.

**Verification:** `git status --short`; `git rev-parse HEAD`; `git diff --check`; Docker context and cloud connectivity checks; `device_list`; `device_open` for the OPPO only when native work begins.

**Dependencies:** None. **Files likely touched:** `tasks/evidence.md`, `tasks/systematic-quality-audit.md`. **Scope:** S. **Evidence:** baseline ledger and environment records. **Blocker:** missing cloud certificate or device session is recorded and does not block read-only inventory. **Rollback:** revert ledger-only changes if they contain unrelated paths.

#### Q1 — Inventory routes, callers, tests and uncovered surfaces

**Description:** Enumerate every `src/app` route, shared component, API endpoint, domain command, worker job, schema/migration, index and registered test. Join each UI action to its frontend caller, endpoint and persistence effect.

**Strict acceptance:** Every route listed in the matrix has an owner, state list, caller and focused command. Every endpoint has authn/authz, validation, idempotency, error, pagination and persistence coverage status. Orphaned routes, untested endpoints and dead claims have explicit dispositions.

**Verification:** `rg --files src/app server tests`; route and endpoint inventory scripts; `scripts/run-tests.mjs` registration audit; contract discovery; schema/migration list; compare against `REA-HANDOFF.md` and requirements.

**Dependencies:** Q0. **Files likely touched:** `tasks/systematic-quality-audit.md`, `tasks/evidence.md`, optional generated inventory under `tasks/`. **Scope:** M. **Evidence:** route/API/database coverage matrix. **Blocker:** missing source or generated inventory is recorded as untested. **Rollback:** remove only generated inventory rows, never source.

#### Q2 — Audit UI geometry, design-system fidelity and text behavior

**Description:** Review every screen and shared control against Wind 4 rules, with particular attention to tiny overlaps, clipping, sheet/map collisions, hidden disabled states, Arabic composition and text-budget drift.

**Strict acceptance:** At all required widths, orientations, languages, themes, font scales and reduced-motion settings there are no overlapping or clipped controls, no inaccessible target below 44pt/44dp, no hidden map chrome, no unexplained disabled state and no text-budget increase. Existing kit components are used where available.

**Verification:** `node scripts/design-check.mjs`; `node tests/design-tokens.test.mjs`; browser export and visual matrix; `npm run test:real-user-ui`; manual screenshots opened and checked for Arabic and English.

**Dependencies:** Q1. **Files likely touched:** affected route/component files, `src/theme.ts`, `src/wind-kit.tsx`, copy and evidence files only when a defect is reproduced. **Scope:** M. **Evidence:** redacted screenshot set, deterministic UI tests and design reports. **Blocker:** missing Chromium is recorded separately from native evidence. **Rollback:** revert the smallest visual change if any geometry invariant regresses.

#### Q3 — Audit platform shell, insets, notifications and accessibility

**Description:** Verify Android edge-to-edge, status/navigation bars, cutouts, keyboard and predictive back, iPhone notch/Dynamic Island safe areas, notification permission/channels, system font scaling and screen-reader semantics.

**Strict acceptance:** No control is hidden behind a cutout, island, keyboard or system bar. Notification prompts are contextual and repeat-safe. Labels, roles, focus order, live regions and pressed/disabled states are exposed. Background and locked-screen behavior has an explicit support or blocker result.

**Current evidence:** Deterministic and browser platform checks pass. Expo SDK 57 patch drift was aligned with `npx expo install --fix --npm`, the native runtime was versioned to 1.1.18 with `CLIENT_BUILD=10118`, and the full Cloud B integration gate passed with pinned Bicep. Physical OPPO, locked-screen, notification-permission and TalkBack evidence remains under C74.

**Verification:** browser accessibility checks; `npm run screens`; native D02/D10/D11/D12 when a candidate artifact exists; OPPO Android 12 manual checks; iPhone rows remain blocked with an explicit missing-device record.

**Dependencies:** Q2 and C74 provenance. **Files likely touched:** shell/layout components, notification adapter, accessibility tests and evidence. **Scope:** M. **Evidence:** accessibility report and device screenshots. **Blocker:** no iPhone hardware does not block Android rows. **Rollback:** disable only the affected platform path behind an existing capability gate.

#### Q4 — Audit guest, authentication, account and session lifecycles

**Description:** Exercise onboarding, sign-in, verification, password recovery, logout, session revocation, account deletion, stale sessions, role changes and expired credentials.

**Strict acceptance:** Error copy is actionable and localized. Codes cannot be replayed or confused across accounts. Password hashes fail safely on malformed input and bounded hashing does not starve the event loop. Protected screens never render data after revocation. Account deletion covers dependent data and audit requirements.

**Verification:** auth/account contract suites, persistence suites, browser role journeys, race tests for simultaneous logout/revoke/delete and device D03 when unblocked.

**Dependencies:** Q1, Q3. **Files likely touched:** auth routes/domain, account screens, session persistence and tests. **Scope:** M. **Evidence:** redacted auth traces and regression tests. **Blocker:** external email/SMS provider remains provider-gated. **Rollback:** retain the prior auth path behind a controlled flag until replay and revocation checks pass.

#### Q5 — Audit customer parcel booking and tracking journeys

**Description:** Cover home, pickup/location, places, maps, quote, schedule, recipient, parcel count, booking, order, receipt, tracking, support, return and lost-item paths.

**Strict acceptance:** Map, sheet and keyboard never obscure a required action. Permission denial, stale GPS, route failure, quote expiry, destination change, duplicate submit, late response, offline retry and uncertain booking each have deterministic outcomes. Parcel-only scope cannot expose ride/shop entry points. Public tracking is privacy- and cost-bounded.

**Verification:** `npm run test:scenarios`; map/booking focused suites; contract and persistence booking tests; readiness in parcel mode; D05–D09 and D13 on OPPO when artifact is unblocked.

**Current evidence:** The Cloud B scenario run reproduced and then cleared a stale harness locator that searched for `Pickup time:` after the booking row's accessibility name changed to the service label. The current and legacy labels are now accepted by the scenario helpers. Scheduled booking, cancellation, parcel, map, quote, tracking, lost-response and browser-error stages completed. OPPO D05–D09 and D13 remain blocked by C74 artifact provenance.

**Dependencies:** Q2–Q4. **Files likely touched:** customer routes, map/booking modules, booking domain and tests. **Scope:** M. **Evidence:** scenario report, screenshots and API traces. **Blocker:** missing Chromium or APK is recorded per tier. **Rollback:** disable only the new interaction flag, preserving established parcel booking.

#### Q6 — Audit captain/driver presence, dispatch and custody

**Description:** Cover approval and expiry, presence, GPS, job offers, pagination, concurrent accept/release, pickup/dropoff proof, return, battery restrictions and reconnect.

**Strict acceptance:** Expired or unauthorized captains cannot receive new work. Presence and location updates are bounded, fresh and scoped. Concurrent acceptance has one durable winner. Custody cannot regress after a transient failure. Background/locked tracking stops at the correct terminal state and does not leak another driver's data.

**Verification:** driver contract/persistence/dispatch-race suites, load and worker checks, browser captain journeys, D04/D08–D10 on OPPO when unblocked.

**Dependencies:** Q1, Q3, Q5. **Files likely touched:** driver routes, presence/dispatch/custody domains, worker and tests. **Scope:** M. **Evidence:** race traces, battery/timing record and device matrix. **Blocker:** live FCM/GPS provider is named rather than simulated as passed. **Rollback:** stop new dispatch behavior with existing eligibility gate while preserving active custody.

#### Q7 — Audit merchant and shop surfaces without widening pilot scope

**Description:** Test catalogue, shop scheduling, free delivery, parcel statement and order/settlement paths as REA proposals or existing gated behavior.

**Strict acceptance:** Disabled shop has no reachable entry point under parcel-only scope. Each REA item is marked implemented, specified, deferred or excluded. If an enabled test path exists, empty/error/stock/price/schedule/order and settlement states are covered without claiming production readiness.

**Verification:** `npm test -- --filter=shop-gate`; merchant/browser fixtures; API contracts; source reconciliation against `REA-HANDOFF.md`.

**Dependencies:** Q1, Q5, Q16 decision. **Files likely touched:** shop/merchant routes, capability gates and evidence only for reproduced defects. **Scope:** S–M. **Evidence:** scope gate and REA disposition table. **Blocker:** owner decision required to reopen shop. **Rollback:** keep shop flag off and remove any accidental parcel-only entry point.

#### Q8 — Audit admin, support, cash, places and settings

**Description:** Exercise dashboards, users, approvals, cash adjustments, merchants, places, subscriptions, support, settings and destructive actions.

**Strict acceptance:** Every protected action checks role and resource scope. Pagination is bounded. Cash/forgiveness requires the recorded approval policy and durable audit row. Dangerous actions require confirmation and cannot be duplicated. Support data and saved places respect ownership and redaction.

**Verification:** API contracts, PG/SQLite persistence suites, admin/browser journeys, audit scanner and accessibility checks.

**Dependencies:** Q1, Q4. **Files likely touched:** admin/support routes, cash/places/subscription domains and tests. **Scope:** M. **Evidence:** authz matrix, audit records and screenshots. **Blocker:** payment or external provider activation remains closed. **Rollback:** disable the affected admin command, preserving read-only diagnostics.

#### Q9 — Audit frontend state, navigation, offline and race behavior

**Description:** Inspect shared fetchers/hooks, navigation stacks, sheets, modals, map state, retries, app background/foreground and stale data handling.

**Strict acceptance:** Every request has cancellation or stale-result protection where needed. Duplicate submissions are idempotent. Offline and reconnect states are explicit. Back/deep-link/unmount cannot leave orphaned overlays or update an unrelated order. Focus and keyboard state survives supported transitions.

**Verification:** deterministic race/late-response suites, browser scenarios, React render profiling, navigation and offline fixture tests.

**Dependencies:** Q2–Q8. **Files likely touched:** shared hooks/fetchers, navigation/layout and focused tests. **Scope:** M. **Evidence:** race timeline and render profile. **Blocker:** browser dependency absence is recorded without substituting unit evidence. **Rollback:** revert one state-machine change at a time.

#### Q10 — Audit API contracts, authz, errors and idempotency

**Description:** Build an endpoint-by-endpoint boundary matrix and test validation, authentication, authorization, resource scope, pagination, conflicts, retries, idempotency and old-client compatibility.

**Strict acceptance:** Invalid input is rejected at the boundary with stable localized error semantics. Every protected endpoint has an explicit authz test. Idempotency keys distinguish replay, conflict and uncertain outcomes. Pagination cannot leak or skip records. 4xx/5xx responses do not expose secrets or stack traces.

**Verification:** `npm run test:contracts`; endpoint inventory from Q1; property/fuzz tests for validators; replay and concurrency fixtures; telemetry redaction checks.

**Dependencies:** Q1, Q4–Q8. **Files likely touched:** `server/main.ts`, domain commands, schemas, contract tests. **Scope:** M, split by domain before editing. **Evidence:** contract matrix and request/response corpus. **Blocker:** provider credentials are not required for boundary tests and stay isolated. **Rollback:** additive contract changes only until old-client checks pass.

#### Q11 — Audit backend domains, workers, providers and telemetry

**Description:** Inspect booking, parcel custody, ride/dispatch seams, shop, cash/ledger, push, worker/outbox, runtime readiness, routing and telemetry for concurrency, retries, timeouts and redaction.

**Strict acceptance:** Durable state changes are transactional and replay-safe. Worker poison jobs have bounded retry and visibility. Provider failures return explicit unavailable states. Telemetry excludes secrets, tokens, raw provider bodies and unnecessary PII. Health/readiness does not infer live provider health from schema presence.

**Verification:** unit/integration suites, worker replay tests, provider fake failure matrix, `npm run test:load`, audit scan and log redaction assertions.

**Dependencies:** Q10. **Files likely touched:** domain modules, worker, provider adapters, telemetry and tests. **Scope:** M, split by domain. **Evidence:** failure matrix and worker traces. **Blocker:** real providers remain unavailable unless separately authorized. **Rollback:** disable the provider path while retaining deterministic fallback behavior.

#### Q12 — Audit SQLite schema, migrations, indexes and operations

**Description:** Check migration ordering and replay, transaction boundaries, WAL/lock behavior, foreign keys, idempotency uniqueness, backup/restore and query plans for the selected pilot.

**Strict acceptance:** A fresh database and an upgraded database reach the same schema. Migrations are additive or have a tested rollback/recovery path. Crash/retry cannot duplicate money, custody or booking commands. Required indexes are used by bounded query plans. Backup restore passes integrity and application smoke checks.

**Verification:** `npm run test:persistence` SQLite lane, migration replay fixtures, lock/crash simulations, `EXPLAIN QUERY PLAN`, backup/restore rehearsal and readiness checks.

**Dependencies:** Q1, Q10–Q11. **Files likely touched:** SQLite schema/migrations, persistence tests, operations docs. **Scope:** M, split migration/index/backup slices. **Evidence:** schema hash, query plans and restore log. **Blocker:** no production database mutation. **Rollback:** restore the pre-migration snapshot and disable the candidate flag.

#### Q13 — Audit PostgreSQL parity, migrations and cutover rehearsal

**Description:** Compare SQLite and PostgreSQL behavior for supported contracts, including destination edits, parcel count, ledger, payments, locks, imports and schema versions.

**Strict acceptance:** PG16 and PG18 test environments agree on contract outcomes where supported. Search path, transaction isolation, advisory locks, indexes and migration versions are explicit. Import/export preserves ownership, money and custody invariants. No PG production cutover is implied by test parity.

**Verification:** `npm run test:persistence`; PG18 sidecar; PG16 parity suite; migration/import tests; deadlock and concurrent command fixtures; query plans.

**Dependencies:** Q10–Q12. **Files likely touched:** PostgreSQL migrations/adapters/tests and cutover runbook. **Scope:** M, split by migration, parity and import. **Evidence:** versioned parity report. **Blocker:** production PG remains deferred by C73. **Rollback:** discard only disposable sidecars or restore rehearsal snapshot.

#### Q14 — Measure performance and bundle claims against pinned baselines

**Description:** Establish identical baselines for web export, bundle composition, cold/warm startup proxies, map readiness, render churn, API p95/p99, event-loop delay, memory, SQLite/PG query plans and load behavior.

**Strict acceptance:** Every metric has fixture, host, cache state, repeat count and variance. Candidate beats the agreed budget or the optimization is reverted. No accessibility, correctness, memory or battery regression is hidden by a speed claim. Physical timing is separate from cloud timing.

**Verification:** `npm run test:load`; export commands used by C71; performance suites; React profiling; DB `EXPLAIN`; cloud A/B repetitions; OPPO cold/warm timing after C74.

**Dependencies:** Q2, Q5, Q9, Q12–Q13. **Files likely touched:** `docs/quality/performance.md`, scripts, focused tests and evidence. **Scope:** M, one bottleneck per child. **Evidence:** raw comparison table and profiles. **Blocker:** missing Chromium/device timing remains open. **Rollback:** revert neutral or worse optimization.

#### Q15 — Audit security, privacy, dependencies and destructive paths

**Description:** Threat-model auth, resource scope, public tracking, provider inputs, uploads, SSRF, logs, secrets, deletion/export, dependency risks and deployment configuration.

**Strict acceptance:** Every protected resource has authz coverage. Public links reveal only intended data. No credentials or raw PII enter logs or artifacts. Destructive operations have authorization, confirmation, audit and recovery behavior. Dependency findings are classified with an owner and no unreviewed upgrade is applied.

**Verification:** `npm run check:audit`; security contract suite; input/property tests; secret/PII scan; dependency audit; deletion/export and public-share fixtures.

**Dependencies:** Q10–Q13. **Files likely touched:** security tests, redaction utilities, operations docs and only reproduced source defects. **Scope:** M. **Evidence:** threat model and finding register. **Blocker:** provider credentials are not invented. **Rollback:** disable the exposed path and rotate only with owner authorization.

#### Q16 — Reconcile REA proposals and approve enhancement dispositions

**Description:** Map every relevant REA finding to current implementation, Wind design, parcel-only scope and evidence. Include recipient edits, return requests, order search/counts, shop scheduling/free delivery/parcel statement, lost-item support and push-channel work.

**Strict acceptance:** Each proposal is marked implemented, specified, deferred, excluded or blocked with rationale, affected users, contract impact and next task. No specification is called a product feature without implementation and evidence. Excluded ride/shop work creates no entry point.

**Verification:** read-only reconciliation of `REA-HANDOFF.md`, requirements, current-work and gap register; contract/source anchors; design-system review for any proposed UI.

**Dependencies:** Q1, Q2, Q5, Q7, Q8. **Files likely touched:** `tasks/pilot-gap-register.md`, `tasks/evidence.md`, REA disposition record. **Scope:** S–M. **Evidence:** proposal decision table. **Blocker:** owner selection is recorded as pending, never guessed. **Rollback:** remove only an unapproved proposal row.

#### Q17 — Implement approved defects and enhancements as vertical slices

**Description:** Execute the prioritized register in thin slices. Suggested children are `VS-01` geometry/accessibility, `VS-02` stale request/idempotency, `VS-03` authz/error contract, `VS-04` SQLite invariant, `VS-05` performance bottleneck and `VS-06` approved REA parcel enhancement.

**Strict acceptance for each child:** one reproduction or user problem, one root-cause note, one regression test, one focused source change, affected cloud checks, device check when applicable, review record, atomic commit and rollback flag/path. No child changes an unapproved provider, payment, production target or scope.

**Verification:** child-specific commands from Q2–Q16, then affected cloud lane and evidence reconciliation. Run lint and app/server typecheck at each checkpoint.

**Dependencies:** only after the relevant audit row is actionable and Q16 disposition exists. **Files likely touched:** one bounded source seam, tests, docs/evidence. **Scope:** S–M per child. **Evidence:** reproduction, diff, test and before/after metrics. **Blocker:** unresolved owner/provider/device input leaves the child blocked. **Rollback:** revert the child commit or turn off its feature flag.

#### Q18 — Cross-layer regression and OPPO acceptance

**Description:** Re-run impacted role journeys from UI through API and persistence, then run the exact native D01–D15 matrix on the OPPO candidate artifact. Include offline, retry, notification, background GPS, keyboard, RTL and safe-area cases.

**Strict acceptance:** No unexplained failure, skipped case or evidence-tier substitution. All parcel-only entry points, custody and money invariants hold. Device evidence identifies APK revision, signer, digest, backend, serial and case result. iPhone rows remain explicitly blocked if no physical iPhone is available.

**Verification:** Cloud A browser/export and Cloud B persistence/load sequentially where resources permit; `WIND_PHONE_SERIAL=... npm run phone:check`; `npm run test:phone-real-user`; `npm run test:expanded-phone` only for in-scope services.

**Dependencies:** Q17, C74 provenance, Q12–Q15. **Files likely touched:** evidence and device matrix, focused tests only for reproduced failures. **Scope:** M. **Evidence:** final cross-layer report and redacted screenshots. **Blocker:** missing candidate APK manifest or OPPO session. **Rollback:** do not promote the candidate; retain the last known-good artifact.

#### Q19 — Final cloud gates, review, release and next-action decision

**Description:** Run the serialized final gate on the exact candidate, reconcile all blockers, perform the required independent review policy where applicable, and prepare the delivery or blocked-release record.

**Strict acceptance:** Lint, app/server typecheck, design, unit, contracts, PG18 persistence, PG16 parity, export/browser, load, audit, readiness, native and provider evidence are each marked with command and result. Backup, rollback, deployment target and pilot scope are explicit. The release is promoted only when every required gate passes.

**Verification:** cloud runbook and `docs/operations/deploy.md`; `npm test`; `npm run test:persistence`; `npm run test:contracts`; readiness modes; export/scenario gates; `git diff --check`; final evidence review.

**Dependencies:** Q0–Q18, C75 and P67/P68. **Files likely touched:** `tasks/evidence.md`, release/deployment records and only final approved source fixes. **Scope:** M. **Evidence:** release decision with revision, checks, device/build identity, PR/commit and next actionable task. **Blocker:** any missing required tier leaves the decision blocked. **Rollback:** use the documented last-known-good artifact, restore checkpoint and feature flags.

### Checkpoints and priority discipline

Run a checkpoint after Q1, Q3, Q6, Q9, Q13, Q16 and Q18. A checkpoint requires no unexplained failure, no silently skipped test, linked artifacts, opened Arabic screenshots, unchanged or reduced text budget, measured performance comparisons, and no unreviewed enhancement enabled. If a task is blocked, take the next independent eligible task and keep the blocker visible.

### Immediate next task

The next actionable task is **Q2.1c geometry and state coverage** on the remaining screens. The Q1.1 action-family mapping is recorded in `tasks/q1-action-family-matrix.md`. Continue with Q3.1c.2 native provenance when the candidate artifact is available, and keep the Expo 1.1.18 runtime and OPPO artifact blocker visible in every release checkpoint.

### Execution checkpoint — Q1.1b and Q2.1, 18 December 2026

- Q0.1 and Q1.1a are recorded in `tasks/evidence.md`. Cloud A and the physical OPPO remain unavailable.
- Q1.1b is complete for the customer booking command. The UI caller, request receipt, payload-hash conflict, SQLite receipt tables, PostgreSQL transaction fence and revocation behavior have focused evidence. Q1.1c now records the remaining action-family callers and writes, while state and executable-result reconciliation stays open.
- Q2.1a corrected a false-positive guest/auth harness by asserting the destination screen and walking all four tour slides. Q2.1b fixed the reproduced 320px/200% English auth-header overlap using the existing wrapping pattern. Q2.1c's browser geometry grid passed the required web sizes, languages, themes and 200% text run.
- Q2.1c deterministic map, booking, form, RTL, mixed-number, reduced-motion and large-text checks passed on Cloud B. The exact-candidate `test:real-user-ui` gate passed 152 stages with zero overlaps, obstructions, crushed maps, behavioral failures or runtime errors. Native safe-area, keyboard, notification, TalkBack and older-Android rows remain blocked under C74 because the candidate-bound APK manifest and physical OPPO session are unavailable.
- The exact working snapshot passed the full 249-suite integration gate after these changes. Native safe-area, keyboard, notification and physical-device evidence still belongs to Q3/C74.

### Q1.1c action-family matrix, 18 December 2026

- [x] Added [q1-action-family-matrix.md](q1-action-family-matrix.md) for cancellation, custody, recipient, cash, support, merchant, admin and provider callers.
- [x] Every row records caller, endpoint or grouped endpoint set, durable effect, focused command, evidence tier and blocker. Shared helper and no-screen routes are explicitly labeled.
- [ ] Q1 remains open until later Q2–Q13 slices execute the focused commands and attach current results to each row.
