# Implementation plan: the pricing plan's open items

Prepared 11 December 2026 against `origin/master` `3883ef9f` (release 1.1.15, client build 10115).
Spec: [Wind pricing implementation plan](../../tasks/WIND-PRICING-IMPLEMENTATION-2026-12-07.md) and its [report](../../reports/Wind%20pricing%20for%20Palestine.md).
Tickets: `issues/NN-*.md` in this folder (repo tracker, see `docs/agents/issue-tracker.md`). `tasks/plan.md` and `tasks/todo.md` still hold the 29 October plan. This plan does not replace them.

## Overview

The pricing plan's 10 December status line lists four open items. This plan covers each one:

1. **Offer consent bound to a revision.** A customer accepts one exact offer write, not just an amount. A retry after a lost response returns the winning result.
2. **Server quotes on SQLite.** Production runs SQLite (D-11). There, `quotesAvailable()` returns `false`, so live bookings never use the immutable quote path. The same-town/inter-town category check at create does not run in production.
3. **Area classification.** Today `isLocalParcel` (a city ID plus a 20 km `servedCity` radius) decides the ₪10/₪20 tier. Replace it with a versioned classifier that can grow into reviewed areas and lanes.
4. **The ₪70 Israel-side tier.** Its scope is decided: delivery to towns inside Israel, Arab and Israeli (11 Dec). It stays owner-gated on East Jerusalem, directions and carrier. It is ticketed as blocked so it does not get lost.

## What the code says today (checked 11 Dec)

| Fact | Where |
| --- | --- |
| `quotesAvailable` returns `false` unless `db.backend === 'postgres'` | `server/domain/quotes.ts:9` |
| Quote SQL uses `?::uuid` and `?::jsonb` casts, and `FOR UPDATE` at consume | `quotes.ts` `createQuoteRecord`/`fetchQuote`/`consumeQuote`; `server/main.ts` ~2681, ~2823 |
| Restriction crossings use PostGIS (`ST_Intersects`, `ST_DWithin`, `ST_LineLocatePoint`). If the query fails, the crossing reads as `query_failed`, which makes the result uncertain | `quotes.ts` `buildCrossings` |
| The SQLite `quotes` table exists, adds `priority` later and has no `declared_scope` column | `server/db/sqlite-schema.ts:273` |
| Destination change requires `persistence.backend === 'postgres'` for a quote-bound change | `server/main.ts` ~2920 |
| `order_offers` is `(order_id, driver_id, price, created_at)`. There is no revision, and accepted or expired rows are deleted | `sqlite-schema.ts`, `postgres-schema.sql:91` |
| Accept checks `expectedPrice` only, and a second accept after success returns `409 order_changed` | `server/main.ts` `/api/orders/:id/offers/:driver/accept` |
| The app already sends `quoteId` and re-quotes on `quote_expired`, `quote_consumed`, `itinerary_changed` and `quote_not_found` | `src/app/book.tsx:654`, `:692` |
| `quotes.mjs`, `quotes-routing.mjs` and `pg-offers.mjs` run only in the PostgreSQL persistence suite. `offers.test.mjs` runs on SQLite | `scripts/check-persistence.mjs`, `scripts/run-tests.mjs` |

## Architecture decisions

- **An offer revision is an opaque server token that is never reused.** Offers are deleted on accept and on expiry, so a per-row counter would restart at 1 and could match stale consent. Use a fresh UUID (or a global sequence) on every insert or update.
- **Old clients keep working.** `expectedPrice` alone is still accepted until `WIND_MIN_CLIENT_BUILD` is raised in a later release. A client that sends `expectedRevision` gets the strict check.
- **SQLite quotes ship behind a flag** (`WIND_SQLITE_QUOTES=1`, default off). They become production behavior through the deploy runbook only after a database copy with quote rows passes the DR rehearsal and a rollback check.
- **One SQL dialect seam, not a repository layer.** Branch the few PostgreSQL-only statements on `db.backend` inside `quotes.ts`. Restriction geometry on SQLite is a pure TypeScript module that is tested for parity against the PostGIS results.
- **The classifier starts by reproducing today exactly.** Version 1 of the area dataset is the current city ID plus 20 km radius rule. Parity with `isLocalParcel` on the corpus is the gate. Reviewed polygons and lanes come later as version 2+ data, not as a code rewrite.
- **Out of scope:** passenger pilot pricing (step 4), recorded tips (step 5, needs a PAY-08 amendment), the shop fee promotion rework (step 6, the ₪7 floor already exists), and the release of 1.1.15 itself (tracked in `docs/CURRENT-WORK.md`).

## Dependency graph

```
01 offer revision ──► 02 accept by revision ──► 03 replay-safe accept
04 requeue audit (research, independent)

05 portable quote SQL ─┬─► 07 SQLite quotes (flag) ──► 08 production rollout
06 SQLite crossings ───┘                │
                                        ▼
09 classifier v1 ──► 10 corpus ──► 11 quote/create use classifier
12 Tulkarm zone dataset (approved 11 Dec) ──► 13 ₪70 tier (owner)
```

## Task list

### Phase A: offer consent (money; two reviewers each)
- [x] 01 · Offer revision token on both backends (M) — #239
- [x] 02 · Accept the exact revision and amount (S) — #241
- [x] 03 · Replay-safe accept and the stored accepted revision (M) — #244
- [x] 04 · Audit price ceilings on every requeue and reassignment path (research) — #243

### Checkpoint A
- [ ] `offers.test.mjs` (SQLite) and `pg-offers.mjs` (PostgreSQL 18) pass in the cloud sandbox, along with lint and both typechecks
- [ ] Two independent reviewers return `APPROVED` on the final diff
- [ ] A53: a driver edits an offer while the customer's card is open, and accepting the old card shows `offer_changed` in Arabic and English

### Phase B: server quotes on SQLite (money and persistence; two reviewers each)
- [x] 05 · Make quote SQL portable and add `declared_scope` on SQLite (M) — #245
- [x] 06 · Restriction crossings without PostGIS (M) (highest unknown; start early) — #248
- [x] 07 · Turn on quotes on SQLite behind `WIND_SQLITE_QUOTES` (M) — #250

### Checkpoint B
- [ ] New SQLite quote suite plus `quotes.mjs` and `quotes-routing.mjs` (PostgreSQL) green, along with `check-contracts` and the persistence gate
- [ ] DR rehearsal (`scripts/dr-rehearsal-check.mjs`) is `GO` on a database copy that holds quotes, and an older binary still boots on it
- [ ] A53 booking walk with the flag on: quote, wait past 120 s, confirm, and see the re-quote; a parcel pin moved across towns gives `itinerary_changed`
- [ ] 08 · Production rollout (blocked on the sandbox `wp0*` cleanup the owner must approve)

### Phase C: area classification
- [x] 09 · Pure classifier, with dataset v1 equal to today's rule (S) — #246
- [x] 10 · Arabic and English parcel location corpus (S) — #249
- [x] 11 · Price, create and the category check use the classifier and record its version (M) — merged in #255 (c81d4ca1), not deployed

### Checkpoint C
- [ ] Corpus parity is 100% against `isLocalParcel`, and preview, create, job board and receipt agree on ₪10 and ₪20 for both backends
- [ ] `npm run screens` and the design checks are unchanged (this is server only, so the copy budget does not move)

### Phase D: owner-gated
- [ ] 12 · First pricing lanes: build the Tulkarm zone dataset (ready-for-agent; owner approved the zone 11 Dec)
- [ ] 13 · ₪70 Israel-side tier (needs-info; blocked by 11 and 12)

## Parallelization

- Phase A (offers) and Phase B (quotes) both edit `server/main.ts`. Keep one writer per file and run them one after the other.
- 06 and 09 are new pure modules with their own tests. Either can be built alongside the current phase.
- 04 is read-only research and can run at any time.

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| The SQLite geometry check disagrees with PostGIS near the 200 m band | High: a wrong `route_prohibited` or a missed prohibition | 06 uses shared fixtures that run against PostGIS in `quotes-routing.mjs` and against TypeScript in a SQLite suite. Anything inside the band reads as uncertain, never prohibited. |
| Quotes on SQLite add a 120 s expiry and new `route_prohibited` refusals in production | Medium: more re-quotes, possible booking friction | Ship behind a flag. The app already re-quotes. Watch telemetry (`/api/admin/runtime`) for 409 rates after enabling it. |
| An additive `ALTER` on `order_offers` or `quotes` breaks an older binary during rollback | High | Only nullable columns with defaults are added. The DR rehearsal plus the old-binary boot check in checkpoint B covers it. |
| Requeue paths reopen an order above the accepted fare | High (consent) | Ticket 04 proves each path with a test before any fix ticket is cut. |
| The cloud sandbox disk is full (`wp0*` schemas) | Blocks the PostgreSQL gates | Owner sign-off is already requested in `CURRENT-WORK.md`. Until then, use `/tmp` tmpfs runs, as on 8 Dec. |

## Open questions (owner)

1. ~~A large same-town parcel: ₪10 or ₪20?~~ **Decided 11 Dec:** follow the other apps, so ₪20 (₪10 plus the ₪10 large line). See "Owner decisions" below.
2. The ₪70 tier: **the scope was decided on 11 Dec** (deliveries into Israel, to Arab and Israeli towns). Still open: East Jerusalem, the directions, and who carries the parcel (ticket 13).
3. ~~Sign-off on the first lanes~~ **Decided 11 Dec:** the Tulkarm zone is approved. The pin accuracy is set when the dataset is built (ticket 12).
4. Approval to drop the leftover `wp0*` schemas in the cloud sandbox `sandbox-pg-host`. This blocks the full gates for 08 and for the 1.1.15 release.

## Who works each ticket (owner rule, 11 December 2026; see AGENTS.md)

| Ticket | Implements | Reviews | Expected time / cancel at |
| --- | --- | --- | --- |
| 01, 02, 03, 05, 07, 11 (money, persistence) | Codex Hub `gpt-6.2-sol` | Kimi K3.1 Pro (max) and SubQ Savant 1.4 (max) | 25 / 50 min; review 10 / 20 min |
| 06 (geometry) | Codex Hub `gpt-6.2-astra` | Kimi, then SubQ | 25 / 50 min |
| 04 (audit) | Kimi K3.1 Pro (max) | SubQ recheck | 25 / 50 min |
| 09, 10 (bounded) | SubQ Savant 1.4 (max) | Codex Hub | 15 / 30 min |
| Docs and CURRENT-WORK updates | Ember 1.1 | SubQ | 6 / 12 min |

Fallback for implementation runs Codex Hub, then SubQ, then Kimi. For review it runs Kimi, SubQ, then Codex Hub, skipping whichever route wrote the change.

## Recommendations for the open decisions (11 December 2026, from the REA work)

Sources, all from the last month: the real-app studies `SHIPLY.md` (Shiply Palestine 1.8530), `HAAT.md`, `UBER-4.655-rider.md` and `PALESTINIAN-COMPETITORS-INDEX.md` (backup commit `2fc10b51`, `research_notes/REA-2026-11-13-reference-apps/`), the five demo apps in `Documents/wind-competitors` (`CROSS-APP-ANALYSIS.md`, `REA-SHIPLY-EVIDENCE-2026-11-17.md`), and `docs/KNOWLEDGE-2026-11-01-uber-*`. None of the artifacts contains a competitor's real tariff (`HAAT.md` §"not in the artifact"; the WindParcel prices are demo policy). The recommendations follow the competitors' mechanisms, not their prices.

| Decision | What the others do | Recommendation |
| --- | --- | --- |
| Large same-town parcel: ₪10 or ₪20 | Shiply's quote has "Parcel Price" plus a separate "Additional Cost" line (SHIPLY F-02 strings). HAAT shows each fee as its own labelled line. Uber prices by vehicle product, so a bigger item costs more. None of them prices every size the same. | **Keep ₪20 (₪10 plus a ₪10 "large" line),** as live code does. Correct `SPEC-parcel-standard.md` line 41 to match (done 11 Dec). This needs no code change, and a large item takes a car, so the driver's cost doesn't depend on the distance. |
| How "same town" is decided (tickets 09, 12) | Shiply's address is City / Village / Street (F-07). HAAT makes an **area a required address field** (HAAT §11.1). Souq Tulkarm attaches the **delivery fee and minimum to a zone** (index A1, A8). Uber uses H3 cells and geofenced service areas and says plainly "outside the delivery service area". | **Proposed (dataset work in ticket 12, not yet built):** priced zones keyed to locality IDs. Wind's `server/domain/locality-crosswalk.ts` is a GeoNames locality list used only to measure search recall. It has no prices and no camp membership, so the zone dataset needs authoritative locality or PCBS IDs and operations sign-off. A first proposal for Tulkarm: the city plus its adjacent camps as one ₪10 zone, and every other locality its own zone (₪20 between zones). The customer confirms the area when the pin is near an edge (the HAAT required-area step). An unknown area shows "outside the service area", never a guessed price. |
| ₪70 Israel-side tier (ticket 13) | No studied app shows cross-line pricing, and HAAT's West Bank versus 1948 coverage is unknown. Shiply handles a different kind of carrier as **a partner service attached to the parcel** (JAYEEK: its own quality label, and the choice can't be undone once it's dated, F-06). | **Keep it off. If it is launched, run it as a partner-carrier service**, not with Wind captains. A licensed carrier that can drive on the Israel side takes over at an agreed handover point. The ₪70 is a fixed line on the quote, and booking is scheduled and operator-confirmed. How East Jerusalem is handled is the owner's decision. Until then the tier stays unavailable there. |
| Offer consent (tickets 01–03) | Uber gives each offer step its own call (`offer/accept`, `ack`, `reject`, `expire`) and now types the offer payload. Souq stops and asks before any change beyond what the customer agreed (A9). Shiply has no driver bidding at all. | **Proceed as planned:** consent is bound to the exact offer revision, accepting at the recommended price stays the fastest path, and any higher amount needs a new consent. |
| Changing the destination | Uber re-prices a changed destination and shows the new fare. Shiply locks the address type after creation (`cant-change-address_type`). Souq asks before any change. | **Keep today's flow:** before booking, a new destination means a new quote. After booking, it means a revised quote that both sides accept (`server/domain/destination-change.ts`). No silent re-pricing. |
| Sandbox `wp0*` cleanup | (operations, not competitor) | **Approve.** The schemas are leftover test data, and the gate for 08 and for release 1.1.15 needs the space. |

## Owner decisions (11 December 2026)

The owner answered three of the open decisions above:

| Decision | Owner's answer | What changes |
| --- | --- | --- |
| Large same-town parcel | "Use how the other apps do." None of the studied apps charges the same for every size: Shiply adds an "Additional Cost" line to the parcel price, HAAT shows each fee on its own line, and Uber prices by vehicle. | **₪20 = ₪10 same-town plus the ₪10 large line**, as `parcelFare` already does (`src/model.ts`). `SPEC-parcel-standard.md` criterion 1 is corrected. No code change. |
| Tulkarm zone (ticket 12) | Approved. | Tulkarm city and its adjacent camps form one ₪10 same-town zone. Every other locality is its own zone, with ₪20 between zones. Ticket 12 is ready for the dataset work: authoritative locality or PCBS IDs, membership, pin accuracy and corpus cases. |
| ₪70 tier (ticket 13) | "The ₪70 is for Israel delivery, in Arab towns and Israeli towns." | Scope: a parcel delivered to a town inside Israel costs ₪70. This applies to Arab towns (such as those in the Triangle and the Galilee) and to Israeli towns alike. The tier stays off until ticket 13 settles the open points: East Jerusalem, the permitted directions, and who carries the parcel. The recommendation above is a partner carrier with a handover point. |

Still waiting for the owner: the sandbox `wp0*` cleanup (open question 4).
