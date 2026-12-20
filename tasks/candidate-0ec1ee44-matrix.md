# Candidate coverage matrix: 0ec1ee44

Prepared for C69.1 on 17 December 2026.

## Candidate boundary

| Field | Value |
| --- | --- |
| Parent | `a71821eb1fb17f52780a95847a4fbe258d574ed8` (`0ec1ee44^`) |
| Candidate | `0ec1ee444cd962769b724c53a12038f5777796b2` (`0ec1ee44`) |
| Candidate diff | 62 tracked files, 145 insertions and 108 deletions |
| Current worktree | `tasks/plan.md` and `tasks/todo.md` are the planning edits. `Microsoft/`, `REA-HANDOFF.md`, `audit-scan.txt` and `selfIdentity.plist` are untracked owner paths and are excluded from the candidate scope. |
| Evidence state | This matrix records scope and commands. It does not claim that the commands have passed. |

The candidate changes are grouped by behavior. A changed test file is evidence of
coverage intent only. The behavior check named in its row must pass before that
scope is marked covered.

## Logical scope matrix

| ID | Scope and risk | Changed files | Focused verification | Required evidence tier | Status and blocker |
| --- | --- | --- | --- | --- | --- |
| R1 | Runtime selection, provider safety, telemetry and phone web export. High risk because persistence and provider boundaries changed. | `scripts/export-phone-web.mjs`; `server/db/persistence.ts`; `server/db/runtime.ts`; `server/domain/phone-provider.ts`; `server/domain/telemetry.ts`; `server/worker.ts` | `npm run test -- --filter=runtime-config`; `npm run test -- --filter=phone-provider`; `npm run test -- --filter=telemetry`; `npm run test:contracts`; `npm run test:persistence`; `npm run phone:web` | Deterministic unit and contract, PostgreSQL 18 and 16 parity, clean web export | **PASS.** Default cloud `npm test` passed 249 suites, including runtime/provider/telemetry coverage. Cloud contracts passed 4 suites. PG18 persistence passed on fallback worker `sbx_001m9kqe602dv5zk91t84qqa8hh` with a labeled `wind-test-pg18` sidecar. Phone web export passed with 1,122 modules. |
| M1 | Map bridge serialization and renderer lifecycle. High risk because field caching and crossed-field detection changed. | `src/map-bridge.ts`; `src/google-map.native.tsx`; `src/google-map.web.tsx`; `src/route-map.native.tsx` | `npm run test -- --filter=map`; `npm run test -- --filter=google-map`; `npm run test:scenarios`; `node scripts/design-check.mjs` | Deterministic map/lifecycle, web export, design checks, native artifact when platform behavior is claimed | **C70 deterministic PASS and web export PASS.** `test:scenarios` is blocked before scenario execution because the cloud worker has no Playwright Chromium. Native renderer behavior remains unverified pending C74. |
| M2 | Map sheet, place sheet, route approach and shared scene-car projection. High risk because layout, stale state and route visibility changed. | `src/map-sheet.tsx`; `src/place-sheet.tsx`; `src/road.tsx`; `src/scene-map.tsx` | `npm run test -- --filter=map-cancel`; `npm run test -- --filter=booking-map`; `npm run test -- --filter=road-approach`; `npm run test -- --filter=map-host`; `npm run test:location` | Deterministic UI and location suites, web export at supported widths, physical map acceptance for native claims | **C70 deterministic PASS and web export PASS.** Browser scenarios are blocked by the missing Chromium executable. Physical D05/D06 evidence is blocked on the exact signed artifact and phone. |
| B1 | Customer booking, home and order surfaces. Medium to high risk because cutoff re-rendering, sheet sizing, panel suppression and place clearance changed. | `src/app/(customer)/index.tsx`; `src/app/(customer)/orders.tsx`; `src/app/book.tsx`; `src/app/order/[id].tsx`; `src/trip-search.tsx` | `npm run test -- --filter=booking-controls`; `npm run test -- --filter=booking-map`; `npm run test -- --filter=booking-schedule`; `npm run test -- --filter=trip-search`; `npm run test -- --filter=personal-home`; `npm run test:scenarios` | Deterministic booking and race suites, web scenario export, Arabic/English layout evidence, native acceptance for keyboard and sheet behavior | **C70 deterministic PASS and web export PASS.** Browser scenario coverage is blocked by the missing Chromium executable. Native keyboard and sheet behavior remain unverified. |
| P1 | Shared render performance and state identity. Medium risk because memoization and cached map/row projections can affect update freshness. | `src/parts.tsx`; `src/ui.tsx` | `npm run test -- --filter=perf`; `npm run test -- --filter=personal-orders`; `npm run test -- --filter=wallet-screen`; `npm run typecheck`; `npm run lint` | Deterministic performance and UI suites, app/server typecheck, lint, candidate-versus-parent measurements in C71 | **C71 deterministic performance suite and load gates PASS.** Candidate export comparison is recorded below. Physical cold-start and map-readiness timings remain blocked. |
| I1 | Ionicons import normalization across shared kit and screens. Low implementation risk, broad bundling impact. | `src/admin-layout.tsx`; `src/app/admin/index.tsx`; `src/app/admin/users.tsx`; `src/app/captain-apply.tsx`; `src/app/driver/earnings.tsx`; `src/app/driver/index.tsx`; `src/app/driver/trips.tsx`; `src/app/help.tsx`; `src/app/profile.tsx`; `src/app/welcome.tsx`; `src/captain-disclosure.tsx`; `src/captain-next-stop.tsx`; `src/captain-signup-views.tsx`; `src/cash-code-views.tsx`; `src/driver-presence-card.tsx`; `src/flow-views.tsx`; `src/freight-details.tsx`; `src/guide-coach.tsx`; `src/phone-card.tsx`; `src/shop-pricing-views.tsx`; `src/shop-ui.tsx`; `src/welcome-carousel.tsx`; `src/wind-kit.tsx` | `npm run typecheck`; `npm run lint`; `npm run test -- --filter=phone-ui`; `npm run test:scenarios`; platform exports in C70/C74 | Deterministic type/lint and affected UI suites, web export, native artifact for native bundle claims | Pending. Broad screen coverage is represented by existing tests, but no candidate export or native artifact is recorded. |
| T1 | Test harness and regression assertions updated for the candidate imports, layers and map/order behavior. These files do not independently prove production behavior. | `tests/account-delete-ui.test.mjs`; `tests/admin-recovery-ui.test.mjs`; `tests/admin-review.test.mjs`; `tests/booking-controls.test.mjs`; `tests/booking-freight-fields.test.mjs`; `tests/captain-earnings-layout.test.mjs`; `tests/captain-night-slice3.test.mjs`; `tests/design-tokens.test.mjs`; `tests/google-map-lifecycle.test.mjs`; `tests/google-map-web-framing.test.mjs`; `tests/map-cancel-ui-qa.test.mjs`; `tests/onboarding-guides.test.mjs`; `tests/personal-home.test.mjs`; `tests/personal-orders-polish.check.mjs`; `tests/phone-ui.test.mjs`; `tests/road-approach.test.mjs`; `tests/trip-search-race.test.mjs`; `tests/wallet-screen.test.mjs` | `npm run test -- --filter=account-delete-ui`; `npm run test -- --filter=admin-recovery-ui`; `npm run test -- --filter=admin-review`; `npm run test -- --filter=booking`; `npm run test -- --filter=captain`; `npm run test -- --filter=design-tokens`; `npm run test -- --filter=google-map`; `npm run test -- --filter=map-cancel`; `npm run test -- --filter=onboarding`; `npm run test -- --filter=personal`; `npm run test -- --filter=phone-ui`; `npm run test -- --filter=road-approach`; `npm run test -- --filter=trip-search`; `npm run test -- --filter=wallet-screen`; `node tests/personal-orders-polish.check.mjs` | **C70 PASS for the affected regression set.** The first `personal-home` run exposed a missing `useMemo` mock in the changed harness. After adding the deterministic stub, all 15 tests passed. The standalone Orders check also passed. |

## Coverage accounting

- [x] R1 accounts for 6 files.
- [x] M1 accounts for 4 files.
- [x] M2 accounts for 4 files.
- [x] B1 accounts for 5 files.
- [x] P1 accounts for 2 files.
- [x] I1 accounts for 23 files.
- [x] T1 accounts for 18 files.
- [x] Total accounted files: 62.
- [x] No untracked owner path is included in the candidate scope.

## C69.1 verification record

| Check | Result |
| --- | --- |
| Candidate revision | Recorded above |
| Parent revision | Recorded above |
| Changed-file count | 62 |
| `git diff --check 0ec1ee44^..0ec1ee44` | PASS |
| Default cloud integration gate | PASS, 249 suites on `sbx_001m7sknp49sr4g8bytx182r0z2` |
| Contracts | PASS, 4 suites on cloud fallback worker |
| PostgreSQL persistence | PASS, PG18 sidecar on cloud fallback worker. Initial PG16 attempt was rejected by the suite's version assertion and was not counted. |
| Phone web export | PASS, Expo web bundle, 1,122 modules, 40.3 seconds |
| Device evidence | Still blocked pending exact signed artifact and physical `SM-A5360` |
| Live provider evidence | Still blocked. R1 used synthetic provider fixtures only. |

## Next action

R1 and C70 have deterministic evidence recorded. C71 now compares the parent and
candidate with identical export settings and two load repetitions. C73 is next,
with physical map and cold-start timing still assigned to C74.

## Inventory findings

- `tests/personal-orders-polish.check.mjs` is intentionally a standalone check.
  It is not part of the `.test.mjs` integration runner and must be run directly.
- The remaining 17 changed test files are registered in `scripts/run-tests.mjs`.
- No changed candidate file is outside R1, M1, M2, B1, P1, I1 or T1.
- The default cloud sandbox completed the full integration gate, then remained in
  `stopping` and would not accept a follow-up. Contracts, PG18 persistence and
  phone export therefore ran on the existing cloud worker
  `sbx_001m9kqe602dv5zk91t84qqa8hh`, with that fallback recorded explicitly.
- The first persistence attempt used the worker's PG16 sidecar and failed the
  suite's explicit PostgreSQL 18 assertion. It was not counted as evidence. A
  bounded PG18 sidecar was then started, passed the suite, and was removed.

## C70 verification record

| Check | Result |
| --- | --- |
| Map-focused integration filter | PASS, 14 suites |
| Booking-focused integration filter | PASS, 11 suites |
| Road approach | PASS, 1 suite |
| Trip-search race | PASS, 1 suite, deterministic client fixture |
| Personal home and Orders | PASS, 15 tests after adding the required `useMemo` harness stub |
| Standalone Orders polish check | PASS |
| Design text budget and token checks | PASS |
| Lint | PASS |
| App and server typecheck | PASS |
| Web export | PASS, 1,122 modules |
| Browser scenarios | BLOCKED before execution, Playwright Chromium is absent from the cloud worker and repository rules prohibit installing dependencies in the sandbox |
| Native device acceptance | Pending C74 |

## C71 verification record

The parent is `a71821eb1fb17f52780a95847a4fbe258d574ed8` and the candidate is
`0ec1ee444cd962769b724c53a12038f5777796b2`. The parent and candidate used the
same cloud worker, the same source fixture, the same Expo export flags and two
`npm run test:load` repetitions each. The export comparison was repeated once
per revision on the fallback worker that retained the matching 1,122-module
dependency environment.

| Measure | Parent | Candidate | Change |
| --- | ---: | ---: | ---: |
| Web export bytes | 8,890,398 | 5,204,382 | -3,686,016 (-41.46%) |
| Entry JS raw bytes | 2,777,814 | 2,778,914 | +1,100 (+0.04%) |
| Entry JS gzip-9 bytes | 715,760 | 716,016 | +256 (+0.04%) |
| Entry JS Brotli-11 bytes | 553,724 | 553,918 | +194 (+0.04%) |
| Bundled font bytes | 4,461,940 | 774,824 | -3,687,116 (-82.63%) |
| Export file count | 66 | 48 | -18 |
| Metro modules | 1,176 | 1,122 | -54 |

The export ran with `EXPO_PUBLIC_API_URL=http://127.0.0.1:4191`, `WIND_LOCAL_TEST=1`,
`EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1`, `EXPO_UNSTABLE_TREE_SHAKING=1`, `CI=true`,
`npx expo export --platform web --clear`.

The load gate passed on both revisions in both repetitions. Parent booking p95
was 5.63 ms and 8.06 ms. Candidate booking p95 was 12.66 ms and 4.32 ms. All
four values are below the 300 ms budget. Parent critical-command p95 was 4.44 ms
and 7.02 ms. Candidate critical-command p95 was 11.21 ms and 4.51 ms. All four
values are below the 1,000 ms budget. The remaining non-provider, populated-jobs
and auth p95 gates also passed in every run.

The focused `perf-and-ios-pwa` suite passed all 10 tests on both revisions.
`npm run test:scenarios` was attempted on the candidate and stopped before
scenario execution because the cloud worker lacks Playwright Chromium. Physical
cold-start and first-map timings remain blocked pending the exact signed
`SM-A5360` artifact and device acceptance in C74. These blockers keep C71
acceptance open even though the deterministic and bundle gates passed.
