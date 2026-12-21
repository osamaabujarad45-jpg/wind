# Tasks: Wind quality initiative from REA patterns

Apply the [v5.1 priority order](wind-v5.1-plan.md) and [audit evidence boundaries](wind-v5.1-audit.md) to these Q01–Q19 tasks. Run tests in the remote Docker sandbox. Parcel readiness uses synthetic providers and leaves live delivery and restoration open.

Each task is a bounded slice. Do not mark a task complete from source presence
alone. Record the exact command, revision, host, result and limitation in the
task evidence or linked document.

Each task inherits the user benefit and limits from the **Fit with Wind**
section of its module and the [decision table](../docs/quality/rea-synthesis.md).
Keep one shared flow, reuse the kit and reject unnecessary complexity.

## Phase 1 — establish truth

### Q01: Build the current quality baseline register

- [x] Description: Reconcile the approved specs, current release revision,
  REA ledger, `docs/CURRENT-WORK.md`, existing app-completion plan and current
  source into one finding register.
- Acceptance: Every claim is tagged observed, inferred or unknown, has a
  current anchor, status, owner module and verification command. Historical
  evidence is dated and separated from current evidence.
- Verify: Pointer and JSON checks, `node tests/rea-harness.test.mjs`, manual
  review of changed anchors.
- Dependencies: None.
- Files likely touched: `docs/quality/baseline.md`, `docs/REA/LEDGER.md`.
- Estimated scope: Medium.

### Q02: Resolve contract contradictions

- [x] Description: Compare SRS, map specs, tracking helpers and release docs
  for GPS cadence, stale thresholds, map fallback, native push and persistence
  status. Record one proposed contract for each contradiction.
- Acceptance: Each contradiction has one source-of-truth rule, affected
  callers, compatibility impact and a test that will fail if it drifts.
- Verify: `npm run test:contracts`, targeted grep/pointer check.
- Dependencies: Q01.
- Files likely touched: `docs/quality/contracts.md`,
  `docs/implementation/contracts/`.
- Estimated scope: Medium.

### Q03: Complete the REA adopt/skip matrix

- [x] Description: Convert Uber, HAAT and Shiply findings into Wind-specific
  decisions, including maps, tracking, addressless flows, sender controls,
  event updates, money and design patterns.
- Acceptance: Every adopted pattern maps to a Wind module and acceptance test.
  Every skipped or deferred pattern has a reason and an open decision.
- Verify: Evidence-anchor scan against `docs/REA/{uber,haat,shiply}.md` and
  `node scripts/check-contracts.mjs`.
- Dependencies: Q01, Q02.
- Files likely touched: `docs/quality/rea-synthesis.md`, `docs/REA/LEDGER.md`.
- Estimated scope: Medium.

Q01–Q03 evidence for the `214ac766` baseline is in the [register](../docs/quality/baseline.md),
[contract decisions](../docs/quality/contracts.md) and [pattern table](../docs/quality/rea-synthesis.md).

### Checkpoint A

- [x] Q01–Q03 evidence and contradiction register reviewed. Ember approved
  tree `f32ea1ba` on 12 December after six corrections. The Docker cloud
  recheck passed both typechecks, lint, eight REA checks, four contract suites
  and 192 path references in 19 documents. Q10 and Q12 still require the
  source, device and performance evidence listed below.

## Phase 2 — contracts, recovery, security and money

### Q04: Define enabled journey state and command contracts

- [x] Description: Add or update typed transition tables for parcel booking,
  assignment, pickup, delivery, hold, return, cancellation and terminal reads.
  (Completed in `577d98d2` + `7e569c78`: `PARCEL_JOURNEY_TRANSITIONS`, `JOURNEY_COMMAND_CONTRACTS`, `tests/journey-contracts.test.mjs`; double-approved & cloud-verified.)
- Acceptance: Allowed transitions, actor rules, idempotency identity, conflict
  behavior and uncertain-response recovery are explicit and fixture-tested.
- Verify: `npm run typecheck`, `npm run test:contracts`, focused journey tests.
- Dependencies: Q02, Q03.
- Files likely touched: `src/journey-contracts.ts`, `server/domain/`,
  `tests/journey-contracts.test.mjs`, `tests/contracts.test.mjs`.
- Estimated scope: Medium.

### Q05: Harden lifecycle recovery and notifications

- [ ] Description: Align offline recovery, replay-safe commands, live updates,
  push suppression and terminal shutdown with Q04 contracts.
- Acceptance: Lost acknowledgements resolve by authoritative read, duplicate
  commands have one effect, unrelated updates are ignored and terminal orders
  stop updates.
- Verify: `npm run typecheck`, focused recovery/push tests, `npm run test:scenarios` then `WIND_READINESS_SERVICES=parcel npm run test:readiness`.
- Dependencies: Q04.
- Files likely touched: `server/main.ts`, `server/push.ts`, `src/offline-recovery.ts`,
  `src/push.ts`, `tests/push.test.mjs`.
- [x] Q05a Reconcile a lost command response against one authoritative read.
- [x] Q05b Verify post-commit delivery, reconnect and terminal suppression.
  (Verified in `5bbdceb9`, `bbadb0e1`, `c21b8d1b`, plus PG18 `commands.mjs`, `outbox.mjs`, `realtime-auth.mjs`, `pg-scheduled-unaccepted.mjs` on `ba4a78c8`.)

### Q06: Complete the authorization and public-privacy matrix

- [ ] Description: Test and fix role/resource authorization, public tracking
  allowlists, share-token lifecycle, input limits and audit coverage.
- Acceptance: Owner, assigned party, admin and unrelated-user cases are tested
  for every enabled sensitive endpoint. Public views expose only allowlisted
  fields and tokens are revocable and rate-limited.
- Verify: `npm run test:contracts`, `npm run check:audit`, auth and privacy suites.
- Dependencies: Q04, Q05.
- Files likely touched: `server/domain/resource-scope.ts`, `server/main.ts`,
  `server/domain/private-objects.ts`, `tests/authz-matrix.test.mjs`,
  `tests/privacy-location.test.mjs`.
- [x] Q06a Check role and resource scope on authenticated routes.
- [x] Q06b Verify share rotation, revocation, expiry, limits and redaction.
  (Verified in `5bbdceb9`, `bbadb0e1`, `41f0935b..c21b8d1b`, `2980c7be`, plus `authz-matrix`, `share`, `eligibility.mjs`, `resource-scope.mjs` on `ba4a78c8`.)

### Q07: Prove cash and custody fail-closed behavior

- [ ] Description: Verify quotes, cash collection, commission, remittance,
  adjustment approval, refund uncertainty and COD gates for the enabled pilot.
- Acceptance: Duplicate or concurrent commands produce one effect, journals are
  append-only, unsupported backends reject approval-required actions and money
  remains integer minor units.
- Verify: `npm run test:persistence`, `npm run test:contracts`, ledger and
  payment suites on SQLite and PostgreSQL fixtures.
- Dependencies: Q05, Q06.
- Files likely touched: `server/domain/ledger.ts`, `server/domain/payments.ts`,
  `server/domain/cash-ops.ts`, `tests/ledger.mjs`, `tests/payments.mjs`.
- [x] Q07a Exercise cash, commission and append-only ledger invariants.
- [x] Q07b Exercise refunds, approval boundaries and disabled payment paths.
  (Verified via PG18 `ledger.mjs`, `payments.mjs`, `ops.mjs`, `parcel-piece-count.test.mjs`, and `test:contracts` on `ba4a78c8`; live payment provider remains externally gated.)

### Checkpoint B

- [x] Q04–Q07 contract, recovery, privacy and money evidence is recorded (`tasks/evidence.md`, revision `ba4a78c8`).

## Phase 3 — maps, tracking, design and performance

### Q08: Canonicalize the map and route contract

- [x] Description: Define coordinate tuple order, route source, ETA units,
  provider availability, camera ownership, pin panel and fallback semantics.
  (Completed in `577d98d2` + `7e569c78`: `LngLatTuple`, `toLngLat`/`fromLngLat`, `map-provider.ts`, `map-failures.ts` LRU; double-approved & cloud-verified.)
- Acceptance: Web and Android consumers use the same typed boundary and no
  provider content is mixed across renderers.
- Verify: `npm run typecheck`, map contract tests, `npm run test:contracts`.
- Dependencies: Q04, Q05.
- Files likely touched: `src/map-provider.ts`, `src/map-math.ts`,
  `src/wire-contracts.ts`, `tests/map-policy.test.mjs`.
- Estimated scope: Medium.

### Q09: Close map failure and CSP paths

- [ ] Description: Make route timeout, provider 403/429, empty geometry,
  attribution, CSP hash drift and map blank-state behavior explicit.
- Acceptance: Every map failure renders pins plus an honest text or diagram
  fallback and the booking map remains usable.
- Verify: `npm run test:location`, `npm run test:scenarios`, map/CSP suites and
  physical OPPO CPH2127 map check.
- Dependencies: Q08.
- Files likely touched: `public/map.html`, `src/map-failures.ts`,
  `src/map-host.tsx`, `tests/booking-map-feedback.test.mjs`,
  `tests/map-security.test.mjs`.
- Estimated scope: Medium.

### Q10: Set one tracking freshness and GPS cadence contract

- [ ] Description: Reconcile the SRS and current helpers into one cadence,
  accuracy, outlier, stale and paused-state contract for private and public
  tracking.
- Acceptance: The same thresholds are used in server and client paths, stale
  fixes never look fresh and the contract has fixture tests.
- Verify: `npm run typecheck`, `npm run test:location`, location and shared
  location tests.
- Dependencies: Q02, Q04, Q05.
- Files likely touched: `src/location-state.ts`, `src/background-location.ts`,
  `src/location-delivery.ts`, `server/domain/presence.ts`,
  `tests/background-location.test.mjs`.
- [x] Q10a Verify private and public marker age and ETA validity (`577d98d2`, `7e569c78`: `LIVE_FIX_FRESH_MS` shared across client/server + anchored `validPrivateApproach` tests).
- [ ] Q10b Verify capture, send intervals and retry bounds.

### Q11: Enforce presence and dispatch stop rules

- [ ] Description: Verify active-job scope, assignment races, presence health,
  reconnect and stop-after-completion behavior.
- Acceptance: A driver cannot update another order, terminal jobs stop GPS and
  push, and dispatch never assigns work from stale or unauthorized presence.
- Verify: dispatch race suite, presence tests, `npm run test:persistence` and
  physical background/locked-screen check.
- Dependencies: Q10, Q06.
- Files likely touched: `server/domain/dispatch.ts`, `server/domain/presence.ts`,
  `src/driver-presence.ts`, `tests/dispatch-races.mjs`,
  `tests/driver-presence.test.mjs`.
- [x] Q11a Exercise presence, reassignment and dispatch races on the server (PG18 `dispatch-races.mjs`, `eligibility.mjs`, `resource-scope.mjs` passed on `ba4a78c8`).
- [ ] Q11b Verify background delivery and terminal stop on the phone.

### Q12: Walk the design and accessibility inventory

- [ ] Description: Reconcile affected screens and overlays with the canonical
  Wind kit, Arabic/English copy, RTL, large text, reduced motion and keyboard
  rules.
- Acceptance: Every inventory item has a destination, required facts remain
  visible, and no local kit duplicate is introduced.
- Verify: `node scripts/design-check.mjs`, token/theme/RTL tests, `npm run screens`
  in Docker and physical TalkBack check.
- Dependencies: Q04, Q05, Q08, Q10.
- Files likely touched: affected `src/app/` screen, `src/wind-kit.tsx`,
  `src/copy.ts`, `tests/design-rtl-motion.test.mjs`.
- Estimated scope: Medium per screen, one screen per slice.

### Q13: Establish performance budgets and instrumentation

- [ ] Description: Measure cold start, booking p95, map readiness, query time,
  tracking freshness and battery impact using representative fixtures.
- Acceptance: Budgets are versioned, observable and fail the gate when exceeded.
  Provisional targets are four seconds cold start, three seconds first usable
  map state and 300 ms local booking p95. Measure tracking freshness and
  battery use through Checkpoint C before setting numeric performance budgets.
  Enforce the Q10 safety thresholds throughout.
- Verify: `npm run test:load`, scenario timing, physical OPPO CPH2127 timings.
- Dependencies: Q06, Q07, Q08, Q10, Q11.
- Files likely touched: `scripts/check-load.mjs`, `scripts/check-scenarios.mjs`,
  `server/`, new `docs/quality/performance.md`.
- Estimated scope: Medium.

### Q14: Exercise degraded-network and recovery budgets

- [ ] Description: Test bounded timeouts, finite retries, offline transitions,
  provider failure, reconnect and app relaunch against disposable fixtures.
- Acceptance: No fake success, duplicate effect or unbounded loop occurs under
  degraded conditions.
- Verify: `npm run test:scenarios`, focused recovery tests and load fixtures.
- Dependencies: Q05, Q09, Q11, Q13.
- Files likely touched: `src/offline-recovery.ts`, `src/map-failures.ts`,
  `server/`, `tests/` focused failure suites.
- Estimated scope: Medium.

### Checkpoint C

- [ ] Q08–Q14 maps, tracking, design, performance and recovery evidence is recorded.

## Phase 4 — persistence, operations and release

### Q15: Prove schema parity and restore

- [ ] Description: Run fresh, upgrade, restart, SQLite, PostgreSQL 18 and
  PostgreSQL 16 checks for enabled lifecycle, money, auth and GPS paths, then
  execute a backup restore into a scratch target.
- Acceptance: No enabled behavior diverges, migrations are repeatable and the
  restore drill succeeds with evidence.
- Verify: `npm run test:persistence`, `npm run test:contracts`, restore runbook.
- Dependencies: Q07, Q11, Q14.
- Files likely touched: `server/db/`, `scripts/check-persistence.mjs`,
  `tests/pg-contracts.mjs`, `docs/operations/restore.md`.
- [ ] Q15a Prove SQLite migration, restart and unsupported operations.
- [ ] Q15b Run PG18 persistence then PG16 parity in isolated databases.
- [ ] Q15c Restore into scratch storage and verify integrity and recovery time.

### Q16: Complete diagnostics and readiness gates

- [ ] Description: Ensure health checks, alert delivery, provider status,
  configuration checks and retired-host refusal reflect the exact candidate.
- Acceptance: Readiness fails closed with actionable evidence and an alert path
  is proven for the configured target.
- Verify: `npm run test:scenarios` then `WIND_READINESS_SERVICES=parcel npm run test:readiness`, `npm run check:deployment -- --origin https://20.217.202.98.sslip.io`, audit tests.
- Dependencies: Q06, Q13, Q15.
- Files likely touched: `server/domain/runtime-readiness.ts`,
  `scripts/check-readiness.mjs`, `scripts/check-deployment.mjs`,
  `docs/operations/deploy.md`.
- Estimated scope: Medium.

### Q17: Execute the physical Android acceptance matrix

- [ ] Description: Validate the exact candidate on OPPO CPH2127 for install/update,
  roles, Arabic/English, maps, tracking, permissions, notifications, cash,
  offline recovery and terminal shutdown.
- Acceptance: Every required Android case has artifact identity, result,
  limitation and evidence. No emulator is used.
- Verify: project phone scripts with the connected device and `npm run phone:check`.
- Dependencies: Q09, Q11, Q12, Q16.
- Files likely touched: [device and geometry matrix](systematic-quality-audit.md),
  `scripts/phone-test-server.mjs`, focused test evidence.
- Estimated scope: Medium.

### Q18: Package the exact artifact and rollback path

- [ ] Description: Record revision, configuration, artifact hash, smoke checks,
  monitoring, backup checkpoint and rollback procedure for the candidate.
- Acceptance: A staged rollout can be stopped and rolled back using the recorded
  steps without data-loss ambiguity.
- Verify: deployment dry run and runbook checklist.
- Dependencies: Q15, Q16, Q17.
- Files likely touched: `docs/operations/deploy.md`, new `docs/quality/release.md`,
  `eas.json`, release evidence.
- Estimated scope: Medium.

### Q19: Run final gates, review and delivery

- [ ] Description: Review the exact diff, run all required Docker gates, obtain
  independent approvals, resolve findings and record delivery status.
- Acceptance: All required checks pass, reviewers return `APPROVED` or `LGTM`,
  and the release record names the actual revision or blocker.
- Verify: typecheck, lint, full tests, contracts, persistence, design,
  dependency-security, readiness, device evidence and independent reviews.
- Dependencies: Q01–Q18.
- Files likely touched: task evidence and final release records.
- [ ] Q19a Check staged paths, pointers, `git diff --cached --check` and secrets.
- [ ] Q19b Run the serialized Docker gate including web export and record results.
- [ ] Q19c Attach physical evidence and obtain independent approvals on the exact diff.
- [ ] Q19d Record commit, PR, green checks and integrated revision.
- [ ] Q19e Recheck the target and backup. Record rollout, live smoke results
  and rollback readiness, or the exact release blocker.

### Checkpoint D

- [ ] Q15–Q19 complete for the exact candidate revision.
