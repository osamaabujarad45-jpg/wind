# Wind engineering audit · E01–E58

20 December 2026 · Source `a50ceeec31bedbbecc9340d99d5ce248c4f3933a` · [Prioritized plan and decision gates](wind-v5.1-plan.md)

**Finding — the controlled parcel pilot is blocked.** The strongest implemented paths are booking replay, core order transitions, compatibility and handoff proof. The most consequential gaps involve who may take a parcel, who can resolve a cash discrepancy, how a missed notification is recovered, and how an operator stops intake without losing active work.

| Group | Built core | Partial | Missing | Total |
|---|---:|---:|---:|---:|
| Scope and responsibility | 0 | 5 | 1 | 6 |
| Customer, courier and mobile experience | 0 | 8 | 0 | 8 |
| Maps, pricing and marketplace | 0 | 8 | 0 | 8 |
| Order integrity and data | 4 | 4 | 0 | 8 |
| Money, trust and personal safety | 0 | 9 | 1 | 10 |
| Software delivery and operations | 0 | 11 | 0 | 11 |
| Separate service and growth decisions | 0 | 7 | 0 | 7 |
| All requirements | 4 | 52 | 2 | 58 |

## Reading the findings

- **Built core** means a concrete implementation with passing targeted checks for the stated core. No row implies all acceptance conditions or deployment are proven. The separate pass condition describes what the release still needs to retain or demonstrate.
- **Partial** means a meaningful implementation, operational control or specification exists and a required behavior, backend, decision or proof remains open. E52–E58 include deliberately disabled future work. Counting them as pilot defects would distort the decision.
- **Missing** means the required outcome could not be established in the inspected source, plan and evidence. E02 concerns a field-study record. E40 concerns the live integration. This classification makes no claim about records kept outside the project.
- **Trace** identifies an existing suite filter, task, gate or proposed drill to use. Only entries in the verification record below were executed for this audit. The phase references point to the closest v5 §8 work, including additions that v5 did not specify. Each role is a proposed accountable lead.
- **Scope** follows the original 58 engineering requirements, including the conditional E22 and E40. Validate exposure or documented exclusion now. For E40 distinguish a compliant carrier process from a Wind integration. Keep the separate service and scaling decisions outside C73. P0 and P1 must clear before invitations.

## Verification record

Compared the T3 **App-wide upgrade roadmap** file `wind_final_master_plan_v5.md` (SHA-256 `DF52F9C5EC44149570D883C9E044BC89549461B53463D1EEFC9BE1CDFF97FFDA`) against the SRS in `docs/requirements/`, [project plan](plan.md), [tasks](todo.md), [gap register](pilot-gap-register.md), [quality initiative](quality-plan.md), [systematic audit](systematic-quality-audit.md), [published release record](../docs/CURRENT-WORK.md), [evidence ledger](evidence.md) and the source anchors below. Paths are repository-relative. Line numbers refer to the audited commit, before this documentation revision. This is a targeted source and test audit. No production probe or independent release approval is implied.

- The recorded server deployment is PR #316 `33801bf9`. The recorded Android build is 1.1.18 vc77, EAS `e91a82b5-3853-4de1-866e-e71a59ce36db`, APK SHA-256 `2691bfe179abdd82697b9a86890863ed68ee6dd792943a6d4a21872be042fd09`. The recorded in-place upgrade on OPPO CPH2127 does not establish all role journeys. Earlier C74 D01/D02 results on `0ec1ee44` remain historical. No new OTA or native build was made here.
- Used an isolated scoped Git archive of PR #317 `a50ceeec` on existing SSH Docker worker `shell/t3-worker-b`, workspace `/tmp/wind-audit58-a50ceeec-5349-1805`. Verified archive revision, Node 24.12.0, direct dependency versions and the four vendor paths. Used prepared Linux dependencies with seven lock-matched Expo package overlays. This was a focused environment, without a fresh dependency installation.
- Serialized, offline Docker runs used a two-CPU, 4 GiB memory, 150-process cap and timeouts. The engine reported no swap-limit support. Temporary log names are recorded for traceability. No private data or credentials are attached.

| Check | Result in this audit |
|---|---|
| `npm run lint` and `npm run typecheck` | Passed, including app and server projects. |
| `node scripts/design-check.mjs` and `node tests/design-tokens.test.mjs` | Passed. Catalogue 16,460/16,460, push 585/585, web worker 366/366. Tokens and contrast passed. |
| `npm run test:contracts` | 4 passed. 91 installed and 183 additive boundaries, 21 transitions and 176 exchanges. The structured 503 was a tested failure response. Source checks exited 0 in `source-checks.log`. |
| `npm test -- --filter=<selector>` run serially | 31 suites in `audit-tests.log` and 21 in `audit-more.log`, exit 0. One selector matched two suites. |
| `node tests/commands-sqlite.mjs` | Passed separately in `audit-more.log`, exit 0. The installed request ID replays while general durable commands and the outbox remain disabled. |
| **Total** | **57 suite executions passed**. Tests of disabled functions count as evidence of their gates. They cannot establish enabled behavior. |

First selector set, one invocation per name

```text
dispatch-sqlite ledger-sqlite ops-sqlite payments-sqlite ride-lifecycle-sqlite
native-push-sqlite resource-scope-sqlite activation-gates sqlite-quotes booking-retry-receipt
booking-auth driver-command cancel-race admin-assign custody.test
parcels.test order-recipient-return cash.test admin-cash-command safety.test
privacy-location share.test shared-location background-location scheduled-unaccepted
authz-matrix telemetry-dr-rehearsal pilot-scale-w4 ui-scale-ux-w4 shop-gate
```

Second selector set, one invocation per name

```text
protected-recovery offline-snapshot live-order-sync client-diagnostics driver-recovery-api
api-client.test route-quality route-corpus-calibration place-search trip-search-race
map-policy booking-freight-fields offers.test cash-ceiling shop-flow
pooling.test support-lost-item phone-acs opencode.test large-text.test
payment-rails.test
```

**Unverified in this pass.** Full unit, dependency advisory scan, PG18 and PG16 persistence, browser export, load and readiness suites, signed build and device journeys, consented research, legal decisions, approved external providers, live backup, timed operational recovery, staffed rehearsal and independent review. The recorded results from older revisions do not fill those gaps. The [ministry announcement](https://www.mtde.gov.ps/home/news/23075?culture=ar-SA) was checked for E04 and E40. Its application to this operator remains a decision for qualified local review.

## Scope and responsibility

### E01 · Launch contract

**Partial · P0 · A** · Product · v5 phase 2,20

Specify service, towns and directions, operating hours, languages, role permissions, devices, excluded features, cohort and capacity.

- **Found** — `server/main.ts:122,1472,3325` publishes and enforces a service allowlist. `src/app/welcome.tsx:28,53` (`src/copy.ts:1866,4193`) lists three lines; `src/welcome-carousel.tsx:26–27` defaults signed-out tour slides to `['ride','parcel','shop','cash']`; `src/app/_layout.tsx:128–137` mounts `shop/*` routes without checking `enabledServices` (exposing `src/app/shop/index.tsx:69` / `src/copy.ts:2836`); and `src/app/admin/settings.tsx:16–22,161–164` leaves ride, freight, and plan fields visible.
- **Next** — Tie onboarding and tariff fields to capabilities, including safe pre-session defaults. Prove parcel-only surfaces, deep links, old clients and API refusals in both languages.
- **Pass** — Signed scope matrix. A closed town or excluded service cannot be booked through an old app, link or API.
- **Trace** — `shop-gate`

### E02 · Field discovery

**Missing · P1 · H** · Research · v5 add to 16,20

Observe a sender, recipient without an account, driver and dispatcher. Include Arabic speakers, assistive technology users and weak coverage.

- **Found** — `tasks/systematic-quality-audit.md:75,118` specifies a device grid. `tasks/todo.md:1932` plans rehearsal. No consented task study spanning all pilot roles was located.
- **Next** — Run observed sender, driver, app-less recipient and operator tasks with weak signal and accessibility needs. Log anonymized task outcomes, prioritized fixes and retests.
- **Pass** — Consent, anonymized task notes, failure reasons and a prioritized list of fixes linked to retests.
- **Trace** — `field log`

### E03 · Licensing and safety obligations

**Partial · P0 · A** · Operations · v5 phase 15,20,38

Map platform, licensed carrier, driver, service, insurance, prohibited items, liability, consumer rights, tax and incident duties.

- **Found** — SRS NFR-11 records a legal gate. `src/captain-signup-views.tsx:132,236` distinguishes pending insurance and capture modes. **Owner override (20 Dec 2026):** formal legal memos and commercial insurance policies are deferred to the future public/commercial track (not a pilot engineering hold-back).
- **Next** — Record carrier, lane, vehicle, prohibited-goods and insurance obligations, incident liability and expiry dates. Keep unapproved combinations unavailable. Do not presume a bicycle waiver.
- **Pass** — Dated written local review for each operating model. Unresolved cases remain unavailable.
- **Trace** — `G-LEGAL`

### E04 · Payment applicability

**Partial · P0 · A** · Owner · v5 phase 9,20,46

Identify who sells, collects and settles each amount. Resolve the courier notice, applicable payment methods, receipts and limits.

- **Found** — `src/model.ts:174,183,197` defaults the configurable ceiling to ₪500 and permits higher values. `server/main.ts:308–310,3351,4361` checks price plus applicable COD. **Owner override (20 Dec 2026):** formal MTDE legal memos and licensed PMA PSP onboarding are deferred to the future commercial track; keep the technical `≤₪500` server cash ceiling enforced cleanly in code.
- **Next** — Resolve who collects what, acceptable payment availability, limits and receipts. Enforce the approved rule across quotes, offers, edits and partner orders. Test just below, at and above the boundary.
- **Pass** — Decision with qualified local review and carrier confirmation. Test amounts below, at and above each applicable limit.
- **Trace** — `cash-ceiling`

### E05 · Requirements and change control

**Partial · P0 · A** · Engineering lead · v5 phase 3,20

Trace every critical behavior from a requirements ID to a rule, owner, negative case, metric, test and recovery plan. Record conflicting decisions.

- **Found** — SRS IDs, `tasks/q1-action-family-matrix.md`, C73 and Q01–19 exist. `tasks/todo.md:2090,2151` mixes earlier candidates and later evidence. v5 has no E01–58 disposition.
- **Next** — Use this register with one candidate manifest. Record a person, dependency, due date, proof and retest trigger for every open acceptance item.
- **Pass** — Reviewed requirements matrix, decision log, dependency list, risk owner and acceptance dates per release.
- **Trace** — `P62, C69.1`

### E06 · Staff and economics

**Partial · P1 · O** · Pilot lead · v5 phase 14,18,20,50

Estimate support shifts, driver coverage, per-job cost, reserve for failed deliveries, provider ceilings, escalation backup and stop authority.

- **Found** — `docs/operations/cost-model.md` estimates hosting. `docs/operations/incident-and-degraded-mode.md` leaves coverage and thresholds open. No signed per-shift cost and coverage sheet found.
- **Next** — Cost successful and failed jobs, routes, support, messages and outstanding exposure. Assign backup coverage and stop intake in an understaffed rehearsal.
- **Pass** — One cost sheet and on-call rota per service window. Demonstrate a safe intake stop when capacity runs out.
- **Trace** — `P67`

## Customer, courier and mobile experience

### E07 · Shared journey

**Partial · P1 · H** · Product · v5 phase 2,11,16

Cover entry, availability, pickup, details, price, payer, confirmation, matching, tracking, handoff, receipt, support, cancellation and repeat.

- **Found** — `src/app/book.tsx:595,793,881`, `src/app/order/[id].tsx` and `src/app/receipt/[id].tsx` span booking to receipt. C74 D02 is earlier-build evidence.
- **Next** — Walk sender, captain, operator and no-account recipient through success, no supply, cancel, failure and return on the pinned release. Preserve payer, change warning and help.
- **Pass** — One complete walkthrough per role. No dead ends, forced permissions or ambiguous totals in waiting, empty or failed states.
- **Trace** — `parcels.test`

### E08 · Driver work

**Partial · P0 · B** · Operations · v5 phase 13,15

Define onboarding, approval, availability, vehicle fit, expiry, payout preview, accept or decline, navigation, arrival, exception and earnings.

- **Found** — `server/domain/driver-refusal.ts:26` checks approval, service, load and cash. `server/domain/eligibility.ts:63–69` skips document checks on SQLite. `tests/admin-assign.test.mjs:167–173` substitutes a refusal. In addition, `POST /api/orders/:id/offers/:driver/accept` (`server/main.ts:4340–4368,6282`) skips the PG-only `boundary` lock on SQLite without re-checking `documentRefusal` inside `BEGIN IMMEDIATE` (TOCTOU gap).
- **Next** — Establish a real pilot expiry authority. Exercise expiry and revocation with persisted data across listing, push, offer, accept and admin assignment. Protect existing custody.
- **Pass** — Expired or suspended drivers receive no new work. Existing custody has a supervised safe completion or transfer path.
- **Trace** — `admin-assign`

### E09 · Arabic, English and accessibility

**Partial · P1 · H** · Design · v5 phase 16,34

Use Wind’s kit and text budget. Cover RTL, long names, mixed digits, currency, dates, text scaling, focus, contrast, non-drag controls and spoken map facts.

- **Found** — `src/text-scale.ts:3–5`, `src/ui.tsx` and `src/wind-kit.tsx:24–33` cover scaling, spoken labels and shared controls. Layout suites exist. Physical TalkBack and iPhone results remain open.
- **Next** — Walk Arabic and English, 200% text, non-drag place selection, keyboard, safe areas, reduced motion and Night using the device matrix below.
- **Pass** — Complete booking and help with a screen reader and large text in each language. Check keyboard, sheet and map overlap on physical devices.
- **Trace** — `large-text.test, ui-scale-ux-w4`

### E10 · Mobile lifecycle

**Partial · P0 · C** · Mobile · v5 phase 11,16,19

Plan app startup, suspend, low memory, termination, relaunch, storage full, account switch, token expiry and update mid-order.

- **Found** — `src/protected-recovery.ts:16,101` scopes recoverable material. `src/recovery-storage.ts:20` and `src/driver-command.ts:6–13` preserve action identity. No fresh low-storage or app-kill trace.
- **Next** — Interrupt each role after submit, switch accounts, revoke the session, fill storage and upgrade. Recover only the original actor’s authorized result without resending blindly.
- **Pass** — Kill the app after sending a write, switch identities, return and recover the right order with no leaked cache or double effect.
- **Trace** — `protected-recovery, driver-recovery-api`

### E11 · Weak or absent connectivity

**Partial · P0 · C** · Mobile · v5 phase 11

Keep safe drafts and the last confirmed order locally. Label pending actions, restrict offline writes, bound retries and resolve conflicts on reconnect.

- **Found** — `src/offline-recovery.ts:9–17` caches summaries. `src/booking.ts:117–135` distinguishes pending outcomes. `src/app/book.tsx:595` queries a command receipt.
- **Next** — Check lost reply, stale cache, failed local storage and conflicting edits on a throttled physical device. Require explicit pending state, bounded retries and lookup before retry.
- **Pass** — Drop a response after commit, restart and retry. One receipt survives. An unresolved action can be looked up without starting a new one.
- **Trace** — `offline-snapshot, booking-retry-receipt`

### E12 · Battery, performance and reach

**Partial · P1 · H** · Mobile · v5 phase 7,16,19,34

Budget startup, map, frame stalls, memory, network bytes and battery per tracked hour. Define supported versions, low-storage behavior and web limitations.

- **Found** — `docs/quality/performance.md:10–27` has provisional device goals and workload-specific limits. `src/background-location.ts:116` requests 3-second sampling. No current thermal or energy baseline found.
- **Next** — Run five reference timings and the separate v5 20-start series. Record frames, RSS, data and battery delta for a matched baseline and locked route on each claimed class.
- **Pass** — Physical release-build measurements under movement, lock, weak signal and power saving. Record median, worst, data use and battery change against a baseline.
- **Trace** — `Q13, Q17`

### E13 · Contact and notifications

**Partial · P0 · G** · Mobile · v5 phase 12,17,25

Separate urgent offers, order updates, chat and support. Scope contact, expire messages, protect lock screens, rotate device tokens and fetch current state on open.

- **Found** — `src/push-channels.ts:9`, `server/domain/native-push.ts`, `server/main.ts:2600–2626` scope delivery. `server/domain/phone-provider.ts:91,132` still says Fastship. Synthetic delivery is not carrier evidence.
- **Next** — Correct and verify approved sender identity. Prove consented live channels, denial, deduplication, rotation, expired taps, cold process and no private previews. Test contact cutoff.
- **Pass** — Denied, delayed, duplicated and out-of-order pushes do not revive completed work. Record provider evidence for each promised channel.
- **Trace** — `native-push-sqlite, phone-acs`

### E14 · Distribution and permissions

**Partial · P1 · H** · Release · v5 phase 17,19,29,50

Document signed APK and web update paths. Justify location, camera and notification permissions per role. Keep privacy disclosures, account deletion and support reachable.

- **Found** — `app.json:7,40–45` requests portrait and background location. `app.config.js:22–27,77–92` distinguishes owner/test builds. No v5 consumer/captain flavor switch was found.
- **Next** — Resolve permission separation with the one-app requirement. Inspect signed manifests, actual role transitions, revocation and updates. Verify iPhone web separately, and store disclosures before each store submission.
- **Pass** — Exercise denial and revocation. Verify signer and upgrade continuity. For each store used, review its current data, deletion, permission and listing rules.
- **Trace** — `Q17–18`

## Maps, pricing and marketplace

### E15 · Address and serviceability

**Partial · P1 · D** · Maps · v5 phase 8,10,23

Store confirmed pin, landmark, entrance, language, contact rules and source accuracy. Check town pair, direction, item constraints and permitted service area.

- **Found** — `src/place-search.ts:29` normalizes Arabic. `src/trip-search.tsx:90,145` builds proximity and fallback search. `src/app/book.tsx:1448` passes proximity only when pickup is chosen and not located.
- **Next** — Compare manual and GPS searches for duplicate landmarks across towns. Verify no-GPS and boundary cases, preserve a confirmed pin, and explain the selected entrance in both scripts.
- **Pass** — No-GPS booking works where service is available. A later GPS fix never moves a confirmed pickup. Boundary and duplicate-place fixtures pass.
- **Trace** — `place-search, trip-search-race`

### E16 · Routes and disruption

**Partial · P1 · D** · Maps · v5 phase 8,10,41–43

Separate map tiles, search, routing, road restrictions and dispatch. Timestamp and expire road information. Distinguish an unavailable route from an unavailable map.

- **Found** — `server/domain/route-quality.ts:7–16` adjusts route scores. `src/map-failures.ts:6–23` tracks failed renderers. The incident guide distinguishes routing from tile loss.
- **Next** — Replay a blocked crossing and expiring report with separate router, search and tile failures. Keep support reachable, suppress false ETAs and require consent before repricing.
- **Pass** — A closed crossing, missing route or provider outage produces an honest status and safe operator fallback. No fabricated road line or arrival time.
- **Trace** — `route-quality, map-policy`

### E17 · Location privacy and freshness

**Partial · P1 · D** · Mobile · v5 phase 11,16,19

Keep fix time, receipt time, accuracy, order and sequence. Reject older samples, stop tracking at the right lifecycle boundary and expire public access.

- **Found** — `src/location-state.ts:3–5,29–43` bounds public ETA and markers. `src/location-delivery.ts:25` sets upload cadence. `src/background-location.ts:44,131–134` handles stop and sharing status.
- **Next** — Compare all role views at 29/30, 59/60 and 120/121 seconds, stale samples and revocation. Prove locked background delivery and stop on terminal state on the signed build.
- **Pass** — Move, stop, lock, disconnect and reconnect. Verify freshness cutoffs on customer, driver, operator and public views, including after cancellation.
- **Trace** — `shared-location, background-location, share.test`

### E18 · ETA quality

**Partial · P1 · D** · Maps · v5 phase 10,43,45

Estimate time to pickup separately from time to destination. Include waiting, stops, preparation and uncertainty only where applicable.

- **Found** — `server/domain/journey.ts:8–16` validates time envelopes. `server/domain/eta-calibration.ts:3–11` defines samples and minimum count. A corpus is not measured lane performance.
- **Next** — Capture privacy-safe displayed prediction, forecast stage and actual arrival. Separate pickup and destination, missing estimates, error distribution and range coverage by lane and hour.
- **Pass** — Persist the prediction as shown with time and source. Compare it with actual arrival by lane and time band. Suppress obsolete predictions.
- **Trace** — `route-corpus-calibration`

### E19 · Price and payer

**Partial · P0 · E** · Backend · v5 phase 9,10,40

Use integer agorot, currency, payer, itemized fees, price basis, effective time, rounding, discounts and consent to changes. Respect the active pricing mode.

- **Found** — `server/main.ts:3344–3354` recalculates price and compares submitted price and promo. `server/domain/quotes.ts:10–12` requires a separate SQLite opt-in. `src/booking.ts:16–17` supports both forms.
- **Next** — Verify the default path and the gated path independently. Reprice a stale offer, plan change, promo and destination edit. Reconcile payer, price, discount and commission to integer minor units.
- **Pass** — A tariff changes between display and submission. The agreed amount survives or the user explicitly reconfirms. Receipt and settlement agree.
- **Trace** — `sqlite-quotes, contracts`

### E20 · Dispatch eligibility

**Partial · P0 · B** · Dispatch · v5 phase 15,37

Filter approval, vehicle, capacity, current work, service, location age, cash exposure, hours and route eligibility before ranking by feasible pickup.

- **Found** — `server/main.ts:2809–2812,4276` broadcasts parcel jobs and checks refusal rules. `server/domain/dispatch.ts:47–70` contains ranking. `server/domain/eligibility.ts:25,33–34` gates activation.
- **Next** — Publish what the open board actually guarantees. Require pilot eligibility at claim time. Validate lane, vehicle, stale position and expiry. Benchmark ranking separately before enabling it.
- **Pass** — An ineligible driver cannot accept through an offer, admin action or old link. An eligible driver across a blocked road does not receive a false quick ETA.
- **Trace** — `dispatch-sqlite`

### E21 · Offer races and supply gaps

**Partial · P0 · B** · Dispatch · v5 phase 11,37

Use server deadlines, versioned offers, atomic assignment, limited reoffers, a no-driver outcome, cancellation and reassignment rules.

- **Found** — `server/main.ts:4282–4294` conditionally changes searching to assigned. Competing assignments are exercised in `tests/admin-assign.test.mjs:158–162`. Scheduled release and unaccepted alerts exist.
- **Next** — Race two drivers, delayed accept, operator and customer cancellation together. Prove one assignment, one capacity release and a bounded no-driver result for immediate and scheduled requests.
- **Pass** — Race two accepts, cancellation and a delayed offer. At most one assignment wins, capacity is released once and every participant sees the outcome.
- **Trace** — `admin-assign, cancel-race, scheduled-unaccepted`

### E22 · Reservations and negotiation

**Partial · P0 · B** · Dispatch · v5 phase 11,37,38

If offered, use local service time plus an unambiguous instant, capacity holds, price bounds, acceptance expiry, release deadlines and fallback notices.

- **Found** — `src/booking.ts:138–145` uses Hebron time. `server/main.ts:2858–2867,4321–4367` releases scheduled work and checks offer prices. This matters even before rides if parcel scheduling is exposed.
- **Next** — Test time transitions, stale counteroffers, expiry after tariff change, withdrawal and no-supply notice. Suppress controls for any unapproved mode.
- **Pass** — Test time changes, late driver withdrawal, stale counteroffers and no supply. A reservation cannot appear driver-confirmed prematurely.
- **Trace** — `offers.test, scheduled-unaccepted`

## Order integrity and data

### E23 · Domain boundaries

**Partial · P0 · C** · Architecture · v5 phase 3,4,26

Assign authority for identity, coverage, quotes, orders, driver capacity, tracking, proof, finance, messages and support. Define integration failure boundaries.

- **Found** — `server/domain/` separates pricing, dispatch, custody and finance. `server/main.ts:3344–3384,4234–4301` still coordinates price, mutation and effects. `server/db/runtime.ts:4–22` explicitly gates PostgreSQL.
- **Next** — Name the writer of each business fact, map transaction boundaries and preserve installed clients. Extract only behind passing contracts. Distinguish the proposed DB mode from current configuration.
- **Pass** — Context diagram, data-flow map and a named writer per business fact. Another module cannot silently change price, custody or assignment.
- **Trace** — `contracts`

### E24 · Order states and invariants

**Built core · P0 · C** · Backend · v5 phase 3,11

Specify allowed actor, prior state, revision, preconditions, effects, timers, rejection, retry result and remediation for every transition.

- **Found** — `src/model.ts:50,109–113`, `server/main.ts:3904,4481–4514,4594` and `server/domain/custody.ts:25–71` model main states, holds, exceptions and returns. The contract run covered 21 transitions.
- **Next** — Retain negative tests for old revisions, stale assigned drivers, repeated completion, cancellation and return. Field proof of custody remains E29.
- **Pass** — Model tests enumerate legal and illegal transitions. A terminal order cannot be reopened by an old event or ordinary retry.
- **Trace** — `cancel-race, custody.test, safety.test`

### E25 · API and client compatibility

**Built core · P0 · C** · Backend · v5 phase 3,5,11

Version request, response, error and event schemas. Define authentication, pagination, timeouts, retry hints, limits and supported app versions.

- **Found** — `src/wire-contracts.ts:17–45`, `src/api-client.ts:9–28` and `scripts/check-contracts.mjs` check typed boundaries and structured failures. Contract results cover 91 installed and 183 additive boundaries.
- **Next** — Freeze the installed fixture before adding a flags endpoint. Require oldest-client replay and unknown optional field handling whenever a contract changes.
- **Pass** — Contract tests exercise current and oldest supported clients, unknown optional fields and retired versions with an active order.
- **Trace** — `contracts, api-client.test`

### E26 · Idempotent commands

**Built core · P0 · C** · Backend · v5 phase 11

Scope a durable request ID to actor, action and intent. Bind it to submitted data and commit the result with the business change. Define expiry and lookup.

- **Found** — `src/booking.ts:37–46`, `server/main.ts:3446–3492,4717–4743` and `server/domain/booking-receipts.ts:13–26` bind supported retries to actor, payload and saved result. SQLite request IDs work independently of PG command envelopes.
- **Next** — Retain lost-response, different-payload and revoked-session tests for existing commands. Require an explicit retry contract for any added money or status action.
- **Pass** — Same request returns the same outcome. Changed data with the same key is rejected. A new key cannot bypass a terminal-state constraint.
- **Trace** — `booking-retry-receipt, driver-command, commands-sqlite`

### E27 · Durable notifications and sync

**Partial · P0 · G** · Backend · v5 phase 5,11,12,27

Commit event intent with the order, retry delivery with limits, deduplicate consumers, version updates and support snapshot recovery after gaps.

- **Found** — `server/main.ts:2405–2415` queues PostgreSQL events but defers SQLite pushes in process. `server/db/persistence.ts:173–184` drains the memory list. `server/domain/events.ts:34–35` excludes SQLite.
- **Next** — Prove a server stop between commit and delivery. Persist and deduplicate critical intents or supply a verified independent reconciliation and alert path. Snapshots must recover missed updates without reviving expired work.
- **Pass** — Crash after database commit and before publish. Delivery resumes safely. A stale message cannot roll back state, charge twice or create a second job.
- **Trace** — `native-push-sqlite, live-order-sync`

### E28 · Schema and persistence

**Partial · P1 · I** · Data · v5 phase 3,4,19,26,27

Document tables, constraints, indexes, data ownership, audit records, retention, clock source, migrations, backup compatibility and workload limits.

- **Found** — `server/db/sqlite-schema.ts:443` reaches user version 3. `server/db/postgres-schema.ts:6` declares 63. `server/db/runtime.ts` restricts the PG path. v64–73 remain proposed in v5.
- **Next** — Verify fresh, upgrade, interrupted migration and restart on the actual pilot database. Bind checksums, latency and restored data to the candidate. Keep PG rehearsal separate from cutover approval.
- **Pass** — Review representative query plans and write contention. An interrupted migration leaves a recoverable supported version with reconciled counts.
- **Trace** — `Q15, telemetry-dr-rehearsal`

### E29 · Parcel custody

**Partial · P0 · E** · Operations · v5 phase 9,11,18

Capture allowed contents, package count, size, sender, recipient, payer, custody events, proof, failed attempts, damage, refusal and return ownership.

- **Found** — `server/domain/custody.ts:8–25,70–71` records events. `server/domain/order-recipient.ts:11,79` limits attempts. `server/main.ts:1177–1189` counts attempts. An aggregate piece count does not identify an individual lost piece.
- **Next** — Reconcile holder, item count, condition, exception owner and return proof. Drill missing piece, refusal, unreachable recipient, loss and damage. Restrict unsupported split handoffs.
- **Pass** — Every piece has an accountable holder from pickup until delivery or verified return. Lost or damaged items have an owned investigation and claim.
- **Trace** — `custody.test, order-recipient-return`

### E30 · Proof and exceptions

**Built core · P0 · E** · Safety · v5 phase 9,11,15

Separate pickup, delivery and return confirmation. Scope any code to order, person or role and purpose. Limit attempts, protect resets and audit exceptions.

- **Found** — `server/main.ts:599,4483–4514,4541–4546` separates return and completion codes, restricts no-code completion to ride, and locks after five failures. `server/domain/order-recipient.ts:11` separately caps delivery attempts at three.
- **Next** — Retain correct-stage, lock, reset, replay and public-redaction checks. Exercise the no-account recipient and supervisor reset on the final phone.
- **Pass** — A wrong, reused or expired code fails. No public page exposes a code. A reset and manual resolution leave attributable, minimal records.
- **Trace** — `order-recipient-return, share.test, parcels.test`

## Money, trust and personal safety

### E31 · Cash and goods collection

**Partial · P0 · E** · Finance owner · v5 phase 9,14,18

Separate service fees, goods collected for others, driver entitlement, commission, adjustments and remittance. Define cash limits, shortfalls, change and receipts.

- **Found** — `server/domain/door-cash.ts:1–16` captures optional evidence of a variance. `server/main.ts:5242–5288,5398–5404` calculates exposure and confirms remittances. Physical cash, driver debt and a settlement are different facts.
- **Next** — Show opening cash, received, handed over, adjusted, pending, disputed and closing totals by driver and reference. Reconcile shortages to an owned case. Keep unapproved goods COD off.
- **Pass** — Reconcile opening balance plus collections minus authorized outflows to closing custody. Keep every difference in an owned case until resolved.
- **Trace** — `cash.test, cash-ceiling`

### E32 · Financial integrity

**Partial · P0 · E** · Finance owner · v5 phase 9,14,32

Keep append-only postings with a business reference and balancing entries. Split earned, collected, owed and paid. Correct by linked reversal or adjustment.

- **Found** — `server/main.ts:5435–5499` deduplicates cash entries. `server/domain/ledger.ts:17–28` gates journals on PG. `server/domain/cash-ops.ts:39–54` checks finance and pending status, allows an optional reference and has no distinct-recorder condition there.
- **Next** — Settle the one-owner versus independent-confirmation rule explicitly. Require attributable evidence and a conservative unresolved path. Replay remittance, correction and reversal with zero unexplained agorot. Do not count unavailable PG journals.
- **Pass** — Replay completion, duplicate a payout request and reverse an error. One business effect remains, debits equal credits and the original record is still available.
- **Trace** — `ledger-sqlite, admin-cash-command`

### E33 · Support and disputes

**Partial · P0 · F** · Support · v5 phase 13,18,31

Provide order history, structured issue reasons, lost-item, damage, failed delivery, disputed charge and safety routes. Separate intake from money authority.

- **Found** — `server/domain/support.ts:38–87` handles tagged cases and lost items. `server/main.ts:3881` separates credit authority. `src/app/admin/support.tsx` is an existing surface.
- **Next** — Assign primary and backup responders, restricted evidence, age and escalation. Verify disputed delivery, loss, cash discrepancy and appeal without general support moving money.
- **Pass** — A support agent reconstructs a case without unrestricted access. Only the owner can authorize money actions in the present operating model.
- **Trace** — `support-lost-item`

### E34 · Personal safety response

**Partial · P0 · F** · Safety · v5 phase 13,18,20

Plan customer and driver help, verified local emergency options, safe channels, escalation shifts, trip freeze, evidence access and confidential resolution.

- **Found** — `server/main.ts:3899–3958` freezes orders on open incidents and checks support for list and resolution. `tests/safety.test.mjs` covers confidentiality and holds. The distinct v5 safety assignment is unresolved.
- **Next** — Simulate data loss, unavailable responder and stale advance during a report. Verify confidential backup escalation, emergency access, staffed response time and authorized restart. Do not call emergency services in drills.
- **Pass** — Simulate an incident with a failed data connection and a backup responder. No hidden report is exposed or silently marked delivered. Verify safe resumption.
- **Trace** — `safety.test`

### E35 · Authentication and recovery

**Partial · P0 · G** · Security · v5 phase 12,13,22

Specify registration, verified contact where required, recovery, session expiry, device loss, role changes, revocation and strong administrator authentication.

- **Found** — `server/main.ts:1324–1402,1810`, `server/domain/session-policy.ts:2–4` and `server/domain/owner-control.ts:25–35` implement account and privileged access. Provider options depend on configuration.
- **Next** — Bind signup, recovery, device loss, lockout, revocation and privileged access to the actual approved provider and candidate. Prove the old session cannot resume after a reset.
- **Pass** — Sign out remotely and change roles during an active job. The old session loses access while a legitimate user can recover the job safely.
- **Trace** — `booking-auth, phone-acs`

### E36 · Authorization and audit

**Partial · P0 · F** · Security · v5 phase 13,28

Define permitted fields and actions for customer, assigned driver, recipient, merchant, dispatcher, safety, finance and support by state. Audit sensitive reads and changes.

- **Found** — `server/domain/ops.ts:8–28` defines six roles, with a legacy admin fallback and PostgreSQL-gated staff scoping. Incident routes require support and `server/main.ts:5548` checks admin for statistics. SQLite ops endpoints reject unavailable operations.
- **Next** — Build a route, actor, field and state matrix for HTTP, live reads, public links and exports. Resolve safety versus support and finance versus general stats. Preserve the owner-only money restriction.
- **Pass** — Role and object matrix covers all clients, exports, public links, live updates and admin overrides. A reassigned driver loses access promptly.
- **Trace** — `authz-matrix, ops-sqlite`

### E37 · Mobile and service protection

**Partial · P0 · F** · Security · v5 phase 1,6,7,13

Threat-model trust boundaries. Review transport, secure storage, key custody, input validation, secret rotation, uploads, deep links, resource quotas and dependencies.

- **Found** — `src/storage.ts:17–21` uses native secure storage. `server/domain/opencode.ts:24–25` blocks production execution, while `server/main.ts:1295–1297` registers the service. This is a packaging issue to verify, not evidence of production execution.
- **Next** — Inventory trust boundaries, release-only routes, signing and dependency provenance. Verify release exclusion of test integrations and incident/key-rotation response. Preserve isolated test doubles and their assertions.
- **Pass** — Review relevant OWASP controls, secure configuration and redacted logs. Track each residual risk to severity, owner, mitigation and retest.
- **Trace** — `opencode.test, activation-gates`

### E38 · Privacy and data lifecycle

**Partial · P0 · F** · Privacy · v5 phase 11,16,19,20

Inventory contact details, documents, location traces, support notes, proof and SDK transfers. Define purpose, lawful basis, minimum fields, sharing, deletion, exceptions and retention.

- **Found** — `server/main.ts:2042–2117,6489–6495,6653–6655` handles deletion and selective expiry. Public tracking has a restricted contract in `docs/quality/contracts.md`. No complete retention and restore-erasure record was located.
- **Next** — Inventory traces, contacts, proof, incident records, backups and SDKs. Verify access, export, expiry, revocation and deletion after restore, including retained legal records.
- **Pass** — Test expiry, revocation, account deletion, retained legal records and deletion after backup recovery. No phone, proof code or precise location in analytics.
- **Trace** — `privacy-location, share.test`

### E39 · Fraud, abuse and fairness

**Partial · P0 · F** · Risk · v5 phase 13,21,44,45

Review fake completions, collusion, repeated cancellations, unsafe reports, promotion abuse and location anomalies. Require evidence review and a path to appeal.

- **Found** — `server/domain/block-review.ts`, `server/main.ts:4509–4514` and `server/domain/dispatch.ts:47–50` provide review, proof limits and a ranking rule. No field fairness report was found.
- **Next** — Rehearse disputed blocks, false GPS anomalies, legitimate checkpoint delays and repeat abuse. Compare outcomes by lane and shift and record reasons and human appeal. Keep automatic penalties gated.
- **Pass** — Run legitimate delay and GPS-error cases alongside abuse scenarios. Review overrides and false positives by area before automating restrictions.
- **Trace** — `P63, Q06`

### E40 · Electronic payment path

**Missing · P0 · A** · Finance owner · v5 phase 9,46

If required or approved, use a licensed provider and scope card obligations. Model pending, success, decline, unknown, refund, dispute, settlement and payout independently.

- **Found** — `server/domain/payments.ts:22–39,350` selects a fake in tests or no provider. `src/payment-rails.ts` describes rails. `tests/payments-sqlite.mjs:35` expects unavailability. A live licensed integration is absent from this path.
- **Next** — Resolve legal need now. If required, move provider contracting and safe settlement ahead of invitations. Otherwise keep it off. Prove unknown outcomes, duplicate callbacks, reversals, refunds and statement matching before activation.
- **Pass** — Validate provider signatures, duplicate and late events, timeout lookup, refunds and statement reconciliation. If legally required, this blocks the pilot.
- **Trace** — `payments-sqlite, payment-rails.test`

## Software delivery and operations

### E41 · Construction and maintainability

**Partial · P1 · I** · Engineering lead · v5 phase 1,3,4,6,26

Set module contracts, coding conventions, shared abstractions, error handling, review ownership, reproducible environments, architecture decisions and a debt register.

- **Found** — `scripts/typecheck.mjs:31,36` checks two projects. `src/wire-contracts.ts` and `server/domain/` share boundaries. `server/main.ts:3325–3492` still orchestrates many concerns.
- **Next** — Map one parcel from entry to settlement with writers, transactions, side effects and tests. Document module owners and debt. Require a second engineer to trace one change before extracting modules.
- **Pass** — A second engineer can follow an order, change one rule and identify dependent tests. Remove duplicate rules across mobile, web and support.
- **Trace** — `contracts, Q01`

### E42 · Testing strategy

**Partial · P1 · I** · QA · v5 phase 6,11,19,20

Map risks to unit, state-model, property, integration, contract, migration, concurrency, end-to-end, accessibility, localization and field tests. Use synthetic fixtures.

- **Found** — `scripts/run-tests.mjs`, `scripts/check-contracts.mjs` and `scripts/check-persistence.mjs` select different suites. The SQLite command check belongs to persistence. C74 covers earlier artifacts.
- **Next** — Link each critical rule and negative case to a revision, fixture, expected result, owner and rerun trigger. Add state sequences, concurrency and interrupted-upgrade coverage. Run each required tier independently.
- **Pass** — Each high-risk rule has a failure test, evidence type, revision and retest trigger. Keep field, provider and isolated results separate.
- **Trace** — `Q01–19, C74`

### E43 · Build and supply chain

**Partial · P1 · I** · Release · v5 phase 1,6,7,17,19,29

Pin toolchain and dependencies, inventory packages and licenses, isolate signing credentials, review third-party SDKs, scan artifacts and document urgent patch ownership.

- **Found** — `.github/workflows/ci.yml:15,34,51,66` pins Node and PostGIS and runs a dependency audit. `app.config.js` and `eas.json` distinguish builds. No exercised signer-loss record was located.
- **Next** — Generate a license and component inventory, verify vendors and release contents, bind signed hashes to source and CI, isolate credentials and rehearse emergency SDK replacement and signing recovery.
- **Pass** — Record source revision, dependency inventory, build provenance, signer and artifact hash. A compromised SDK or signing credential has an exercised response.
- **Trace** — `check:audit, Q18`

### E44 · Release and rollback

**Partial · P1 · I** · Release · v5 phase 5,17,19,29,50

Separate test and production configuration. Track web, API, database, binary, update and flag versions. Stage changes and preserve compatibility during rollback.

- **Found** — `docs/operations/deploy.md` describes checkpoint and recovery. `docs/CURRENT-WORK.md` records web/API and Android publication separately. `server/domain/runtime-readiness.ts:51–79` has client fences.
- **Next** — Test upgrade with unresolved work, staged exposure, halt and compatible rollback across binary, OTA, web cache, API and data. Confirm the actual served revision and reconcile queued actions.
- **Pass** — Upgrade over the previous signed build during an order. Verify rollback without downgrading incompatible data or losing accepted work.
- **Trace** — `Q18, activation-gates`

### E45 · Capacity and overload

**Partial · P1 · I** · Reliability · v5 phase 5,19,20,37,45

Model peak offers, tracking, public viewers, retries, map calls, lock contention, storage, provider quotas and support demand. Bound queues and shed optional work first.

- **Found** — `scripts/check-load.mjs:159–203,251–265` measures mixed traffic, login load and latency. `tests/pilot-scale-w4.test.mjs` is a regression check. No full current saturation run was counted.
- **Next** — Budget active users × requests, GPS, offers, link viewers and retries. Ramp, spike and soak with slow dependencies. Preserve active custody and safety during intake stop. Measure backlog drain and losses.
- **Pass** — Run realistic ramp, burst and sustained traffic. Under saturation, protect active custody and safety, pause new intake and recover without duplicates.
- **Trace** — `pilot-scale-w4, test:load`

### E46 · Signals and alerts

**Partial · P1 · I** · Reliability · v5 phase 5,13,18,19

Correlate privacy-safe logs, metrics and traces. Monitor stuck orders, safety reports, cash gaps, dispatch latency, stale tracking, backup age, crashes and provider failures.

- **Found** — `server/domain/telemetry.ts:17` normalizes route groups. `server/domain/diagnostics.ts`, `server/main.ts:2632–2691,5629–5630` and `src/app/admin/index.tsx` expose diagnostics, incidents and backup freshness.
- **Next** — Trigger redacted alerts for stuck handoff, stale tracking, money variance, delivery backlog, client crash and stale backup. Capture page, named acknowledgement, drill-down, escalation and resolution.
- **Pass** — Trigger a real test alert through the approved path. A responder locates the affected job, acknowledges the issue and follows the runbook.
- **Trace** — `client-diagnostics, telemetry-dr-rehearsal`

### E47 · Provider continuity

**Partial · P0 · G** · Operations · v5 phase 10,12,18,25,46

Inventory identity, notifications, maps, routing, messaging and payment dependencies. Document ownership, access, expiry, cost, service limits, outage behavior and exit plan.

- **Found** — `docs/operations/provider-failures.md` documents fallback. `server/domain/runtime-readiness.ts:31–48` exposes capability and map configuration. This cannot attest to provider access or uptime.
- **Next** — Record named owner, credentials custodian, expiry, quotas, cost, outage fallback and exit procedure per dependency. Simulate loss and recovery separately from approved live channel checks.
- **Pass** — Exercise unavailability and recovery for each required service. Test authorized real delivery separately. Mock success cannot establish a working provider.
- **Trace** — `phone-acs, map-policy`

### E48 · Recovery and continuity

**Partial · P1 · I** · Operations · v5 phase 19,20,27

Define maximum tolerable data loss and recovery duration. Protect off-host backups, keys, configuration and provider journals. Document manual custody during downtime.

- **Found** — `docs/operations/restore.md:50` covers SQLite. `server/domain/dr-rehearsal.ts` and its isolated test exercise recovery. A fresh marker alone cannot establish recovery time or data loss.
- **Next** — Set recovery-time and loss limits before rehearsal. Restore an off-host copy into isolation, verify integrity, reconcile custody and external effects and time a compatible rollback with a manual custody register.
- **Pass** — Restore into an isolated target, time it, check integrity and reconcile orders, cash and external effects before resuming writes.
- **Trace** — `telemetry-dr-rehearsal, Q15`

### E49 · Incidents and pilot control

**Partial · P1 · O** · Pilot lead · v5 phase 13,18,20,21

Define severity, duty roster, escalation, intake stop, active-job rescue, communication, breach review, restart criteria and learning review.

- **Found** — `docs/operations/incident-and-degraded-mode.md` gives response guidance. `scripts/check-readiness.mjs:20–23` can narrow service scope. `tasks/todo.md` leaves P67 and P68 open.
- **Next** — Run the shift with the primary responder absent. Demonstrate stop, active-job rescue, communications, escalation, authorized restart and post-incident actions. Verify new intake fails while existing jobs remain operable.
- **Pass** — A rehearsal covers all in-scope roles and a responder absence. Record who stopped bookings, protected people, recovered custody and authorized restart.
- **Trace** — `P67–68, C75`

### E50 · Data quality and economics

**Partial · P1 · O** · Analytics · v5 phase 5,14,18,21,50

Version events and definitions. Measure the full funnel, reliability, support effort, variable cost, cancellations and service disparities with minimum necessary data.

- **Found** — `server/main.ts:5548–5571` reports daily statistics including commission. `docs/operations/cost-model.md` covers infrastructure. No verified funnel-to-books report was located.
- **Next** — Version events, deduplicate by business ID, reconcile orders to cash and measure contribution per completed and attempted job, support effort and lane disparities. Define window, denominator, threshold and response.
- **Pass** — Reconcile counts with authoritative orders and books. Duplicate events do not inflate totals. Each metric has a denominator, window, owner and response.
- **Trace** — `P67, day 7`

### E51 · Maintenance and retirement

**Partial · P1 · O** · Engineering lead · v5 phase 6,7,19,29,50

Schedule dependency, OS and policy review, capacity review, backup drills, client sunset, key rotation, incident follow-up and vendor offboarding.

- **Found** — `server/domain/runtime-readiness.ts:51–79` separates general and cash version checks. `server/main.ts:6489–6495` prunes selected records. A retirement calendar and exit drill remain open.
- **Next** — Prove safe handling of an old client with pending work. Schedule OS, SDK, dependency, capacity, policy and backup review. Rehearse key rotation and vendor retirement with required records preserved.
- **Pass** — Demonstrate safe handling of an obsolete client with live work. Retire data, credentials and integrations only after required records are preserved.
- **Trace** — `activation-gates, Q19`

## Separate service and growth decisions

### E52 · Passenger rides

**Partial · P2 · R** · Ride lead · v5 phase 37,38,40

Validate operator, driver, vehicle, fares, insurance, boarding identity, arrival, wait, no-show, trip sharing, emergency help, destination changes, end proof and feedback.

- **Found** — `server/domain/ride-lifecycle.ts:18–33` has a five-minute grace, one two-minute extension, a test gate for boarding and a PostgreSQL availability check. `server/main.ts:4483–4514` handles end proof separately.
- **Next** — Before reopening, verify licensing, insurance, vehicle and boarding identity, no-show dispute, destination and fare consent, sharing, emergency response, end proof and feedback. Demonstrate a blocked unsafe start.
- **Pass** — Wrong vehicle or PIN prevents start. A disputed no-show, changed route, lost phone and safety hold all have authorized recovery.
- **Trace** — `ride-lifecycle-sqlite, drill 14`

### E53 · Shared seats and complex trips

**Partial · P2 · R** · Dispatch · v5 phase 37,38,43,45

If approved, model seat and vehicle use on each segment, overlap, pickup order, privacy, detours, unaccompanied riders and incompatible loads.

- **Found** — `src/model.ts:155,403–420` has corridor and capacity helpers. `tests/pooling.test.mjs` exercises pooling. A shared helper does not establish server coverage on every booking route.
- **Next** — Enforce corridor, seat and segment rules atomically. Race the last seat and test detour, incompatible cargo, cancellation isolation, privacy and unaccompanied-rider policy. Keep disabled without approval.
- **Pass** — Concurrent requests for the last seat cannot overbook. One rider’s cancellation never exposes or cancels another rider’s trip.
- **Trace** — `pooling.test, drill 14`

### E54 · Merchant and catalog

**Partial · P2 · S** · Shop lead · v5 phase 35,36,40

Verify merchant, branch, hours, delivery area, menu, options, quantities, item availability, taxes, preparation time, fees and capacity.

- **Found** — `server/domain/shop.ts:102–117,236,369` provides table detection, merchant and catalogue behavior. `server/main.ts:4412,4428` checks shop availability. C73 excludes shop on the pilot.
- **Next** — Validate licensed branches, hours, delivery areas, modifiers, stock, preparation capacity, taxes and fee versions. Race checkout with closing, changed prices and the last item. Require informed reconfirmation.
- **Pass** — Race checkout against closing or selling the last item. Reject or reconfirm any changed basket before commitment.
- **Trace** — `shop-gate, shop-flow`

### E55 · Shop fulfillment

**Partial · P2 · S** · Shop lead · v5 phase 30,35–37,40

Coordinate merchant acceptance, preparation, driver dispatch, pickup, failed delivery, substitutions, partial refunds, food handling and merchant settlement.

- **Found** — `server/domain/shop.ts:63,535,584,1278–1297` handles acceptance, cancellation and refund ledger entries. A ledger booking does not show the customer received money.
- **Next** — Exercise substitution with silence, late kitchen, food handling, pickup mismatch, failed delivery, claim and partial refund. Match actual disbursement, merchant statement, commission and driver payout.
- **Pass** — A missing item, late kitchen and rejected replacement produce the right customer amount, driver payout and merchant statement.
- **Trace** — `shop-flow, drill 15`

### E56 · Freight and special items

**Partial · P2 · T** · Operations · v5 phase 39,40

If enabled, scope dimensions, weight, crew, equipment, exclusions, insurance, permits, condition evidence and access constraints.

- **Found** — `src/freight-scope.ts:3–27` and `src/freight-details.tsx` capture physical requirements. `server/domain/eligibility.ts:37–45` gates measured scope. The pilot excludes this service.
- **Next** — Approve goods, vehicle, crew, equipment, access, condition evidence, insurance and permits. Simulate an inaccessible site and vehicle mismatch. Require a consented new quote or an authorized cancellation.
- **Pass** — A mismatched vehicle or inaccessible site triggers an authorized re-quote or cancellation without surprise charges.
- **Trace** — `booking-freight-fields`

### E57 · Shared database migration

**Partial · P2 · M** · Data lead · v5 phase 3,4,26,27

Before multi-line operation or additional writers, obtain project approval for PostgreSQL. Rehearse export, import, concurrency, verification, switchover and rollback.

- **Found** — `server/db/postgres-schema.ts:6` declares version 63. `scripts/migrate-postgres.mjs`, `.github/workflows/ci.yml` and `docs/operations/restore.md:91` provide migration and parity tooling. No cutover approval is inferred.
- **Next** — Rehearse snapshot and deterministic import, parity under concurrent writes, backup restore, writer fence, cutover and recovery including post-switch writes. Compare orders, roles, custody and money exactly. Require separate approval.
- **Pass** — Show equivalent order, custody, role and money totals, tested restore and an approved handling plan for post-switch writes. No implicit cutover.
- **Trace** — `Q15, test:persistence`

### E58 · Scale and optimization

**Partial · P3 · X** · Architecture · v5 phase 26,41–45,48,49

Profile before adding services, partitions, queues or machine learning. Compare any dispatch or ETA change against a simple baseline, operating cost and fairness.

- **Found** — `server/domain/dispatch.ts:15,46–50` ranks a shortlist using pickup time and idle credit. `server/domain/eta-calibration.ts:3–11` defines calibration. Neither shows field improvement on parcel jobs.
- **Next** — Benchmark the current board before indexing, pooling, service splits or prediction changes. Compare lane and shift cohorts, repeatability, total cost and fairness. Require a maintainer, fallback and stop threshold.
- **Pass** — Show repeatable improvement across representative towns and peak periods, safe fallback and a named maintainer. Stop if safety or reliability worsens.
- **Trace** — `route-corpus-calibration, Q13`
