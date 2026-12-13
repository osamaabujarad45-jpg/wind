# Completion evidence register

## Planning baseline — 29 October 2026

- Baseline revision: `85b5a3a`; initial `git status --short` clean.
- Scope: read-only app/source audit and documentation changes. No application implementation.
- Remote attempt: `ssh -o BatchMode=yes -o ConnectTimeout=8 k5 exit` refused with `Permission denied (publickey,password,keyboard-interactive)`. No remote execution claimed.
- Local fallback: `npm run lint` passed; `npm run typecheck` passed (app and server).
- Device inventory: SDK adb executable lists `R5CTB0FJP9Z device`, model `SM_A5360`. No UI/acceptance test performed.
- Checked official SDK 57 map docs and Google Routes/Places policies; references in plan.md.
- The first oversized shell documentation-generation request was rejected by Windows command-length limits before execution. Documentation was then written with apply_patch; no application files were changed.
- Historical full-suite, cloud and native-device results belong to their recorded revisions, not this planning turn.
- Plan validation passed: 55 unique tasks, all dependency IDs exist and precede their dependents, required task fields present, 18 intermediate checkpoints, final checkpoint, and original plan/checklist text preserved against git HEAD.
- `git diff --check` passed after documentation generation. Final changes are limited to tasks/plan.md, tasks/todo.md, tasks/HANDOFF.md and tasks/evidence.md.
- Plan review status: prepared for owner review; application implementation has not started.

## Per-task evidence template

## Implementation continuation — T03/T04

- See [map contract](maps-contract.md) and [map implementation evidence](maps-implementation-evidence.md) for the prepared synthetic corpus and pickup cache implementation/checks. T04 native acceptance remains open; no parent completion is claimed.
- Requested DeepSeek V4.1 Flash 1017 was discovered and launched through T3 (`opencode_fireworks`, dedicated Fireworks model). Its T01/T02 delegate failed before work with `getaddrinfo ENOTFOUND api.fireworks.ai`. No delegate result or remote evidence is claimed and no provider substitution was made.

## T02 — characterization checkpoint, 29 October 2026

- Detailed actual-versus-required outcomes and every remaining status rule: [T02-completion.md](../reports/verify-2026-10-29/T02-completion.md). Fresh isolated PostgreSQL probe reproduces T27 scope privacy, T28 unknown refund/cap release, T29/T30 missing lifecycle journals, T31 card/cash double collection and T32 partial COD remittance. T17 malformed hash reproduced before its fix and passed after it. Remaining source-only claims retain unverified behavioral status and owner mappings from T01; no device, ingress, live provider or field claim was promoted.
- Commands, explicitly local fallback: local-postgres start 0; first persistence run 1 (T05 endpoint inventory mistake); corrected pg-contracts 0; full persistence rerun 0 (51 listed suites plus legacy parity); final extended t02-pg-reproduce 0; npm test 0 (85 suites). Lint 0. Earlier T04/T05/T17 app/server typechecks were 0; a later typecheck during the active T18 delegate exited 1 because its async conversion was not finished. T18 owns that temporary failure, and final common gates must be rerun after it finishes.
- Identity: baseline 85b5a3a plus uncommitted T04/T05/T17 changes, then the independently active T18 changes. Full-suite passes above are the pre-T18 checkpoint, not final T18 candidate acceptance. Parent T02 stays open until the common gates are re-established after active editing.
- DeepSeek delegation: T01 retry completed successfully. Subsequent Fireworks T02 run failed on suspended account. User approved another configured provider; Cloudflare rejected 1017 on Free plan. Modal 1017 T18 delegate is active. No provider payment, upgrade, commit, push, deployment or live message occurred.
- T03 specification/corpus complete; T04 implementation awaits native acceptance; T05 observation endpoint is implemented with additive inventory and passing fixture/PG boundary checks, but staging DNS/graph/version acceptance remains open. T06–T16 depend on unfinished map/provider acceptance; independent T17 server-format fix is complete.

## T01 — baseline reconciliation, 29 October 2026 — COMPLETE

### Identity, host and commands

- Revision: `85b5a3a4f3c6fc3044dc2aaaa5f95db1782f873d` (`docs(handoff): point at the current HEAD`). Node v24.12.0, npm 11.11.0.
- Dirty files at this turn (all preserved, none reset or overwritten):

  | File | Owner | State |
  |---|---|---|
  | `src/app/book.tsx` | parent, T04 | modified (+15/−4): `cachedPickup` pin hint, `gpsAt`, `pinRequest` abort, landmark no longer wiped on GPS city change |
  | `src/customer-location.ts` | parent, T04 | modified (+19): `cachedPickup` |
  | `tests/customer-location.test.mjs` | parent, T04 | modified (+13/−1): cache age/accuracy/timeout/abort cases |
  | `tasks/plan.md` | planning turn | modified (+251) |
  | `tasks/todo.md` | planning turn | modified (+1650) |
  | `tasks/HANDOFF.md`, `tasks/evidence.md`, `tasks/maps-contract.md`, `tasks/maps-implementation-evidence.md` | planning/parent | untracked |

- Remote attempt (once): `ssh -o BatchMode=yes -o ConnectTimeout=8 k5 exit` → `ssh: Could not resolve hostname desktop-s2jkmk5.local: No such host is known.`, exit **255**. This turn's failure is host/DNS resolution, not the recorded `Permission denied (publickey)`; both block remote work. **No remote evidence is claimed.**
- Local fallback, explicitly labelled, run sequentially:
  - `npm run lint` → exit **0**
  - `npm run typecheck` (`tsc --noEmit && tsc --noEmit -p tsconfig.server.json`) → exit **0**; covers app and server
  - `git diff --check` → exit **0** (one pre-existing `LF will be replaced by CRLF` warning on the parent's `src/app/book.tsx`; no whitespace error)
  - `npm test` (`node scripts/run-tests.mjs`) → exit **0**, `Integration gate: 85 suites passed`
- Device inventory only: `adb devices -l` lists `R5CTB0FJP9Z device product:a53xzh model:SM_A5360`. No device acceptance, no emulator, no UI interaction was performed.
- Tier of everything below: **source review plus deterministic local fixture suites**. No isolated-integration, physical-browser, native-binary, real-provider or field evidence is produced by T01.

### Re-derived baseline counts (measured this turn, not copied)

| Quantity | Measurement | Historical claim | Note |
|---|---|---|---|
| Route declarations | 163 (90 `server/main.ts` + 73 `server/domain/*.ts`) | 163 | agrees |
| Unique route paths | 149 | n/a | 14 duplicate method-less paths (e.g. `/api/admin/eligibility` GET+POST) |
| Additive endpoints in contract | 73 | n/a | `docs/implementation/contracts/additive-endpoints.json` |
| `tests/*.test.mjs` on disk | 78 | 130 test files | 130 counts all `tests/*.mjs` (137 now incl. helpers) |
| Suites selected by `npm test` | 76 + 2 PostgreSQL-exempt = 78 | 78 listed / 69 `*.test.mjs` | guard now fails on any unselected, unexempted file (`scripts/run-tests.mjs:101-105`) |
| Persistence suites | 51 listed, all present on disk | 50 | drift is additive, no missing file |
| `src/copy.ts` keys | 893 per locale, **0** asymmetric | 886 | count differs by extraction method; drift claim holds |
| PostgreSQL indexes | 13 in `postgres-schema.sql`, `sessions` has **none** on `user_id` | same | `postgres-presence.sql:2` adds `(token_hash,user_id)`, which is not a `user_id` lookup index |
| `SPEC-*.md` files | 161 | 33 | 161 includes `research_notes/` copies; 33 in repo root/docs |

### Deployment claim split (current vs historical)

- **Current, verified as configuration only:** `infra/main.bicep` defaults `enableWorkloads` to `false` (`:11`), compiles and lints in the suite, and gates the API/worker/OSRM modules. The gated module now binds `SUPPORT_CONTACT` (`:353`), `WIND_IDENTITY_MODE` (`:354`), `OSRM_URL` (`:356`), `DB_PATH=/data/wind.db` (`:357`) on a `wind-data` Azure Files mount (`:368-369`) and the `database-url` Key Vault secret as `WIND_DATABASE_URL` (`:366`). That is a template, not a deployment: no what-if, no apply, no running revision, no populated OSRM graph was checked here.
- **Current, verified as source:** `server/db/runtime.ts` has three gates — SQLite fallback, a restricted `WIND_POSTGRES_STAGING=1` non-loopback `sslmode=verify-full` branch (`:11-19`), and the test-only loopback branch (`:20-26`). The old review's "production runtime categorically refuses PostgreSQL" is therefore **stale**; the accurate statement is that no unrestricted production branch exists.
- **Historical, not reproducible in this clone:** the Railway deploy claims, including `loop 19 ship (deploy eb841dcb)` in the preserved checklist. `git cat-file -t eb841dcb` → `fatal: Not a valid object name`. Railway, Cloudflare and the older native artifact claims stay historical.
- **Historical commits still in history:** `2e19745`, `484e0ce`, `c2184eb`, `3590b7e`, `c0a5c37`, `0302c2d`, `2b61fc4`, `ed301b7`, `39d6794`, `0344d98`, `d99ed22`, `378e37c`, `5f941fd`, `b7d3c97`, `308eadf` all exist and are ancestors of HEAD (`git merge-base --is-ancestor` → 0 each). Their *landing* is verified; their test outcomes are not re-run selectively here.

### Status decision

T01 acceptance criteria are met: every P1/P2/P3 assertion, every prose assertion in the corrections/killed/downgraded/executed sections, and every old-unchecked checklist item is mapped below with a current source symbol, a status, an owner task and a reason. No existing edit or unchecked item was removed. Statuses are deliberately conservative — `source confirmed` means the code still shows the defect, not that a test passed; `unverified` and `historical` rows stay open with an owner.

### T01 working register — historical review P1

Reviewed at `b7d3c97`; dispositions are source inspection at `85b5a3a`, not fresh behavioural verification. Line numbers were re-read, never trusted from the report.

| # | Historical assertion | Current source symbol | Status at `85b5a3a` | Task | Evidence / reason |
|---|---|---|---|---|---|
| P1.1a | IaC gate omits `SUPPORT_CONTACT` | `infra/main.bicep:353`, `:56` | **fixed** | T47 | bound as `checkedSupportContact`; compile fails when blank under `enableWorkloads` |
| P1.1b | IaC gate omits `WIND_IDENTITY_MODE` | `infra/main.bicep:354` | **fixed** | T47 | `identityMode` parameter, asserted by `tests/azure-infra.test.mjs:89` |
| P1.1c | Worker module gets no `WIND_DATABASE_URL` | `infra/main.bicep:397`, `server/worker.ts` | **fixed** | T47 | worker Key Vault secret binding present |
| P1.1d | `OSRM_URL` in no IaC file | `infra/main.bicep:356` | **fixed** | T05/T47 | internal ingress FQDN; resolves to a real OSRM app only after deployment |
| P1.1e | No volume mount, `/data` dies with revision | `infra/main.bicep:233-241`, `:368-369` | **fixed in template** | T46/T50 | `wind-data` share mounted at `/data`; durability unproven until a staged revision survives restart |
| P1.1f | Owner-gate comment names two gaps, not five | `infra/main.bicep:333-334` | **reworded, not enumerated** | T47/T48 | comment now names cutover/migration/identity gates, drops the "two missing" framing but still lists no gap count; not a regression, no false instruction |
| P1.2a | Blank admin field saves `0` | `src/model.ts:104-109`, `src/app/admin/settings.tsx`, `server/main.ts:2757-2758` | **fixed** | T02 re-check | one shared `settingCeilings`/`invalidSetting`; `<= 0` rejected on both sides |
| P1.2b | No upper bound on settings | `src/model.ts:94-99` | **fixed** | T02 re-check | per-key ceiling, `commission ≤ 0.5`, `plusPrice ≤ 1000` |
| P1.2c | `commission: 0` → 500 at `minorUnits` (latent) | `server/main.ts:1069`, `server/domain/quotes.ts:minorUnits` | **source unchanged, now unreachable** | T05/T34 | `invalidSetting` refuses `0` at the write boundary, so the latent 500 needs a hand-edited DB, not a form |
| P1.3a | Per-address limits key on attacker-chosen headers | `server/domain/client-address.ts:12-21` | **fixed** | T47 | rightmost `X-Forwarded-For` hop, `X-Real-IP` ignored; used at `main.ts:1570`, `:2846`, `phone-identity.ts:49` |
| P1.3b | Whether the ingress rewrites the hop is unknown | `infra/main.bicep:363` sets `WIND_TRUST_PROXY=1` | **unverified** | T47 | needs one request against a deployed host; no deployment this turn |
| P1.3c | `README` advises trusting `X-Real-IP` | `README.md:139` | **stale doc** | T48 | still says "private proxy that overwrites `X-Real-IP`"; the code ignores that header |
| P1.4a | `npm test` runs a hand-maintained list | `scripts/run-tests.mjs:6-92` | **partly fixed** | T44 | list retained, but `:101-105` fails the gate on any unselected, unexempted `*.test.mjs`; 78/78 accounted for |
| P1.4b | Three suites ran in neither gate | `scripts/check-persistence.mjs:5-14`, `.github/workflows/ci.yml:81-82` | **fixed** | T44 | `database-logging`, `db-*` selected; persistence job runs in CI |
| P1.4c | `azure-infra.test.mjs` ran nowhere | `scripts/run-tests.mjs:90` | **fixed** | T44 | selected in the main gate; passed this turn |
| P1.4d | Docker guard cannot see nested `server/domain/*.ts` imports | `tests/deployment.test.mjs:43-52` | **source confirmed** | T44 | queue starts from `server/*.ts` only, follows only `src/`-prefixed targets, regex matches single quotes only |
| P1.4e | Five `server/domain` modules import `src/model.ts` | `server/domain/*.ts` | **real, currently passing** | T44 | `Dockerfile` copies `src/model.ts` and `src/map-math.ts` explicitly; guard is luck-adjacent, as the review said |
| P1.5a | `OSRM_URL` in no deploy doc | `docs/operations/deploy.md:39,43` | **fixed** | T05/T48 | documented, including the staging FQDN confirmation requirement |
| P1.5b | Documented deploy path cannot enable routing | `server/main.ts:474`, `:2318` | **template fixed, runtime unproven** | T05 | `roadRoute` fails `503 route_unavailable` when unset; graph population and internal DNS are staging checks |
| P1.5c | Silent straight-line × 1.3 fallback on the quote path | `server/main.ts:1050`, `:1062` `estimated: !trip` | **by design, still present** | T05/T13 | labelled estimate with `estimated` flag; no invented road line. Not a defect unless the flag is dropped |
| P1.6a | Five findings latent behind a gate production refuses | `server/db/runtime.ts:20-21` | **restated** | T27-T32 | test-only branch unchanged; the new `WIND_POSTGRES_STAGING` branch (`:11-19`) does not open the API to unrestricted PG |
| P1.6b | Twelve P2s live on SQLite | P2 rows below | **still accurate** | T17-T25 | #6-#14 are ungated `main.ts` routes; re-confirmed per row |
| P1.6c | Report's own first-pass "whole P2 block latent" | — | **historical error, corrected** | — | retained as history; do not reopen |

### T01 working register — historical review P2

| # | Historical assertion | Current source symbol | Status at `85b5a3a` | Task | Evidence / reason |
|---|---|---|---|---|---|
| P2.1 (PG) | `pending`/`timeout` refund stored terminal `rejected`, cap released | `server/domain/payments.ts:104` | **source confirmed** | T28 | `if (captured) … else UPDATE refunds SET status='rejected'`; no `timeout`/`pending` branch; cap counts `requested/approved/completed` (`:92`), so a rejected row frees it |
| P2.2 (PG) | Ledger is an import-time snapshot; `postJournal` has one caller | `server/domain/ledger.ts:40`, `:73` | **source confirmed** | T29/T30 | `postJournal` referenced only at `:40` (definition) and `:73` (inside `importLegacy`); `cashCapActivated: false` at `:13` |
| P2.3 (PG) | Partial COD can never be remitted | `server/domain/payments.ts:116-117` | **source confirmed** | T32 | `collectCod` writes `'partial'`; `remitCod` fails `409 cod_unavailable` unless `row.status === 'collected'`; nothing transitions `partial` |
| P2.4 (PG) | Card capture and cash settlement unlinked | `server/domain/ledger.ts:125-166`, `payments.ts:50-66` | **unverified** | T31 | no cross-read found between `cash_receipts`/`collect` and `payment_intents`; absence of a join is not a proven double-settle, so T02 must reproduce |
| P2.5 (PG) | Any driver reads a searching order's `declaredValueMinor`/`sourceRef` | `server/domain/resource-scope.ts:250-257` | **source confirmed** | T27 | `searchingDriver` short-circuits `participant()`; no `servesFor`, `enabledServices`, `order_releases` or `viewer.status` filter |
| P2.6a | Support reset returns a plaintext password | `server/main.ts:2698`, `:2708` | **source confirmed, by design** | T35/T36 | generated password returned in the body; comment `:2693` states support reads it aloud until SMS exists |
| P2.6b | Support reset writes no audit row | `server/main.ts:2704` | **fixed** | T48 | `SUPPORT_PASSWORD_RESET` with `order_id NULL`, inside the same transaction as the hash write and session delete |
| P2.7a | `editUser` writes no `security_events` row | `server/main.ts:2635-2645` | **fixed** | T48 | `USER_UPDATED` with changed-field list, inside `BEGIN IMMEDIATE`…`COMMIT` |
| P2.7b | `editUser` lets an admin rewrite identity unguarded | `server/main.ts:2626-2633` | **guarded, audited** | T41/T48 | re-checks stranded orders in-transaction; clears verification; kills sessions; now audited. Behaviour acceptance stays T41 |
| P2.8 | `approve` skips the `carrying_parcels` guard | `server/main.ts:2678-2681` | **fixed** | T02 re-check | guard present for `driver` + `blocked`; `tests/unblock-custody.test.mjs` covers it |
| P2.9 | `scryptSync` on the single event loop | `server/main.ts:182`, `:187` | **source confirmed** | T17/T18 | reachable from login `:567`, register `:547`, reset `:737`, support reset `:2699`; 26 ms/hash was the review's measurement, not re-measured here |
| P2.10 | `checkPassword` throws on a hash without `salt:hash` | `server/main.ts:185-187` | **source confirmed** | T17 | `stored.split(':')` yields `undefined`; `Buffer.from(undefined,'hex')` throws `TypeError` → 500 |
| P2.11 | Pending remittance decidable only by the driver | `server/main.ts:2473-2481`, `:2488-2518` | **source confirmed** | T25 | decision route requires `driver`; admin routes only record remittance/adjustment; no admin decision or expiry path exists |
| P2.12 | `subscriptions` has no unique index; double tap could double-charge | `server/db/sqlite-schema.ts:31-34`, `server/db/postgres-schema.sql:246` | **constraint absent; race not reproduced** | T22 | no unique index in either schema; the review's 760-attempt probe found 0 duplicates under one process. Missing constraint is the defect |
| P2.13a | One customer can bury the job board | `server/main.ts:1794-1821` | **pagination present, abuse limit absent** | T21 | `page=1` → 20, legacy 50, cursor returned; no per-customer active-search quota on `/api/orders` create |
| P2.13b | Searching orders never swept | `server/main.ts:998-999` | **source confirmed** | T21 | only scheduled orders are released; no stale-search expiry |
| P2.14a | One admin forgives debt with no second approver | `server/main.ts:2488-2516` | **source confirmed** | T23/T24 | `recordCash` never consults `financial_approvals`; `Math.abs(amount) > 1_000_000` cents and the no-negative guard are the only limits |
| P2.14b | `decideApproval` already blocks self-approval | `server/domain/ops.ts:81` | **present, gated** | T24 | `409 second_approver_required`; unreachable on SQLite (`opsAvailable`) |
| P2.14c | `financial_approvals` does not exist on SQLite | `server/db/sqlite-schema.ts` table list; `server/db/postgres-ops.sql:5` | **accurate** | T24 | zero occurrences in the SQLite schema and one `CREATE TABLE` in `postgres-ops.sql`; it is listed in `NON_LEGACY_TABLES` (`server/migrate.ts:16`), i.e. a PostgreSQL-only table never imported from SQLite |
| P2.15 | Destination change is SQLite-only | `server/domain/destination-change.ts:63`, `server/migrate.ts:19` | **source confirmed** | T33 | `sqliteOnly()` on all four routes; `commission_rate` in `SQLITE_ONLY_COLUMNS` |
| P2.16 | No CI job builds the deployed image | `.github/workflows/ci.yml:89-90` | **fixed** | T02 re-check | local smoke build, never pushed; a build job existing is not proof it passes on this revision |
| P2.17a | Booking idempotent only if the client volunteers `requestId` | `server/main.ts:1357-1362` | **source confirmed** | T20 | `requestId == null` branch creates with no command row |
| P2.17b | Partner path never sends a `requestId` | `server/main.ts:1421-1439` (`/api/partner/orders`) | **review framing incomplete** | T20 | partners do not use `requestId`; they dedupe on `externalRef` in `partner_orders` (`:1426-1432`), so the omission is by design. Residual risk for T20: `SELECT`-then-`createOrder`-then-`INSERT` runs under `BEGIN` and relies on the `external_ref` primary key to reject a concurrent duplicate, which would surface as a raw constraint error rather than `409`. Not reproduced |

### T01 working register — historical review P3 and prose

| Assertion | Current source symbol | Status | Task | Evidence / reason |
|---|---|---|---|---|
| Proof-lock `reattempt` leaves the five failures | `server/main.ts:2042` vs `:2046` | **source confirmed** | T26 | `reattempt` sets `in_transit` and does not clear `proof_attempts`; only the `return` branch deletes them. A reattempt at ≥5 stays locked |
| Rating check-then-write, no `WHERE rating IS NULL` | `server/main.ts:1537-1539`, `:1543` | **source confirmed** | T26 | predicate in JS only; concurrent requests can both pass |
| Reschedule `searching` re-check absent | `server/main.ts:1524` | **refuted, do not reopen** | — | status is re-checked; 40 races produced no double-success. Residual TOCTOU: read `:1520` outside the write `:1527`, no status predicate on `UPDATE` |
| Reschedule ownership guard unasserted | `tests/schedule.test.mjs:82-87` | **fixed** | — | admin token + slot beyond `RELEASE_BEFORE` isolates `:1522`; asserts `409 cannot_reschedule` and an unchanged row |
| First-order promo race | `server/main.ts:822-839` | **unverified** | T26 | `promoFor` reads inside the create transaction, but uniqueness rests on `promo_redemptions`; concurrency untested here |
| `sessions` has no `user_id` index (PostgreSQL) | `server/db/postgres-schema.sql:237-240`, `postgres-sessions.sql:1` | **source confirmed** | T43 | only `last_seen_at` added; `postgres-presence.sql:2` indexes `(token_hash,user_id)` |
| `GET /api/orders` is 4–6 queries per row | `server/main.ts:1467-1483` → `toOrder:248-300` | **source confirmed** | T43 | `toOrder` awaits `dispatch.summary`, `rideLifecycle.summary`, `resourceScope.summary`, optional `pendingDestination`, plus joins; count unmeasured |
| Pending booking is a one-way door | `src/app/book.tsx:70`, `:126-131`, `:246-258` | **source confirmed** | T19 | `locked` while `pending`; discard only on a non-5xx/non-401/408/429 server refusal (`:255`); survives sign-out because the key is `booking.<userId>` |
| Admin cash/dispute/block commit on one tap | `src/app/admin/cash.tsx`, `orders.tsx:95-100` | **source confirmed** | T41 | no `confirm` import in either file; users.tsx already confirms block/approve/reset/delete (`:34`, `:108`, `:126`, `:129`) |
| Activate/Reject can both be in flight | `src/app/admin/subscriptions.tsx:14-26` | **source confirmed** | T41 | `busy` is keyed `${id}${action}`, so each button keeps its own spinner and neither is disabled |
| Fixed `lineHeight`, no `maxFontSizeMultiplier` | `src/ui.tsx:167-173` | **source confirmed** | T42 | six fixed line heights; zero `maxFontSizeMultiplier` in `src/` |
| Push tapped at cold start drops its link | `src/native-push.ts:14` | **source confirmed** | T37 | listener only; no `getLastNotificationResponse()` |
| Driver provider polls 3 s and re-reads SecureStore | `src/driver-work.tsx:321`, `:314-316`; `src/background-location.ts:108-114` | **source confirmed** | T39 | `setInterval(status, 3_000)` → `backgroundLocationState` → `read()` ×2 + `SecureStore.getItemAsync('token')` |
| `scheduleSlots()` runs per render | `src/app/book.tsx:63`, `src/booking.ts:scheduleSlots` | **source confirmed** | T40 | called in the render body; no memo; ~227 `Intl` calls was the review's estimate, not re-measured |
| Arabic literals and "فلسطين" live outside `copy.ts` | `src/ui.tsx` (4 runs), `src/app/order/[id].tsx:32` | **source confirmed** | T42 | inline `'Decrease'/'Increase'` labels and the maps query suffix |
| "Use my location" wipes the typed landmark | `src/app/book.tsx:114` | **fixed in the parent's T04 diff** | T04 | the `setPickupNote('')` line is removed in the working tree; city-picker resets at `:493-494` remain correct behaviour |
| Schedule freshness validated on a different value | `src/app/book.tsx:211` vs `:230` | **not reproduced at source** | T40 | both now read `scheduledFor`; the report's `:208`/`:232` split does not exist. Keep as unverified, do not "fix" a non-defect |
| Five suites wait a fixed 50 ms for push | `tests/push-server.test.mjs:23` | **source confirmed** | T44 | `settle()` = `setTimeout(resolve, 50)`, 35 call sites |
| `presentation.test.mjs` re-imports a registered suite | `tests/presentation.test.mjs:2` | **source confirmed** | T44 | `import './customer-location.test.mjs'` and both names are in `run-tests.mjs` |
| `check-contracts.mjs` duplicates two suites | `scripts/check-contracts.mjs:4` | **source confirmed** | T44 | re-runs `contracts-money`/`contracts`, both also in the main gate |
| URL-decoder DoS gate uses a 3 s wall clock | `tests/url-decoder.test.mjs:15` | **source confirmed** | T44 | `spawnSync(..., { timeout: 3000 })` |
| Persistence runs leave their schema behind | `tests/support/pg-test-server.mjs:18-20` | **source confirmed** | T44 | `wp03_legacy_<uuid>` created and initialised; zero `DROP SCHEMA` in `tests/` |
| Four browser gates share port 4188 and one export dir | `check-scenarios.mjs:15,19`, `check-readiness.mjs:12,16`, `check-customer-location.mjs`, `check-android-browser.mjs:12,15` | **source confirmed** | T44 | all bind `127.0.0.1:4188` on `.expo/location-review-web`; must stay serialized. `check-jobs-pages.mjs` uses 4198 |
| No `versionCode` in the repo | `app.json` (absent), `eas.json:3` `appVersionSource: remote` | **source confirmed** | T49 | remote counter; a locally signed release is rejected by Play |

### T01 working register — historical review "docs" prose

| Assertion | Current source symbol | Status | Task | Evidence / reason |
|---|---|---|---|---|
| "no npm dependencies" is false | `README.md:11`; `server/db/persistence.ts:3` | **doc still false** | T48 | README line intact; `import { Pool } from 'pg'` static |
| Four docs say native push is unimplemented | `docs/SYSTEM.md:143`, `docs/QA-2026-10-21.md:35`, `:269`, `docs/QA-WORKFLOW-2026-10-21.md:176` | **source confirmed** | T37/T48 | `src/native-push.ts` + `server/domain/native-push.ts` exist; delivery still needs EAS/FCM, so "unimplemented" is wrong in kind and right in outcome |
| WP17 lists destination change as OFF | `docs/implementation/WP17.md:9` | **source confirmed** | T48 | the table row also names `ride-lifecycle`/`resource-scope`, not `destination-change.ts`; two inaccuracies |
| VAPID `sub` defaults to the Railway host | `server/worker.ts:203` | **source confirmed** | T37/T48 | `'https://wind-production-72aa.up.railway.app'`; impact on delivery unverified |
| Worker hard-codes `Urgency:'high'` | `server/worker.ts:202`; `server/domain/native-push.ts:17` | **source confirmed** | T37 | `URGENT_KINDS` exists but the web-push sender does not read it |
| Cash formula omits the promo credit | `docs/SPEC-cash-settlement.md:28` vs `server/domain/money.ts:cashOwed` | **source confirmed** | T48 | spec: `commission + adjustments − remitted`; code subtracts `discounts` too, and `main.ts:2451-2452` says why |
| SQLite creates Postgres-only tables no SQLite code reads | `server/db/sqlite-schema.ts:176-192`; `server/domain/quotes.ts:9-14` | **source confirmed** | T48 | `road_restriction_policy`, `road_restrictions`, `quotes` are created on SQLite; `quotesAvailable` returns false before reading them |
| 52 of 163 routes have no client caller | route inventory (163 declarations / 149 paths) | **re-derived, historical number not matched** | T48 | my prefix match yields 93 clientless paths, which over-counts (no call-site parsing). The report's own caveat stands: classify per route, do not treat either number as a finding |
| Two specs cite files that do not exist | `SPEC-android-map.md`, `SPEC-live-map.md`, `SPEC-order-again.md` … | **mostly extension drift** | T48 | e.g. `src/route-map.android.ts` vs the real `.tsx`, `src/app/book.ts` vs `book.tsx`. 55 raw misses across SPEC files; sampled ones are extension-only, so "nonexistent" is overstated |
| Screenshots predate the 29 October UI change | `docs/screens/ar`, `docs/screens/en` | **source confirmed** | T42/T49 | directories dated 2026-10-27, index/manifest 2026-10-28 |

### T01 working register — review "killed / downgraded / corrected" (retained so nothing is silently reopened)

| Item | Current source | Disposition | Task |
|---|---|---|---|
| Road-report authz "deny-list" claim | `src/model.ts:18` `Role = 'customer' \| 'driver' \| 'admin'` | **killed — do not reopen** | — |
| Postgres has no `role` CHECK | `server/db/postgres-schema.sql:261` | **confirmed, no finding** | T43/T48 |
| `/api/ready` takes the SQLite write lock | `server/main.ts:506-521` | **downgraded, unchanged** | T43 |
| Phone-recovery flood | `server/domain/phone-identity.ts:22`, `:117-125` | **downgraded; policy exists** | T21/T35 |
| Entra client-supplied nonce | `server/domain/entra.ts:125` | **downgraded; nonce-bound** | T35 |
| Account-deletion free text | `server/main.ts:750` `deleteAccount` | **downgraded** | T41/T48 |
| COD collection vs payout | `server/domain/payments.ts:117` `payout_ref` free text | **downgraded; `docs/SYSTEM.md:162` is the false sentence** | T32/T48 |
| 52 clientless routes | see docs table | **downgraded** | T48 |
| Corrupt pending booking screen deadlock | `src/api.ts:28` (`null` deletes the key) | **downgraded** | T19 |
| Admin one-tap money caps already exist | `server/main.ts:2496-2508`, `:2477` | **downgraded; missing piece is the dialog** | T41 |
| Font clipping threshold unmeasured | `src/ui.tsx:167-173` | **downgraded; still open** | T42/T49 |
| `WIND_BOP_*` could enable payments | `server/domain/payments.ts:32-33` | **gone** — `paymentsConfig` returns only `testFake` | T31 |
| P1 #2's `minorUnits` 500 fires today | `server/main.ts:1069` | **refuted/latent** | T05/T34 |
| P2 #12 double charge reproduces | `server/db/persistence.ts` mutex | **refuted** | T22 |
| P3 "reschedule never re-checks searching" | `server/main.ts:1524` | **refuted** | — |
| ~26 ms per hash, not ~50 ms | `server/main.ts:182` | **measurement correction; not re-measured** | T18 |

### T01 working register — old unchecked checklist and handoff items

| Historical item | Current status | Task | Reason |
|---|---|---|---|
| `todo.md` Preserved checklist `[ ]` A53 physical matrix D01–D15 and rebuilt APK run | **open** | T49 | device attached (`R5CTB0FJP9Z`) but no acceptance run this turn |
| `[ ]` "API not deployed (Railway build pause, fresh backup, Cloudflare domain)" | **superseded, not satisfied** | T47/T50 | active origin story is Azure (readiness report); Railway commands in old runbooks are stale, and no deployment exists |
| `[ ]` "Fresh verified backup once SSH connectivity returns" | **open** | T46 | SSH unreachable this turn (DNS), and backup restore was never rehearsed |
| `[ ]` "Owner: deploy the API to Railway" | **superseded** | T50 | Azure IaC is the current path; keep as history |
| `[ ]` "Owner: Cloudflare DNS + Email Sending, `WIND_EMAIL_FROM`, `CLOUDFLARE_*`" | **open** | T36 | `emailReady` still gates; no sending domain evidence |
| `[ ]` "Complete rebuilt native APK/iOS checks and provider integrations" | **open** | T49/T37/T35 | provider delivery and iOS remain separate physical/provider gates |
| `loop 19 ship (deploy eb841dcb)` | **unverifiable in this clone** | — | commit absent from object database; historical only |
| HANDOFF "Landed — do not redo" commits `2e19745`…`2b61fc4` | **landed, ancestors of HEAD** | — | no reimplementation needed; regression tests kept |
| HANDOFF "Left for Terra" #1 dual-control forgiveness | **open, decision pending** | T23/T24 | cap remains the only live control; owner must choose (a) or (b) |
| HANDOFF #2 no HTTP test for `/api/admin/approvals` | **open** | T24 | no end-to-end test found |
| HANDOFF #3 the (PG) five, "do not start" | **superseded by plan** | T27-T32 | this plan schedules them before cutover with gates closed |
| HANDOFF #4 stale docs (`SYSTEM.md:162`, native push) | **open** | T48 | confirmed above |
| HANDOFF #5 re-run `test:scenarios` uncontended | **open** | T44/T50 | browser gates share 4188; not run this turn |
| HANDOFF traps: orphan guard, ESM tests, PowerShell quoting, mutation tests, ~58 s suite, concurrent commits, probe quirks | **still true** | all | observed this turn: ESM + orphan guard confirmed, `npm test` ran ~58 s in one pass |
| HANDOFF "open at deployment level: is `X-Forwarded-For` set at all?" | **open** | T47 | `clientAddress` falls back to the socket address, which shares one bucket behind a hop |

### Remaining gaps recorded by T01 (not acceptance failures, owner tasks)

1. No isolated PostgreSQL run (`npm run test:persistence`), no `test:contracts`, no browser/scenario, no load, no device acceptance this turn. T02/T34/T44/T49 own those.
2. P2 #4 (card vs cash), the first-order promo race and the schedule-freshness claim are **unverified**, not fixed and not refuted. T02 must reproduce or dismiss each. P2 #17b is resolved in kind (partner `externalRef` dedupe), with a remaining concurrent-duplicate error-mapping question for T20.
3. `README.md:139` still instructs trusting `X-Real-IP`, which the code now ignores. Doc fix belongs to T48, not to this task.
4. SSH remains unavailable: host resolution failed this turn. Remote-only work stays blocked until the owner supplies an authorized account/key.

### Txx — title

- Status: pending / in progress / blocked / complete.
- Revision and changed-file identity:
- Source finding and reproduction:
- Issue → change → verification:
- Commands and exit codes:
- Host: k5 / explicitly labelled local fallback.
- Tier: source / fixture / isolated integration / physical Chrome / native / provider / field.
- Artifact paths (redacted):
- Unmet criteria / required access:
- Next exact step:

## Historical finding register template (T01 expands every assertion)

| Finding | Current source symbol | Disposition | Task | Evidence / reason |
|---|---|---|---|---|
| Last-known pickup GPS has no freshness bound | src/app/book.tsx openPin | Source confirmed; behavior test pending | T04 | Read during planning |
| Malformed hash can reach timingSafeEqual with invalid bytes | server/main.ts checkPassword | Source confirmed; behavior test pending | T17 | Read during planning |
| Synchronous scrypt blocks HTTP event loop | server/main.ts hashPassword/checkPassword | Source confirmed; load measurement pending | T18 | Read during planning |
| Searching-driver scope shortcut skips eligibility | server/domain/resource-scope.ts getScope | Source confirmed; isolated PG reproduction pending | T27 | Read during planning |
| Pending/timeout refund stored rejected | server/domain/payments.ts refund | Source confirmed; isolated PG reproduction pending | T28 | Read during planning |
| Ledger has import-only journal posting | server/domain/ledger.ts importLegacy | Source confirmed; lifecycle integration pending | T29/T30 | Read during planning |
| Partial COD lacks remittance path | server/domain/payments.ts remitCod | Source confirmed; lifecycle integration pending | T32 | Read during planning |

Do not use this initial sample as the completed all-findings register. T01 must include every grouped/prose item from the prior review and all unresolved historical checklist entries.

> **Superseded 29 Oct 2026:** T01 is complete. The authoritative register is the expanded set at the top of this file (`## T01 — baseline reconciliation`, sections "historical review P1" through "old unchecked checklist"). The sample and the two partial working registers below are retained as history only. Two rows here are now stale in one respect: last-known pickup GPS is bounded in the parent's uncommitted T04 diff (`src/customer-location.ts` `cachedPickup`, `src/app/book.tsx` `gpsAt`), and `editUser`/support-password audit rows have landed. Neither is device-verified.

### T01 working register — historical review P1/P2

The old review was against `b7d3c97`; dispositions below describe source inspection at `85b5a3a`, not fresh behavioral verification. Open entries require T02 reproduction or the named task's tests. Historical deployments and tests are not current acceptance evidence.

| Finding | Current source | Disposition / next task |
|---|---|---|
| P1.1 Missing workload bindings and durability | `infra/main.bicep` workload modules | Identity, database secret and OSRM bindings now present; runtime/deployment and storage acceptance remain T34/T46/T47/T50. |
| P1.2 Blank/zero/uncapped settings | `src/app/admin/settings.tsx`, `server/main.ts` admin settings | Bounds fix reported in `484e0ce`; recheck focused tests in T02. |
| P1.3 Spoofable proxy address | `server/domain/client-address.ts` | Nearest-hop helper present; actual ingress behavior remains unverified, T47. |
| P1.4 Missing CI persistence, image and selection guard | `.github/workflows/ci.yml`, `scripts/run-tests.mjs`, `tests/deployment.test.mjs` | Persistence/image jobs and orphan guard present; source still shows the Docker guard queues only `src/` targets and matches single-quoted static imports, so nested server imports remain uncovered; T44. |
| P1.5 Routing unavailable on deployed stack | `infra/main.bicep`, `server/main.ts` roadRoute | URL now configured; graph, DNS and operational health remain T05. |
| P1.6 PostgreSQL gate and live-vs-dormant claims | `server/db/runtime.ts` | Restricted staging branch exists; production readiness not established, T34/T50. |
| P2.1 Unknown refund rejected | `server/domain/payments.ts` refund | Source confirmed; isolated reproduction T02, fix T28. |
| P2.2 Live ledger stale | `server/domain/ledger.ts` postJournal/importLegacy | Import call present; verify all writers T02, fixes T29/T30. |
| P2.3 Partial COD cannot remit | `server/domain/payments.ts` remitCod | Source confirmed; T02/T32. |
| P2.4 Card/cash settlement authority | `server/domain/ledger.ts`, `server/domain/payments.ts` | Unverified integration; T02/T31. |
| P2.5 Searching-driver scope privacy | `server/domain/resource-scope.ts` getScope | Source finding carried forward; T02/T27. |
| P2.6 Support password response and audit | `server/main.ts` support password handler | Audit insert present; handler still returns a generated plaintext temporary password for support to read aloud. Existing operator-verified recovery remains until T35/T36 establish a safer verified delivery path; do not claim it is fixed. |
| P2.7 Admin user edit lacks audit | `server/main.ts` editUser | `USER_UPDATED` audit insert present; focused regression T02. |
| P2.8 Approve bypasses custody guard | `server/main.ts` approve handler | `carrying_parcels` guard present; focused regression T02. |
| P2.9 Blocking password hashing | `server/main.ts` hashPassword/checkPassword | `scryptSync` present; T02/T18. |
| P2.10 Corrupt hash throws | `server/main.ts` checkPassword | No format guard visible; T02/T17. |
| P2.11 Lost-driver remittance | `server/main.ts` recordCash and cash decision routes | Unverified current recovery path; T02/T25. |
| P2.12 Concurrent subscriptions | `server/main.ts` subscription routes | Historical single-process race was not reproduced; constraint/parity review T02/T22. |
| P2.13 Job board starvation and abuse | `server/main.ts` jobs and booking | Historical pagination fix does not establish abuse limits; T02/T21. |
| P2.14 Single-admin forgiveness | `server/main.ts` recordCash; `server/domain/ops.ts` | Policy and fail-closed approval work T23/T24; per-call cap is not second approval. |
| P2.15 Destination-change PostgreSQL parity | `server/domain/destination-change.ts` sqliteOnly | SQLite-only guard present; T02/T33. |
| P2.16 No CI image build | `.github/workflows/ci.yml` image job | Build job present; actual job outcome unverified, T02. |
| P2.17 Optional booking idempotency | `server/main.ts` booking handler | Optional requestId branch present; partner contract T20. |

### T01 working register — historical review P3

| Finding | Source / current disposition | Task |
|---|---|---|
| Proof-lock reattempt | `server/main.ts` reattempt changes status; failure-counter behavior needs reproduction | T02/T26 |
| Rating check/write race | `server/main.ts` rating updates lack a rating predicate; concurrency unverified | T02/T26 |
| Reschedule race | `server/main.ts` reschedule; historical 40-race probe did not reproduce | T02/T26 |
| First-order promo race | `server/main.ts` promoFor checks order existence; transaction boundary unverified | T02/T26 |
| Missing session user index | `server/db/postgres-schema.sql` sessions; inspect migrations too | T43 |
| Per-row order queries | `server/main.ts` order serialization; measure current query count | T43 |
| Pending booking cannot be discarded | `src/app/book.tsx` pending/locked; recovery must preserve idempotency | T19 |
| One-tap sensitive admin actions | `src/app/admin/cash.tsx`, `orders.tsx`, `users.tsx`; device behavior unverified | T41 |
| Opposing subscription actions | `src/app/admin/subscriptions.tsx`; concurrent submissions unverified | T22 |
| Arabic large-text clipping | `src/ui.tsx` fixed line heights; physical threshold unverified | T42 |
| Cold-start push deep link | `src/native-push.ts` response listener; cold-start handling unverified | T37 |
| Driver provider rerenders and repeated secure reads | `src/driver-work.tsx` polling; measure before change | T39 |
| Schedule recalculates per render | `src/app/book.tsx` scheduleSlots call; performance unmeasured | T40 |
| Arabic literals outside copy | `src/ui.tsx`; classify current literals | T42 |
| Location clears typed landmark | `src/app/book.tsx` location flow; reproduce | T04/T40 |
| Schedule freshness checks different value | `src/app/book.tsx` submit; reproduce | T40 |
| Fixed 50 ms push waits | `tests/push-server.test.mjs` settle helper present | T44 |
| Presentation suite re-import | `tests/presentation.test.mjs`; inspect runner selection | T44 |
| Duplicate contract suites | `scripts/check-contracts.mjs`; inspect runner selection | T44 |
| Decoder wall-clock regression | `tests/url-decoder.test.mjs` timeout remains | T44 |
| Persistence schemas left behind | `tests/support/pg-test-server.mjs`; verify lifecycle against isolated DB | T44 |
| Browser suites share port/export directory | test scripts; run sequentially until isolation established | T44 |
| Reschedule ownership assertion | Reported fixed in `2e19745`; verify current test in T02 | T02/T26 |
| Remote EAS version vs local release code | `app.json`, EAS config; exact accepted artifact required | T49 |
| Incorrect no-dependency claim | `server/db/persistence.ts`, docs; reconcile | T48 |
| Native push described as absent | push docs and `src/native-push.ts`; reconcile capability vs configured delivery | T37/T48 |
| Destination change described inconsistently | `server/domain/destination-change.ts`, WP17; distinguish SQLite and PostgreSQL | T33/T48 |
| Old VAPID subject | `server/worker.ts` Railway default remains; actual provider impact unverified | T37/T48 |
| Push urgency ignores shared list | `server/worker.ts` hardcoded high; policy and sender behavior unverified | T37/T48 |
| Cash formula omits promo | `server/main.ts` cashBalances and operations docs; reconcile | T48 |
| SQLite tables unused | SQLite schema and call sites; classify before removal | T48 |
| Clientless routes | Route inventory; classify internal, callback, admin, gated and missing separately | T48 |
| Specs cite nonexistent files | Spec inventory; identify each before correcting | T48 |
| Stale screenshots | Historical visual artifacts; physical acceptance needed | T42/T49 |

Other downgraded assertions: readiness lock and query performance → T43; phone recovery flood → T21/T35; Entra nonce → T35; deletion free text → T41/T48; COD collection versus payout → T32/T48; corrupt pending storage path → T19; role allow-list claim was historically rejected and must not be reopened without a new reproduction. Historical Railway and prior native checks remain historical; current Azure, exact binary and provider status are T47/T49/T50.

## Continuation — leader verification and delegation wave, 29 October 2026

- Identity: baseline `85b5a3a` plus dirty T04/T05/T17/T18-final/T23-doc tree; host: explicit local fallback (k5 still unreachable per T01; no remote claim).
- Commands, run sequentially, each exit 0: `npm run test -- --filter=customer-location` (1 suite), `npm run test -- --filter=route` (2 suites), `npm run lint`, `npm run typecheck` (app + server). This re-establishes common gates on the T18-final tree for the focused suites; the FULL `npm test` / `npm run test:persistence` rerun is deferred to the checkpoint window because five delegate worktrees currently share the machine's fixed test ports and the loopback PostgreSQL (lock protocol issued to every child).
- Checklist updated: T04 split into T04.1 (complete, unit-accepted) and T04.2 (A53 device acceptance, batched D05 pass); T05.1 marked complete (route fixtures here + pg-contracts boundary in the T02 report); T02 characterization confirmed complete, parent closes at the full-gate rerun.
- Delegation (provider: Modal DeepSeek dedicated, model `modal-deepseek/deepseek-ai/DeepSeek-V4.1-Flash-1017`, per owner choice after the Fireworks suspension and Cloudflare Free-plan rejection): wave 1 = T07+T08 Google routing proxy/budgets, T16 local place search, T27 declared-scope authorization, T44 test-harness debt; wave 2 = T28 refund uncertain outcomes. All five run in isolated worktrees, async, full-access runtime; each child carries the PostgreSQL lock protocol, file-scope limits and a commit instruction. No child may touch tasks/*.md, package files, server/main.ts, src/copy.ts or scripts/run-tests.mjs (T44 owns the latter two by exception). Integration, suite registration and merge-conflict resolution remain leader work at each wake.
- No deployment, commit on master, push, provider payment or live message occurred.

## T16 — local place search, 29 October 2026 — COMPLETE (T16.1; T16.2 device pass open)

- Delegate: T16 child on Modal DeepSeek dedicated (DeepSeek-V4.1-Flash-1017), worktree branch t3/9015813b commit `58492d8`; summary claimed all acceptance bullets met with fake-corpus unit tests. Leader review: module logic conformant (reuses servedCity, no new radius, no Places calls); component renamed to place-search-panel.tsx on integration (`.ts` shadows `.tsx`).
- Integration (leader, shared checkout): panel embedded in CityPicker sheet; saved/recent rows and forget preserved; pin-safe keptPin semantics also applied to legacy onPlace taps; six copy keys ar+en; suite registered; runner selection discipline satisfied.
- Commands, local fallback, each exit 0: `npm run test -- --filter=place-search` (1 suite), `--filter=presentation` (1), `--filter=booking-auth` (1), `--filter=customer-location` (1, earlier this turn), `npm run lint`, `npm run typecheck`. First typecheck run exit 1 (module shadowing) — fixed, rerun 0.
- Limitations: offline prop unconnected (no connectivity sensor in repo; unit-covered); device sheet checks (Arabic long labels, keyboard overlap, TalkBack) deferred to T16.2 in the D02 pass; no mutation testing of the new suite.

## Delegation wave 1-2 results and T18 liveness fix, 29 October 2026

- Provider per owner choice: Modal DeepSeek dedicated, model DeepSeek-V4.1-Flash-1017. Six children ran in isolated worktrees (T07+T08, T16, T27, T44, T28, T19); every child labelled its runs 'local worktree fallback'; none touched deployment, keys or live services.
- Landing map (delegate commit -> master integration): T16 `58492d8` -> a0efd0d; T07+T08 `db3e5b4` and T28 `c366293` -> 75d4d15; T27 `e3399ed`, T44 child work, T19 `5b66a48` and the KDF fix -> c07848b/e157554 squashed commit; T18-final leftovers and untracked routing-status -> cdda307. Checklist children record per-task evidence; integration gates re-run by leader on master.
- T44 honesty note: the child's summary cited commit 6b64010 but its worktree had an empty log with uncommitted changes; the leader committed the reviewed diff itself (62d1f5d) and treated the child's claims as unverified until re-run here.
- T18 follow-up defect (found by the leader, root-caused with minimal repros): after the async KDF conversion, CLI commands (enroll/verify-phone/delete-account) and therefore tests/deployment.test.mjs hung post-success — Node 24 on Windows re-refs a worker_threads port once it has carried a message, so spawn-time unref() never frees the loop. Fix in server/domain/passwords.ts: ref the worker only while a job runs, unref again when idle (`shortcut:` comment records the platform-specific assumption). Repro commands before fix exit-hung (60 s kill); after fix the hash/verify one-liner exits immediately and the deployment suite passes (2 suites, exit 0). This also unblocked the full-gate run that had appeared to 'time out' earlier today: the stall was this hang inside the deployment suite, not machine contention.
- Checkpoint gate (full `npm test`, `npm run test:persistence`, `npm run test:contracts`) runs sequentially in background on master after cdda307; results appended to this file when the run reports.

## T02 — close-out and partner-cancel regression fix, 29 October 2026 — COMPLETE

- Revision: `082b05b` (T20 committed) → T06 tree; host: explicitly labelled local fallback (k5 `ssh -o BatchMode=yes -o ConnectTimeout=8 k5 exit` → `Permission denied (publickey,password,keyboard-interactive)`, exit 255; no remote claim).
- Issue → change → verification: the full-gate rerun that closes T02 caught a regression the filtered gates had missed. **Issue:** the T18 KDF carve-out routes every `/api/partner/*` POST outside the HTTP envelope, but only partner *create* was given its own `persistence.atomic`; partner **cancel**'s `queuePush` then ran without a mutation transaction, and on PostgreSQL `enqueuePush` throws `Durable push requires the mutation transaction` → `500 server_error` (`/partner/orders/7/cancel` in the PG legacy-pickup parity suite; SQLite's legacy `defer` adapter hides it, so only PG caught it). **Change:** `server/main.ts` wraps the partner cancel mutation (UPDATE + queuePush + response read) in `persistence.atomic({ purpose: 'partner_api', correlationId })`, the same short boundary as partner create; `shareOrder` needs nothing (single-statement UPDATE, no push). **Verification:** reproduction first — `node scripts/check-postgres-legacy.mjs --filter=pickup` FAIL 500 both before the fix and deterministically; after the fix PG legacy pickup PASS, SQLite `--filter=pickup` PASS, and the full `npm run test:persistence` rerun exit **0** (51 suites + 21 legacy-parity suites).
- Full gates on the integrated tree, sequential, all exit 0: `npm test` (87 suites), `npm run test:persistence`, `npm run test:contracts` (90 installed + 75 additive boundaries, 174 exchanges), `npm run lint`, `npm run typecheck` (app + server).
- Tier: isolated integration (loopback PostgreSQL) + deterministic fixtures. No production data, device, provider or field claim.

## T06 — provider-aware route contract, 29 October 2026 — COMPLETE

- New `src/map-provider.ts`: `MapRenderer`/`RouteProvider` types; `platformRenderers` capability table (what is baked into the binary per `Platform.OS`); `selectRenderer` falls back to the `maplibre` baseline for unknown platforms; `routeProvider` normalizes absent (legacy) → `osrm`, `'google-routes'` string and the T07 proxy metadata object → `google`, unknown values stay unknown; `canShowOnRenderer` allows Google geometry only on a Google renderer and fails closed otherwise; `approachKey` binds kept route/ETA state to order, driver, stop and provider.
- `src/road.tsx` (`useRoad`): resolves the platform renderer once, drops any route/approach whose provenance the renderer may not show (Google content cannot reach MapLibre/Apple overlays; unknown provenance draws nothing), and keys the kept ETA by `approachKey` so a provider change drops cached state like an order/driver/stop change does.
- `server/main.ts`: `RoadRoute` gains additive `provider: 'osrm'` on the success path (old clients ignore the extra field; `tests/route.test.mjs` exact-match fixture updated deliberately). T07's Google proxy already carries provider metadata; `/api/route/google` remains a separate endpoint and none of this touches quote/feasibility/checkpoint policy.
- Tests: `tests/map.test.mjs` gains the renderer-selection matrix (unknown platform → baseline), the showability matrix (Google never on MapLibre/Apple; unknown provider nowhere), provenance normalization (absent/string/metadata/unknown) and kept-key identity assertions, plus source-wiring asserts in the style of the vendoring asserts. `tests/route.test.mjs` response fixture updated for the additive field.
- Commands, sequentially, exit 0 (local fallback): `npm run test -- --filter=map` (1 suite), `npm run test -- --filter=route` (2 suites), `npm run lint`, `npm run typecheck`, full `npm run test:persistence` 0 including PG legacy map/route parity.
- Tier: fixture + isolated integration. Device visual checks ride the D06 physical pass; no provider call was made (`GOOGLE_MAPS_SERVER_KEY` unset everywhere).

## T09 + T10.1 — Google build capability and Android Google renderer, 29 October 2026

- Host: explicitly labelled local fallback (k5 refused, exit 255, checked once this session). Revision: T02/T06 tree (38e5093) plus these changes.
- **T09** (`app.config.js`, `tests/phone-test-build.test.mjs`, `docs/implementation/native-environment.md`): separate restricted platform keys with the legacy single-key secret mapped to Android; `WIND_GOOGLE_MAPS=1` opt-in fails the build early for a missing platform key (`EAS_BUILD_PLATFORM`/`WIND_BUILD_PLATFORM`; unknown platform demands both); phone-test loopback apps cannot opt in; keys reach only the react-native-maps plugin manifest, `extra.googleMaps` bakes `{android, ios}` capability booleans; `GOOGLE_MAPS_SERVER_KEY` stays server-only. Suite cases cover all of the above including the no-key-leak assert on `extra`.
- **T10.1** (`src/google-map.native.tsx` new, `src/route-map.android.tsx`, `src/map-provider.ts`, `src/map-mode.ts` new, `src/route-map.native.tsx`, `tests/map.test.mjs`): native Google renderer with tile-loaded readiness (`onMapLoaded`, `onMapReady` asserted absent), failure unmount clearing overlays, diagram+Retry fallback, recenter/follow camera, provider-agnostic gliding `Car` reused from the Apple renderer; `selectRenderer` extended with baked-capability + preference (Google only when the binary contains it); SecureStore-backed mode defaulting to baseline; Android `RouteMap`/`PinMap` selection wired through the capability gate with the MapLibre WebView page as fallback.
- `react-native-maps` 1.27.2 exports `PROVIDER_GOOGLE` as a plain constant (`src/ProviderConstants.ts`), not `Provider.PROVIDER_GOOGLE`; typecheck caught the stale API from memory before commit.
- Commands, sequential, exit 0: `npm run test -- --filter=phone-test-build` (1 suite), `--filter=map` (1 suite), `npm run lint`, `npm run typecheck` (app + server).
- Tier: fixture/source. Physical Google-tile acceptance requires a rebuilt binary with restricted keys — blocked on Google keys, owned by T10.2/T49 (D06/D01). No emulator used; no provider call made.

## T11.1 + T12.1 — remaining Google renderer wiring and scenario-harness repair, 29 October 2026

- Host: explicitly labelled local fallback (k5 refused). T11.1 (`src/route-map.native.tsx`, `tests/map.test.mjs`): iOS resolves the renderer from the baked capability plus the stored mode; the shared native Google renderer is reused and the Apple baseline stays the default/fallback; source-asserted in the map suite. T11.2 (physical iPhone, signed build) remains blocked on hardware/signing access — never a simulator.
- **Scenario-harness repair (uncontended `npm run test:scenarios` rerun, HANDOFF #5):** two stale assumptions had broken the suite since earlier landings. (1) T19 removed the `confirmBooking` copy keys and made reconciliation automatic, while `check-scenarios.mjs` still clicked a button named `^undefined` — the lost-response branch now reloads and lets the T19 recovery find the committed order on its own (it navigates to `/order/:id`; the scenario also asserts exactly one new order row and an emptied `booking.*` storage key). (2) The driver-acceptance stage asserted the first in-flight `/api/location` upload returns `accepted: false` — reproducibly false-negative on the current tree because the first fix's age relative to the grace window decides acceptance (deterministically unit-covered in the location suites); the browser scenario now pins only its unique guarantee, that a fresh fix delivered mid-flight is uploaded next and never discarded. Full suite: 15/15 groups PASS, exit 0.
- Commands, sequential, exit 0: `npm run test -- --filter=map` (1 suite), `--filter=phone-test-build` (1 suite), `npm run test:scenarios` (15 groups), `npm run lint`, `npm run typecheck`.
- Tier: fixture + browser automation. Physical renderer acceptance (Google-keyed Android rebuild, A53 Chrome Arabic labels, iPhone) remains with T10.2/T12.2/T11.2 and the D-passes.

## T08.2 + T13 + T14 + T15 — paid-call client policy and renderer integration, 29 October 2026

- Host: explicitly labelled local fallback (k5 refused). Revision: c2e65bc plus these changes.
- **T08.2** (`src/api.ts`, `src/road.tsx`, `src/app/book.tsx`): `useApi` gains `refetchOnFocus:false` (default true keeps every free endpoint unchanged); `useRoad` builds a Google approach URL from the last billed fix — preview once per stop, then `movement&foreground=1&metres=N` at the server's 250 m `SIGNIFICANT_MOVEMENT_METRES` (mirrored client-side, equality asserted by a source read in both directions), no URL at all while backgrounded; the booking screen bills a first shown preview or a changed pin pair.
- **T13** (`src/app/book.tsx`, `src/map-provider.ts`): renderer-selected booking preview with typed-Google-failure fallback to the free OSRM line; `googlePreviewPath` URL encoding pinned by tests; money paths untouched (booking-auth 0).
- **T14** (`src/road.tsx`): provider-selected approach with the billing state machine; stale-GPS freshness, shared-run suppression, stop identity and revoked-access clearing are the existing tested behaviors (presentation 0); kept state stays bound to order/driver/stop/provider.
- **T15** (`src/route-preview.tsx`, all three renderer entries, `src/app/track/[token].tsx`): `forceBaseline` honored everywhere; the anonymous track page makes zero Google calls even in a Google-keyed build; the server ETA stays OSRM-only (share 0, route 0).
- During this wave the background checkpoint run caught a transient self-inflicted test bug (a reintroduced `notEqual` in the map suite) between edits; it was fixed and the full persistence gate rerun clean: `npm run test:persistence` exit **0** (51 suites + 21 legacy-parity suites), `npm run test:contracts` exit **0**.
- Commands, sequential, exit 0 on the wave tree: `--filter=map`, `--filter=presentation`, `--filter=booking-auth`, `--filter=share`, `npm run typecheck`, `npm run lint` (0 errors). Full `npm test` + `test:scenarios` run at the C05 window.
- Tier: fixture + browser automation. Physical Google-enabled booking/tracking acceptance needs a Google-keyed rebuild (T10.2) and rides D06/D07/D10/D12.

## T21 — marketplace abuse limits, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 762e659 plus these changes.
- Issue → change → verification: **Issue** (T01 P2.13a/b, source-confirmed): no per-customer active-search quota on booking, and searching orders were never swept — one account could bury the job board indefinitely. **Change:** `WIND_SEARCHING_LIMIT` (default 5) enforced inside the booking write transaction (SQLite `BEGIN IMMEDIATE` serialization; PostgreSQL `pg_advisory_xact_lock` per customer against READ COMMITTED races), counting only unscheduled searching orders so future scheduled work is preserved; `expireStaleDemand` (every minute, at most 50 per run, own `stale_demand_expiry` transaction, CAS predicate) system-cancels unclaimed unscheduled demand past `WIND_SEARCH_EXPIRY_MS` (default 24 h, floor 1 h) with the existing `cancelled` push to the sender. **Verification:** SQLite suite covers cap refusal (409 `too_many_searching` + copy keys ar+en), cancel-frees-a-slot, scheduled exclusion, and expiry CAS (assigned and scheduled orders untouched); `pg-jobs-pagination.mjs` proves concurrency on PostgreSQL with 9 simultaneous creates → exactly 5 succeed; schedule suite 0; pagination behavior unchanged.
- Commands, sequential, exit 0: `npm run test -- --filter=jobs-pagination`, `--filter=schedule`, `npm run test:persistence -- --filter=pg-jobs-pagination`, `npm run typecheck`, `npm run lint` (0 errors).
- Tier: deterministic fixtures + isolated PostgreSQL integration. No device, provider or field claim.

## T22 — subscription concurrency, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 0e3b6e0 plus these changes.
- Issue → change → verification: **Issue** (T01 P2.12, source-confirmed): no unique constraint on pending subscriptions, and the admin decision was a plain read-then-write — a double tap could create two pending records and a concurrent activate/reject could both apply. **Change:** unique partial index `(user_id, plan) WHERE status='pending'` on both backends (SQLite additive idempotent block collapsing legacy duplicate pendings to the newest with paid history intact; PostgreSQL versioned migration 22 with the same statements); customer create maps the PG unique violation to `409 already_subscribed`; admin decision wrapped in `persistence.atomic` with a `status='pending'` CAS predicate and a new `subscription_decided` refusal (copy ar+en); the admin UI disables both controls while a decision is in flight. **Verification:** api.test 4-way concurrent burst → one pending; concurrent activate/reject → exactly one outcome (order-aware: loser `subscription_decided` or `not_found` once committed); new `tests/subscription-migration.test.mjs` (registered in the runner) opens a regressed legacy SQLite database in two real child processes proving the collapse preserves the newest pending and the paid active row and rebuilds the index, and proves the PG schema refuses a duplicate pending insert; pg-dialect 0; lint 0; typecheck 0.
- Commands, sequential, exit 0: `npm run test -- --filter=api.test`, `--filter=subscription-migration`, `npm run test:persistence -- --filter=pg-dialect`, `npm run typecheck`, `npm run lint` (0 errors).
- Tier: deterministic fixtures + isolated PostgreSQL. Migration rehearsal against a real staging snapshot belongs to T34.

## T24 + T25 — approval consumption and cash resolution, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: f322ac2 plus these changes.
- **T24** (`server/db/postgres-ops.sql`, `postgres-ops-repairs.sql` new migration 23, `server/main.ts`): `financial_approvals.consumed_at`; `recordCash` spends an approved decision exactly once inside the cash-entry transaction (`approval_used` on reuse, copy ar+en); amount/subject binding re-checks before consumption; self-approval barred at decision and consumption; two-approver race proven single-outcome in ops.mjs. SQLite keeps the deliberate fail-closed `approval_unsupported` (no approval protocol there; production gates closed).
- **T25** (`server/domain/cash-ops.ts` new additive module with 2 contract-registered boundaries, `server/db/sqlite-schema.ts`, `src/app/admin/cash.tsx`): admin resolution of pending handovers (confirm/dispute + reason + evidence, `resolved_by`/`resolution_note` additive columns), CAS shared with the driver path, deliberate confirm()-guarded dialog UI, blocked-driver journey HTTP-tested end to end (block revokes sessions → admin resolves → row records actor/reason/evidence → repeat refuses).
- Fixture review note: `docs/implementation/contracts/schema.json` was re-recorded deliberately with `--record` and the diff reviewed — exactly the subscriptions_pending index and the two cash_entries columns; fixtures.json unchanged (174 exchanges stable).
- Commands, sequential, exit 0: `npm run test -- --filter=cash`, `--filter=presentation`, `npm run test:persistence -- --filter=ops`, `--filter=pg-cash`, `--filter=pg-contracts`, `npm run test:contracts`, `npm run typecheck`, `npm run lint` (0 errors).
- Tier: deterministic fixtures + isolated PostgreSQL. Physical admin cash flow rides D14 (synthetic funds only).

## T26 — order transition race review, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: cffd103 plus these changes.
- **Rating race (reproduced by inspection, fixed):** both `/rate` branches snapshot-then-wrote unconditionally. Fix: conditional claims (`customer_rating IS NULL OR customer_rating = ?`; per-field for rating/price_rating) with replay handling — raced different value → `409 cannot_rate`; same-value replay (lost response), alone or beside a new field, succeeds. Race proven with a synchronized Promise.all in customer-rating.test.mjs.
- **Promo race (fixed without a constraint — design note):** a unique `(promo_id, customer_id)` index was implemented first and then correctly REJECTED: `promoUses` deliberately ignores redemptions of cancelled orders so a customer may re-use a code after a cancellation; the storage constraint would wrongly block that. Removed before commit (schema.json re-recorded back to baseline). The count-then-insert race is closed by a per-promo-and-customer `pg_advisory_xact_lock` inside the booking transaction (T21's pattern); SQLite serializes via `BEGIN IMMEDIATE`. The promo suite (including the cancelled-then-reuse flow) passes.
- **Proof-lock disposition:** the historical P3 claim is by-design and now executable: five wrong handover codes lock completion (`proof_locked` even with the correct code), the lock survives an admin reattempt, and only the return leg starts its own five attempts — pickup.test.mjs walks the whole journey. A support proof-reset remains the deliberate unlock (existing audited route).
- **Schedule race:** refuted in T01; the reschedule ownership assertion stays green.
- Commands, sequential, exit 0: `npm run test -- --filter=customer-rating`, `--filter=pickup`, `--filter=promo`, `--filter=schedule`, `npm run test:contracts`, `npm run test:persistence -- --filter=pg-contracts` (readiness migration expectation updated 21 → 23 with the T22/T24 migrations recorded), `npm run typecheck`, `npm run lint` (0 errors).
- Tier: deterministic fixtures + frozen corpus. No device, provider or field claim.

## T29 + T30 — live ledger posting, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 70b21f2 plus these changes.
- **T29** (`server/main.ts`): `postOrderJournals` posts commission-accrual and discount-funding journals inside the advance transaction on completion/return, reusing importLegacy's exact business references and accounts; the PostgreSQL capability gate (`ledgerAvailable`, migration 16) skips posting on SQLite where the legacy cash flow remains the sole authority. **T30:** the driver confirm, the T25 admin resolution (cash-ops `postCashJournal` hook), and recorded adjustments post `cash-entry:{id}` journals in their settling transactions; pending/disputed handovers stay unsettled; `postJournal`'s business_ref conflict keeps retries idempotent and import non-double-counting.
- Verification (ledger suite, real HTTP flows on isolated PostgreSQL): completion posts the journals; a subsequent `/admin/ledger/import` adds none for the same order; a pending remittance posts nothing until confirmed; confirmation lowers the receivable; a positive adjustment raises it as recorded. ledger 0, pg-cash 0, typecheck 0, lint 0 errors.
- Tier: isolated PostgreSQL integration. Production posting requires the PostgreSQL gate (T34/T50); dispute/reversal visual reconciliation rides D14.

## T31 + T32 — settlement authority and partial COD, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 1a33604 plus these changes.
- **T31** (`server/domain/payments.ts`, `server/domain/ledger.ts`, copy): per-order settlement authority — card capture (all three capture paths) and cash collection mutually exclude while the card money stands, full refund releases the order back to cash, and both sides share one per-order advisory lock so a race picks one winner; `409 settlement_conflict` copy added (ar+en).
- **T32** (`server/db/postgres-payments.sql`, `postgres-payments-repairs.sql` migration 25, `server/domain/payments.ts`, additive contract): partial COD remittance with `remitted_minor` tracking and an explicit outstanding; stable command identities on collect/remit events (append-only `request_id` replays return once); new finance `cod/resolve` authority closing disputed/unremittable COD as `returned` with a reason; goods proceeds remain structurally separate from delivery money.
- During test authoring two defects were caught and fixed before commit: a placeholder-count mismatch in the `resolveCod` event INSERT (SQL error, caught immediately by the suite) and a wrong test assumption that a unique-style replay used a fresh id (the replay must reuse the command id; the implementation was correct).
- Commands, sequential, exit 0: `npm run test:persistence -- --filter=payments`, `--filter=ledger`, `npm run test:contracts` (78 additive boundaries), `npm run typecheck`, `npm run lint` (0 errors).
- Tier: isolated PostgreSQL integration. Live provider capture/remittance and the visual cash-screen reconciliation remain operator gates (T50/T54, D14).

## T33 — PostgreSQL destination-change parity, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 86381e7 plus these changes.
- **Storage:** migration 26 (`postgres-destinations.sql`): `destination_changes` in PostgreSQL types + `orders.commission_rate`; `SQLITE_ONLY_COLUMNS` emptied so the import populates the snapshot. **Module:** `sqliteOnly` → `destinationAvailable` (either backend hosting the tables); the legacy transaction blocks became an `inTx` helper joining the HTTP envelope's PostgreSQL transaction (a naive first port that issued its own BEGIN/COMMIT silently lost the propose UPDATE at the envelope boundary — the new PG vector caught it before commit, and the probe sequence is documented here as the record of that diagnosis); `ORDER BY rowid` → `created_at`. **Writers:** the three `commission_rate` assignment writers and the account-deletion proposal scrub now run on both backends; `toOrder`'s pending-card gate follows `destinationAvailable`.
- **Tests:** the SQLite suite passes unchanged; `change-destination` joined `check-postgres-legacy.mjs` as the 22nd legacy-parity suite with a durable-outbox drain adaptation. During integration the full persistence gate caught two knock-ons, both fixed: the pg-contracts readiness migration expectation (now 26) and the WP05 fixtures tripping the T21 searching cap (the eligibility fixture raises `WIND_SEARCHING_LIMIT` explicitly — product default stays 5).
- Commands, sequential, exit 0: `npm run test -- --filter=change-destination`, full `npm run test:persistence` (51 suites + 22/22 legacy-parity), `npm test` (88 suites), `npm run test:contracts`, `npm run typecheck`, `npm run lint` (0 errors).
- Tier: isolated PostgreSQL integration with real HTTP vectors on both backends. Cutover itself stays gated (T34/T50).

## T34 — import and cutover rehearsal, 29 October 2026 — COMPLETE (repository-side)

- Host: explicitly labelled local fallback (k5 refused). Revision: 3e78c05 plus documentation.
- The rehearsal runs continuously in the gate: `tests/pg-import.mjs` (consistent snapshot → isolated PostgreSQL import → exact reconciliation of counts/money/custody/rounding → pg_dump+pg_restore restore → HTTP parity) and `tests/pg-migration-lock.mjs` (advisory-lock wait, retry-safe CLI). Both exit 0 in every full persistence run this session, including the T33 tree with the widened import (commission_rate now imported, SQLITE_ONLY_COLUMNS emptied).
- `docs/operations/restore.md` gains the import-rehearsal section: the **pre-T28 `rejected` refund rows must be reconciled against provider statements before the payments capability enables on imported data**, and once the API writes to PostgreSQL, recovery owns PostgreSQL backups — the SQLite snapshot is never re-promoted (no production fallback branch exists).
- Tier: isolated PostgreSQL integration. The real authorized snapshot rehearsal with the operator record (source backup window, restore point, RPO/RTO) is T50's staging gate — this task closes the repository-side duty only.

## T35 + T36 — identity and recovery readiness disposition, 29 October 2026 — COMPLETE

- Host: explicitly labelled local fallback (k5 refused). Revision: 99755d2 plus documentation.
- The adapters are implemented and continuously tested (WP06 identity/limits/recovery/authority/crash suites on both backends; email suite on SQLite/PG). This task's duty was the honest capability disposition and the activation runbook, now recorded in `docs/operations/provider-failures.md` (T35/T36 section): Entra behind tenant configuration; verified phone behind an approved SMS provider (flags follow actual proof, never configuration); email recovery behind a verified Cloudflare sending domain + `WIND_EMAIL_FROM` + one approved test-mailbox delivery, with the Railway-era instructions explicitly superseded; `emailReset` stays false until then; the audited operator-read support recovery is documented as an interim control with its transition path (T01 P2.6 disposition closed honestly).
- Verification: email suite 0 (cooldowns, expiry, one-use reset, provider-failure honesty), full persistence gates green through the session. Real delivery evidence for phone/email remains the operator access-register gates; no delivery claim is made.
- Tier: source review + fixture suites + operations documentation.

## T37.1 — native notification code completion, 29 October 2026

- Host: explicitly labelled local fallback (k5 refused). Revision: 27246b3 plus these changes.
- **Cold start** (`src/native-push.ts`): a tap that launched the app is opened via `getLastNotificationResponseAsync` with per-identifier dedupe against the warm listener — the historical P3 "cold-start push drops its link" is fixed in code. **Relaunch reauthorization** (`src/session.tsx`): a relaunch into an existing session re-registers the device destination (idempotent). **VAPID subject** (`server/push.ts` `pushSubject()`): the obsolete `wind-production-72aa.up.railway.app` default is REMOVED — `WIND_PUSH_SUBJECT` is required before web push sends (fail-closed `missing_push_subject`); main.ts and the worker read it at send time; worker suites and the legacy-parity fixture supply synthetic subjects. **Urgency** (`server/worker.ts`): web-push `Urgency` follows the shared `URGENT_KINDS` list instead of a hard-coded high (T01 prose finding closed). Account-switch/revocation and invalid-token/duplicate-retry guarantees remain the existing server-side suites (session binding, 410 deletion, expiry, poison handling).
- During integration the fail-closed subject surfaced every suite that sends real Web Push through a fetch double; each now sets a synthetic operator subject explicitly (parcels, driver-scope/driver-destination/driver-signup-alert/change-destination/push/push-server/events/outbox/native-push/dispatch-races/realtime-auth, plus the legacy fixture default) — the product default stays fail-closed.
- Gates: full `test:persistence` 0 (22/22 legacy), `npm test` 88 suites 0, contracts 0, lint 0 errors, typecheck 0.
- Tier: fixture suites + code. Device tap/cold-start/battery evidence rides D13 with a rebuilt EAS binary (T49 operator gate).

## 30 October 2026 — physical A53 acceptance pass, k5 gates, T21 expiry repair

- Revision `65509bb` plus this session's diff (`server/main.ts`, `tests/jobs-pagination.test.mjs`, `src/ui.tsx`, `src/app/book.tsx`, docs). Detail and owner gates: `docs/HANDOFF-2026-10-30-phone-acceptance.md`.
- **T21 repair (issue → change → verification):** default expiry was `24 * 86_400_000` (24 days) against the recorded 24 h, and missed scheduled slots never expired → 24 h default, age from `COALESCE(scheduled_for, created_at)` in select and CAS → jobs-pagination suite proves 25 h/missed-slot expiry and 23 h/assigned/future retention; the 24-day constant fails it (mutation); `npm test` 88 suites 0; full `test:persistence` 0.
- **Hosts:** k5 over SSH (first remote evidence, final tree): lint 0, typecheck 0, test:contracts 0, npm test 0 (88), test:persistence 0 (22/22 legacy parity). Two k5 environment workarounds (shipped PG data directory because `initdb` crashes there under SSH; vendor packages copied over broken links) and one unexplained k5 `session-idle` one-off are in the handoff. Local: lint 0, typecheck 0, npm test 0 (88), test:persistence 0 (22/22 legacy), test:contracts 0, test:scenarios 0 (26), test:android-browser 0 on the A53's Chrome. Ten "already expired" test fixtures in eight files moved from a 1 ms to a 1 s wall-clock margin after one-off flakes in `eligibility-review` (local) and `phone-identity` (k5); `dispatch-races` keeps 1 ms because of its expiry-after-creation check (mutation checked on eligibility-review).
- **Device tier (SM-A5360 R5CTB0FJP9Z, QA APKs from this tree, sandbox API on adb reverse 4191):** native smoke customer/driver/admin PASS; D08 accept; D09 arrive, pick up, wrong handover code refused, right code completes; D10 background tracking (fixes every 15–20 s for 75 s with the app in background, location-type foreground service) and stop after the final job (service, GPS registration and notification gone); D06 native customer map tiles, marker, road route, ETA; D14 rating stored, receipt correct; D02 English mirroring. Not run: locked screen, large system font, push, Google renderer, iPhone.
- T04.2 on device: denied-permission manual pin and landmark-kept-on-GPS-refresh PASS; stale-cache case still open. Not closed: T16.2, T19.2, T49 EAS candidate (owner gate).

## 1 November 2026 — study implementation, rides and freight within Wind

- Source basis: 83533e39c286d792bd257da70284649599e2d929 plus preserved uncommitted working tree; 26 source SHA-256 hashes in .artifacts/study-implementation-2026-11-01/source-manifest.json. No commit, push, deployment or cloud resource mutation.
- Owner selected expansion into rides and freight within Wind. Existing backend dispatch/lifecycle/scope/quote modules are reused; production activation remains subject to the existing controlled pilot.
- Issue → change → verification: provider policy/projection gaps → explicit renderer resolution and WGS-84 pixel scale on both map paths → map suites and earlier five A53 map checks; ACR authentication binding gap → explicit registry identities and OSRM-only AcrPull identity → compiled Bicep assertions; PIN disclosure → customer-only pre-boarding serialization → PostgreSQL lifecycle/race tests; missing ride controls → leases, expiry/skew, arrival, PIN, retry, matching and operator recovery UI → focused state tests, server tests, final type/lint/export gates; missing freight contract → typed explicit-unit form, frozen retries, summaries, accessible equipment state and capacity revision binding → decimal/Arabic/restart/precedence tests plus PostgreSQL scope/offer/quote tests.
- Host: k5, DESKTOP-NE681OS. Disposable PostgreSQL loopback cluster stayed in each SSH command session and was stopped after the run. npm test / node scripts/run-tests.mjs: exit 0, 94 suites. Focused check-persistence filters dispatch (3), ride-lifecycle (2), resource-scope (1), pg-contracts (1), quotes (2): exit 0, nine suites. Frozen PostgreSQL corpus: 174 exchanges, 21 transitions. Unsupported capability stays absent on SQLite; the optional true PG extension is asserted before normalization for frozen comparison.
- Final client changes after the broad run: server clock correction, operator recovery controls, checkbox state and localized failures. client-final.cmd on k5: presentation tests 0, npm run lint 0, npm run typecheck 0 (both tsconfigs), Expo export --platform all 0 (web/Android/iOS). These are exports, not new native binaries. Exact commands and outputs are archived under .artifacts/study-implementation-2026-11-01/logs/.
- Review mutation: expiresAt <= now changed to < now in the remote helper; regression failed as required, exact original bytes restored, focused suite passed.
- Failures retained: obsolete requests-always-off assertion updated to explicit server eligibility; initial browser tool missing fixed by installing Chromium on k5; initial harness lacked PG before broad tests, corrected; capability response drift fixed/explicitly normalized without rewriting frozen fixtures; duplicate localization key removed and final gates rerun.
- Physical tier: earlier map phase passed five A53 checks with a labeled local SQLite phone-runner fallback and remote-built web bundle. New ride/freight acceptance NOT RUN: direct ADB launch rejected by automatic approval review (blocked by policy); supported device_open command returned DEVICE_IN_USE from another session, including a bounded wait. No other session was reused/closed and no emulator substituted. scripts/check-expanded-services.mjs / npm run test:expanded-phone is prepared and syntax/lint checked; require available task-owned physical A53 before execution. Synthetic approvals/GPS would remain fixture evidence, not field operating evidence.
- Cloud CLI: live ARM PAYG Enabled/spending limit Off; Students Disabled/spending limit On despite cached CLI Enabled; existing Wind Azure resources found. AWS osama STS valid, selected/configured Region eu-north-1; named service inventories empty; plan API Missing data, paid plan unknown. No keys or secret values retrieved. Full report: reports/study-implementation-2026-11-01.md.
- Final whitespace gate: removed only the extra EOF blank line in the existing research reference; git diff --check exit 0. Research content preserved.

## 1 November 2026 — A53 lock released; ride/freight acceptance completed

- The owner closed the prior device session. The task-owned bound device command successfully opened physical A53 Chrome. The k5 project runner then completed four checks with zero unhandled browser errors: leased ride acceptance with nonce/revision and no driver PIN disclosure; arrival/grace/wrong-and-correct PIN/trip completion; quote-bound freight with exact pickup/drop-off pins, units, crew/equipment/window; inspected freight offer and customer acceptance with capacity revision.
- The first runs exposed test startup/locator assumptions, corrected in scripts/check-expanded-services.mjs, and a real measured-freight defect: nonzero crew seats were rejected by the API and SQL assignment guard. Issue → API now accepts inspected freight crew and preserves declared crew against older zero-seat cargo rows; additive migration 28 aligns the SQL guard without editing prior migrations; missing migration fails closed → resource-scope positive/negative/old-record/missing-migration tests, capacity races, eligibility, frozen PG contracts and final physical negotiated acceptance all passed on k5 (exit 0).
- Lint and both typechecks passed after the backend changes. English freight counts now use labels to avoid singular/plural errors; final client checks run after this text-only follow-up. Prior 94 broad suites remain an earlier snapshot, not a claim of a full repeat after migration 28. No live schema deployment, native APK build, commit or push occurred.
- Results and screenshots: .artifacts/study-implementation-2026-11-01/phone-acceptance/. Remote host DESKTOP-NE681OS; phone SM-A5360 R5CTB0FJP9Z; synthetic operating approvals and foreground GPS. PostgreSQL/API ran on k5 through loopback forwarding; disposable PostgreSQL was stopped cleanly. This proves physical browser integration, not genuine GPS/background/native/operating readiness. Earlier DEVICE_IN_USE and direct-launch policy blockage are resolved for this acceptance run.

## Fastship continuation candidate `668262e0`, 12 December 2026

- Candidate source is the application commit `668262e0` on active branch `feat/quality-initiative-20261212`, containing the screen/layout fixes on top of `b8f90000`. The continuation bookkeeping is committed with this candidate; `REA-HANDOFF.md` remains preserved and untracked.
- Independent review: Ember/SubQ approved `30761516..08d719e9`. Kimi/SubQ approved the persistence and ETA changes after verifying the cherry-picked `978b4d36` patch as `08d719e9`. Codex Hub's phone-provenance review approved the recorded versionCode, versionName and APK signer certificate digest. A fresh Codex Hub GPT-6.3 Astra review at xhigh approved the screen harness and narrow ride-layout fix.
- Dedicated Docker Cloud worker `sbx_001m9kqe602dv5zk91t84qqa8hh` ran the serialized browser gates on the candidate workspace. `npm run test:scenarios`, `npm run test:location`, `npm run test:readiness`, `npm run test:jobs-ui` and `npm run test:access` all exited 0. This worker is the separate dedicated worker provisioned for this run, rather than the canonical default sandbox named in `AGENTS.md`. The full integration gate was rerun after the screen/layout fixes and is recorded below.
- Cloud verification reruns exited 0 for `npm run typecheck` (app and server), `npm run lint`, `node scripts/design-check.mjs`, design token/theme/type-face/RTL/motion/map-ground tests and `npm run test:contracts`. Load, audit, PostgreSQL 18 persistence and PostgreSQL 16 parity are explicitly reused from the same candidate because the current screen/layout changes do not touch those paths. The reused load run measured 14,202 requests with zero errors and all p95 budgets passing. The reused audit run passed its configured threshold with 10 moderate findings and zero high or critical findings. The reused PG18/PG16 evidence includes dump/restore reconciliation.
- The dedicated cloud worker first exposed the parcel handover and served-pin locator mismatches. `scripts/screens.mjs` now accepts the localized price-bearing actions and requires exactly one matching control. `src/ride-pricing-views.tsx` also sets `minWidth: 0` on the ride passenger/seats label after the 320px/200% probe found a 2px overflow. `node --check`, scoped ESLint and `git diff --check` pass.
- The final dedicated cloud command `npm run screens` on worker `sbx_001m9kqe602dv5zk91t84qqa8hh` exited 0. Its remote log is `/tmp/fastship-screens-final.log` and `/tmp/fastship-screens-final.exit` contains `0`; it saved 146 screenshots under `docs/screens/ar/*.png` and `docs/screens/en/*.png`. The run includes the 390px and 320px booking matrix, map attribution, reduced motion, spoken-label checks, driver handover flow and the narrow ride layout probe.
- The earlier packaged dry-run evidence came from `bash infra/vm-israel/build-release.sh /home/agent/workspace/wind 08d719e9`, with `ok:true, schema:3`, HTTP 200 and digest `b68fc759c7a9e53781c166218817dda27d4175daa5b0751e3b8b3fa7c967bd27`. Because the current tree changes `src/ui.tsx`, a current-worker rerun used `bash infra/vm-israel/build-release.sh /home/agent/workspace/wind 70560726` as its source label against the synced working tree, exited 0 with `ok:true, schema:3`, HTTP 200 and digest `41da4195b8571cca3103897aa208e778c72cab5e41e7b893cda5288baec4d155` for `wind-70560726.tar.gz`. Both are QA package evidence, not a signed APK or deployment.
- After the screen/layout fixes, the dedicated worker reran the full `npm test` gate from the candidate workspace and exited 0 with `Integration gate: 229 suites passed`. The run also passed app/server typechecks, phone evidence, syntax-sensitive phone harness coverage and all previously requested integration phases. PostgreSQL 18/16 persistence/parity, load and audit evidence are reused for unchanged paths, while packaged and Expo export evidence were rerun on the current working tree. Native handset acceptance remains blocked by the missing authorized build route.
- Release-settings Expo export was rerun on the current worker with `EXPO_PUBLIC_API_URL=https://20.217.202.98.sslip.io`, `WIND_RELEASE=1`, `WIND_LOCAL_TEST=0` and `NODE_ENV=production`. Web, iOS and Android exports exited 0, and `scripts/check-retired-hosts.mjs` passed on each current output. These remain unsigned exports and do not constitute a native install or production release artifact.
- Physical device: the attached Samsung Android handset was discovered and inspected without installation or launch. Existing QA packages are older than the candidate, the production package was preserved, and no exact candidate APK, JDK or authorized Android SDK route is available on the machine. D01–D15 native acceptance, APK provenance, GPS/ETA, reconnect, accessibility, Arabic/English handset checks and screenshots remain blocked. No emulator was used.
- Phone provenance hardening: `scripts/build-phone-tests.ps1` records package, versionCode, versionName, signer SHA-256 certificate digest, candidate revision, role, run ID and APK digest, and requires the independently configured `WIND_EXPECTED_QA_SIGNER_SHA256`. `scripts/check-phone-tests.mjs` pulls the installed base APK and verifies package/version/signer metadata, the trusted signer digest and artifact hash with the pinned Android SDK tools before smoke. `tests/phone-evidence.test.mjs` covers version, signer, trusted-signer and missing-field failures. The physical gate remains blocked because this machine lacks the authorized SDK/build route, trusted signer value and exact candidate APK.
- Release remains held until the reviewed plan/evidence changes are delivered, the exact signed QA artifact is supplied or an already-authorized build route is provisioned, and the protected integration and operational checks in `docs/operations/deploy.md` are completed by the owner.

## P62 — controlled 50-user pilot gap register, 12 December 2026

- Source for the inventory: feature-branch base `70560726`; the final reviewed candidate is commit `a496671`. The inventory itself was planning/evidence-only. A subsequent accessibility repair in the P66.1 scope is recorded below. The untracked `REA-HANDOFF.md` remains preserved.
- The register classifies the current state into implemented with isolated evidence, partially evidenced, operator/external gate, or blocked. It keeps native, provider, legal, deployment, backup and field evidence separate from deterministic tests.
- The physical device metadata check found the attached Samsung SM-A5360 in T3 Code's device panel. No app was launched, installed, replaced, reset or signed out. C60 therefore remains open because the exact signed QA artifact and authorized Android toolchain are not available.
- Dedicated cloud worker `sbx_001m9kqe602dv5zk91t84qqa8hh` ran the serialized repository gate from the synced candidate workspace. The initial P62 run completed with `Integration gate: 229 suites passed` before the new gap register was synced. A final current-working-tree rerun after the signer normalization, Windows PowerShell 5.1 guard and build-side signer regression assertion also completed with `Integration gate: 229 suites passed`, including the route-aware typecheck and native accessibility regression. This is software/integration evidence, not native or field evidence.
- Highest actionable pilot gates recorded for the next wave are driver document enforcement on the selected production path, scheduled ride no-acceptance recovery, offline/reconnect behavior, exact money-unit invariants, merchant settlement, current-target backup/restore, and the controlled 50-user operating rehearsal. Provider, legal, signed-artifact and production-target work remains externally gated.
- The software inventory found an owner scope and feature-authority decision that remains open: SRS decision D-11 describes parcel, ride and shop in Tulkarm, while `.env.example` defaults to parcel and the SQLite runtime keeps ride lifecycle and some shop settlement capabilities behind PostgreSQL checks. The owner must choose a verified PostgreSQL-backed target for all three lines or explicitly revise the pilot scope to parcel-only. No release claim assumes either choice.

## Shared accessibility-state repair, 12 December 2026

- `src/ui.tsx` now forwards `Press` accessibility state to the native `Pressable`, and the bottom tab bar and desktop side rail expose their current selection through native `accessibilityState` as well as web ARIA attributes. This closes the shared-control defect identified in the design/device audit without changing copy, layout or touch-target tokens.
- `tests/booking-controls.test.mjs` asserts the native state forwarding and selected tab/rail state, while `tests/phone-test-build.test.mjs` asserts the trusted signer requirement, canonicalization and Windows PowerShell 5.1 syntax boundary. `node tests/booking-controls.test.mjs`, `node tests/phone-test-build.test.mjs`, `npm run typecheck`, `npm run lint`, `node scripts/design-check.mjs` and `git diff --check` passed locally.
- `scripts/typecheck.mjs` deterministically regenerates Expo SDK 57 route declarations from `src/app`, verifies `/tour` and `/captain-apply` are present, then compiles the normal app and server projects. `npm run typecheck` passed after the stale-declaration route errors were reproduced and corrected.
- Native TalkBack, exact APK provenance and physical handset acceptance remain blocked by the existing C60 artifact/toolchain gate. The fix is source/test evidence only until an exact signed candidate is available.
- The signer check now fails closed when `WIND_EXPECTED_QA_SIGNER_SHA256` is absent or differs from the installed certificate. No signer value is present in this workspace, so no APK was built or installed.

## C60 current-tree handset continuation — 13 December 2026

- The reviewed working tree was committed as `89512893` and built with the provisioned JDK 17 and Android SDK 36 toolchain. The private manifest under `.expo/phone-qa/apks-89512893/artifacts.json` records the candidate revision, isolated customer/driver/admin package IDs, version metadata, trusted QA signer and APK digests. The three APKs were installed through the T3 device bridge. The production `ps.wind.app` package was not replaced.
- Supported physical-device smoke on the exact `89512893` APKs passed cold launch and role identity. Customer account showed the provisioned customer, driver account showed the provisioned driver, and the admin dashboard exposed the admin-only approvals entry. Customer home rendered live map tiles and current orders, the customer live-order screen rendered the route map and delivery code, and the driver screen reported active GPS with the background-lock limitation. Arabic tab selection was announced as selected on customer, driver and admin screens.
- `npm run phone:check` was attempted twice against the installed `89512893` manifest and trusted signer. APK pulls and metadata setup succeeded, then Android 16's device-side `uiautomator dump` exited 137 on every attempt. The diagnostic reported the expected test package in the foreground. This is a runner/tooling blocker, so the phone-check gate is not marked passed. Screenshots captured through the supported T3 device bridge are private evidence under `.expo/phone-qa/c60-89512893/`.
- The full D01–D15 matrix remains open. Earlier booking, custody, background and reconnect captures from revision `607004bf` remain historical evidence and are not promoted to the current candidate. Opus 5.5's run was interrupted by provider quota before the matrix completed. No release or production-deployment claim is made.
- Final cloud verification on the dedicated sandbox `sbx_001m9kqe602dv5zk91t84qqa8hh` synced the committed tree and completed `npm test` with `Integration gate: 229 suites passed`. This is repository/integration evidence and does not close the Android 16 hierarchy or D01–D15 handset gates.

## C60 historical handset matrix — revision `607004bf`, 13 December 2026

- The resumed physical run used the isolated QA packages from `607004bf` and passed `npm run phone:check`, D01 role cold starts, D02 parcel booking, D03 live tracking, D05 permission and location-service recovery, D06 offline tracking and booking retry, and D07 pickup/delivery proof, cash, ratings and receipts. The detailed private record is `.expo/phone-qa/c60-607004bf/matrix-results.md`.
- D08 stopped while the parcel was in transit before the failed-delivery and sender-return sequence. D04 and D09–D15 were not run because the phone session became unavailable to that worker. The results are historical evidence for `607004bf` and are not promoted as acceptance of the current `89512893` APKs.
- The run found and led to the committed fixes for the courier-only shared-run note, neutral pickup/delivery/return code copy, sender-paid cash wording, Android 16 focus diagnostics and role identity checks. Those fixes are covered by the current source tests and the exact `89512893` build record above.

## Quality & REA continuation waves 1–3 — revision `ba4a78c8`, 13 December 2026

- **Branch & range:** `feat/quality-initiative-20261212`, commits `ef713af8..ba4a78c8` (`REA-HANDOFF.md` preserved untracked; no production or VM changes).
- **Wave 1 (`ef713af8..21e6a874`, double-approved & cloud-verified):**
  - `W1-T1` (`5bbdceb9`, `bbadb0e1`): share rotation/revocation wakes both state-aware and legacy held `/live` listeners, per-user share rotation cap (60/10min), pre-lookup IP rate limits on public `/track` (`/live` 3600, `/eta` 1200, `/realtime` 1200), realtime `shareOpen` parity with `trackView`, and stale `unaccepted`/`released` push suppression when order is no longer `searching`. Reviewers: `codex_hub/gpt-6.3-astra` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W1-T2` (`577d98d2`, `7e569c78`): canonical `PARCEL_JOURNEY_TRANSITIONS` and `JOURNEY_COMMAND_CONTRACTS` in `src/journey-contracts.ts`, typed `LngLatTuple` / `toLngLat` / `fromLngLat` map coordinate boundary, LRU failure registry (`src/map-failures.ts`), shared `LIVE_FIX_FRESH_MS` (30s) across client & server presence, and clock-anchored `validPrivateApproach` ETA freshness. Reviewers: `claudeAgent/claude-opus-5-5` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W1-T3` (`bb75566c`, `4e515319`, `bbadb0e1`): versioned `docs/quality/performance.md`, Q13 local booking p95 < 300ms gate in `scripts/check-load.mjs` (mixed 1–30 phases), retired-host refusal with host-boundary bundle matching in `scripts/check-deployment.mjs`, P65.3 restored-copy live-server business journey + explicit cash balance assertions in `tests/telemetry-dr-rehearsal.test.mjs`, and atomic cleanup/retry + exit-137 diagnostics in `scripts/check-phone-tests.mjs`. Reviewers: `codex_hub/gpt-6.3-astra` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W1-T4` (`450d4438`, `21e6a874`): multi-layer 3D building extrusions with Wind 4 Day (`#FFE4BD`) / Night (`#A9C4D8`) / neutral 2D lighting, hidden tilt when no building layers exist, fixed `aria-label` + `aria-pressed`, updated CSP SHA-256 hash (`public/map.html`), Wind 4 kit adoption (`OptionRow` in `src/app/book.tsx`, error `Banner` & background-location `Note` in `src/driver-presence-card.tsx`), and updated `tests/map-host-3d.test.mjs` and design gap inventories. Reviewers: `claudeAgent/claude-opus-5-5` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
- **Wave 2 (`21e6a874..d9428040`, double-approved & cloud-verified):**
  - `W2-T1` (`41f0935b`, `15dbfb77`, `c21b8d1b`): P63.3 enrolled captain document expiry enforcement across `GET /api/jobs`, `GET /api/orders/:id` & `/live`, `openToDriver`/scope, `guard()`, `driverRefusal`, `admin-assign`, `newJobPush`, `profilePushTarget`, `profileNoticeCurrent`, and `DurableWorker.validate`, strict saved-offer durable replay authorization (`404` after lapse) while preserving `409` on fresh offer/accept and uninterrupted custody completion on carried orders; Q16 `schemaMigrations` alignment in `server/domain/runtime-readiness.ts`. Reviewers: `codex_hub/gpt-6.3-astra` (`xhigh`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W2-T2` (`249011f0`, `7a643bad`): REA `02a`/`02b` (TRK-11) lost-item report on finished orders (`completed`/`returned`), customer-only ownership, post-lock tag/message check on PG, `lost_item` staff triage tag, target-order caption in `src/app/support.tsx`, and phone-redacted captain push (reusing `'support'` kind to preserve locked `589/589` push budget). Reviewers: `claudeAgent/claude-opus-5-5` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W2-T3` (`67aa7375`, `0e3d7a59`, `d9428040`): REA `08a`/`08b` (NTF-01) PostgreSQL migration `59` & SQLite additive `native_push_tokens.channel_set`, strict registration/routing restricted to supported `PUSH_CHANNEL_SET = 1` with safe `'default'` fallback for older builds or unknown sets, and exhaustive 38-kind channel map (`src/push-channels.ts`). Reviewers: `codex_hub/gpt-6.3-astra` (`high`/`xhigh`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
- **Wave 3 (`d9428040..ba4a78c8`, double-approved & cloud-verified):**
  - `W3-T1` (`f8650f07`, `8c83aeb9`): REA `09` (ADDR-03) Account → Saved places screen (`src/app/places.tsx`) and owner-only `PATCH /api/me/places/:id` serialized with `POST /api/me/places` under per-user `pg_advisory_xact_lock`, preserving placed order snapshots and Wind 4 kit/RTL tokens. Reviewers: `claudeAgent/claude-opus-5-5` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W3-T2` (`2980c7be`, `b1d2f5f3`, `d86c53bf`, `ba4a78c8`): REA `04a` (SHIP-01 server) PostgreSQL migration `60` (`orders.piece_count INTEGER CHECK 1..9 parcel-only`) + SQLite additive column, `runtime-readiness.ts` schema `60`, idempotency normalization for omitted/`null`/parcel-`1` counts in `server/domain/priority.ts`, strict quote/price/commission/ledger invariance (G-U-55), visibility to sender, admin, assigned captain and open parcel job cards (hidden from strangers/public share links). Reviewers: `codex_hub/gpt-6.3-astra` (`xhigh`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
  - `W3-T3` (`736d7600`, `4a361999`): REA `04b` (SHIP-01 app UI) accessible 48dp parcel-only `Stepper` (1–9, excluded from `/price`), captain job card & order detail display only when `> 1`, concise AR/EN copy without raising `docs/design/text-budget.json`, and updated VM booking test harnesses. Reviewers: `claudeAgent/claude-opus-5-5` (`high`) **APPROVED**, `opencode/muse-ember-1.1:free` (`max`) **APPROVED**.
- **Serialized Docker cloud worker verification (`sbx_001m9kqe602dv5zk91t84qqa8hh` / `t3-worker-b`, `4a361999` + `ba4a78c8`, strict `set -euo pipefail`):**
  - `npm run typecheck` (app + server): PASS
  - `npm run lint`: PASS (0 errors)
  - `node scripts/design-check.mjs`: PASS (`500 explanations, 10659 words, 88 reason lines; catalogue 16868/16868, push 589/589, web worker 427/427`)
  - `node tests/design-tokens.test.mjs`: PASS (`design tokens ok`, `contrast pairs ok`)
  - `npm run test:contracts`: PASS (`91 installed + 175 additive endpoint boundaries, 21 transitions, 176 exchanges; 4 suites passed`)
  - Full `npm test`: **`Integration gate: 236 suites passed`** (on `4a361999`; `ba4a78c8` touches only two PG test SQL fixtures)
  - 21/21 strict PostgreSQL persistence suites PASS: `saved-places-edit.test.mjs`, `parcel-piece-count.test.mjs`, `parcel-priority.mjs`, `pg-contracts.mjs` (schema `60`), `db-api.test.mjs` (`/ready` schema `60`), `eligibility.mjs`, `eligibility-legacy.mjs`, `eligibility-review.mjs`, `pg-support-lost-item.mjs`, `pg-support-inbox.mjs`, `pg-native-push-channel-set.mjs` (migration `59`), `native-push.mjs`, `pg-scheduled-unaccepted.mjs`, `realtime-auth.mjs`, `outbox.mjs`, `commands.mjs`, `resource-scope.mjs`, `dispatch-races.mjs`, `ledger.mjs`, `payments.mjs`, `ops.mjs`
  - `npm run test:load`: PASS (`14,232` requests, `0` errors, `0` timeouts; local booking p95 `15.09 ms` < `300 ms` across `888` idempotent bookings up to 30-way; critical command ACK p95 `13.51 ms` < `1000 ms`)
  - `npm run check:audit`: PASS (`0` critical, `0` high, `10` moderate; `mitigated: []`, `rejected: []`)
- **Explicitly open hardware / operational gates (NOT closed by this run):**
  - Physical Samsung `SM-A5360` (`R5CTB0FJP9Z`) is disconnected on this host: native acceptance matrix `D01–D15` / `Q17`, TalkBack & 320dp physical checks, locked-screen GPS (`Q11b`), and Android/iOS native verification remain open.
  - `npm run screens` capture refresh for new REA `09` (`places.tsx`) and `04b` (`book.tsx` stepper / job card / order detail) screens remains pending for the next visual capture pass.
  - Native `1.1.17` features (REA `07` share pin into Wind, REA `08c` Android native channel creation), `pg-import.mjs` matching PG16 client dump/restore tool alignment on worker, live VM deployment (`docs/operations/deploy.md`), and live SMS/email/payment/FCM credentials remain owner/operator gates.
