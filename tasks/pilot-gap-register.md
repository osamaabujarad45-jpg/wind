# Wind controlled-pilot gap register

Status as of candidate revision `0ec1ee444cd962769b724c53a12038f5777796b2` on 17 December 2026. This register supports P62 and C73. It does not close historical T01–T55 items or convert synthetic evidence into field evidence.

## C73 scope reconciliation

The controlled-pilot service scope for candidate `0ec1ee444cd962769b724c53a12038f5777796b2` is **parcel-only SQLite**, selected by the owner on 17 December 2026. The historical three-line wording in D-11 and `docs/PILOT.md` remains a product intention record. It is not an invitation authorization until the remaining native, provider and operations gates pass.

| Scope candidate | Runtime target and exposure | Capability authority | Current classification | Owner decision and smallest next command |
|---|---|---|---|---|
| Parcel-only pilot | SQLite with `WIND_ENABLED_SERVICES=parcel`; ride and shop are omitted from the session catalogue and booking selector. `WIND_SQLITE_QUOTES` stays off unless separately approved. | Parcel booking, custody and receipts use the existing SQLite pilot path. Legacy server pricing remains available; quote-bound booking is unavailable until the SQLite quote flag and its client gate are approved. | **Selected scope.** Parcel is broadly evidenced, while native, provider and operations gates remain open. | Run `WIND_READINESS_SERVICES=parcel npm run test:readiness` against the approved SQLite target and record the exact artifact, provider and backup gates. |
| Verified multi-line pilot | PostgreSQL-backed target with `WIND_ENABLED_SERVICES=parcel,ride,shop` and `WIND_SHOP_TOWN=tulkarm`. The target would need import, parity and operational evidence. | Ride shared-seat lifecycle, shop settlement, dispatch eligibility, payments and operations require the PostgreSQL capability and migration gates. | **Deferred and excluded from this pilot.** No multi-line invitations or provider activation are authorized by this scope decision. | Reopen only through a new owner decision. Do not run the multi-line cutover checks for C74. |

### Capability reconciliation

| Capability | Parcel-only candidate | Verified multi-line candidate | State for C73 | Owner and next evidence |
|---|---|---|---|---|
| Parcel booking, tracking, custody and receipt | Included | Included | **Implemented with isolated evidence**, field/provider gates open | Engineering and QA/device owner. `npm run test -- --filter=parcel`, then authorized handset acceptance. |
| Ride booking, shared seats, dispatch and trip completion | Excluded from the service catalogue | Deferred outside this pilot | **Excluded** | No C74 verification. Reopen only under a new owner scope decision. |
| Shop catalogue, delivery and settlement | Excluded from the service catalogue | Deferred outside this pilot | **Excluded** | No C74 verification. Reopen only under a new owner scope decision. |
| Cash, custody, COD and settlement authority | Parcel cash path remains in scope | All three lines must share one verified authority | **Blocked/operator-gated** for either scope | Finance/support owner. `npm run test:persistence -- --filter=payments` and the ledger/operations suites with an isolated reconciliation. |
| Notifications and recovery messaging | The app may use the existing open-screen and configured channels | Same, plus approved provider delivery for every enabled line | **Blocked/provider-gated** | Provider owner. Approved live FCM/APNs proof and native channel creation check `08c`. |
| Maps, GPS and ETA freshness | Included for parcel flow | Included for all enabled lines | **Implemented with isolated evidence**, native gate open | QA/device owner. Authorized physical OPPO `CPH2127` D05/D06/D10/D11/D12 and locked-screen Q11b. |
| PostgreSQL parity and import | Deferred as a runtime cutover | Deferred outside this pilot | **Deferred** | Operations owner. Keep the SQLite backup and restore checks in scope. |
| SQLite backups, restore and rollback | Required before invitations | Required before invitations | **Blocked** | Operations owner. `npm run test:readiness` and the live SQLite backup/rollback check from `docs/operations/deploy.md`. |
| Exact Android artifact and physical acceptance | Required before invitations | Required before invitations | **Blocked** | Release/device owner. `npm run phone:check` after the candidate artifact identity is supplied. |
| Pilot cohort, support ownership and stop criteria | Required before invitations | Required before invitations | **Blocked** | Pilot owner. Complete P67 rehearsal and record the stop, rollback and cash-reconciliation checklist. |

### Scope rules carried into execution

- No capability is treated as approved solely because it exists in source or in a historical guide.
- The selected parcel-only runtime must derive the catalogue from `WIND_ENABLED_SERVICES`; ride and shop must remain absent from the home, booking, jobs and profile entry points under `ONE-13`.
- PostgreSQL multi-line work is outside C74 and requires a new owner decision.
- C74 is active for the parcel-only candidate. C75 remains blocked by native, provider, SQLite operations and P67/P68 gates.

| Area | State | Source/regression pointer | Owner | Exact next verification | Pilot impact |
|---|---|---|---|---|---|
| Registration, sign-in, malformed credentials and password work | Implemented with isolated evidence | `tasks/evidence.md` T17/T18; registration/email/identity suites | Engineering | `npm run test -- --filter=registration` | High. A regression blocks every role |
| Recovery, account switching and uncertain booking | Partially evidenced | T19.1 booking-auth coverage; T19.2 physical recovery open | QA/device owner | `npm run test -- --filter=booking-auth` then authorized D07 | High. Lost responses must not duplicate orders or leak another account |
| Driver approval, block/unblock, document expiry and role boundaries | Implemented with SQLite + PG18 evidence, field gate open | `server/domain/eligibility.ts`, `tests/eligibility.mjs` (P63.3), `tests/admin-assign.test.mjs`, `tests/authz-matrix.test.mjs` | Engineering | Physical captain-lapse UX walk once signed APK is available | High. Lapsed enrolled captains now fail closed across board, direct/live reads, scope, offers, accepts, pushes and admin assign while completing carried custody |
| Ride, parcel, shop and route flows | Parcel is broadly evidenced. Ride lifecycle and shop settlement authority differs by backend | `server/domain/ride-lifecycle.ts`, `server/domain/shop.ts`, route/screen suites | Pilot owner + engineering | `npm run test:persistence -- --filter=ride-lifecycle` and `npm run test:persistence -- --filter=shop` | Critical. The owner must select a verified PostgreSQL-backed three-line target or explicitly revise the pilot scope to parcel-only before invitations |
| Cash, custody, COD and settlement | Partially implemented, operator-gated | T27–T32 in `tasks/evidence.md`; cash/ledger/payment suites | Finance/support owner | `npm run test:persistence -- --filter=payments` | Critical. Money and custody cannot rely on source review alone |
| Notifications and recovery messaging | Code and PG18 fixtures implemented (channel set 1 + stale-push suppression), provider-gated | `src/push-channels.ts`, `server/worker.ts`, `tests/native-push.mjs`, `tests/pg-native-push-channel-set.mjs`, `tests/pg-scheduled-unaccepted.mjs` | Provider owner | Approved live FCM/APNs proof + native `1.1.17` channel creation (`08c`) | Medium to high. Missing notifications degrade truthfully; old builds keep `'default'` |
| Maps, GPS and ETA freshness | Implemented with typed coordinate boundary, clock-anchored private ETA and 3D map polish; physical gate open | `src/map-math.ts`, `src/location-state.ts`, `public/map.html`, `tests/map-host-3d.test.mjs`, `tests/map.test.mjs` | QA/device owner | Authorized physical OPPO `CPH2127` D05/D06/D10/D11/D12 + locked-screen Q11b | High. Location failures affect safety and ETA trust |
| Design, Arabic/English and accessibility | Static checks (`16868/16868`, `589/589`) and Wind 4 kit adoptions green; screens refresh & native TalkBack open | `src/app/places.tsx`, `src/app/book.tsx`, `src/driver-presence-card.tsx`, `tests/parcel-piece-count-ui.test.mjs`, `tests/saved-places-edit.test.mjs` | Design/QA owner | Refresh `npm run screens` for REA `09`/`04b`, then authorized D02/TalkBack on physical OPPO `CPH2127` | High. Pilot users include Arabic-first and assistive-technology users |
| PostgreSQL parity and import rehearsal | Repository-side PG18 evidence green through schema `60` (21/21 targeted suites); operational cutover open | `server/db/postgres-schema.ts` (v60), `tests/pg-contracts.mjs`, `tests/db-api.test.mjs`, `tests/parcel-piece-count.test.mjs` | Operations owner | Full `npm run test:persistence` with matching PG client `pg_dump` + authorized staging snapshot rehearsal | Critical. Data divergence or an untested restore blocks pilot |
| Backups, rollback, diagnostics and support ownership | Isolated DR restored-copy journey & retired-host gate green; live target gate open | `tests/telemetry-dr-rehearsal.test.mjs`, `scripts/check-deployment.mjs`, `tests/support-lost-item.test.mjs` (TRK-11), `docs/quality/performance.md` | Operations owner | `npm run check:deployment -- --origin <approved-origin>` + live VM backup/rollback check per `docs/operations/deploy.md` | Critical. A 50-user pilot needs a stop and recovery path |
| Exact Android artifact and handset acceptance | Blocked | C60 and phone provenance entries in `tasks/evidence.md` | Release/device owner | `npm run phone:check` after exact signed artifact is supplied | Critical. Browser evidence cannot substitute for native acceptance |
| Live identity, SMS/email, maps provider and payments | Externally gated | T35/T36 and `docs/operations/provider-failures.md` | Owner/provider lead | `npm run test -- --filter=email` plus approved live proofs | Critical. Do not activate with placeholders or real-user data |
| 50-user pilot operations | Not yet rehearsed | P67 in `tasks/plan.md` and `tasks/todo.md` | Pilot owner | `npm run test:load` plus isolated rehearsal report | Critical. Software green alone does not operate a pilot |
| Pilot service scope | Selected parcel-only SQLite; historical three-line text is deferred | C73 table, D-11, `.env.example`, `docs/CURRENT-WORK.md` | Owner + operations | `WIND_READINESS_SERVICES=parcel npm run test:readiness` | Critical. A capability mismatch creates dead tiles or unsafe orders |

## Classification rules

- **Implemented with isolated evidence** means the relevant code path and deterministic tests pass. It does not imply field, provider or native acceptance.
- **Partially evidenced** means at least one required tier remains open. The row stays open until the missing tier is recorded or explicitly blocked.
- **Operator-gated** and **externally gated** rows require an owner, provider or target decision. They remain release blockers when required for the chosen pilot scope.
- **Blocked** rows identify the smallest missing input. Do not work around them by installing an unproven artifact, using real accounts, or weakening a gate.

## Verification record

- Source review: reconciled to `feat/quality-initiative-20261212` HEAD `ba4a78c8` (all Wave 1–3 code and test slices independently double-approved across `gpt-6.3-astra`, `claude-opus-5-5`, and `muse-ember-1.1:free`). `REA-HANDOFF.md` remains untracked and preserved.
- The physical OPPO `CPH2127` on Android 12 has all three signed QA packages for `0ec1ee44`. Installed hashes matched the build manifest. [C74 evidence](evidence.md#c74-remote-build-and-oppo-acceptance) records the manual D01 and D02 results. The full native gate remains open.
- Cloud verification: dedicated worker `sbx_001m9kqe602dv5zk91t84qqa8hh` (`t3-worker-b`) passed `npm run typecheck`, `npm run lint`, `node scripts/design-check.mjs` (`16868/16868` copy, `589/589` push, `427/427` worker), `node tests/design-tokens.test.mjs`, `npm run test:contracts` (4 suites, 91 installed + 175 additive boundaries), full `npm test` (`Integration gate: 236 suites passed`), 21/21 strict PG18 persistence suites (schema `60`, including `saved-places-edit`, `parcel-piece-count`, `pg-contracts`, `db-api`, `eligibility`, `pg-support-lost-item`, `pg-native-push-channel-set`, `native-push`, `resource-scope`, `dispatch-races`, `ledger`, `payments`, `ops`), `npm run test:load` (`14,232` requests, `0` errors, booking p95 `15.09 ms` < `300 ms`), and `npm run check:audit` (`0` critical/high). Full breakdown in `tasks/evidence.md`.
