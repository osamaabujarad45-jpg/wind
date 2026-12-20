# Fastship systematic quality-audit matrix

Status: source inventory and browser checks in progress for candidate `0ec1ee444cd962769b724c53a12038f5777796b2`.
This file extends `tasks/plan.md` and does not replace the historical P62–P68 or C69–C75 records.
It is a coverage register, not evidence that any row has passed. A row changes to `passed` only after its stated command, manual check and evidence artifact are recorded against the exact candidate revision.

## Operating rules

- Keep the selected controlled-pilot scope parcel-only on SQLite until a separate owner decision reopens ride, shop or PostgreSQL production scope.
- Treat every route as a state machine. Cover loading, empty, success, partial, offline, timeout, permission denied, expired session, forbidden, not-found, conflict, server error and retry states where the route can reach them.
- A defect requires reproduce, minimize, root-cause, regression test, focused fix, affected cloud/device verification and an atomic commit. Keep the reproduction and root-cause note beside the test evidence.
- An enhancement requires the user problem, affected flow, design-system section, API/schema impact, privacy/security impact, performance budget, rollout flag, rollback path and evidence tier before implementation.
- Source review, deterministic fixture, isolated integration, browser, native binary, real provider and supervised field evidence are separate tiers. A lower tier cannot close a higher-tier row.
- Do not increase the explanatory-text budget. Use the Wind kit and existing helpers before introducing a component or abstraction.
- Redact cookies, tokens, passwords, API keys, exact private addresses and unrelated personal data from screenshots, recordings and logs.

## Role and journey coverage

Each row below expands into the listed states and the device matrix. The route inventory is generated from `src/app` at Q1 and checked against callers, contracts and registered tests.

| Role | Journey surfaces | Required scenarios | Primary evidence |
|---|---|---|---|
| Guest | welcome, tour, auth, help, public tracking | cold launch, language choice, sign-up, sign-in, wrong code, expired code, password recovery, logout, public link, unknown/expired link, offline and retry | browser + deterministic; native after candidate APK |
| Customer | home, book, places, place-suggest, roads, profiles, profile, wallet, orders, order, receipt, track, support, shop/cart when enabled | pickup permission grant/deny/timeout/stale fix, manual address, map gestures, quote expiry, promo, schedule, destination edit, recipient edit, parcel count, booking replay, cancellation, proof lock, return/lost item, cash/ledger display, account deletion | unit/contract + browser + OPPO |
| Captain | home, jobs/trips, order, earnings, account | approval/block/expiry, presence grant/deny, background/locked GPS, stale fix, offer pagination, concurrent accept/release, pickup/dropoff proof, custody, return, reconnect, battery restriction | persistence + browser + OPPO |
| Merchant | home, catalogue, shop, order detail, account | disabled-line absence, catalogue empty/error, schedule, stock/price, order lifecycle, settlement and access scope | deterministic + contracts; native only if enabled |
| Admin/support | dashboard, orders, approvals, cash, merchants, places, settings, subscriptions, support, users, more | role boundaries, pagination, search, approval/forgiveness, cash adjustment, audit trail, account deletion, support tags, stale session, dangerous action confirmation | contracts + persistence + browser |

## Concrete route inventory seed

Use the [Q1 inventory](q1-inventory.md) for the 48 actual files and 274 API handlers. It adds captain-apply, the native intent handler and layouts, and resolves aliases such as driver/home to driver/index. Place-suggest is customer guarded. For signed-out links verify the actual redirect and retained intent. Q4 must assert the visible destination after every guest link. A navigation request alone cannot close a row.

Q1 must confirm this list against the filesystem and add any route discovered later. A route is not covered by a parent layout test unless its own states and caller are linked.

| Route family | Seed routes |
|---|---|
| Customer and shared | `home`, `account`, `orders`, `book`, `order`, `receipt`, `places`, `place-suggest`, `roads`, `profiles`, `profile`, `wallet`, `support`, `shop`, `cart`, `track`, `help`, `tour`, `welcome`, `auth` |
| Captain | `driver/home`, `driver/account`, `driver/earnings`, `driver/trips` |
| Merchant | `merchant/home`, `merchant/account`, `merchant/catalogue`, `merchant/shop`, `merchant/order-detail` |
| Admin | `admin/dashboard`, `admin/orders`, `admin/approvals`, `admin/cash`, `admin/merchants`, `admin/more`, `admin/places`, `admin/settings`, `admin/subscriptions`, `admin/support`, `admin/users` |

Q1 also inventories `_layout` navigators, modal/deep-link routes, route groups and every non-route screen imported by these paths. The route names above are a seed from the current source review, not permission to ignore newly discovered files.

Q1.1 action-level tracing is recorded in [q1-action-family-matrix.md](q1-action-family-matrix.md). The matrix covers 70 caller rows across cancellation, custody, recipient, cash, support, merchant, admin and provider seams. It distinguishes direct screen callers from shared helpers, workers, partner boundaries and operations APIs, then assigns each row a focused command and evidence tier.

## Previously uncovered scenario register

These cases are first-class rows in Q1 and Q9–Q15. Each receives a fixture or a named manual case before the related phase can pass.

| Scenario | Expected invariant | Layer owner |
|---|---|---|
| Process killed while a booking, upload or custody command is pending | Relaunch shows one durable outcome or an explicit uncertain state with safe retry | frontend, API, persistence |
| User changes locale or direction while a sheet is open | Text, hit targets, focus and sheet height reflow without overlap or state loss | UI/frontend |
| System font reaches 200% while map, keyboard and bottom sheet are visible | No clipped action or horizontal scroll; primary action remains reachable | UI/platform |
| Permission is revoked in system settings after it was granted | Next request explains the state and offers recovery without a dead control | frontend/native |
| Notification permission is denied, then enabled later | No duplicate prompt loop and channels are repaired on next eligible launch | native/provider |
| Android activity is recreated during a deep link or predictive-back gesture | Route, auth state and pending intent are restored once | navigation/native |
| iPhone notch or Dynamic Island overlaps an alert, sheet or tracking header | Safe-area padding keeps all content and controls visible | platform/UI |
| App backgrounds during GPS upload, then resumes after clock skew | Freshness and ownership rules hold, with bounded battery use | frontend/backend |
| Network changes Wi-Fi to cellular during a retry | One request identity is retained and late responses cannot overwrite a newer state | frontend/API |
| Provider returns timeout, malformed payload, 429 or 5xx | User sees explicit unavailable/retry state and logs contain no raw secret payload | provider/backend |
| Two devices submit the same idempotency key with different bodies | One stable conflict result, no double booking or ledger entry | API/database |
| Two captains accept the same offer concurrently | Exactly one durable winner and a clear loser response | backend/database |
| Worker crashes after side effect and before acknowledgement | Replay is safe and the job becomes visible for bounded recovery | worker/persistence |
| SQLite lock, WAL checkpoint or disk-full failure occurs mid-command | Transaction remains atomic and readiness reports the real failure | SQLite/operations |
| PostgreSQL migration is interrupted or replayed on PG16 and PG18 | Schema version and constraints converge without destructive guessing | PostgreSQL/operations |
| Backup restore contains an older schema or partial outbox | Restore is rejected or upgraded through a tested path before traffic | operations/database |
| Public tracking link is copied across users or expires while open | Only intended fields remain visible and expiration is enforced on every poll | API/privacy/frontend |
| Admin/support user loses role while a dangerous action is open | Submit is re-authorized and cannot complete with stale privilege | API/UI |
| Arabic long names, mixed numerals and RTL punctuation enter map/order cards | Text direction and truncation remain readable without changing meaning | copy/UI |
| Low-memory device evicts the app while an image or map is loading | Relaunch recovers without corrupting the command or showing a false success | native/frontend |
| Screen reader focus enters a map or modal | Escape, labels, state changes and primary action remain operable without sight | accessibility |
| Browser tab sleeps and resumes with stale data | Resume revalidates scoped state without duplicate subscriptions | frontend/realtime |

## Device and geometry matrix

Run every applicable visual row at 320x568, 360x768, 390x844, 414x896 and 430x932 portrait, plus 844x390 landscape. Repeat in Arabic RTL and English LTR, Day and Night, normal and 200% text, reduced motion, TalkBack/VoiceOver semantics and keyboard-visible states.

| Platform/device condition | Checks |
|---|---|
| OPPO CPH2127 Android 12 | exact candidate APK provenance, edge-to-edge insets, status/navigation bars, cutout handling, keyboard, notification permission/channel, background GPS, battery restriction, rotation, app relaunch |
| Older Android profile | 320dp layout, legacy inset behavior, lower memory, notification denial, slow network, interrupted activity |
| Modern Android profile | gesture navigation, edge-to-edge, cutout, predictive back, large font, notification runtime permission, foreground-service disclosure |
| iPhone notch profile | top/bottom safe areas, keyboard and sheet avoidance, dynamic type, VoiceOver, interruption and resume |
| iPhone Dynamic Island profile | status-area clearance, notification handoff, background/locked tracking presentation, no control hidden by island |
| Browser/web export | Chromium and WebKit widths, pointer/touch, reduced motion, focus ring, screen-reader labels, no horizontal clipping |

Geometry acceptance is zero overlap, zero clipped text, zero obstructed control, zero map chrome collision, visible usable map region, 44pt/44dp minimum targets, readable focus/pressed/disabled states and no horizontal scroll introduced by a fix.

## Layer and seam matrix

| Layer | Inventory | Required adversarial cases | Gate |
|---|---|---|---|
| Design system | `docs/design/SYSTEM.md`, `src/theme.ts`, `src/wind-kit.tsx`, tokens and copy | Arabic-first hierarchy, Readex faces, line height, text budget, contrast, Night, reduced motion, kit reuse | design check + token test + visual evidence |
| Route/UI | every `src/app` route and shared card/sheet/map component | all state variants, navigation/back, focus, keyboard, deep link, stale selection, unmount during request | focused tests + browser/native |
| Frontend state | hooks, fetchers, map/booking/notification adapters | late response, cancellation, duplicate submit, retry, offline, reconnect, stale session, app background/foreground | deterministic race tests |
| API | `server/main.ts` routes and domain commands | schema boundary, authn/authz, scope, idempotency, pagination, 4xx/5xx, retry-after, correlation, old-client compatibility | contract suite |
| Backend | domain services, worker, push, provider seams, telemetry | concurrent commands, outbox replay, provider timeout, partial failure, poison job, redaction, clock skew | unit + integration + load |
| SQLite | schema/migrations, transactions, indexes, backup/restore | migration replay, crash/retry, lock contention, WAL, foreign keys, duplicate idempotency, restore | persistence + operations rehearsal |
| PostgreSQL | migrations, parity adapters, locks, query plans | PG16/PG18, search_path, advisory locks, isolation, deadlocks, destination parity, import/export | PG persistence + parity |
| Operations | readiness, deploy, backup, rollback, diagnostics | stale artifact, wrong origin, failed health, restore, rollback, provider unavailable | cloud runbook evidence |

## Evidence ledger fields

Every executed row records candidate SHA, parent SHA when comparing, command, sandbox/device identity, start/end time, environment, fixture/data scope, raw result, screenshots or log pointers, redaction check, and reviewer/owner disposition. A failure records first reproduction, last attempted recovery, exact blocker, owner, next command and stop condition.

## Parallel execution lanes

| Lane | Allowed work | Isolation requirements |
|---|---|---|
| Cloud A | unit/contract/design/browser export or scenario lane | separate remote workspace and output directory, no shared port or database, one job at a time inside the lane |
| Cloud B | persistence/load/query-plan/security audit lane | separate remote workspace, PostgreSQL sidecar and ports, independent fixtures, no migration writer overlap |
| Physical device | OPPO native acceptance only | `device_open` session, explicit serial, `adb reverse` for port 4191, no emulator and no Chrome-profile reset |
| Lead reconciliation | evidence merge, source edits, commits and final gates | sequential after parallel jobs, one writer per file |

Never run jobs sharing ports 4188, 4191, 4291 or 4292 concurrently. PostgreSQL migration, import, backup/restore and schema-changing work is serialized. Parallelism is for independent read-only checks or isolated fixtures, not concurrent edits to shared source, migrations, lockfiles or evidence rows.

## Q2.1c execution record — 18 December 2026

The deterministic geometry/state suites and the exact-candidate Cloud B browser gate passed. Map sheets, keyboard-visible booking forms, Arabic mixed numerals, RTL placement, reduced motion, large text, map touch and late-response state fences were covered by focused suites. The real-user browser matrix passed 152 stages with zero geometry findings, behavioral failures or runtime errors across the required widths, languages, themes and 200% text. Native safe-area, notification, TalkBack, older-Android and iPhone rows remain open until C74 supplies the candidate-bound signed artifact and physical OPPO session.

## Stop and rollback conditions

- Stop a device run on provenance mismatch, wrong package/signer/digest, missing isolated backend, unexpected account data or an obstructed safety-critical control.
- Stop a cloud run on wrong revision, dirty source, production endpoint, unbounded resource use, port collision or missing required dependency. Preserve logs and clean only that job's transient resources.
- Revert an optimization when identical-baseline measurements are neutral or worse, variance is not beaten, accessibility changes, memory rises beyond budget or a regression appears.
- Revert an enhancement when its flag-off path changes, its API/schema migration is not backward compatible, or its evidence tier is lower than the affected release gate.
