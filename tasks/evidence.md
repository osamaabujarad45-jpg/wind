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

## C71 — candidate performance and bundle comparison, 17 December 2026

- Parent revision `a71821eb1fb17f52780a95847a4fbe258d574ed8` and candidate revision `0ec1ee444cd962769b724c53a12038f5777796b2` were measured with the same cloud source fixtures, export flags and two load repetitions per revision. The fallback worker `sbx_001m9kqe602dv5zk91t84qqa8hh` retained the dependency environment used by the earlier candidate export.
- Web export command: `EXPO_PUBLIC_API_URL=http://127.0.0.1:4191 WIND_LOCAL_TEST=1 EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1 EXPO_UNSTABLE_TREE_SHAKING=1 CI=true npx expo export --platform web --clear`.
- Export result: parent `8,890,398` bytes, 66 files, 1,176 Metro modules, 2,777,814 entry-JS bytes and 4,461,940 font bytes. Candidate `5,204,382` bytes, 48 files, 1,122 Metro modules, 2,778,914 entry-JS bytes and 774,824 font bytes. The candidate reduces the export by `3,686,016` bytes (`41.46%`) and fonts by `3,687,116` bytes (`82.63%`). Entry JS grows by `1,100` bytes (`0.04%`). Gzip-9 is `715,760` → `716,016` bytes. Brotli-11 is `553,724` → `553,918` bytes.
- `npm run test:load` passed every gate in both repetitions on both revisions. Parent booking p95 was `5.63` and `8.06` ms. Candidate booking p95 was `12.66` and `4.32` ms. Parent critical-command p95 was `4.44` and `7.02` ms. Candidate critical-command p95 was `11.21` and `4.51` ms. All values remained below the `docs/quality/performance.md` budgets.
- `npm test -- --filter=perf-and-ios-pwa` passed all 10 tests on both revisions. The browser scenario command was attempted on the candidate and stopped before scenario execution because Playwright Chromium is absent from the cloud worker. Physical cold-start and first-map timings remain pending the exact signed OPPO-compatible artifact and C74 device acceptance. C71 therefore has passing deterministic and bundle evidence with acceptance still open for the unavailable browser and physical timing tiers.

## C73 — controlled-pilot scope and gap-register reconciliation, 17 December 2026

- **Decision state:** the owner selected parcel-only SQLite for candidate `0ec1ee444cd962769b724c53a12038f5777796b2` on 17 December 2026. Ride and shop are excluded from this controlled pilot. D-11 in `docs/requirements/SRS-2026-11-16-wind-one-app.md` and the opening of `docs/PILOT.md` remain historical three-line intention records.
- **Parcel-only candidate:** `.env.example` documents parcel as the default, and `server/main.ts` derives the session catalogue and booking selectors from `WIND_ENABLED_SERVICES`. With `WIND_ENABLED_SERVICES=parcel`, ride and shop are omitted from those capability responses. This candidate still needs the exact artifact, native acceptance, provider proofs, backup/rollback evidence and the P67 operating rehearsal.
- **Deferred multi-line candidate:** the intended flags would be `WIND_ENABLED_SERVICES=parcel,ride,shop` and `WIND_SHOP_TOWN=tulkarm`. The repository contains SQLite and PostgreSQL implementations, but `server/db/runtime.ts` refuses a normal PostgreSQL API cutover outside its explicit staging and test gates. Ride shared-seat dispatch, shop settlement, schema/import parity and operational authority remain outside this pilot.
- **Readiness and quote boundaries:** `server/domain/runtime-readiness.ts` reports schema compatibility and `operationalEvidence: 'not_checked'`; it does not infer provider or field health. `server/domain/quotes.ts` keeps SQLite quote-bound booking off unless `WIND_SQLITE_QUOTES=1` and the required tables exist. These flags must be selected with the scope, not inferred from source presence.
- **Capability result:** the authoritative table in `tasks/pilot-gap-register.md` marks parcel as implemented with isolated evidence, ride and shop as excluded, money and custody as operator-gated, notifications as provider-gated, and native, SQLite operations and pilot rehearsal as blocked. It records the exact owner and smallest next command for each unresolved row.
- **Entry-point safety:** the source review found the existing `WIND_ENABLED_SERVICES` checks in the session, home, booking, jobs and shop paths, which supports the `ONE-13` rule that a disabled service is absent. This is source evidence. A readiness run against the selected target is still required before invitations.
- **Focused gating checks:** `npm test -- --filter=shop-gate` passed 1 suite and confirmed the shop line is hidden and refused while disabled, with parcel behavior unchanged. `npm test -- --filter=api` passed 4 suites, including capability and service-gate behavior. The API fixture emitted expected synthetic 500/503 failure logs during its negative cases and exited successfully.
- **Documentation verification:** `git diff --check`, the local Markdown pointer check, `npm run lint` and `npm run typecheck` passed. The earlier exact-candidate cloud lint and typecheck evidence remains applicable because C73 changed documentation and task records only. No application rebuild or device sweep was run for this documentation slice.
- **C73 acceptance:** complete for the scope decision. The remaining invitation blockers are recorded under C74, provider, SQLite operations and P67/P68 gates. The next command for the selected scope is `npm run test:readiness` against the parcel-only target after the exact artifact and isolated backend are available.

## C74 — parcel-only Android artifact provenance preflight, 17 December 2026

- **Selected scope:** C74 covers the parcel-only SQLite candidate. Ride and shop are excluded, so no multi-line APK or shop/ride device walk is required for this task.
- **Required artifact identity:** `scripts/check-phone-tests.mjs` requires a manifest entry for each smoke role with package, candidate revision `0ec1ee444cd962769b724c53a12038f5777796b2`, variant, version code, version name, signer SHA-256, APK SHA-256 and build run. It also checks the installed APK digest, package metadata, signer, QA run and `/api/ready` response before smoke launch.
- **Preflight result:** `npm run phone:check` stopped before ADB inspection or app launch with `Artifact is not from the candidate revision`; the current `.expo/phone-qa/apks/artifacts.json` entries have no `revision`, `versionCode`, `versionName`, `signerSha256`, `variant` or `runId` fields. The available APK files are therefore historical and are not promoted as C74 evidence. The release/device owner must supply the candidate manifest and signed APK set.
- **Device result:** the current target is the physical OPPO `CPH2127`, Android 12, serial `<current-oppo-serial>`, opened through the T3 Device panel. No emulator was opened or used. Native D01–D15, map, keyboard, TalkBack, locked-screen GPS and timing checks remain blocked until candidate APKs are installed after provenance passes.
- **Recovery command:** after a signed candidate manifest is supplied, run `WIND_PHONE_SERIAL="$OPPO_SERIAL" WIND_PHONE_MANIFEST=<candidate-artifacts.json> npm run phone:check` with the isolated `npm run phone:server` backend and the selected parcel-only flags. Do not install or launch an APK until the preflight fields match.
- **Scope-runner fix:** `scripts/check-readiness.mjs` now accepts `WIND_READINESS_SERVICES` and skips freight-specific offer and safety stages when freight is excluded. The default remains `parcel,ride,freight` for the historical expanded regression. The selected run is `WIND_READINESS_SERVICES=parcel npm run test:readiness`.
- **18 December recheck:** `device_list` reports physical OPPO `CPH2127`. `WIND_PHONE_SERIAL="$OPPO_SERIAL" npm run phone:check` produced the same candidate-revision assertion before ADB inspection or app launch. C74 remains blocked only on the release/device owner supplying the candidate manifest and installing the matching role APKs on this OPPO.
- The Device panel app inventory shows `ps.wind.app` and no `ps.wind.app.testcustomer`, `ps.wind.app.testdriver` or `ps.wind.app.testadmin` packages. The role APKs must be built and installed only after their candidate revision, signer and digest manifest is available.

## C74.1 — parcel-only readiness fixture, 18 December 2026

- `scripts/check-readiness.mjs` now derives its service list from `WIND_READINESS_SERVICES`, then falls back to `WIND_ENABLED_SERVICES` and finally the previous expanded default. Parcel is always retained as the minimum service.
- `WIND_READINESS_SERVICES=parcel npm run test:readiness` passed locally with 7 readiness checks. It did not create or exercise freight offer, destination-filter or freight safety stages.
- The default `npm run test:readiness` passed locally with the previous expanded path, including freight offer and safety checks, with 9 readiness checks.
- One parallel duplicate attempt was discarded after it hit the harness's shared port with `EADDRINUSE`; the expanded run was rerun sequentially and passed.
- `node --check scripts/check-readiness.mjs`, `npm run lint`, `npm run typecheck` and `git diff --check` passed. The local readiness runs are development evidence.
- Cloud verification attempts were recorded separately. The default sandbox synced the source but its stale dependency marker left `react` unavailable. A dependency-refresh retry was blocked while that sandbox was stopping. The refreshed fallback worker reached `account-delete-ui` and exposed the missing `memo` test stub, which now passes locally after the fix. A retry was blocked while that worker was stopping, and a third worker failed during source sync with repeated `Resource temporarily unavailable` and rsync protocol errors. No Docker restart, global prune or machine setting change was made.
- **Cloud readiness completion:** after the synchronized 249-suite run, direct SSH execution on `sbx_001m9kqe602dv5zk91t84qqa8hh` passed `WIND_READINESS_SERVICES=parcel CI=true npm run test:readiness` with 7 checks and the default `CI=true npm run test:readiness` with 9 checks. The worker was stopped after both runs.

## C75 — final candidate gate and delivery decision, 18 December 2026

- The synchronized Docker cloud run used fallback worker `sbx_001m9kqe602dv5zk91t84qqa8hh` after source and dependency refresh. The exact working tree completed `npm test` with **Integration gate: 249 suites passed**. The run included the updated `tests/account-delete-ui.test.mjs` and `tests/wallet-screen.test.mjs` React `memo` fixtures. The prior stale-worker failure was a harness-sync issue, not a product failure.
- Local post-run checks passed `npm run lint`, `npm run typecheck`, `git diff --check`, `WIND_READINESS_SERVICES=parcel npm run test:readiness` with 7 checks, and the default `npm run test:readiness` with 9 checks. Direct SSH cloud runs on the synchronized worker passed both readiness modes with the same 7 and 9 check counts.
- Existing exact-candidate evidence remains applicable for contracts, persistence, PG18, phone web export, load, audit, bundle comparison and deterministic UI, runtime and provider seams. The browser scenario was initially blocked by a missing Chromium binary, then reached the worker after its prepared Playwright installation became available. The first run reproduced a stale `Pickup time:` locator in `scripts/check-scenarios.mjs` after the booking row changed to the service label. The scenario and reproduction helpers now accept the current service label with the legacy time-title fallback. The synchronized rerun reached the scheduled-delivery assertion and completed the remaining scenario stages successfully. Cloud `npm run lint` and `npm run typecheck` both exited 0 after the harness fix. No independent subagent review was run because the owner instructed this work to use only the primary agent.
- **Decision: blocked.** C75 does not promote the candidate. C74 remains blocked by the missing candidate-bound signed manifest and role APKs for the physical OPPO `CPH2127`. Live provider credentials, SQLite operational evidence, P67/P68 pilot rehearsal, backup/rollback proof and deployment-target evidence are also open. No emulator was used.
- **Next actionable task:** obtain the candidate-bound APK manifest and install the matching role APKs on the OPPO, then rerun the provenance preflight and parcel-only D01–D15 acceptance before reopening the release decision.

## Q3.1c — Expo SDK patch alignment and native runtime record, 18 December 2026

- The Expo SDK 57 installation workflow was used after fetching the versioned SDK docs and Expo LLM index. `npx expo install --fix --npm` aligned all six ranges. `npx expo install --check --json` reports `upToDate: true`, local and Cloud B `npx expo-doctor` report 21/21 checks, and the cloud lockfile, lint and app/server typecheck gates pass.
- The resolved Expo package versions changed the native fingerprint. `app.json` and `CLIENT_BUILD` moved from `1.1.17`/`10117` to `1.1.18`/`10118`, and `scripts/native-runtime.json` records hash `13c935a56d469d9bfd362c37374afdfbeaef2b6d4ece8e7a416d71b677d8a4d9`. Cloud `BICEP_COMMAND=/home/agent/bicep/bicep CI=true npm test` passed the full **249-suite** integration gate with `native runtime 1.1.18 matches its record`.
- The first post-install cloud gate omitted `BICEP_COMMAND` and failed at `spawnSync az ENOENT`. The required rerun with pinned Bicep 0.48.1 passed. This is runner evidence, not a product failure. Candidate-bound native provenance remains blocked on C74.

## Q5.1 — customer parcel browser journey and schedule locator, 18 December 2026

- Cloud B `sbx_001m9kqe602dv5zk91t84qqa8hh` ran `npm run test:scenarios -- --no-build` against the synchronized candidate export. The first run reached the scheduled-delivery stage and reproduced a timeout while looking for `^Pickup time:`. Source inspection showed the current `ListRow` deliberately names the compact calendar row with the service label, such as `Parcel: now`, after the booking review layout change. This was a scenario-harness drift, not a hidden or clipped product control.
- `scripts/check-scenarios.mjs` and `scripts/booking-repro.mjs` now use an escaped regex accepting `c[service]` or the legacy `c.whenTitle` prefix. `node --check` passed for both scripts. The synchronized rerun reached and passed scheduled booking, cancellation, customer parcel, map, quote, tracking, lost-response, location and browser-error stages. No product source change was needed for this defect.
- A fresh-export rerun briefly failed the shortened map-fallback geometry assertion because the column stayed at 363 px instead of 72 px. The same stage passed on the immediate diagnostic rerun with the same 329 px viewport, and the full scenario exited 0. The first result is retained as an intermittent browser-harness timing signal. Diagnostic-only logging was removed afterward.
- Cloud `npm run lint; code=$?; echo LINT_EXIT:$code; exit $code` returned `LINT_EXIT:0`, and cloud `npm run typecheck` reported `App and server typecheck passed`. The change remains browser/fixture evidence. Physical map, keyboard, notification, TalkBack and safe-area acceptance remains blocked on C74's candidate-bound OPPO artifact.
- Q5.1 remains open until the OPPO D05–D09 and D13 cases run against the exact signed parcel candidate. The Q1.1 action-family mapping is now recorded in [q1-action-family-matrix.md](q1-action-family-matrix.md). The next independent audit slice is Q2.1c geometry and state coverage on the remaining screens.

## Systematic quality audit plan, 18 December 2026

- Added [tasks/systematic-quality-audit.md](systematic-quality-audit.md) as the coverage matrix for roles, routes, states, device geometries, platform seams, API/backend/database layers, evidence tiers and isolated Cloud A/Cloud B/OPPO execution.
- Extended [tasks/plan.md](plan.md) with ordered Q0–Q19 work packages. This is a planning artifact only. It does not claim that any newly listed audit row passed and it does not change the parcel-only pilot decision.
- Extended [tasks/todo.md](todo.md) with the executable Q checklist and checkpoint gates. The first actionable item is Q0.1, followed by Q1 inventory before implementation.
- No subagent was delegated during this planning turn, and no production source, provider configuration, database or device state was changed.

## Q0.1 · 18 December 2026 · baseline and ownership

Source tier, lead only. Branch `fix/ui-overlap-perf-bytes` at `0ec1ee444cd962769b724c53a12038f5777796b2`, parent `a71821eb1fb17f52780a95847a4fbe258d574ed8`. Local inspection began 00:16 +02. Cloud timestamps below use the worker's separate UTC clock. The package is Expo 57. Parcel-only SQLite remains the invitation scope.

- Existing modifications retained in the working snapshot were docs/{CURRENT-WORK,PILOT}.md, scripts/check-readiness.mjs, tasks/{evidence,pilot-gap-register,plan,todo}.md and tests/{account-delete-ui,personal-home,wallet-screen}.test.mjs. The personal-home mock was already dirty. No ownership or staging of that edit. Included the two untracked task matrices candidate-0ec1ee44-matrix.md and systematic-quality-audit.md. Excluded Microsoft/, REA-HANDOFF.md (local reference only), audit-scan.txt, selfIdentity.plist, ignored files and device evidence. Initial git diff --check clean.
- Cloud A `sbx_001m7sknp49sr4g8bytx182r0z2` rejected both SSH attempts with publickey. CLI reported signed out. No job. Local desktop-linux engine unavailable, no local fallback. Cloud B `sbx_001m9kqe602dv5zk91t84qqa8hh` accepted SSH. No node, npm or rsync job active on intake. One job at a time in `wind-q0-0ec1ee44-3ad50`, own temp directory and loopback fixtures. Matching package and lockfile hashes, prepared dependencies, Node 24.12.0. Initial 1,695-file sha256sum manifest `d02683970d8b9affee168e47b74f964324504d3caa48391ac3c68381ee7f0c67` verified. This measures the working snapshot, not clean HEAD.
- Device discovery returned no physical phone. None of 13 local artifacts.json files under .expo and .artifacts referenced 0ec1ee44. C74 remains blocked. Release/device owner needs a signed candidate set and physical OPPO CPH2127 session before phone:check with the manifest and current serial. No install, launch, profile change, emulator or simulator. Physical iPhone evidence also unavailable.

## Q1.1 and Q2.1 · 18 December 2026 · source and Chromium

Same branch and working snapshot as Q0.1. [Source inventory](q1-inventory.md) records 48 router files (42 screens, five layouts and one native intent handler), 274 method/path pairs, shared modules, worker, database DDL and runners. Source discovery and both contract inventories matched exactly by verb and path. The runners select 249 integration, 77 PostgreSQL and 22 legacy suites with overlap. Every top-level *.test.mjs was selected. These are inventory counts. Literal matching cannot establish runtime reachability, authorization or data effects.

- Cloud B 09:43:17–09:44:28 UTC, serialized. npm run lint, npm run typecheck (app and server), npm run test:contracts (four suites, 91 installed and 183 additive boundaries, 21 transitions and 176 exchanges), node scripts/design-check.mjs and node tests/design-tokens.test.mjs passed. Text budget 500 explanations, 10,613 words and 88 reason lines. Contrast pairs passed.
- Cloud B 09:44:39–09:48:31 UTC. Fresh web export and npm run test:real-user-ui returned 132 stages with zero reported findings against isolated SQLite, local routing fixtures and expanded test services. This supersedes the missing Chromium blocker for this worker. No provider or native claim. **Sign-in evidence rejected.** At 09:48:37–09:48:48 UTC a focused Playwright reproduction saw /auth resolve to /welcome in both languages with zero sign-in choices and one Welcome action. The stack requires onboarded=true for auth. The harness used false for the entire guest sequence. A separate onboarded session reached both authentication choices.
- Scope Q2.1a. A guest advances through the tour or chooses an account mode. Keep language, skip, back, next, done, slide copy and progress, credentials, recovery and consent controls unchanged. Exercise navigation and visible state in the existing browser runner. No authentication or app behavior changes. Revert only the runner hunk if it misidentifies a screen. The initial help text assertion timed out because of bidi isolates. Match its localized text inside the isolates.
- Q2.1a passed on Cloud B 09:50:12–09:53:15 UTC with the unchanged export and revised test (a6e9dc80). 148 stages, zero geometry, behavioral or runtime errors. Inspected Arabic sign-in and parcel slide and English registration and final slide. The 320px tour actions measured 48px tall.
- Q2.1b, before editing. A guest chooses a language and signs in. Keep the brand, logo, language switch, mode choices, credentials, recovery, consent, validation, busy and provider states, help and install links. The primary action remains signing in. The 09:53:26 UTC Cloud B extension used the same fixture for 320×568, 360×768, 390×844, 414×896, 430×932 and 844×390 in both languages and themes. Four tour slides, enlarged last slide and enlarged sign-in per combination. Two of 144 stages failed. English at 320 and 200% text in both Day and Night placed the end of Wind at x=212 over the switch starting at x=202. The flexible brand container shrank below its unbroken text width. Use the existing Row wrapping pattern per SYSTEM §8. Revert the style hunk if either language or the switch becomes inaccessible. This changes layout only.
- Q2.1b fix verified on Cloud B 10:50:58–10:51:14 UTC. The auth header now wraps at narrow width. The corrected main real-user suite passed 152 stages with zero geometry findings, behavioral failures or runtime errors. The enlarged Arabic and English 320px captures were opened. Lint, app/server typecheck, design check and design-token/contrast tests passed on the same isolated workspace.
- Q2.1c grid recheck completed on Cloud B after the fix. The isolated geometry grid passed 144 stages with zero findings across 320×568, 360×768, 390×844, 414×896, 430×932 and 844×390 in Arabic and English, Day and Night, including the 200% text pass. This remains browser evidence. Native safe-area, keyboard and notification acceptance stays under Q3 and C74.

## Q1.1b — dynamic booking caller and database write trace, 18 December 2026

- `src/app/book.tsx` submits a single persisted `requestId` through `POST /api/orders`, recovers through `GET /api/orders/commands/:requestId`, and clears the account-scoped pending slot only after a committed order or explicit terminal absence.
- The server path hashes the normalized payload, rechecks authority around the receipt read, serializes the customer demand key, and writes exactly one `order_commands` or `order_command_rejections` row beside the order mutation. A late response is ignored when the account revision or held request changes.
- Cloud B 10:52:48–10:52:49 UTC `npm test -- --filter=booking-retry-receipt` passed one suite. It covered held routing, revoked status, committed receipt replay, expired committed replay and searching-cap refusal recovery.
- Cloud B 10:53:00–10:53:04 UTC `npm run test:persistence -- --filter=pg-booking-races` passed every PostgreSQL booking race. It covered same-key winners, refusal/commit ordering, logout/block/role/delete revocations at lock and quote seams, promo wait expiry privacy, partner replay, post-commit uncertainty, replay under revocation and stale admin edits.
- Cloud B 11:00:54–11:05:49 UTC reran the full exact-working-snapshot `npm test` gate after the auth layout and real-user harness changes. **Integration gate: 249 suites passed.**
- Q1.1b is complete for customer booking. The remaining action-level mapping is recorded in [q1-action-family-matrix.md](q1-action-family-matrix.md), while Q1.1 state, worker, schema, index and executable-result reconciliation remains open.
- The direct caller extraction [q1-direct-callers.md](q1-direct-callers.md) found 32 direct UI API calls across 26 normalized paths and 274 route declarations across 253 normalized paths. Thirty route declarations match a direct caller. Template paths and helper-mediated calls are intentionally not counted as direct literal matches, and are now reconciled in Q1.1c.

## Q1.1c — action-family caller and write matrix, 18 December 2026

- Added [q1-action-family-matrix.md](q1-action-family-matrix.md) for the eight remaining Q1.1 families. It records 70 caller rows covering cancellation, custody, recipient, cash, support, merchant, admin and provider seams. Grouped endpoint cells preserve every endpoint path while keeping shared helper callers visible.
- Each row names the source caller, endpoint or endpoint set, durable effect, focused command, evidence tier and blocker. Endpoints without a direct screen post are labeled as helper, worker, partner or operations seams rather than being treated as dead code.
- The matrix reconciles the source inventory against the current candidate. Deterministic UI, SQLite, PostgreSQL, fake-provider and browser evidence stays at its own tier. No live SMS, email, payment, push, routing, physical OPPO or production-operations evidence is promoted from a fixture.
- The selected C73 scope remains parcel-only SQLite. Ride and shop rows remain disabled-line regression coverage, and money settlement, provider activation, backup/restore and P67/P68 rehearsal remain open blockers.
- `node tests/route-inventory.test.mjs` passed the AST reverse-coverage check with 45 registrars. Local `npm run lint` and `npm run typecheck` passed. The Markdown pointer check found no missing local targets, and `git diff --check` passed.
- No application or device state was changed. The Q1 checkpoint remains open until Q2–Q13 consume the matrix and each row has a current executable result.

## Q3.1 — platform shell and dependency preflight, 18 December 2026

- Source and deterministic evidence covers `SafeAreaView` shell paths, map inset propagation, Android sheet Back handling, notification response guards, native channel registration, announcement semantics and RTL/focus checks. The full integration gate passed the related suites.
- Cloud B 11:09:44 UTC `npx expo-doctor` passed 20 of 21 checks. It found six patch-level Expo SDK 57 mismatches: `expo-constants` expected `~57.0.25` but found `57.0.24`, `expo-location` expected `~57.0.24` but found `57.0.23`, `expo-notifications` expected `~57.0.26` but found `57.0.25`, `expo-router` expected `~57.0.32` but found `57.0.31`, `expo-splash-screen` expected `~57.0.12` but found `57.0.11`, and `expo-task-manager` expected `~57.0.24` but found `57.0.23`.
- Q3.1c is complete through dependency alignment, doctor, lockfile, cloud gate and runtime-record checks. Candidate artifact provenance and physical OPPO acceptance remain open under C74.
- Q3.1b remains blocked by the missing candidate APK manifest and unavailable physical OPPO session. No emulator or simulator was used.

## Q4.1 — authentication and session seam checks, 18 December 2026

- Cloud B 11:12:41–11:12:48 UTC passed the focused `registration`, `account-status`, `session-recovery` and `account-delete-ui` suites. The checks cover malformed stored hashes, worker-pool KDF admission, decoy hashing for unknown identifiers, blocked/pending/unblocked status, session revocation, protected recovery storage, account deletion proof and late Entra results after an account switch.
- The registration suite emitted its expected synthetic HTTP 500 log during a database-error case and still passed its assertions. No credential or token was written to the evidence.
- Q4.1b remains open for live email/SMS/Entra provider behavior and physical stale-session checks. No provider call was made.

## Q2.1c — remaining geometry and state coverage, 18 December 2026

- Candidate `0ec1ee444cd962769b724c53a12038f5777796b2`, parent `a71821eb1fb17f52780a95847a4fbe258d574ed8`, was synced to isolated Cloud B worker `sbx_001m9kqe602dv5zk91t84qqa8hh` at 13:05 UTC. The worker had no competing Node, Expo or Playwright job before the run.
- Focused cloud suites passed sequentially. `npm test -- --filter=map` passed 14 suites, `npm test -- --filter=booking` passed 11 suites, `npm test -- --filter=design` passed 5 suites, and the large-text, confirmation-layout, Android-map-touch, map-host-3d, locale-format and post-review-ui-regressions filters each passed. `node tests/personal-orders-polish.check.mjs`, `node scripts/design-check.mjs` and `node tests/design-tokens.test.mjs` also passed.
- The focused checks covered map-sheet snap and collapse geometry, Arabic landscape sheet placement, keyboard and footer inset changes, Android Back handling, map retry visibility, pin-camera gestures, late map centers, Google web framing, map touch roots, 3D map host state, booking submit and retry fences, scheduled restore, form validation, Arabic-Indic digits, RTL copy, reduced motion, large text and confirmation ordering. No source defect was reproduced.
- `CI=true npm run test:real-user-ui` built the exact candidate web export and passed `REAL_USER_QA_SUMMARY` with `totalStages: 152`, `stagesWithFindings: 0`, `totalFindings: 0`, `behavioralFailuresCount: 0` and `runtimeErrorsCount: 0`. The gate reports 0 overlaps, 0 obstructions, 0 crushed maps and 0 errors across the browser geometry/state matrix.
- The browser evidence covers 320x568, 360x768, 390x844, 414x896, 430x932 and 844x390, Arabic and English, Day and Night, 200% text and reduced-motion paths. It does not close native safe-area, notification, keyboard, TalkBack, older-Android or iPhone notch/Dynamic Island rows.
- Device tools listed only the non-physical `Wind_A53_API34` Android target, and the platform ADB check returned no attached device. No emulator was opened. C74 remains the owner of the candidate-bound signed APK manifest and physical OPPO `CPH2127` session required to run the remaining native rows.
- **Q2.1c disposition:** browser and deterministic geometry/state coverage passed. Native and older-Android acceptance remains blocked under Q3.1b/C74. Next command after artifact and device availability is `WIND_PHONE_SERIAL="$OPPO_SERIAL" WIND_PHONE_MANIFEST=<candidate-artifacts.json> npm run phone:check`, followed by the D05–D13 parcel cases.

## C74 recheck — candidate manifest still unavailable, 18 December 2026

- At 13:32:53 UTC, `WIND_PHONE_SERIAL="$OPPO_SERIAL" npm run phone:check` ran against the default `.expo/phone-qa/apks/artifacts.json` and failed closed before ADB inspection or app launch with `Artifact is not from the candidate revision`. The manifest entries have no matching `0ec1ee444cd962769b724c53a12038f5777796b2` revision.
- The available role manifests remain bound to revisions `607004bf` and `89512893`, version `1.1.16`. They cannot be used for candidate `0ec1ee444cd962769b724c53a12038f5777796b2`, whose native runtime record is `1.1.17`. The separate Q3.1c working tree targets `1.1.18`.
- `device_list` currently exposes only the non-physical `Wind_A53_API34` target, and no emulator was opened. The OPPO native D01–D15 checks remain pending the candidate-bound manifest, matching signed role APKs and a visible physical OPPO session.

- **Latest device recheck:** the physical OPPO is now visible through ADB as `CPH2127`, Android 12, serial `<current-oppo-serial>`. Only production package `ps.wind.app` is installed and no `adb reverse` mapping is active. The candidate manifest path is still unresolved, so no role APK was installed or launched.

## C74 remote build and OPPO acceptance

18 December 2026, branch `fix/ui-overlap-perf-bytes`. The candidate is `0ec1ee444cd962769b724c53a12038f5777796b2`, version 1.1.17 (1), separate from the uncommitted 1.1.18 tree. Remote Docker used the commit archive, matching prepared dependencies, NDK 27.1.12297006, Build Tools 36.0.0, CMake 3.30.5, one Gradle worker and ARM64-only packaging. No local build or emulator. The same worker passed lint and app/server typechecks on the base with the remote-only instructions overlaid.

- Build `f24c78af-7e7a-4dbf-9bd5-5f3b062c0e45` completed at 18:13 UTC. Ignored evidence directory `.expo/phone-qa/apks-c74-0ec1ee44/` contains `artifacts.json`, the three isolated Scripted APKs and screenshots. Each package, role, bundled JS, synthetic login, ABI and trusted signer was checked remotely. The downloaded and installed SHA-256 values matched the manifest for `ps.wind.app.testcustomer`, `ps.wind.app.testdriver` and `ps.wind.app.testadmin` on the physical OPPO CPH2127, Android 12.
- The sandbox used the same API revision, synthetic SQLite data and a parcel-only override to the QA launcher. SSH loopback and ADB reverse connected port 4191. The initial map 404 was an incomplete QA fixture. Restoring the candidate's public assets returned 200 for the map page and its three modules. Cold relaunch rendered the map.
- D01 manual PASS, 18:18–18:22 UTC. Initial launches and process relaunches showed the expected customer, driver and admin identities without sign-in or Metro. `d01-signins.json` recorded two fresh Android sign-ins per role in the same run. The separate automated `phone:check` result is pending. Its stock runner reads a local backend evidence file and drives ADB directly.
- D02 functional PASS, 18:23–18:26 UTC. Moved both pins, reviewed the road and ₪20 fare, entered a synthetic parcel and requested once. SQLite showed the three seeds plus one new order W-00004. Admin showed W-00004 and the driver showed one matching 53.2 km Ramallah–Nablus offer. See `d02-fare.png`, `d02-booked.png`, `d02-admin.png` and `d02-selected.png`.
- D03/D05 partial, 18:26–18:28 UTC. Declining location access left W-00004 searching with the driver GPS warning visible. D15 partial. Language switching, English booking and Android Back from the keyboard worked. No rotation or full lifecycle verdict.
- UI follow-up inventory for the separate source tree. The customer needs to compare the two fares and confirm a pin. Keep the town boundary, active tier, passive fare chips, drag coach, map controls, search, location state, loading, errors, support and confirmation. Preserve one row with clear amounts. On Account keep all rows, notification state and permission handling. Allow the notification label to wrap. OPPO evidence shows missing price digits in `d02-drop-pin.png` and an ellipsis on the notification row in `d15-lang.png`.

## 20 December 2026 · Baseline for 1.1.18

Use the current physical CPH2127 identifier from `adb devices -l` for `OPPO_SERIAL` in the historical examples. Connection identifiers expire. Keep all test workloads on the remote Docker worker per [AGENTS.md](../AGENTS.md).

- The later isolated 1.1.17 parcel run at `0bab0baf` rejected a wrong pickup proof, accepted the correction and completed delivery on the distance-warning path. In-range GPS acceptance remains open.
- PR #314 merged as `7bca23d1`, tree `4c341a72`. The verified deployment matched all 350 packaged files and passed 10 wiring checks. Android 1.1.17 code 76 downloaded the exact production update, then reported no further update on relaunch. Both platform bundles matched the clean export. No physical iOS run was recorded.
- The current map contract keeps the applicable fare on Confirm and both effective tiers in review. It supersedes the old overlay follow-up above. Retain coverage for size and discount, map controls, errors and help. Keep the notification state and permission handling visible alongside the wrapping label.
- The 1.1.18 candidate changes native inputs. Verify its own signed package, runtime, connection and role evidence before crediting native acceptance. The older APKs and rollout cannot establish those results.

## 22 December 2026 · Wave 7 completion & Gate A remote Docker verification (`2892ced8`)

- **Integrated revision:** `origin/master` `2892ced8` (Wave 7 PRs #321–#331 all squash-merged after independent read-only reviews and green GitHub CI including PostgreSQL 18 `persistence`, `verify`, `validate`, and `image`).
- **Execution host:** existing SSH Docker sandbox `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud` (`t3-worker-b`), Node `24.12.0`, prepared Linux dependencies matching lockfile, isolated clean `git archive` workspaces under `/tmp` with `trap 'rm -rf "$WS"' EXIT`. Zero local tests/builds/emulators run on the owner's PC.
- **Software, contract, infrastructure & supply-chain gates (all exit 0):**
  - `expo lint`, `node scripts/typecheck.mjs` (app + server), `node scripts/design-check.mjs` (`488` explanations, `10,069` words, `88` reason lines, catalogue `16,394/16,460`, push `585/585`, web worker `366/366` — zero budget growth), `node tests/design-tokens.test.mjs`, `node tests/native-runtime.test.mjs` (`1.1.19 matches its record`).
  - `node scripts/check-contracts.mjs` (4/4 suites: `91` installed + `198` additive endpoint boundaries, `21` transitions, `176` exchanges).
  - `BICEP_COMMAND=/home/agent/bicep/bicep node tests/azure-infra.test.mjs` (Bicep CLI `0.48.1`: compile, lint, 3 parameter-file builds, static policy assertions).
  - `node scripts/places-audit.mjs --recall` (`31,693` raw places, `26,165` active West Bank / `15,969` bilingual; 11-governorate crosswalk recall@5 on `467` non-STLMT localities: `88.2%` locality@5, `92.1%` any@5, p50 `0.34 ms`, p95 `1.91 ms`; Tulkarm `100.0%`).
  - `node tests/telemetry-dr-rehearsal.test.mjs` (operational telemetry, isolated SQLite DR backup/restore & restored-copy business journey) and `node tests/route-corpus-calibration.test.mjs` (`105` cases across `11` governorates, calibration math, checkpoint-aware dispatch ETA).
  - `npm run check:audit` (`0` critical, `0` high, `0` low, `11` moderate dev/build tooling only, vendored `decode-uri-component` SHA-256 verified), `node tests/dependency-security.test.mjs` (`8/8` PASS), direct dependency license inventory (`43/43` permissive OSI licenses: `40` MIT, `2` Apache-2.0, `1` BSD-3-Clause, `0` missing/copyleft).
  - Production offline web export (`NODE_ENV=production`, `EXPO_PUBLIC_API_URL=https://20.217.202.98.sslip.io`, tree-shaken): `48` files, `5,281,966 B` total, `792,024 B` fonts, entry JS `3,005,186 B` raw / `781,605 B` gzip-9 / `608,714 B` Brotli-11; **0 leaked markers** (`Fastship`, `fastship`, `ZRO_`, `moonmath`, `testFake`, `WIND_LOCAL_TEST`, `WIND_OPENCODE_ENABLED`, `GOOGLE_MAPS_SERVER_KEY`).
- **Load, soak & SQLite contention gates (`f163184a` / PR #328, exit 0):**
  - `scripts/check-load.mjs` (10k history, 1–60 concurrency): `14,227` reqs, `0` errors, booking p95 `6.02 ms` (< `300 ms`), 150 ms writer lock recovery `180 ms`, long lock 503 `253 ms`, SQLite `integrity_check` OK, `0` FK errors.
  - `scripts/check-load.mjs --orders=2500` (P67 Tier-2 automated soak, 50 synthetic users × 50 orders): `5,500` reqs in `3.57 s` (`1,541.6 req/s`), `0` errors, p95 `24.98 ms`, `2,500` bookings stored once and cancelled.
- **Browser, geometry, map wire budget & E2E gates (`2892ced8` / `5f1c8b3b`, exit 0):**
  - `WIND_READINESS_SERVICES=parcel scripts/check-readiness.mjs`: **7/7 PASS** (C73 parcel-only scope); default expanded `scripts/check-readiness.mjs`: **9/9 PASS** (including `/roads` corridor board & checkpoint-scoped badge).
  - `scripts/check-real-user-ui.mjs`: **`222/222` stages, `0` overlaps, `0` obstructions, `0` crushed maps, `0` runtime/behavioral errors** across AR/EN, Day/Night, 390dp & 320dp, 200% text (including `18c-admin-cash`).
  - `scripts/check-full-app-e2e.mjs`: **`41/41` screens × 2 languages (`82` screens)** + share rotation/revocation + invalid-login refusal.
  - `scripts/check-scenarios.mjs` (full multi-service on `120b8bad` / PR #331): **all stages PASS**, including Android map bridge, landscape sheet + Recenter, labelled cold route wire weight **`328,198 B <= 330,000 B`** (`310,344 B` browse, `0 B` warm static + `654 B` 304 headers), tile failure + Retry, responsive admin/driver/Arabic screens, booking recovery, and price refusals; `--parcel-lifecycle` Gate A **6/6 PASS** (AR + EN).
  - `scripts/check-jobs-pages.mjs` (`1506fa90` / PR #330), `scripts/check-terminal-access.mjs` (`4/4` PASS), and `scripts/check-customer-location.mjs` PASS.
  - Visual captures generated and inspected via `read_file`: `docs/screens/{ar,en}/{roads,admin-dashboard,admin-desktop,admin-desktop-night,shop-consent,admin-cash,admin-cash-night}.png`.
- **PostgreSQL 18 parity:** GitHub Actions `persistence` job passed on every merged Wave 7 PR through `2892ced8` (including `482e4908` / PR #327 owner-money SQL parity and `REPEATABLE READ` snapshot reads). Worker B's local PostgreSQL service remains unusable while its `/` overlay is at 100% (`0 B` free).
- **Explicit open gates (not claimed by the isolated evidence above):**
  1. **Physical OPPO `CPH2127` acceptance & `1.1.19` signed APK publication:** required before deploying Wave 7 or opening invitations (at that time live web/API was `33801bf9` and the APK `1.1.18` `vc77`). **22 Dec 2026: not followed in full.** Web/API `99454248` went live before the 1.1.19 APK was published, because this line was missed. The OPPO walk covered only the captain's location, return and sign-out flows on a QA build. Two pre-deploy reviews had checked 1.1.18 compatibility, and there were no open orders. The signed 1.1.19 `vc78` APK was published the same day at 17:07 UTC, after an in-place upgrade from `vc77` on the OPPO; no captain has signed in on it yet. The gate still holds for opening invitations.
  2. **Live external provider proofs & staffed P67/P68 operational rehearsal:** live SMS/email/FCM/APNs delivery, live VM backup/rollback check, staffed 50-user shift + Drills 01–13, and E02 consented field discovery.
  3. **Worker B `/` disk cleanup (`100%` full):** requires explicit owner sign-off per `AGENTS.md` before cleaning leftover `wp0*` schemas/images.

## Release `1502a0e5` · 22 December 2026, 18:37 UTC

- **Scope:** PRs #345 to #353, web and server only. The APK stays 1.1.19 `vc78`.
- **Install:** dry run on a copy of the live data, then the stopped-database checkpoint, then the switch; exit 0. Release record and hashes: `docs/operations/deploy.md`.
- **Live checks:** `check-deployment.mjs` 10/10; services active; one ledger entry for one deleted account of 11; no ledger warnings; backup verified after the switch.
- **Not proven by this release:** a captain signed in on 1.1.19, a real alert on a phone, and P67/P68. Invitations stay closed.

## Release `b4b515f3` · 22 December 2026, 19:02 UTC

- **Scope:** PR #356, server only: resends after a lost reply. The APK stays 1.1.19 `vc78`.
- **Tests:** both CI runs green, including PostgreSQL. The first CI runs failed on three older tests that expected the captain's second accept to be refused; they now check one stored assignment for both accept orders.
- **Live checks:** `check-deployment.mjs` 10/10, services active, three changed files identical to `master`, ledger unchanged, backup verified after the switch. Release record: `docs/operations/deploy.md`.
- **Not proven:** a lost reply on a real phone. Invitations stay closed.

## Release `38dc9ba2` · 22 December 2026, 19:31 UTC

- **Scope:** PR #358 (a paid fare cannot change; per-order checks in the shift report) and PR #359 (repeated extension and pickup change). Server only; the APK stays 1.1.19 `vc78`.
- **Tests:** CI green on both, including PostgreSQL. Genuine cash and shop flows give no exceptions; every rule is broken in a copy of the database and caught on that order only.
- **Live checks:** `check-deployment.mjs` 10/10, services active, three changed files identical to `master`, ledger unchanged, backup verified. The first version of the new report, run read-only on live data before the release: 3 captains, 0 exceptions.
- **Known limits:** a merchant commission changed equally in both books, or a credit with both entries deleted, leaves nothing saved to compare with. Invitations stay closed.

## Captain restart and lost replies · OPPO CPH2127 · 22 December 2026

QA build of 1.1.19 against a test server, through a relay that cut chosen replies after the server had saved the change.

| Step | Fault | Result |
|---|---|---|
| Arrived at pickup | App killed 1.5 s after the tap; the reply had already arrived | Reopened on the right step |
| Parcel picked up | Reply cut twice | The app recovered by itself, with no error |
| Handover, ₪20 | Reply cut twice, then the app killed | One completed order, ₪20 collected, one ₪3 commission, 0 exceptions in the shift report |

- **Not covered:** accepting a job with its reply lost (no job was offered near the phone; `tests/cash.test.mjs` covers the server side), and a captain signed in on the published 1.1.19.
- **Found and fixed in #361:** the pale flash and the cut address line. The phone caught one pale frame; later launches could not tell the old page from the new one, so the proof is the Chromium frame measurement. The address line is proven by a layout test, not yet seen on the phone.

## Release `2ab332b0` · 22 December 2026, 20:06 UTC

- **Scope:** PR #360 (cash report in the package) and PR #361 (map and sheet). No server code change; the APK stays 1.1.19 `vc78`.
- **Tests:** CI green; full suite 290/292 on the sandbox (`audit-gate` and `azure-infra` fail only there).
- **Live checks:** in `docs/operations/deploy.md`. Invitations stay closed.

## Wind 5 unified branch consolidation & remote verification · 27 December 2026

> **Historical checkpoint (`1.1.21`).** Kept as recorded. The current candidate is `1.1.22`; see the [28 December checkpoint](#wind-5-navigation-bar--1122-baseline-checkpoint--28-december-2026).

- **Branch & lineage:** `codex/wind5-quality-1226`, merged cleanly with Wind 4 `origin/master` (`184880a3`, incl. PRs #379 and #380) at `afa7d658`, with **2,035** files (`2,020` tracked at `afa7d658` + `15` new product/art/test files in the consolidation commit, superseding the incomplete 1,223-file `8e8cd332` archive and restoring all 30 OSRM, locality, pricing, Bicep, backup/restore, and operational scripts natively via Git).
- **Integrated scopes:**
  - Wind 4→5 consolidation: canonical Wind 5 ("the sign": `#F3F5FA` ground, `#0D1730` ink, `#143FC4` cobalt, `#FFC72C` yellow, IBM Plex Sans Arabic `WindSans`) + Wind 4's pre-rendered 3D service models in Wind 5 colors (`assets/art/service/{bag,car,parcel}.webp`, `scripts/art/services.sh`), 48dp grip, `auth-hills`, welcome landscape polish, `map-provider-boundary` inset `ScrollView`, and `map-accessibility` two-label solver.
  - Rescued uncommitted edits from `C:/w/wind-1225-integration` (8 files: 4 fixes + tests): atomic captain decline (`DELETE` + PG `FOR UPDATE` + SHA-256 `reasonHash` + legacy replay guard in `server/domain/captain-review.ts` + `tests/captain-review.test.mjs`), RFC `acceptsEncoding()` (`q=0` overrides `*`, blocks `other-gzip`) + `Vary: Accept-Encoding` in `server/main.ts` (+ `tests/map-cache.test.mjs`, `tests/weak-network.test.mjs`), single identical transport retry guard in `scripts/lib/parcel-lifecycle-evidence.mjs` (+ `tests/parcel-lifecycle-gate.test.mjs`), and trailing-whitespace cleanup in `tests/captain-signup.test.mjs`.
  - Dot's accepted 11+4+runner stack + 5 prior Helium-approved fixes (`native-push-navigation`, `_layout.tsx` `recoveryGate`, `book.tsx` sync `pinPointRef`, `pin-sheet.tsx` mid-drag reset, `map.html` `failed` latch + per-source `retryTiles`).
  - All 5 SHA-256-verified Second-Dot Lanes A–E (`src/model.ts` unrounded `perSeatPrice` / `recommendedPrice ?? price`, `src/place-normalize.ts` & `src/place-suggestion.tsx` unmount/session-revision guard, `src/driver-presence.ts` post-read `epoch` & `offline(epoch)`, `src/merchant-offline.ts` / `src/merchant-orders.ts` freshness + `server/domain/shop.ts` Buy Again cleared-modifier-group `hadVariant` fix, `src/app/support.tsx` sync `sending` fence + StrictMode-safe `mounted` + `sendSeq` `finally` fix).
  - Wind 4→5 anti-slop UI/a11y/map fixes: `Banner` 320dp/200% column stack (`src/wind-kit.tsx`), Day/Night star contrast (`7.10:1` / `10.82:1` in `src/app/order/[id].tsx` & `src/order-plates.tsx`), `pin-layout.ts` `SLOT = 48` + `horizontal` safe-area subtraction (`safeWidth >= 480`), `book.tsx` moving `pinPhone`/`pinWebsite` into vertical `ControlStrip` + `mapFailed` slot reclaim, `pin-sheet.tsx` kit `<Skeleton />`, `ui.tsx` `TabBar`/`SideRail` pill/padding fixes, `public/map.html` RTL `dir` + idempotent `wireCredits()` + exact LF CSP `sha256` (`3cagjrEBOY0YWEctlA/m7j1FwSzbxl4yfZjvy+k24tw=`), and unified design docs (`GEMINI.md`, `docs/INDEX.md`, `DESIGN.md`, `SKILL.md`, `SYSTEM.md`, `COMPONENTS.md`, `MAP.md`).
- **Execution host & runtime:** existing SSH Docker sandbox `sbx_001m7sknp49sr4g8bytx182r0z2` (`dnfo0d`), remote workspace `/home/agent/workspace/wind-unified-1227`, prepared **Node `v24.12.0`** (`/home/agent/node24/bin/node`), **PostgreSQL `18.6`** (`postgis/postgis:18-3.6`, `PGPORT=55473`), **Chromium `134.0.6998.35`**. Zero local builds, tests, Docker Desktop, WSL, or emulators run on the owner's PC.
- **Software, design, contract & persistence gates (all exit 0):**
  - `node scripts/design-check.mjs` (`484` explanations, `9,977` words, `87` reason lines; catalogue `16,297/16,460`, push `584/585`, web worker `364/366`; `docs/design/text-budget.json` unchanged).
  - `tests/design-tokens.test.mjs`, `tests/design-budget.test.mjs`, `tests/design-theme.test.mjs`, `tests/type-face.test.mjs`, `tests/design-rtl-motion.test.mjs` PASS.
  - `tests/native-runtime.test.mjs` (`native runtime 1.1.21 matches its record`, hash `924b7a4a782cfeb4eb97f4bceafc93831008045eed3dfe2f7e35ca6672b20bb6`), `tests/dependencies.test.mjs`, `tests/dependency-security.test.mjs` (`8/8`) PASS.
  - `npm run lint` (`expo lint`) and `npm run typecheck` (app + server) PASS (0 errors).
  - `node scripts/run-tests.mjs --list`: **318 unique entries** (0 orphans/duplicates). Full 318-suite matrix on Node `v24.12.0` + PostgreSQL `18.6` (`PGPORT=55473`): **`318/318` PASS** (`317/318` initial pass + clean `rm -rf .expo` rerun of `runtime-dependencies.test.mjs` PASS — initial failure diagnosed as symlinked `.expo/api-runtime` reuse from an earlier run).
  - `node scripts/check-contracts.mjs` (`4/4` suites: `91` installed + `208` additive endpoint boundaries, `21` transitions, `176` exchanges) PASS.
  - `node scripts/check-persistence.mjs` on `postgis/postgis:18-3.6` + Node `v24.12.0`: all 60+ PG persistence suites PASS (including `pg-import`, `pg-upgrade`, 100-contender cross-process claims, shop flow/variants/media, email/Firebase, support inbox, booking replay races, database logging; `runtime-dependencies` passed cleanly after `rm -rf .expo`).
- **Browser, geometry & visual PNG verification (Node `v24.12.0`, Chromium `134.0.6998.35`):**
  - Clean Docker Expo web export (`expo export -p web --max-workers 1 --clear`, `1,175` modules) PASS.
  - `node scripts/check-remake-hit-fixture.mjs` PASS; `node scripts/check-current-area-tile-paint.mjs` (`36/36`) PASS.
  - `node scripts/check-real-user-ui.mjs --no-build`: **`248/252` stages PASS** with **`0` overlaps, `0` obstructions, `0` crushed maps, `0` horizontal clips, `0` duplicate cancels, `0` behavioral failures, and `0` runtime/5xx errors**. Sole 4 failures (`REMAKE_RESIZE`, down from `12/32` red) are paint #1 of `711×1138 → 375×669` (`03e-remake-375-peek` and `03e-remake-375-200pct-peek`, AR & EN: `map has not reported a loaded base tile`).
  - Direct inspection of 9 rendered AR & EN PNGs (`ar-01-home-peek`, `ar-01-new-home-200pct`, `ar-02-book-trip-peek-390`, `ar-02c-book-pin-parcel-fresh-390`, `ar-02c-book-pin-parcel-fresh-320`, `ar-03a-order-searching-offers-peek`, `ar-00d-auth-signin`, `en-01-new-home`, `en-00d-auth-signin`) confirmed crisp Wind 5 palette/typography + Wind 4 3D service models, zero clipped Arabic dots, zero overlaps at `390dp` & `320dp`, clean Auth hills sign panel, and clean `48dp` grip. Non-blocking pre-existing observation: `ProfileMark` (`26×26` square) slightly clips its Arabic initial under browser CSS 200% zoom.
- **Independent read-only reviews (Gemini Helium `ge120` & `stbzu`, `xhigh`, `full-access`):**
  - Scope 1 (server, money, auth, rescued fixes, Lanes A–E, support): **`APPROVED`** by `ge120` and second-reviewed **`APPROVED`** by `stbzu`.
  - Scope 2 (UI, map, design system, design docs, `support.tsx` StrictMode fix): initial `stbzu` review caught blocking `Banner` 320dp/200% overflow -> fixed -> fresh `stbzu` recheck returned **`APPROVED`**.
- **PR & workspace hygiene:** verified private PRs `#15`, `#16`, `#17` (`osama-2000236/wind`) as ancestors of `184880a3` and closed all three (`[]` open PRs on public and private repos); removed 38 clean merged historical worktrees, pruned metadata, deleted 227 merged local branches (`git branch -d`), and archived 5 stray root files into ignored `.scratch/root-strays-1227/`.
- **Explicit open gates (`HOLD` remains in force):**
  1. `RG-04`: 4 paint-1 `REMAKE_RESIZE` `windBaseTile` frames on `711×1138 → 375×669` (AR & EN).
  2. `RG-06A/B`: not run on this head — PostgreSQL 16 legacy parity (`check-postgres-legacy.mjs`), physical storage-refusal proof, load/soak (`scripts/check-load.mjs`), `npm run check:audit` (separate from `dependency-security` `8/8`), and disposable backup/restore/rollback deployment dry run.
  3. `RG-07`: candidate-bound signed `1.1.21` APK build, manifest/signer/SHA-256 verification, and D01–D15 walk on physical OPPO `CPH2127` (never an emulator).
  4. `RG-08A/B` & `RG-09`: approved staging provider/alert delivery, controlled parcel field walk, and runbook rollout (`docs/operations/deploy.md`). No production deployment occurred.

## Wind 5 five-wave checkpoint

> **Historical checkpoint (`1.1.21`).** Kept as recorded. The current candidate is `1.1.22`; see the [28 December checkpoint](#wind-5-navigation-bar--1122-baseline-checkpoint--28-december-2026).

27 December 2026. **HOLD** on draft [PR #382](https://github.com/osamaabujarad45-jpg/wind/pull/382). Reconcile the release tree and rerun changed gates before promotion.

### Verified baseline for the five waves

The integrated 17-file patch on `0284c1fea3019493a429da0c8fe746f2758cc400` became `c488e835aead75d6052665eaa77bb14734890ec5`. The staged binary diff matched the overlay SHA-256 `d61546804e8297032fa6fc9cf52bf0dead762728633ce491cd20adda5484b69a`. These checks used the source overlay or unchanged inputs from its constituent patches. Keep them separate from clean merged-archive acceptance. Evidence is private under the isolated SSH Docker workspace `wind-waves-0284c1fe-0146/logs` and the corresponding untracked local run directory. The worker used Node 24.12.0, single-job scheduling, timeouts, bounded CPUs and memory.

- **Map and UI.** Updated the canvas and redrew cached tiles on resize and the last instant sheet adjustment. Keep the actual settled-render test. Fixed the sheet rim, large Arabic initial, badge and banner layout and stale or duplicate support pagination. The Chromium run passed all 252 original stages and four new tablet stages, with no reported geometry or runtime findings (`fullui2`). The hit fixture and 36 synthetic tile controls ran successfully (`hit`, `tile2`). Delayed, empty and failed tiles are negative controls. A settled flag cannot prove complete physical display coverage. No Shop reorder defect was reproduced.
- **Automated.** Lint, app and server typechecks, 318 registered suites, four contracts, design budget, tokens, native runtime and Bicep 0.48.1 passed. Readiness passed with default services, parcel only and parcel/ride/shop after waiting for the signed-in Home identity. Corrected the sandbox's prepared package links, verified eight vendor destinations and copied 14 lock-matching runtime packages into this workspace. The packaged API booted twice outside the checkout. See `pinnedmatrix`, `materialize`, `ready1b`, `ready3b` and `readydefaultb`.
- **Storage and load.** PostgreSQL 16.4 passed 22 legacy cases. PostgreSQL 18.6 with PostGIS 3.6 passed the persistence runner including its legacy lane. Sidecars were separate and removed. Mixed booking p95 was 161.18 ms for 684 requests at up to 30-way concurrency. The 2,500-order soak recorded 3,000 booking requests with p95 121.77 ms and exactly one durable booking per order. No request errors or timeouts. Audit reported 11 moderate, zero high and zero critical. See `pg16`, `pg18`, `load`, `soak`, `soakp95` and `auditfinal`.
- **Recovery.** Read-only storage and SQLite query-only checks refused writes. Process kills immediately before and after commit converged on one order and one command after retry. A populated schema-3 copy with nine users and eleven orders passed integrity and foreign-key checks. These drills leave a physical mid-write interruption and end-to-end VM rollback unverified. The isolated package rehearsal replaced an earlier symlink-dependent archive. Its diagnostic tarball SHA-256 was `9d36521bb0d477343eace8f15f4f2f809a45acf022e9e3a5bd2fcaf99080f176`, with 14 real runtime package directories, zero symlinks, schema 3 readiness and HTTP 200. See `cuts`, `dr`, `packfixed` and `design`.
- **Physical OPPO CPH2127.** All 36 Chrome stages passed. Reviewers inspected all 23 Arabic and English PNGs. Native acceptance remains separate. The installed 1.1.20 and EAS reported version code 80, while the public APK was 79. Recheck before building and use at least 81. Verify each QA package against the independent installed QA certificate, revision, run ID and APK digest. Preserve the production install.
- **Staging and release.** The corrected diagnostic package completed a synthetic parcel journey with five discarded replies, replay, cross-customer isolation and zero unexplained agorot (`verifiedfield`, `verifiedcash`). Neither accessible Wind profile identified a staging provider and designated recipient. Production remained read-only at release directory `20261226112557`. All four services were active. At 03:00 UTC the backup service reported a successful off-VM upload. Independent blob metadata access was unavailable. No external delivery, rollout or post-release acceptance is claimed.
- **Review.** Independent Codex Hub GPT 6.3 Astra reviewers approved the UI, readiness, phone QA and combined patches after the readiness and phone findings were resolved. This covers the feature changes only. Separate reviewer routes remain required for restricted release gates.

### Active-journey, Night glare & hands-on OPPO app study update (`bb78db1e`) · 27 December 2026

> **Historical checkpoint (`1.1.21`, `bb78db1e`).** Kept as recorded. The current candidate is `1.1.22`; see the [28 December checkpoint](#wind-5-navigation-bar--1122-baseline-checkpoint--28-december-2026).

- **Committed & pushed:** `bb78db1ed3f4bedc02bcaa7c6651f3212907ccb9` on `codex/wind5-quality-1226` (PR #382 remains **HOLD**). Exact reviewed diff SHA-256: `6CF24DA16E84B6D169D57EBED1946F474491DAA68198CF028C6E635F0193C2BC` (21 files).
- **Changes verified:**
  - Active journey focus mode (`public/map.html`, `src/app/order/[id].tsx`, `src/scene-map.tsx`, `src/route-preview.tsx`, `docs/design/system-2026-12/MAP.md`): captain street-level lookahead along trimmed OSRM approach, rider car+next-stop framing, POI/airport and inactive-stop suppression only during focus, full restoration on pan/zoom exploration, stale/off-route, or scene switch; LF CSP `sha256` verified (`OQRAT35o3Oh5f6bM6IvCawaFKY/xtskWZGpVz4fvhoc=`).
  - Road geometry accuracy (`src/map-math.ts`, `public/map.html`, `src/google-map.web.tsx`, `src/route-map.native.tsx`, `scripts/check-real-user-ui.mjs`): `fromDriver` always projects onto the road instead of prepending raw off-route GPS fixes as straight-line shortcuts; visual gate uses real Ramallah–Nablus corridor geometry (`scripts/screens-routes.json`, `53.6 km`).
  - Bounded `useRoad` ETA cache-boundary reload (`src/road.tsx`, `tests/road-approach.test.mjs`): passes `monotonic` consistently in `lapsed` and retries free OSRM reload up to 3 times at 1,500 ms intervals if a conservative round-trip anchor queries just before server cache expiry, clearing immediately on recovery (never touches paid Google routes).
  - Glare-free Night surfaces (`src/parts.tsx`, `src/app/driver/earnings.tsx`, `src/profile-row.tsx`, `src/shop-pictures.tsx`, `scripts/screens.mjs`): Night filled tiles/tabs/awning stripes use `colors.onSignSoft` (`#CBD8FF`, `9.08:1` AAA contrast with `colors.signDeep` `#132A78`) instead of pure `#FFFFFF`; `scripts/screens.mjs` rejects Day ground at any size and `>=32px` Day surfaces while permitting `<32px` `colors.night.onSign` marks (`StopMark`), and opens the collapsed `doorLater` handover sheet before filling the delivery code.
- **Executed verification (remote SSH Docker `sbx_001m7sknp49sr4g8bytx182r0z2` / `dnfo0d`, Node `v24.12.0`, Chromium `134.0.6998.35`):**
  - Focused unit suites (`road-approach`, `map`, `map-place-hygiene-p1`, `booking-map-feedback`, `map-host-3d`, `map-security`), `npm run lint`, `npm run typecheck`, `node scripts/design-check.mjs` (0 text-budget growth), `git diff --check`: ALL PASS (exit 0).
  - 8/8 AR & EN active-journey replay (390 day/night, 320 night 200%, 711 day, captain & rider, 1,249-point Ramallah–Nablus geometry, drag & Recenter): PASS.
  - All 8 Night screens × AR & EN (`16/16` PNGs + Driver UI & presence checks): PASS; 6 rendered AR/EN Night PNGs visually inspected (`account-night`, `driver-earnings-night`, `driver-order-night`, `driver-jobs-night`) with zero glare, zero overlaps, and crisp Arabic final `ي` dots.
  - `npm run test:real-user-ui`: **`256/256` stages PASS** (`0` overlaps, `0` obstructions, `0` crushed maps, `0` behavioral/runtime errors); `check-current-area-tile-paint.mjs` (`36/36`) PASS; `check-remake-hit-fixture.mjs` PASS; `check-web-fonts.mjs` (`4/4` `IBMPlexSansArabic` weights identical pixels) PASS; `check-scenarios.mjs --no-build --parcel-lifecycle` (`6/6` AR+EN) PASS.
  - Open Wave 2 follow-ups reproduced on `bb78db1e` (queued in `W5-R1`): `check-scenarios.mjs` passed 24 scenarios then timed out at `map download recovery` (`Map could not load — Try again`); `check-customer-location.mjs` timed out waiting for `'What would you like to send?'` (parcel-default locator drift on Wind 5).
- **Independent review:** Read-only review by Gemini Helium (`antigravity_2` / `stbzu` Pro, `high`) returned **`APPROVED`** on exact diff `6CF24DA1…` with 0 blocking findings (4 minor non-blocking notes recorded).
- **Physical OPPO `CPH2127` hands-on app study baseline (`W5-S1` complete, `W5-S2` in progress):** Verified device (`720x1600`, `320dpi`, `ps.wind.app` `1.1.20` vc80 untouched, Chrome untouched), installed 8 study apps cleanly (`com.waze`, `com.comuto`, `com.ubercab`, `com.ubercab.driver`, `com.careem.acma`, `sinet.startup.inDriver`, `com.wolt.android`, `com.talabat`) alongside `com.google.android.apps.maps` and `ps.baydar.app`, captured live inside-app screens (Google Maps route preview/live turn-by-turn nav/PiP, Waze quick chips/hazard report/GPS-loss, Talabat 3D categories/out-of-area/far-GPS guard/store list/storefront/Group Order/menu grid, BlaBlaCar country/auth gate) in untracked `.scratch/oppo-app-study/`, and recorded the initial `ADOPT`/`ADAPT`/`REJECT` pattern ledger in `tasks/plan.md`.

### Wave 2 candidate: map weight, short windows and gate repairs · 27 December 2026

Base `d5840ea6`. PR #382 remains **HOLD**. Checks ran on Node 24.12.0 in the remote Docker sandbox.

- **App.** Arabic stop pins stay on screen (`.stop` no longer overrides MapLibre's position). The map label font keeps all 170 characters at 14,804 B (was 22,024 B). The searching sheet fits state, wait and Cancel under 440 dp of visible height. The admin side rail scrolls on a short window. Bottom-bar labels use the regular weight, which saves a 37 KB font on a cold Home.
- **Gates repaired.** `check-scenarios.mjs` aborts the map download on the context before login, so the service worker cannot hide it. It sends a fresh position before the driver accepts, because the app drops fixes older than 30 s (one failed run had a 34 s old fix). The test car then keeps street pace: it waits 8 s before a 122 m step, because the server rejects an impossible jump, and each GPS wait allows 40 s for the 15 s stationary cadence. The order fixture carries a fresh `updatedAt`. Three later runs failed on these test faults before the final pass. Send Another now reads the copied form before typing and submits a second buyer on it. `check-customer-location.mjs` follows the parcel service and the current footer label.
- **Passed.** Lint, app and server typechecks, design check, 58 test files that read the changed sources, customer location browser gate, `test:real-user-ui` **256/256** with 0 findings, and `test:scenarios` **39** passes with exit 0 on the committed script. Labelled cold Arabic route: **329,329 B** of 330,000 B; browse session: 313,869 B.
- **Open.** `check-a11y.mjs` runs again on Wind 5 colours and is **not passing**. It reports focus rings on text fields (the ring is on the field frame, which the check does not read), focus order on the three booking forms, and clipped text on Order Again and the account initial. Triage and fixes are the next slice.
- **Review.** Gemini 4 Neon on two accounts asked for changes twice; every finding was fixed. A third Neon review returned **APPROVED** on the app diff, and two short Neon reviews **APPROVED** the later test timing edits.
- **Environment.** The sandbox disk had under 1 GB free, so the server refused photo uploads by design. The accessibility gate now keeps its temporary files on `/tmp`.

### Wave 3 slice: accessibility, Arabic marks and the red CI · 27 December 2026

Base `1f71325a`. PR #382 remains **HOLD**. Checks ran on Node 24.12.0 in the remote Docker sandbox.

- **App.** The empty pickup keeps its locate button while the field has focus on the web, so Tab no longer skips it. Place names on the route plate and the account initial are not cut at large text. The map label font has its Arabic vowel-mark positions back (`mark`, `mkmk`); Wave 2 had dropped them and marks were drawn in the wrong place. A 3,000-word pixel comparison shows no difference from the full font. Unused MapLibre style rules pay for the extra bytes.
- **Accessibility gate.** It now names the control in each finding, reads the focus ring on a text field's frame only when the ring is visible and differs from the field at rest, and waits for the layout to settle after enlarging text.
- **CI.** `6df08be5` was pushed without a run of the whole suite, and two tests that described the old merchant screen failed. Both are updated. The whole suite now runs before each push.
- **Results.** `check-a11y.mjs` **272 of 272** views with 0 findings (16 misses before). `test:real-user-ui` **256/256** with 0 findings. `test:scenarios` **39** passes, exit 0. Customer location gate, lint, app and server typechecks and the design check pass. Labelled cold Arabic route: **329,818 B** of 330,000 B; browse session: 312,538 B. The unit suite passed 317 of 320 files in the sandbox copy; `rea-harness` and `azure-infra` passed after filling gaps in that copy, and `audit-gate` cannot run there because its `node_modules` is a link, so CI decides it.
- **Review.** Gemini 4 Neon asked for one change, which was made. A second Neon review on another account returned **APPROVED**.

### Wave 3 slice: cash report, expired offers and installed apps · 27 December 2026

Base `65dd6702`, code head `b71fe3d4`. PR #382 remains **HOLD**. Checks ran on Node 24.12.0 in the remote Docker sandbox.

- **Shift cash report.** `scripts/shift-reconcile.mjs` counts a reversed cash payout once and reports a reversal only when driver, amount and event match. A seeded 216-order day covers it (`tests/shift-reconcile-day.test.mjs`).
- **Expired offer (D-1, Claude Duet).** An offer that has expired no longer keeps a search quiet for other captains (`server/domain/open-search.ts`).
- **Installed apps (D-2, Claude Duet).** `tests/installed-clients.test.mjs` replays 24 actions each from the published 1.1.19 and 1.1.20 sources against today's server. The fixtures regenerate byte for byte from the release commits.
- **Results.** The unit suite passed 321 of 322 files. `audit-gate` cannot run in the sandbox copy, because its `node_modules` is a link, so CI decides it. Lint, app and server typechecks and the design check pass. The D-1 offer cases also pass on PostgreSQL 18. No browser gate ran for this slice: it changes no screen.
- **Review.** Cash report and D-1: **APPROVED** by GPT 6.3 Astra and Gemini 4 Neon. D-2: **APPROVED** by Neon.
- **CI.** All checks on `65dd6702` passed, including `audit-gate`.
- **W5-R1 at that time.** The new 711 px cut-text check could pass without measuring any label, so it was held back. It is corrected in the next slice but one.

### Wave 3 slice: honest road reports and arrival minutes · 27 December 2026

Base `304d9266` (all CI checks passed), code head `b360f732`. PR #382 remains **HOLD**.

- **Road status.** A road between towns with no fresh report from every checkpoint on it reads "No recent reports", not "Open". A silent checkpoint takes nothing from a confirmed closure. The response keeps its shape for 1.1.19 and 1.1.20. Written by GPT 6.3 Astra.
- **Arrival minutes.** `GET /api/route` could return minutes with no ETA when a cached route expired within the same request, and apps read those as current. It now routes again once, and answers `route_unavailable` rather than bare minutes. A first version sent `minutes: null`; it was dropped because the published apps would show "0-2 min".
- **Results.** The unit suite gives the same result as the slice above: every file passes except `audit-gate`, which CI decides. Lint, app and server typechecks and the design check pass. The Roads screen passes the accessibility gate in both languages, Day and Night, with and without reports, and both screenshots were read.
- **Review.** Gemini 4 Neon asked for changes, which were made. A second Neon review on another account returned **APPROVED**.
- **Open then, fixed in the next slice.** A checkpoint was linked to a road when it listed either end town, so one closure near Ramallah marked every Ramallah road closed. This is older than Wind 5.

### Wave 3 slice: cut text, closures on their own road, and the cash ceiling · 27 December 2026

Base `0f043e9f` (all CI checks passed), code head `ef8822b2`. PR #382 remains **HOLD**.

- **Map paint and cut text (W5-R1, Claude Duet, GPT 6.3 Astra and the lead).** Each of the 32 resize paints is reported, with every failure in it. The 711 px check now fails when it measures no label, and finds text lost between edges, in nested text and under a partial cover. The earlier 258/258 included two captain stages whose text check could pass without measuring anything. This one does not: **258 of 258** stages, **32 of 32** paints, 0 errors at `3ba86844`. The later commits change no screen.
- **Closures on their own road (GPT 6.3 Astra and the lead).** A checkpoint now affects a road when it lists both end towns, or when its pin lies within 200 m of the usual road between them. The usual roads load in the background one at a time and refresh after six hours. A reader never waits for the router.
- **Limit.** Six of the 11 pilot checkpoints list one road end or none, so they depend on that line. Until it loads, or if the router's usual road goes another way, their closure does not appear on the town-to-town board. The road then reads "No recent reports", never "Open", and the checkpoint list still shows the closure. Listing both towns on a checkpoint removes the dependency. Which roads the live router picks was not checked.
- **Offers above the cash ceiling (DOT-6, Dot).** When an operator lowers the ceiling, a captain's offer above it is hidden and no longer keeps the search quiet; accepting it was already refused. Raising the ceiling shows the same offer again. The offer cases pass on SQLite and PostgreSQL 18.
- **Results.** The unit suite passed 321 of 322 files at `ef8822b2`; `audit-gate` cannot run in the sandbox copy, so CI decides it. A first run found that the ceiling took a full order page to 26 SQL statements against a limit of 25. The ceiling is now read with the offers, and the limit is unchanged. Lint, app and server typechecks and the design check pass.
- **Review.** Cut text and closures: **APPROVED** by Gemini 4 Neon, closures after three requested changes. Cash ceiling: **APPROVED** by GPT 6.3 Astra and Gemini 4 Neon on two routes, including the last change. Two of Astra's first findings were disputed; a second Astra review agreed they were not faults.

### Wave 3 slice: no early no-show, and the expected stop label · 27 December 2026

Base `ded5d44a`, code head `c356a312`. PR #382 remains **HOLD**.

- **No-show (G-1, Claude Duet).** The five free minutes, and the rider's one two-minute extension, now start at the later of the captain's arrival and the booked time. Before, a captain who came early could report a no-show before the rider was due. The published apps count down to the server's time, so they need no update. The captain's card says "free waiting" instead of "5 free minutes", because an early captain waits longer.
- **Expected stop label (found by Dot).** The 711 px check accepted any stop label in view. It now needs the one it is looking for. A screen run that stops early keeps its partial report.
- **Results.** The unit suite passed 321 of 322 files at `62229d0f`; `audit-gate` cannot run in the sandbox copy, so CI decides it. The commits after that change only the screen check, its helper and their test, which pass on their own. The ride wait cases pass on SQLite and PostgreSQL 18, and fail when the fix is removed. Lint, app and server typechecks and the design check pass. The full screen gate passes at `3a56f1e9` with the stricter label check: **258 of 258** stages, **32 of 32** paints, 0 errors.
- **Review.** No-show: **APPROVED** by Gemini 4 Neon after one test correction, and separately by Dot. Screen check: **APPROVED** by Gemini 4 Neon.
- **Not proved.** Nothing in this slice ran on a phone. The partial report has not been tried with a run that really stops early.

### Wave 3 slice: the captain's cash limit in offers, and the kept delivery fee · 27 December 2026

Base `2f45c50a`, code head `4592ba8e`. PR #382 remains **HOLD**.

- **Offers over the captain's cash limit (DOT-8, Dot).** A customer no longer sees an offer that would take its captain over the cash limit; accepting it was already refused. The offer list and the accept check use one shared calculation, and the order page needs no extra SQL statement.
- **Limit, older than this slice.** The list considers the 20 cheapest offers on an order. If all 20 belong to captains over their limit, a 21st valid offer stays hidden.
- **Kept delivery fee (DOT-8, Dot).** When a captain releases a shop order or is blocked, the order keeps the delivery fee the customer confirmed, even if the price ceiling was lowered since. Rides and parcels are unchanged.
- **Screen check report (found by Dot).** A run that failed while starting left the last passing report in place. Each run now replaces it at once, with a run id, start time and revision. With a real passing report in place, a forced browser start failure exited 1 and left only the unfinished report.
- **Results.** The unit suite passed 322 of 323 files at `4592ba8e`; `audit-gate` cannot run in the sandbox copy, so CI decides it. The offer cases pass on SQLite and PostgreSQL 18. Lint, app and server typechecks and the design check pass. The full screen gate was not repeated, because no screen changed.
- **Review.** Cash limit and delivery fee: **APPROVED** by Ember 1.1 and Gemini 4 Neon on two routes. Screen check report: **APPROVED** by Ember 1.1.
- **Not proved.** Nothing in this slice ran on a phone.
- **Web build behind a screen result (found by Dot).** `--no-build` could reuse an older web build. The check now reuses one only when the app's files, build settings, API address and the built files all match the build's receipt; otherwise it rebuilds. At `b4fbb6d6` the full screen gate refused a build without a receipt, rebuilt it and passed: **258 of 258** stages, **32 of 32** paints, 0 errors. A second start on the same files reused that build. **APPROVED** by Ember 1.1 after three requested changes. The unit suite passed 322 of 323 files at that commit (`audit-gate` is decided by CI).

### OPPO walk of the 1.1.21 test app, in progress · 27 December 2026

> **Historical checkpoint (`1.1.21`).** Kept as recorded. The current candidate is `1.1.22`; see the [28 December checkpoint](#wind-5-navigation-bar--1122-baseline-checkpoint--28-december-2026).

Debug-signed customer test app from `bbcd32b2`, APK SHA-256 `04afadbf28fdd069ca0cfa7f7b3b8bc5b2cd818c7183042dd7602e31df4bf37d`, on the OPPO CPH2127 (Android 12, Arabic) against an isolated test server. The published 1.1.20 on the phone was not touched. This is not the release-signed app.

- **Works:** update from 1.1.18 with the sign-in kept, home, map tiles, destination list, pin, price, booking a ride, the road line, the cancel step, roads, orders, account, and reopening an active ride after a forced stop.
- **Found:** a one-pixel strip of map shows on both sides of the bottom sheet, and a town can read "0.0 km" away. Not fixed yet.
- **Not tested yet:** captain and admin apps, a ride with both phones' roles, sending, shop, background location, lost connection, TalkBack, and 200% text on the phone (the OPPO refuses that setting over the cable).

## Wind 5 navigation-bar & 1.1.22 baseline checkpoint · 28 December 2026

Release remains **HOLD**. This checkpoint closes no release gate.

- **Baseline.** Base commit `3d1eb38f` on `codex/wind5-quality-1226`. Draft PR #382 passes its four CI checks (`validate`, `verify`, `persistence`, `image`) on that commit, which still carries `1.1.21`. The `1.1.22` candidate was built and checked as a change on top of it, then committed as `211a15e0`. The CI result above does not cover it. It sets `CLIENT_BUILD = 10122` and the clean-lockfile native-runtime hash `c00c66fc322a0493d2056467b6c5bd94766a619a80a333650961834ef422bd8d`.
- **Android navigation bar.** The native plugin `plugins/with-navigation-buttons.js` now owns the bar's colours (with `src/theme-context.tsx`, `app.config.js` and `app.json`). Day and Night match on the physical OPPO `CPH2127` (Android 12, verified per session). API 24–25 is covered by source and compile checks only.
- **Other fixes.** The map strip beside the bottom sheet, the "0.0 km" search distance (now hidden under `0.05 km`) and the captain's Night decision sheet.
- **APK on the phone.** Signed QA driver app `ps.wind.app.testdriver` `1.1.22`, version code 1, SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849`. This is not the release-signed `vc81+` build that `RG-07` needs.
  - **Runtime hash differs.** The local build record lists native-runtime hash `a66a492f64173638b4d00044d0315d58d9e32d93c08490d9a81ed707bc583428` for this APK, not the committed `c00c66fc…`. Rebuild from the committed candidate before using it as `RG-07` evidence.
  - **Signer needs a recheck.** That record gives `fac61745dc0903786fb6f899b8332667591033b9c`, which is 41 characters and so not a complete digest. Earlier QA builds record `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`, with the same start and end. Read the signer from the APK again.
- **Checks.** In the remote Docker sandbox `sbx_001m7sknp49sr4g8bytx182r0z2` (Node `v24.12.0`, dependencies matching the lockfile): `design-check`, `design-tokens`, `native-runtime` (`1.1.22`), app and server typechecks, `expo lint`, and the focused suites `theme-context`, `captain-night-slice3` (12/12), `trip-search-race`, `booking-map-sheet`, `map-sheet-closed-web`, `design-budget`, `design-rtl-motion` and `type-face` passed. The full unit suite and screen gate are not recorded for `1.1.22`.
- **Review.** Navigation bar: **APPROVED** by Codex Hub `gpt-6.3-astra` (`high`, `priority`). OPPO polish: **APPROVED** by Codex Hub `gpt-6.3-astra` (`medium`, `priority`). Clean-lockfile `native-runtime.json` hash (`c00c66fc…`): **APPROVED** by Ember 1.1 (`max`).
- **Open gates.** `RG-04`, `RG-06A/B`, `RG-07`, `RG-08A/B` and `RG-09`.

## Full review, fixes and integration · 28 December 2026

Branch `lead/integration-1228` on `20092d6a`. Release remains **HOLD**. This entry closes no release gate.

- **Scope.** Six read-only audits, then fixes: backend, money and permissions (`BE-01`..`BE-12`), persistence (`PS-01`..`PS-06`), maps (`MP-01`..`MP-12`), client state (`CL-02`..`CL-06`), Wind 5 screens and accessibility (`W5-01`..`W5-18`), and the RG-06A/B storage and recovery drills.
- **Found by the final checks.**
  - On a 360 × 620 phone the closed sheet left 62 px, so a live order vanished from Home. `liveStripForm` now picks the largest form that fits; a unit test covers 0 to 260 px at 100, 130, 150 and 200% text.
  - The first version of `MP-01` waited two frames before framing the route after a resize. `check-real-user-ui` then passed 24 of 32 paints; `20092d6a` passed 32 of 32 on the same machine. The refit is immediate again.
- **Unit and static checks.** 323 of 326 suites pass at `cb24e08b` on a LambdaTest Linux machine, with design check, app and server typechecks and lint. `subscription-migration`, `database-logging` and `azure-infra` need a database or Bicep that machine lacks; they pass in the Docker sandbox at `2b5333dd`. `shop-media` failed once there: the machine drops its own local connections (a bare Node server failed 11 of 80 runs), and the suite passes 40 of 40 in the sandbox.
- **PostgreSQL** (at `023ecd2e`; no server file changed after it). PostgreSQL 18: 80 suites and the persistence run pass. PostgreSQL 16: 78 pass; `db-persistence` and `pg-import` fail there because they need version 18.
- **Browser.** At `cb24e08b`: `check-real-user-ui` **258 of 258** stages, **32 of 32** paints, 0 overlaps, 0 errors. At `4a751de5`: terminal access and every screen capture in both languages pass. At `ba14dc76`: Home at 360 × 620 passes at 100 and 200% text. `check-scenarios` passes on the integrated code before the last map change; its repeat is recorded on the pull request.
- **Review.** Integration delta: **APPROVED** by Gemini 4 Neon and by Codex Hub `gpt-6.3-astra` (high), two routes. Home strip and map refit: **APPROVED** by Codex Hub `gpt-6.3-astra` after requested changes.
- **Not proved.** No trip on the OPPO with this build: the new customer and captain test apps install, but T3's device control refused to open the phone. No signed release app, TalkBack walk, staging delivery or field walk.

## Integrated candidate recheck · 28 December 2026

Release remains **HOLD**. This entry supersedes stale active-candidate references above without rewriting their historical evidence.

- **Historical candidate identity.** This entry records local `codex/wind5-quality-1226` `HEAD` `e07a579ed258dfa0d2d228a74f08f01641deaebd` (`docs: close Wind 5 handoff evidence findings`) at the time it was written. It is superseded by local `4e3d984e707007e549ee16ea20aa212f6b6eb44d`; the pushed PR head is now `c5a8fc0d9c5ad5f3af3d45e447522a9d99d6555d`, where the four reported checks passed.
- **Remote deterministic gates.** These results ran on the pushed lineage through `c5a8fc0d` and are reused because `4e3d984e` changes only the native runner and scenario harness. On `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud` with Node `v24.12.0`, the integrated unit gate passed 326 suites (`/home/agent/gate-logs/wind-check.mqYDwq6p.log`), browser checks passed on Chromium 153.0.8010.12, Firefox 155.0 and WebKit 26.6 on browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud` (`/home/agent/gate-logs/wind-check.RvDbPM23.log`), and platform checks passed 10/10 (`/home/agent/gate-logs/wind-check.CvqBIlCK.log`). PostgreSQL 16 parity passed all listed cases (`/home/agent/gate-logs/wind-check.jdFtERk8.log`). App/server typecheck and Expo lint also passed on the complete documentation diff (`/home/agent/gate-logs/wind-check.cr7eEzra.log`, `/home/agent/gate-logs/wind-check.MbB96oeY.log`).
- **Audit and load.** `check:audit` reported 0 high/critical findings and 11 moderate findings, which remain reported. `test:load` passed read and mixed phases through 60-way concurrency with zero unexpected errors or timeouts. The 60-way mixed phase returned 267 expected throttle responses. These were run in the same remote sandbox on the exact committed source tree. Persisted audit/load log paths are unavailable in this checkout, so these claims remain remote-run evidence without local log pointers.
- **Physical and release limits.** The only current physical artifact remains the earlier navigation QA driver `ps.wind.app.testdriver` version `1.1.22`, Android 12 OPPO CPH2127 serial `2ff2da7e`, SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849`. It is not a current-candidate release APK and proves navigation-bar Day/Night only. RG-04, RG-06A/B physical and backup/restore portions, RG-07, RG-08A/B and RG-09 remain open. Native project generation now passes on the Android worker, but the arm64 Gradle compile terminates after startup without an APK. No current-candidate release APK was produced.
- **Review limits.** Astra approved the product and operations scopes, and SubQ approved the persistence scope. The first cross-route operations review returned `CHANGES_REQUIRED`; the final SubQ source-scope recheck returned `LGTM`. Failed Astra, Kimi and Ember attempts are unavailable evidence, not approvals.

## Native runner remediation recheck · 28 December 2026

Release remains **HOLD**. The cross-route operations review found and the lead fixed the native runner defects before this recheck.

- **Runner fixes.** `test.ps1` now keeps the worker's disk-backed native workspace option while `scripts/test-device.sh` accepts both approved workspace patterns. `scripts/test-device.sh` defines Gradle storage, mounts the resolved `node_modules` target alongside the prepared root, ignores non-identical stale reference trees, verifies cached package bytes when present, and reports uncached tarballs explicitly. Native Gradle uses a job-local tmpfs by default, supports an explicit `WIND_GRADLE_ROOT`, disables configuration cache for this disposable compile, and records stack traces in `scripts/check-native-projects.sh`.
- **Remote verification.** On Android worker `sbx_001m7pgka55ta1nnb9bb9ah8yrr`, this earlier disk-backed runner reached Expo native project generation, passed Android/iOS identity checks, and then the arm64 debug compile terminated after Gradle startup without an APK. Its persisted log is `/home/agent/gate-logs/wind-check.U4lzLZi9.log`. The later rerun is recorded below at `UomIFK7m`. The general sandbox has no `wind-c74-android:node24` image. This is environmental evidence, not a passing native compile.
- **Provenance evidence.** The earlier Android worker run reported `Verified vendor links: 9`, `registry packages: 885`, `cached tarballs: 292`, plus an explicit warning that `585/885` packages were not independently byte-verified because their npm cache entries were unavailable. Those counters leave 8 entries unclassified in that runner summary. Typecheck and Expo lint passed on the candidate application tree in `/home/agent/gate-logs/wind-check.U482rH1A.log`; that run predates only the final native workspace-default wording update.
- **Review status.** The first SubQ cross-route operations review returned `CHANGES_REQUIRED`. The final SubQ recheck returned `LGTM` for the source scope and verified B1, B2, B3, M1 and the stale-reference fix. The native compile remains unproven, so no release gate was closed by the unsuccessful compile.

## Persistence gate recovery rerun · 28 December 2026

Release remains **HOLD**. This entry records the requested recovery run for the exact candidate `b8e036ef0af6e20b0fff26c229d5b6d67366a520`.

- **Default sandbox attempts.** Session-recorded cleanup inspection found five exact `LINKS=0` anonymous volumes totaling about 2.15 GB. After their removal, the default sandbox rose from 2.1 GB to 4.1 GB free. The first rerun (`/home/agent/gate-logs/wind-check.yvoP3U6y.log`) reached the persistence suite but ended with PostgreSQL `57014` statement timeout in `tests/payments.mjs` during `eligibility-support`. A second rerun (`/home/agent/gate-logs/wind-check.aGP5uXB0.log`) passed the main PostgreSQL 18 persistence suites and failed legacy `parcels`, `map` and `change-destination` with PostgreSQL `53100` `No space left on device`. No linked volume or running container was removed.
- **Alternate sandbox preparation.** The browser sandbox lacked `postgis/postgis:18-3.6`, so that exact image was transferred for the one run. Its first attempt (`/home/agent/gate-logs/wind-check.eyfyC9ot.log`) stopped before tests because automatic dependency selection found `plist 3.1.1` instead of the locked `5.2.2`. A disposable prepared tree was assembled from the existing locked `node_modules` and vendor tree, with 9 vendor links checked and 885 registry packages recognized in the successful runner log. The temporary tree and transferred image were removed after the gate.
- **Successful rerun.** On `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud`, Node `v24.12.0`, Docker `29.10.1`, PostgreSQL/PostGIS `18/3.6.4`, the full `npm run test:persistence` gate passed with exit **0**. Log: `/home/agent/gate-logs/wind-check.zokKSTtv.log`. It includes the modern persistence suites, WP02–WP15, import/restore, payments, ops and every PostgreSQL 18 legacy case: chat, pickup, safety, places, recipient, driver-scope, driver-destination, promo, courier-block, exceptions, share, schedule, roads, route, booking-auth, driver-signup-alert, push-server, credit, referral, parcels, map and change-destination.
- **Evidence limit.** The runner reported 877 of 885 dependency tarballs were not independently byte-verified because cache entries were unavailable. This is recorded as an evidence limitation. The persistence result is valid for the exact candidate and closes the complete PostgreSQL 18 persistence gate, while the separate physical, native signed-APK, staging, field and deployment gates remain open.

## Native runner and scenario-gate follow-up · 28 December 2026

Release remains **HOLD**. This entry records the exact candidate `4e3d984e707007e549ee16ea20aa212f6b6eb44d` and supersedes the prior native-runner and scenario-harness references for this checkout.

- **Scenario gate.** On browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud`, Node `v24.12.0`, `npm run test:scenarios` passed on the exact working-tree content. The run covered reassignment recovery, map recovery, route-wire budget, Android map cases, and all listed scenario stages. The persisted log is `/home/agent/gate-logs/wind-check.Q0xRDqij.log`.
- **Scenario fix.** The reassignment chat POST now returns a deterministic HTTP 503 in the harness. The previous transport abort was retried by the client and became a 409, which cleared the queued outbox message before the discard-only reassignment assertion. GET message requests remain normal. `node --check scripts/check-scenarios.mjs` and `git diff --check` passed.
- **Browser UI gate.** The same worker passed `npm run test:real-user-ui` with `258/258` stages, `32/32` resize paints, `0` overlaps, `0` obstructions, `0` crushed maps, `0` behavioral failures, and `0` runtime errors. This is software/browser evidence only. The physical active-journey walk and hardware first-frame evidence remain open.
- **Native runner fix.** `scripts/test-device.sh` now requires executable `$HOME/node24/bin/node`, confirms `v24.12.0`, mounts `/home/agent/node24` read-only into the native container, and preserves the `/app` mount ordering. A fresh GPT 6.3 Astra recheck approved the runner change. A separate Astra review approved the scenario-harness change. Both reviews used Codex Hub, low effort, priority tier.
- **Native rerun.** On Android worker `sbx_001m7pgka55ta1nnb9bb9ah8yrr@sbx_cloud`, Docker `29.9.2`, 4 CPUs, 8.35 GiB memory, and Node `v24.12.0`, Expo prebuild, Android/iOS native project generation, Android identity, and iOS identity passed. `:app:assembleDebug` then terminated after Gradle startup without a compiler error and produced no APK. The persisted log is `/home/agent/gate-logs/wind-check.UomIFK7m.log`. The worker root was approximately 97% full with about 1.2 GB free. This is an environmental RG-07 blocker, not a passing native compile.
- **Native provenance limit.** The rerun recognized 885 registry packages and independently verified 292 cached tarballs. It also reported `585/885` cache entries unavailable for byte verification. Those two runner counters leave 8 of 885 entries unclassified in this summary, so dependency provenance remains an evidence limitation. Active containers `wind-qa121-api` and `sandbox-pg-host` were preserved.
- **Open gates.** RG-04 physical active-journey and hardware first-frame evidence, RG-06A/B physical mid-write and backup/restore/rollback proof, RG-07 signed current-candidate APK and native/TalkBack evidence, RG-08A/B owner inputs and staging/field evidence, and RG-09 final review/deployment/live-revision/rollback evidence remain open.

## Workspace cleanup, outbox fencing & candidate verification · 29 December 2026

Release remains **HOLD**. This entry records the post-Neon/Helium persistence/UI/ops fixes on top of `fa66546c` (`docs: refresh Wind 5 evidence handoff`), workspace/sandbox optimization, and fresh pinned Node `v24.12.0` gates via `pwsh -File test.ps1`.

- **Code & test fixes verified on exact tree `3911286d5426be1def5ecae55102db79507222ba`:**
  - `src/chat-outbox.ts` + `src/session.tsx` + `src/api.ts`: shared per-account outbox store with synchronous retirement + chained `accountRetirements` barrier (fixes the synchronous replacement-store reuse regression caught at `tests/chat-outbox.test.mjs:290`), fail-closed non-null `credential` + `sessionRevision` `canWrite` fence, post-`canWrite` `active`/`persisted` guards, and safe forced-expiry vs chosen-sign-out cleanup. Regression coverage expanded in `tests/chat-outbox.test.mjs` (including inverted-assertion fix on retired `load()` and deterministic `persist()` + overlapping-retirement tests).
  - `src/app/order/[id].tsx` + `src/destination-change.tsx` + `src/order-announcements.ts` + `src/copy-{ar,en}.ts`: timed actions above chat composer, restored standalone `<Card>` on pickup proposals, memoized `destinationSeed` eliminating the `react-hooks/exhaustive-deps` lint warning, pickup-proposal announcements, and `radius.md` send button (`tests/order-announcements.test.mjs`, `tests/destination-change-draft.test.mjs` registered in `scripts/run-tests.mjs`).
  - `server/domain/open-search.ts` + `tests/open-search.test.mjs`: automatic `job_alerted_at` re-rings update `updated_at`.
  - `infra/vm-israel/{publish-apk,provision}.sh` + `docs/operations/deploy.md` + `scripts/{build-phone-tests.ps1,check-phone-tests.mjs,test-device.sh}` + `test.ps1` + `tests/israel-scripts.test.mjs`: `aapt` provisioning and literal bash-regex APK metadata verification (`versionCode` `1..2100000000`), `vc80 -> vc81+` guidance, 6 GiB native preflight, and complete dependency counters.
  - Operating & status docs reconciled (`AGENTS.md` 29 Dec hygiene rule, `docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md` as single live pointer, `docs/operations/WIND5-DOT-MEMORY.md`, `tasks/plan.md`, `tasks/DUET-JOBS.md`).
- **Remote Docker verification (`pwsh -File test.ps1`, pinned Node `v24.12.0`, zero local builds/tests):**
  - `sbx_001m7sknp49sr4g8bytx182r0z2` (`imp-host-c`, `9` vendor links verified; provenance limit: `878/878` required tarballs uncached in npm cache, versions matched `package-lock.json` `669c2357…`):
    - `typecheck`, `lint` (`0` warnings), `platform`, `contracts` (`4/4`), and `unit` (**`327/327` suites**): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.7kfkniXK.log`.
    - `persistence` (full PostgreSQL `18.6` / PostGIS `3.6.4` + all legacy suites): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.zdhPFUDv.log`.
    - `export` (`1,153` modules + `check-retired-hosts.mjs`): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.dhB2lzBX.log`.
  - `sbx_001m9kqe602dv5zk91t84qqa8hh`: `browser` (`check-install-browsers.mjs` on Chromium `153.0.8010.12`, Firefox `155.0`, WebKit `26.6`): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.Bny2fYKO.log`.
- **Workspace & sandbox hygiene (owner-approved 29 Dec):** Archived `180` private evidence files (`130.3 MB`) out of OneDrive `.scratch/` to `C:\w\wind-private-evidence\2026-12-28\` and cleared `3.19 GB` of disposable archives; removed `185` stale local worktrees (`201 -> 15`) and `90` merged local branches; deleted `136` merged remote branches on GitHub (`291 -> 154`) and closed completed issues `#381` and `#254`; reclaimed ~`18.5 GB` of Wind-only stale directories across the three remote sandboxes while keeping all active containers and lockfile-matching prepared dependency trees intact.
- **Open gates:** `RG-04` (rerun `test:scenarios`/`test:real-user-ui`/`check-a11y` on committed candidate + physical hardware frames/`V7`/`V8`/OPPO walk), `RG-06A/B` (rerun PG 16 parity + physical mid-write cut + disposable backup/restore/rollback drill), `RG-07` (signed dual-ABI `1.1.22 vc81+` + OPPO `D01-D15`/TalkBack 200%), `RG-08A/B` (owner inputs `P0 F`/`P0 G`/staging target + field/drawer), and `RG-09`.

## EAS account migration with verified keystore & FCM parity · 29 December 2026

Release remains **HOLD**. Migrated Wind's EAS project from `@osamaabujarad236s-organization/wind` (`4da8c458-3a4f-4c04-9cd6-1ed15afb962a`) to `@osama2362000s-team/wind` (`57c67fa8-8917-4d4d-b282-26f5a4ade2ff`) on top of `7c5cdc54` with full pre-migration backup outside OneDrive/git.

- **Pre-migration backup (`C:\w\wind-private-evidence\eas-migration-2026-12-29\backup-osamaabujarad236\`, user-only ACL):** Backed up `ps.wind.app` JKS release keystore (2,192 B, SHA-256 `cc059bb5…`, cert fingerprint `5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c`), `wind-development` FCM V1 push service account key (2,342 B), `GOOGLE_SERVICES_JSON` (673 B, SHA-256 `f0b20314…`), `.env.production.bak`, unrevoked `osamaabujarad236` Expo CLI state copy (for 1-second rollback), and `app.json`/`eas.json`/`native-runtime.json` snapshots. Cleared active `~/.expo/state.json` without revoking the backed-up session.
- **New EAS project verification (`@osama2362000s-team/wind`, `57c67fa8-8917-4d4d-b282-26f5a4ade2ff`):**
  - Default Android release keystore for `ps.wind.app` (`e5bd38bb…` / build credentials `960a0c30…`): read back verified `5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c` (`NFR-10` preserved).
  - FCM V1 push key attached to `ps.wind.app` (`44daffeb…`, Firebase `wind-development`).
  - All 4 project env vars configured (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPPORT_WHATSAPP`, `EXPO_PUBLIC_UPDATE_URL`, sensitive file `GOOGLE_SERVICES_JSON`) across `production`/`preview`; `production` OTA channel (`01a2bf47-71e1-7126-a483-ffeeb477c823`) linked to `production` branch and protected (`channel:protect production`, `isProtected: true`).
  - Remote Android `versionCode` initialized to `80` (`eas build:version:get --profile production-apk` verified `80`, so the next `autoIncrement` `1.1.22` build is `vc81`).
  - Updated `app.json` (`owner`, `extra.eas.projectId`, `updates.url`) and recorded `scripts/native-runtime.json` `1.1.22` hash `87494f25428e970bfb22d22c006851d5d286d85f897fccecd0eb5c1e5662972e`.
- **Remote Docker verification (`pwsh -File test.ps1`, pinned Node `v24.12.0`, tree `7c5cdc54-uncommitted-0bf4679e17efbee50ef258d71665f6f2e829cecf`, committed as `b1063984fe6f702461f531a92300794c565e4075`):**
  - `sbx_001m7sknp49sr4g8bytx182r0z2` (`imp-host-c`, `9` vendor links verified; provenance limit: `878/878` required tarballs uncached in npm cache, versions matched `package-lock.json` `669c2357…`): `typecheck`, `lint` (`0` warnings), `platform` (`native runtime 1.1.22 matches its record`), `unit` (**`327/327` suites**), and `export` (`no retired API host in .expo/web`): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.2OKYmVzL.log`.

## Duet PRs #394–#396 & Wind 6 Monochrome Slices 1–3 · 29 December 2026

Release remains **HOLD**. All checks below ran serially on remote Docker sandboxes (pinned Node `v24.12.0`, zero local builds/tests/emulators) on branch `codex/wind5-quality-1226`.

- **Duet PRs `#394`, `#395`, `#396` integrated (`6b21a270b0e4d45726c4c5b24e8412d2a4974c08`, tree `6c64a4c5` & unchanged server/parity tree `dfb36c95`):**
  - Sheet decisions (`#394`), in-trip chat unread counts + RTL `Tool` badge + kit `<Check>` rebased onto `b5460631` outbox fencing (`#395`), explicit `ORDER_EXPIRED`/`ORDER_CANCELLED_BY_CUSTOMER` events + privacy-scoped `cancelledBy` + `OrderEnded` (`#396`), plus reassignment panel-restore and 200% layout fixes.
  - **Gates PASS:** `typecheck`, `lint` (`0` warnings), `platform`, `contracts` (`4/4`), `unit` (`327/327`), PG 16 parity (`12/12`), `test:real-user-ui` (`262/262`, `32/32` resize, `0` findings), `test:scenarios`, `screens`.
  - **Reviews:** **APPROVED** by Claude Opus 5.6 (Primary Design Leader), GPT 6.3 Astra (`codex_hub` `priority`), and Gemini Helium.
- **Wind 6 Monochrome Slice 1 (`4b391aa9aa427af09633c87d59eed5da1f2bb7c2`, tree `ac56475f`):**
  - Tokens (`src/theme.ts`, `design/tokens.json`), kit & screens (white `SignPanel`, obsidian action `#111318`/`#F4F6FA`, taxi yellow `#FFC72C` live marks/vehicles/waw head, graphite Ride `#2F3542`, monochrome map + CSP sha256, 10 obsidian icon/splash PNGs, Day/Night nav bar `#F5F6F8`/`#0C0E12`), `scripts/native-runtime.json` (`1.1.22` -> `671437ef…`), design docs, and 166 refreshed `docs/screens/` PNGs.
  - **Gates PASS:** `typecheck`, `lint` (`0` warnings), `platform`, `unit` (`327/327`), `export`, `design-check` (`16335/16460`), `check-a11y` (`36` views, `0` findings), `check-current-area-tile-paint`, full `npm run screens` (`166` PNGs).
  - **Reviews:** **APPROVED** by Claude Opus 5.6 (Primary Design Leader) and Gemini Helium.
- **Wind 6 Monochrome Slice 2 (`bc4d4a3f76e0fd30ff27d816b80ad45504af7ea4`, tree `ab81e530` & unchanged `src/` tree `27483e4d`):**
  - Unified live-order hierarchy, focus-only `SenderPickupCodeCard`, focused in-trip Chat (48dp header, `Check pill`, bare `Field` + 48dp Send), `DrivingTools` 360dp fit, shared 200% font-scale audit fixes, and `check-scenarios.mjs` 503-unroute & `tightSearch` settle fixes.
  - **Gates PASS:** `typecheck`, `lint` (`0` warnings), `unit` (`327/327`, `/home/agent/gate-logs/wind-check.i7gvnckz.log`), `design-check` (`16335/16460`, `text-budget.json` untouched), `test:real-user-ui` (`262/262`, `0` findings), `check-a11y` (`24/24`, `0` findings), 6/6 reassignment chat repeats + full `check-scenarios` (`_slice2_v4_repeat_and_scenarios.log`), and 62 EN/AR Day/Night/320dp-200% captures.
  - **Reviews:** **APPROVED** by Claude Opus 5.6 (Primary Design Leader), Gemini Helium Pro (`antigravity_3`), and GPT 6.3 Astra (`codex_hub` `priority`).
- **Wind 6 Monochrome Slice 3 (`6a8d1d491d61e977c5702a8199d34b8945646e05`, exact tree `ed4b0ab975b7d23be86d61e4ce29f4c0516aae9e`, 198 modified tracked files):**
  - 13 non-art/doc/script files (`src/app/driver/earnings.tsx` Night active period tab contrast, `src/app/admin/index.tsx` `ProfitChart` `palette.blue`, `src/captain-availability.tsx`, `COMPONENTS.md`, `GEMINI.md`, `scripts/art/{flat,hills,kit,objects-food,objects-things}.mjs`, `scripts/art/services.sh`, `scripts/native-runtime.json` unreleased `1.1.22` hash `7a8a53ae…`, `assets/welcome-hills.jpg`), 100 monochrome art files (`32` `scripts/art/flat/*.svg`, `3` `assets/art/service/*.webp`, `10` `assets/art/hero/*.webp`, `50` `assets/art/*.webp`, `5` `public/art/turn-*.webp`), and 85 updated `docs/screens/*.png`. Zero cobalt hits (`git grep` exit `1`).
  - **Default sandbox (`sbx_001m7sknp49sr4g8bytx182r0z2`, Node `v24.12.0`, `imp-host-c`, `9` vendor links; provenance limit: `878/878` npm tarballs uncached, matched `package-lock.json` `669c2357…`):** `test.ps1 -WorkingTree -Suite @('typecheck','lint','platform','unit','export')` on exact tree `ed4b0ab9` — **PASS**, exit `0` (`lint` `0` warnings, `native runtime 1.1.22 matches its record`, **`327/327`** unit suites, `no retired API host`), log `/home/agent/gate-logs/wind-check.KRyBhgdq.log` (archived `C:\w\wind-private-evidence\2026-12-29\gate-logs\wind-check.KRyBhgdq.log`).
  - **Playwright sandbox (`sbx_001m9kqe602dv5zk91t84qqa8hh`, Node `v24.12.0`):**
    - `run-slice3-captures.ps1 -Mode All` (tree `e46b5d88`): `design-check` PASS (`16335/16460` words, `text-budget.json` untouched), 72 C2/Chat/200%/extra captures (`_slice3_c2_shots/`) + 166 `docs/screens/` PNGs (`npm run screens --no-build`, all embedded UI/booking/driver/admin assertions PASS), exit `0`, log `/home/agent/gate-logs/wind-s3cap-TWVgdGtL.log` (archived `_slice3_captures_All.log`).
    - `run-slice3-a11y.ps1` (`check-a11y.mjs --no-build` on exact tree `ed4b0ab9`): **PASS `280/280` views, `0` findings**, exit `0`, log `/home/agent/gate-logs/wind-a11y-lg62nHKM.log` (archived `_slice3_full_a11y.log`).
    - `check-real-user-ui.mjs` (reused from tree `e46b5d88` — byte-identical source/assets; only 85 `docs/screens/*.png` refreshed in `ed4b0ab9`): **PASS `262/262` stages, `0` findings, `32/32` resize paints** at line 322 of `/home/agent/gate-logs/wind-s3g-EmqkWXpr.log` (archived `_slice3_run1_realuser_pass.log`). Disclosure: that earlier combined run exited `124` on the bundled a11y timeout after `check-real-user-ui` passed; standalone `_slice3_full_a11y.log` replaces that timed-out a11y step with full `280/280` PASS.
  - **Reviews:** **APPROVED** by Claude Opus 5.6 (`claudeAgent`, `low` — Design & PNG sign-off incl. 226-image blue-pixel scan) and GPT 6.3 Astra (`codex_hub`, `low`, `priority` — independent code & provenance).
  - **Limits & next gate:** Browser/software evidence only; superseded by Pass 2 Lock below.

## Wind 6 Monochrome Pass 2 (2A + 2B+2C) & Full Playwright Lock Sweep · 29–30 December 2026

Release remains **HOLD** (browser/software gates complete; physical `1.1.22 vc81` Android acceptance `RG-04`..`RG-09` queued in next fresh thread). All remote jobs ran serially on configured Docker sandboxes (pinned Node `v24.12.0`, zero local builds/tests/emulators) on branch `codex/wind5-quality-1226`.

- **Governance & docs sync (`85d4476c70ab5af4dba6db87a295789ccdccbdb5`, tree `0df4d070`, 4 files):**
  - Updated `AGENTS.md` (29 Dec 4-role workflow), `docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md`, `tasks/evidence.md`, and `tasks/DUET-JOBS.md`.
  - **Gates PASS:** `git diff --check` exit `0`; `test.ps1` `typecheck` + `lint` PASS (`wind-check.mNnqKUoE.log`).
  - **Reviews:** **APPROVED** by GPT 6.3 Astra (`codex_hub`, `low`, `priority`) and Claude Opus 5.6 (`claudeAgent`, `low`).
- **Wind 6 Monochrome Pass 2A (`502e1ae6fa6546f2ae0efa590fd72948e436d4d8`, exact tree `2123b6274cd72f568e9b14b0efcd097a45d7948f`, 58 files):**
  - Simplified Driver Earnings (`src/app/driver/earnings.tsx`, `src/model.ts` `tripCountKey`, `Choices tabs` stacking at 320px/200%, single net-earnings card at rest, conditional cash-limit promotion `>=75%` vs Details, defensive `cashPendingTotal`), Shop Cart (`src/app/shop/cart.tsx`, `src/shop-pricing-views.tsx` — 3 calm cards, collapsed weight tolerance & contact disclosures keeping active values at rest and non-closing contact edit, exact-cash/rail terms preserved), Merchant "My shop" & legacy `/merchant` (`src/merchant-settings.tsx`, `src/app/merchant/shop.tsx`, `src/app/merchant/index.tsx`, `src/ui.tsx` `Choices columns={2}` — 4 collapsed rows in caller-owned `Plate`, 2×2 wrapped hours presets, `Header subtitle` status, button-only pinned footer, always-mounted `PhotoField` via `display:'none'`, legacy `!shopProfile` hint, midnight guard `close > 0 && close < open`, collapsed `MerchantStatement` disclosure with sibling `PlateRow`s), MapLibre `poi*` icon clearing + recomputed CSP (`sha256-rNneTtPpGqGjR4HqtE5cUyHPEOf6kwTDIRrz+qVobxk=`), unified plum Shop bag with golden crust bread (`C.crust`/`C.crustD`), smooth Welcome hills road + seated taxi shadow, `scripts/native-runtime.json` (`1.1.22` -> `7645b90908c43510e8933b4281ee9578f7f84105c8a33d048e4c7b9e537de24d`), 5 anti-clutter rules in `SYSTEM.md`, and strict text-budget decrease (`copyWords 16460 -> 16146`, `earnings.tsx 121 -> 75`, `shop/cart.tsx 211 -> 164`, `merchant-settings.tsx 148 -> 94`, `shop-pricing-views.tsx 156 -> 111`; 24 newly tracked baseline files registered by `--update` disclosed).
  - **Gates PASS:** Default sandbox `test.ps1 -WorkingTree -Suite @('typecheck','lint','platform','unit')` on exact tree `2123b627`: `typecheck` PASS, `lint` PASS (`0` warnings), `platform` PASS (`native runtime 1.1.22 matches its record`), `unit` **`327/327` suites passed** (`/home/agent/gate-logs/wind-check.sppBwKB4.log`, archived `C:\w\wind-private-evidence\2026-12-29\pass2\_pass2a_v2_testps1.log`); Playwright sandbox recheck (`_pass2a_recheck.log`, tree `80b90176` before zero-visual `PhotoField` `display:'none'` delta): Chromium art regen, `STRICT_TEXT_BUDGET_DECREASE_OK=1`, targeted `screens.mjs` (`10` PNGs), 44 extra state PNGs (`_pass2a_shots/`), targeted `check-a11y` **`20 views, 0 findings`**.
  - **Reviews:** **APPROVED** by Claude Opus 5.6 (`claudeAgent` Design & PNG Sign-Off + `D` Code/Money/Security Audit & R1 `PhotoField` closure) and Ember 1.1 (`opencode/muse-ember-1.1-free`, `max`, Independent Code Review + deltas).
- **Wind 6 Monochrome Pass 2B+2C (`001466d6bd740a498eb2e8a0ec8a372e8e380683`, exact tree `932315a89e91e6debbff9a5ee38f74202ea872b6`, 21 files; sole writer GPT 6.3 Astra):**
  - Simplified Admin Cash (`src/app/admin/cash.tsx` — collapsed single-line captain rows with muted zero balances, trailing chevron outside wrapping `<Row>`, `width:'100%'` expanded action container for tablet Yoga safety, byte-identical command/recovery/draft/notice/`confirm()` paths; single-line Wind money hides 100% bar & Total and places ghost Download CSV below lines) and Merchant Order (`src/app/merchant/order/[id].tsx`, `src/shop-ui.tsx` — fixed New Order gap, hid agreed goods limit for shop `totalsOnly` without active weighed lines while keeping customer view unchanged, deleted `merchantPackingHint`, added `"Out of stock?"` / `"نفد الصنف؟"` for count items, added `admin-cash-captain` capture, strictly lowered text budget `copyWords 16146 -> 16119`, `merchant/order/[id].tsx 145 -> 118`).
  - **Gates PASS:** Playwright verify (`_pass2bc_verify.log`, input tree `7c15f400` -> `cb1ce6af`): `STRICT_TEXT_BUDGET_DECREASE_OK=1`, `typecheck`, `lint` (`0` warnings), 12/12 targeted unit suites, `screens.mjs` (`10` PNGs), `check-a11y` (`8` merchant views, `0` findings; Admin group excluded by `check-a11y` design), and **full `check-scenarios.mjs` PASS**; delta recheck (`_pass2bc_recheck.log`, exact tree `932315a8`): `design-check`, `typecheck`, `lint`, 6/6 cash unit suites, 6 refreshed Admin Cash PNGs + 3 private captures (`360px` pending-handover AR/EN + `1280px` tablet expanded row).
  - **Reviews (100% Pro non-writers):** **APPROVED** by Claude Opus 5.6 (`claudeAgent` Design & PNG Sign-Off + `D` Money/Persistence/Logic Audit) and Gemini 4 Neon Pro (`antigravity_3` Independent Code & Money Review).
- **Pass 2 Full Lock Sweep (`001466d6` / screen-refreshed tree `d5e360d730b05525ab6450da06cbc64c58b95e6a`, 30 Dec 2026):**
  - **Default sandbox (`sbx_001m7sknp49sr4g8bytx182r0z2`, Node `v24.12.0`, `imp-host-c`, `9` vendor links; provenance limit: `878/878` uncached npm tarballs matched `package-lock.json` `669c2357…`):** `test.ps1 -Suite @('typecheck','lint','platform','unit','export')` on `001466d6` — **PASS**, exit `0` (`typecheck`, `lint` `0` warnings, `native runtime 1.1.22` matches `7645b909…`, **`327/327` unit suites passed**, `no retired API host`), log `/home/agent/gate-logs/wind-check.RoZ4HvQW.log` (archived `C:\w\wind-private-evidence\2026-12-29\pass2\_pass2_lock_testps1.log`).
  - **Playwright sandbox (`sbx_001m9kqe602dv5zk91t84qqa8hh`, Node `v24.12.0`, Microsoft Playwright `v1.63.0`):**
    - Full `scripts/screens.mjs --no-build` (tree `932315a8`): **PASS `168/168` screenshots** + regenerated `docs/screens/{README.md,manifest.json,index.html}` (indexing `admin-cash-captain`), Shop checkout restart AR/EN, Admin proof recovery, Driver UI, 320px/200% Booking/Presence/Offer/Personal-Home checks, exit `0`, log `/home/agent/gate-logs/wind-p2ls-4g2cmkCx.log` (archived `_pass2_lock_screens.log`).
    - Full `scripts/check-full-app-e2e.mjs` (tree `d5e360d7`): **PASS `41/41` screens × 2 languages**, share rotation/revocation, invalid-login refusal, accessible controls, exit `0`, log `/home/agent/gate-logs/wind-p2qa-fulle2e-4CUFnbEM.log` (archived `_pass2_lock_fulle2e.log`).
    - Full `scripts/check-real-user-ui.mjs` (tree `d5e360d7`): **PASS `262/262` stages, `0` overlaps, `0` obstructions, `0` crushed maps, `0` runtime errors, `32/32` remake resize paints**, exit `0`, log `/home/agent/gate-logs/wind-p2qa-realuser-MfKzsEKB.log` (archived `_pass2_lock_realuser.log`).
    - Full `scripts/check-a11y.mjs --no-build` (tree `d5e360d7`): **PASS `280/280` views, `0` findings**, exit `0`, log `/home/agent/gate-logs/wind-p2qa-a11y-8FATe0QR.log` (archived `_pass2_lock_a11y.log`).
  - **Limits & next gate:** Browser/software gates are green and Pass 2 design is locked. Next fresh thread owns Phase 5: `1.1.22 vc81` EAS Build (`production-apk`) + physical OPPO `CPH2127` acceptance (`RG-04`..`RG-09`), plus PG 16 parity / audit / load reruns on the final SHA.

## Chat outbox & session post-await fence fix · 30 December 2026

Release remains **HOLD**. Fixes a confirmed persistence race reported by a late-completing Helium audit on top of `78b29577` (zero UI, copy, asset, or `native-runtime.json` changes; Pass 2 Design Lock `7645b909…` unchanged).

- **Scope:**
  - `src/chat-outbox.ts`: inline `if (!active)` + `if (io.canWrite && (!(await io.canWrite()) || !active))` across all three `persist()` checkpoints (checking `!active` in the exact same synchronous step as `io.read()`/`io.write()` with zero wrapper microtask hop and zero `await` when `io.canWrite` is omitted), pre-`io.read()` `!active` guard in `load()`, and post-`io.write()` `!active` guard before mutating `knownOnDisk`.
  - `src/app/order/[id].tsx`: `useChatOutbox` `canWrite` re-checks `credential === apiSessionCredential() && sessionRevision === apiSessionRevision()` after `await storage.get('token', true)`.
  - `src/session.tsx`: `ended()` re-checks `dead === apiSessionCredential()` after `await dropAccountOutboxStore(deadUser)` before calling `endLocally()`.
  - `tests/chat-outbox.test.mjs`: deterministic tests retiring `store.clear(false)` during each of the 1st, 2nd, and 3rd `persist()` `canWrite()` calls (verifying `durable === false`, `writes === 0`, expected read counts, and `saved === null`), same-microtask-turn write checks with and without `canWrite`, same-drain retirement at `canWrite #3`, plus assertions for the post-`await` session fences.
- **Remote Docker verification (`pwsh -File test.ps1`, pinned Node `v24.12.0`, exact source/test tree `8fea6d0df0d16c002613d4ab4af0a36046e76e40`, committed as `6418ac46e157eaf2d4b7a909f3912e4139626432`):**
  - `sbx_001m7sknp49sr4g8bytx182r0z2` (`imp-host-c`, `9` vendor links; provenance limit: `878/878` uncached npm tarballs matched `package-lock.json` `669c2357…`): `typecheck`, `lint` (`0` warnings), `platform` (`native runtime 1.1.22 matches its record`), `unit` (**`327/327` suites**), and `export` (`no retired API host`): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.XLT3CAOM.log` (archived `C:\w\wind-private-evidence\2026-12-29\phase5\wind-check.XLT3CAOM.log`).
  - **Reviews:** **APPROVED** by Claude Opus 5.6 Pro (`claudeAgent`) and DeepSeek V4.1 Free (`opencode/deepseek-v4.1-flash-free`, `max`, per 30 Dec owner temporary override while `codex_hub` Astra is at quota limit).

## Phase 5 Remote Backend/Security/Load Gates & Signed `1.1.22 vc81` Physical OPPO Acceptance · 30 December 2026

Release remains **HOLD** (PR #382 has 9 unresolved automated review threads incl. High `MER-07` shop-money FIFO defect and `RG-06A`/`RG-06B` drill fixes; `RG-07` QA role APKs & `RG-08` owner inputs `P0 F`/`P0 G` remain open). All executed gates below ran on committed `HEAD` `6418ac46e157eaf2d4b7a909f3912e4139626432` (exact tree `6b36d493…`, branch `codex/wind5-quality-1226`), serially on remote Docker sandboxes (pinned Node `v24.12.0`, zero local builds/Docker Desktop/WSL/emulators) and on the physical USB OPPO `CPH2127` (`2ff2da7e`).

- **PR #382 GitHub CI (`6418ac46`):** **4/4 PASS** (`pending: 0`, `failed: []`).
- **PostgreSQL 16 `parity` + `contracts` (`sbx_001m7sknp49sr4g8bytx182r0z2`, tree `6b36d493`):** PG 16.16 / PostGIS 3.4.3 `parity` (**`12/12` suites**) + PG 18.7 / PostGIS 3.6.4 `contracts` (**`4/4` suites**): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.JIadMt2a.log` (archived `C:\w\wind-private-evidence\2026-12-29\phase5\_phase5_parity_contracts.log`).
- **PostgreSQL 18 `persistence` (`sbx_001m7sknp49sr4g8bytx182r0z2`, `6418ac46`):** full persistence suite **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.yyZTbbHD.log` (archived `_phase5_persistence.log`). *(Note: `sbx_001m7sknp49sr4g8bytx182r0z2` hit a session-observed transient `30G/30G` `/` peak during persistence, then returned to `2.5G` free on `/` and `7.0G` free on `/tmp` after container exit; not pruned without owner approval.)*
- **Security & 60-way Load (`sbx_001m7sknp49sr4g8bytx182r0z2`, lockfile-verified `imp-host-c`, `plist=5.2.2`, Node `v24.12.0`, `6418ac46`):** `test:dependency-security` (**`8/8` PASS**), `check:audit` (**`0` high, `0` critical**, `12` moderate, `decode-uri-component` SHA-256 `e82696ec…`), and 60-way `test:load` (`10k` history, `120` queued, `0` errors, `0` timeouts, `read-60 p95=15.11ms`, `mixed-60 p95=314.9ms`, `272` expected `429`s, `auth-8 p95=134.23ms`, `health p95=2.9ms`, `critical ack p95=308.01ms`, `booking p95=178.57ms`, `Integrity OK`, `0` FK errors): **PASS**, exit `0`, log `/home/agent/gate-logs/wind-auditload-tHtPkz82.log` (archived `_phase5_audit_load_verified.log`; supersedes earlier `_phase5_audit_load.log` run on `sbx_001m9kqe…` whose prepared `node_modules/plist` was `3.1.1 !== 5.2.2`).
- **Cross-browser `browser` (`sbx_001m9kqe602dv5zk91t84qqa8hh`, `6418ac46`; does not load app `node_modules`):** Chromium `153.0.8010.12`, Firefox `155.0`, WebKit `26.6` install guide AR/EN, reload, manifest, and icon: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.KW5sC0gl.log` (archived `_phase5_browser.log`).
- **Full `scripts/check-scenarios.mjs --no-build` (`sbx_001m9kqe602dv5zk91t84qqa8hh`, Playwright `v1.63.0`, `6418ac46`):** **`check-scenarios.mjs` PASS**; wrapper stopped non-zero at the separate follow-on `test:readiness` gate (`scripts/check-readiness.mjs:171`, `FAILED at road reports`, expecting corridor taint from one unplaced checkpoint contrary to `22d3c85b`); disclosed dependency limit: `sbx_001m9kqe…` prepared `node_modules/plist` is `3.1.1 !== 5.2.2`. Log `/home/agent/gate-logs/wind-p5scen-YPqDNKLL.log` (archived `_phase5_scenarios_readiness.log`).
- **Signed `1.1.22 vc81` Release APK (`RG-07`):**
  - EAS Cloud Build **`7e3bff6e-a460-4eca-92bc-3ebe765498db`** (`production-apk`, `@osama2362000s-team/wind`, project `57c67fa8-8917-4d4d-b282-26f5a4ade2ff`, channel `production`, commit `6418ac46`, `completedAt: 2026-12-30T05:32:02.267Z`).
  - Archived `C:\w\wind-private-evidence\2026-12-29\phase5\wind-1.1.22-vc81.apk`: `111,875,092` bytes, SHA-256 `a00f666559ebda8e2ddd47af400c8dccf6dd04e96ce2e1dba5d576e2db5e40a8`.
  - Offline verification (`verify-vc81-apk.py` + `scripts/check-flavor-permissions.mjs`, report `vc81-verify-report.json`): `package="ps.wind.app"`, `versionName="1.1.22"`, `versionCode=81`, `minSdkVersion=24`, `targetSdkVersion=36`; v2 APK Sig Block X.509 cert SHA-256 **`5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c`** (`NFR-10` parity); `aapt2 permissions ok: consumer (ps.wind.app), 29 permissions` (`0` forbidden background/foreground-service location permissions); `EXPO_UPDATE_URL=https://u.expo.dev/57c67fa8-8917-4d4d-b282-26f5a4ade2ff`, `expo-channel-name=production`; live API host `windapp-ps.israelcentral.cloudapp.azure.com` present in Hermes bundle, `0` retired hosts; 4 ABIs (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`), **96/96 `.so` libraries stored uncompressed & 16 KB aligned**.
- **Physical OPPO `CPH2127` (`2ff2da7e`, Android 12 SDK 31, `720×1600 @ 320dpi`, Arabic locale) `vc80 -> vc81` Acceptance (`C:\w\wind-private-evidence\2026-12-29\phase5\oppo-vc81\`):**
  - Pre-upgrade (session-observed, no pre-upgrade dump file archived): `ps.wind.app` `1.1.20 vc80`, `userId=10035`, `ceDataInode=591277`, `firstInstallTime=2026-12-17 13:06:12`.
  - In-place `adb -s 2ff2da7e install -r wind-1.1.22-vc81.apk`: **`Success`**. Archived UTF-8 `post-upgrade-dumpsys.txt` confirms `versionName=1.1.22`, `versionCode=81`, `userId=10035`, `ceDataInode=591277`, `firstInstallTime=2026-12-17 13:06:12` (Arabic digits `٢٠٢٦-١٢-١٧ ١٣:٠٦:١٢`, predating `lastUpdateTime=2026-12-30 07:33:21`); signed-in session (`Wind Owner Test`) preserved (`oppo-vc81-account-day.png`); archived `on-device-sha256.txt` confirms on-device `base.apk` SHA-256 `a00f6665…` matches published file byte-for-byte.
  - Runtime & visual sweep: Cold Launch 1 (`2929ms`, `UpdatesController: NoUpdatesAvailable`), session-observed Home/Resume (`348ms`), Cold Launch 2 (`2973ms`), in-app Night (`ليلي`) switch across Account/Orders/Home + Cold Night launch (`2238ms`), restore to Auto (`تلقائي`), and read-only native walk across Roads, Book Search, Shop, and Profiles: **0 `ps.wind.app` crashes, 0 unhandled JS errors**.
  - **Android navigation-bar hardware proof:** pixel-sampled bottom nav bar (`y=1540..1590`) measured exact **`#F5F6F8`** with dark controls in Day (`oppo-vc81-launch1-day.png`, `oppo-vc81-restored-auto-day.png`) and exact **`#0C0E12`** with light controls in Night (`oppo-vc81-account-night.png`, `oppo-vc81-orders-night.png`, `oppo-vc81-home-night.png`, `oppo-vc81-home-night-cold.png`).
  - **Disclosed hardware findings & limits:** (1) Launch 1 logged one caught warning `W/ReactNativeJS: wind.offline-summary.read: recovery_record_unavailable / Error` (`logcat-launch1.txt:621`, `src/session.tsx:490` / `src/protected-recovery.ts:67`), rejecting/purging an unusable offline-summary record (exact cause/origin unestablished from logcat alone; absent on Launch 2/Night) — tracked as an open `RG-07` check; (2) on `360×800 dp` Home when `expandable=true`, `SearchPill` clips ~4 px at the bottom against the tab bar because `ServiceTiles` uses `height < 700` (`src/app/(customer)/index.tsx:251`) instead of tab-inset room (`692 dp < 700`, `closedFooterMax=199 dp`); (3) ColorOS denies `adb shell settings put system font_scale` (`WRITE_SETTINGS`), and an active `UiAutomationService` blocks `uiautomator dump`, so 200% font scale and `--native-audit` remain open; (4) live production server still serves 24 Dec `map.html` with POIs until server rollout.
