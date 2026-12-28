# Spec: Wind quality initiative from REA patterns

## Objective

Bring Wind/Fastship to a release-quality bar for real parcel customers by
turning the existing Uber, HAAT and Shiply evidence into verified product
contracts and bounded implementation slices. The initiative covers customer,
driver, courier, shop and admin journeys that are enabled for the release. It
improves how the application behaves under real maps, GPS, network, device,
security, persistence and operational conditions.

The initiative uses competitor evidence as a source of patterns. It does not
copy code, artwork, strings, proprietary values or product claims that the
evidence cannot support. The canonical Wind design system and the current SRS
decide presentation and behavior.

## Approved module map

The dependency direction is recorded in
[`CAPABILITY-MAP-QUALITY.md`](CAPABILITY-MAP-QUALITY.md). Module specifications
are the following.

- [`SPEC-quality-baseline.md`](SPEC-quality-baseline.md)
- [`SPEC-rea-synthesis.md`](SPEC-rea-synthesis.md)
- [`SPEC-journey-contracts.md`](SPEC-journey-contracts.md)
- [`SPEC-lifecycle-recovery.md`](SPEC-lifecycle-recovery.md)
- [`SPEC-security-privacy.md`](SPEC-security-privacy.md)
- [`SPEC-money-custody.md`](SPEC-money-custody.md)
- [`SPEC-maps-routing.md`](SPEC-maps-routing.md)
- [`SPEC-tracking-dispatch.md`](SPEC-tracking-dispatch.md)
- [`SPEC-experience-accessibility.md`](SPEC-experience-accessibility.md)
- [`SPEC-performance-resilience.md`](SPEC-performance-resilience.md)
- [`SPEC-persistence-operations.md`](SPEC-persistence-operations.md)
- [`SPEC-test-release-operations.md`](SPEC-test-release-operations.md)

## Assumptions

1. The first public candidate remains an Android parcel-only, cash-only pilot
   using the existing Wind service gate.
2. Rides, freight, shop expansion, digital payments, goods COD, document
   uploads and other provider-gated capabilities remain disabled until their
   own contract and owner decision are approved. Preserve existing service
   flags and check any other active lines for compatibility before rollout.
3. The connected physical OPPO CPH2127 is the Android acceptance device.
   Emulators and simulators are excluded from acceptance.
4. Existing REA summaries and ledgers are the starting evidence. New target
   packages, runtime execution, traffic capture and backend access require a
   separate decision.
5. The existing unfinished `tasks/plan.md` and `tasks/todo.md` remain intact.
   This initiative receives a separate plan that links to their relevant
   tasks.

## Fit with Wind

Keep recovery, ETA and cash in the existing journey. Reuse one flow across service lines where possible and exclude extra screens and modes.

## Tech stack

- Expo `~57.0.31`, React Native `0.86.3`, React `19.2.3`
- Expo Router, TypeScript `~6.0.3`, Node.js 24.12 in the repository runner
- SQLite pilot runtime and PostgreSQL persistence and parity gates
- MapLibre/OpenFreeMap baseline, with provider-aware optional paths kept
  behind explicit configuration and build checks
- Docker cloud sandbox for gates, one job at a time

## Commands

```text
npm run typecheck
npm run lint
npm test
npm run test:contracts
npm run test:persistence
node scripts/design-check.mjs
node tests/design-tokens.test.mjs
npm run test:dependency-security
npm run check:audit
npm run test:scenarios
npm run test:readiness
npm run test:load
npm run phone:check
```

Use the Docker cloud runner for automated gates. Physical acceptance
uses the connected OPPO CPH2127 with the project phone scripts and never an
emulator. REA commands remain under `scripts/rea/` and run only when the
approved evidence scope permits them.

## Project structure

```text
src/app/                 Expo Router screens
src/                     shared UI, state, map and device helpers
server/                   HTTP routes, domain logic and persistence adapters
tests/                    unit, contract, integration and persistence tests
scripts/                  gates, exports, evidence and phone runners
docs/REA/                 competitor evidence and claims ledger
docs/design/              canonical Wind design system
docs/operations/          deployment, recovery and support runbooks
tasks/                    the separate quality plan and task list
```

## Code style

Keep product policy in a small pure function with the units at its boundary.
For example, the existing GPS transport in `src/location-delivery.ts` applies
a minimum send interval in milliseconds even after a failed attempt.

```ts
if (elapsed < Math.max(MIN_GAP, locationCadence(fix.coords.speed, accuracy))) return;
```

Use existing domain seams and typed models. Keep route files in `src/app/`,
shared components outside routes, server authority in `server/`, and tests
next to the concern they verify. Use Wind tokens and kit components for every
screen or map overlay. Arabic copy is composed first and English is checked
afterwards.

## Testing strategy

- Unit tests cover pure state, validation, map math, redaction and summaries.
- Contract tests cover every role, state transition, idempotency key,
  uncertain response, stale value and provider failure.
- Persistence tests run against PostgreSQL 18 and parity checks run against
  PostgreSQL 16 in the Docker sandbox. SQLite behavior remains covered for the
  pilot runtime.
- Design tests cover tokens, contrast, text budget, RTL, reduced motion and
  component usage.
- Load and performance tests use disposable fixtures and a single isolated job.
- Physical-device checks cover the required Android flows, large text,
  TalkBack, map gestures, background tracking, offline recovery and release
  artifact identity.
- Evidence records include revision, dirty state, command, host, artifact,
  limitations and next action.

## Boundaries

- Always validate inputs, roles, state transitions and replay identity on the
  server. Keep public tracking fields explicitly allowlisted. Preserve
  evidence provenance and unknowns. Run focused tests after each slice and the
  complete gates before delivery.
- Ask first before adding a target package, changing provider contracts,
  enabling paid maps or payments, changing database schema policy, changing CI
  or release configuration, using a new production target, or accessing
  credentials and live customer data.
- Never commit APKs, raw evidence bundles, secrets, private keys or customer
  data. Never weaken auth, idempotency, custody, privacy or test gates to make
  a fixture pass. Never claim production readiness from static evidence,
  exports or historical test counts alone.

## Success criteria

1. Every module has an approved spec, an ordered plan task and an evidence
   record for each accepted slice.
2. No open critical or high-severity security, privacy, data-loss or
   money-custody finding remains for the enabled release scope.
3. Every enabled journey specifies and tests success, loading, empty, offline,
   stale, timeout, duplicate, permission-denied, unauthorized and uncertain
   response behavior.
4. App and server typechecks, lint, unit, contract, persistence, parity,
   design, dependency-security and readiness gates pass in the Docker sandbox.
5. A cold-start, map readiness, booking response, tracking freshness and
   battery budget is measured on representative fixtures and the OPPO CPH2127.
   Initial provisional targets are cold start to interactive home within four
   seconds, first usable map state within three seconds after the map view is
   opened, and normal local booking responses within 300 ms at p95. A later
   profile may tighten these values but may not remove measurement.
6. Arabic and English flows pass at 320 dp width and 200 percent text without
   clipping, with RTL, reduced motion, contrast, keyboard and TalkBack
   evidence.
7. The exact candidate artifact has a recorded revision, configuration,
   smoke-check result, monitoring path, backup proof and rollback procedure.

## Decisions and release evidence

Use the [timing and privacy rules](docs/quality/contracts.md) and
[pattern decisions](docs/quality/rea-synthesis.md). Keep geography, service
hours, providers and quotas unchanged. Verify the live settings and support,
alert, signing and messaging paths against the candidate. Shop scheduling,
fee progress and parcel statements have separate specs. The pilot excludes
goods COD and tax invoices.
