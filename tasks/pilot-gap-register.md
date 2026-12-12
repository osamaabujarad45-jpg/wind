# Wind controlled-pilot gap register

Status as of feature branch HEAD `70560726`. This register supports P62. It does not close historical T01–T55 items or convert synthetic evidence into field evidence.

| Area | State | Source/regression pointer | Owner | Exact next verification | Pilot impact |
|---|---|---|---|---|---|
| Registration, sign-in, malformed credentials and password work | Implemented with isolated evidence | `tasks/evidence.md` T17/T18; registration/email/identity suites | Engineering | `npm run test -- --filter=registration` | High. A regression blocks every role |
| Recovery, account switching and uncertain booking | Partially evidenced | T19.1 booking-auth coverage; T19.2 physical recovery open | QA/device owner | `npm run test -- --filter=booking-auth` then authorized D07 | High. Lost responses must not duplicate orders or leak another account |
| Driver approval, block/unblock and role boundaries | Implemented in fixtures, field gate open | `tests/account-profiles.test.mjs`, `tests/admin-assign.test.mjs`, `tests/authz-matrix.test.mjs` | Engineering | `npm run test -- --filter=authz-matrix` | High. An incorrect role boundary exposes custody or support actions |
| Ride, parcel, shop and route flows | Parcel is broadly evidenced. Ride lifecycle and shop settlement authority differs by backend | `server/domain/ride-lifecycle.ts`, `server/domain/shop.ts`, route/screen suites | Pilot owner + engineering | `npm run test:persistence -- --filter=ride-lifecycle` and `npm run test:persistence -- --filter=shop` | Critical. The owner must select a verified PostgreSQL-backed three-line target or explicitly revise the pilot scope to parcel-only before invitations |
| Cash, custody, COD and settlement | Partially implemented, operator-gated | T27–T32 in `tasks/evidence.md`; cash/ledger/payment suites | Finance/support owner | `npm run test:persistence -- --filter=payments` | Critical. Money and custody cannot rely on source review alone |
| Notifications and recovery messaging | Code and fixtures implemented, provider-gated | T37.1 and native-push suites | Provider owner | `npm run test -- --filter=native-push` plus approved provider proof | Medium to high. Missing notifications must degrade truthfully |
| Maps, GPS and ETA freshness | Implemented with cloud/browser evidence, physical gate open | C56–C59 and route/location evidence | QA/device owner | `npm run test -- --filter=route` then authorized D05/D06/D10/D11/D12 | High. Location failures affect safety and ETA trust |
| Design, Arabic/English and accessibility | Static and browser evidence green, native evidence open | C58 design checks and 146 captures | Design/QA owner | `node scripts/design-check.mjs` then authorized D02 | High. Pilot users include Arabic-first and assistive-technology users |
| PostgreSQL parity and import rehearsal | Repository-side evidence, operational cutover open | T33/T34 and PG18/PG16 evidence | Operations owner | `npm run test:persistence` then `node scripts/dr-rehearsal-check.mjs --db <scratch-db>` | Critical. Data divergence or an untested restore blocks pilot |
| Backups, rollback, diagnostics and support ownership | Open operational gate | C61 deployment/backup/rollback items | Operations owner | `npm run check:deployment -- --origin <approved-origin>` | Critical. A 50-user pilot needs a stop and recovery path |
| Exact Android artifact and handset acceptance | Blocked | C60 and phone provenance entries in `tasks/evidence.md` | Release/device owner | `npm run phone:check` after exact signed artifact is supplied | Critical. Browser evidence cannot substitute for native acceptance |
| Live identity, SMS/email, maps provider and payments | Externally gated | T35/T36 and `docs/operations/provider-failures.md` | Owner/provider lead | `npm run test -- --filter=email` plus approved live proofs | Critical. Do not activate with placeholders or real-user data |
| 50-user pilot operations | Not yet rehearsed | P67 in `tasks/plan.md` and `tasks/todo.md` | Pilot owner | `npm run test:load` plus isolated rehearsal report | Critical. Software green alone does not operate a pilot |
| Pilot service scope | Inconsistent in historical docs | D-11, `.env.example`, `docs/CURRENT-WORK.md` | Owner + operations | `npm run test:readiness` against the approved target | Critical. A capability mismatch creates dead tiles or unsafe orders |

## Classification rules

- **Implemented with isolated evidence** means the relevant code path and deterministic tests pass. It does not imply field, provider or native acceptance.
- **Partially evidenced** means at least one required tier remains open. The row stays open until the missing tier is recorded or explicitly blocked.
- **Operator-gated** and **externally gated** rows require an owner, provider or target decision. They remain release blockers when required for the chosen pilot scope.
- **Blocked** rows identify the smallest missing input. Do not work around them by installing an unproven artifact, using real accounts, or weakening a gate.

## Verification record

- Source review: current checkout at `70560726`.
- Working tree: `package.json`, `scripts/typecheck.mjs`, `scripts/build-phone-tests.ps1`, `scripts/check-phone-tests.mjs`, `src/ui.tsx`, `tests/booking-controls.test.mjs`, `tests/phone-evidence.test.mjs`, `tests/phone-test-build.test.mjs`, `tasks/plan.md`, `tasks/todo.md`, `tasks/evidence.md` and this register are changed. `REA-HANDOFF.md` remains untracked and preserved.
- Device metadata: the physical Android `SM-A5360` is attached and visible in T3 Code. No app launch, install, reset or session replacement was performed.
- Cloud verification: the dedicated worker `sbx_001m9kqe602dv5zk91t84qqa8hh` completed the serialized repository gate from synced candidate source with `Integration gate: 229 suites passed`. The initial run preceded this register, and the final current-working-tree rerun includes the signer normalization, Windows PowerShell 5.1 guard, build regression assertion and later typecheck/accessibility changes. P62 remains open until this table is independently reviewed and exact-candidate pointers are reconciled.
