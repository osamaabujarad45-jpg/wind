# Implementation Plan: Wind quality initiative from REA patterns

Apply the [v5.1 priority order](wind-v5.1-plan.md) and [audit evidence boundaries](wind-v5.1-audit.md) to these Q01–Q19 tasks. Run tests in the remote Docker sandbox. Parcel readiness uses synthetic providers and leaves live delivery and restoration open.

## Overview

This plan implements the approved quality specifications in
`SPEC-quality-initiative.md` and the module specifications beside it. It
converts the existing Uber, HAAT and Shiply evidence into verified Wind
contracts, then closes the highest-risk correctness, maps, tracking, design,
security, performance, persistence and release gaps for the enabled Android
parcel pilot.

The existing [plan](plan.md) and [backlog](todo.md) remain authoritative for the
older app-completion backlog. The [quality checklist](quality-todo.md) links to overlapping
tasks instead of copying or closing them. A task is complete only when its
acceptance evidence is recorded for the current candidate revision.

## Architecture decisions

- Keep the current Expo Router, server domain seams, SQLite pilot and existing
  PostgreSQL gates. Add the smallest contract or adapter needed for a finding.
- Treat `quality-baseline` and `rea-synthesis` as evidence work. No code change
  is justified by an unverified competitor claim.
- Resolve state, idempotency, stale-data and authorization contracts before
  changing maps, tracking, money or UI.
- Keep MapLibre/OpenFreeMap as the baseline. Optional paid providers remain
  behind build-time and runtime gates with explicit provenance and budgets.
- Keep payment-provider, goods-COD, shop scheduling, document upload and other
  owner-gated capabilities disabled until their own contracts are approved.
- Use the physical OPPO CPH2127 for Android acceptance and the Docker cloud runner
  for all tests and builds. Never substitute an emulator or simulator.
- Make each slice additive and rollback-friendly. One writer owns a file during
  a slice. A slice ends with focused verification before the next one starts.

## Dependency graph

- Q01 → Q02 → Q03 → Q04 establishes the journey contracts.
- Q04 → Q05 → Q06 → Q07 covers recovery, privacy and money.
- After Q05, Q08 → Q09 covers maps and Q10 → Q11 covers tracking.
  Q11 also requires Q06. Q12 uses Q08 and Q10.
- Q13 needs Q06, Q07, Q08, Q10 and Q11. Q14 adds Q09 to that evidence.
- Q15 follows Q14. Q16 follows Q15. Q17 joins Q12 with Q16. Q18 requires
  Q17. Q19 closes all previous tasks.

These dependencies gate completion. A test for one journey may cover several
tasks without closing any unrelated cases.

Maps, tracking, design and performance tasks can run as bounded slices after
their contracts exist. Money, persistence and release tasks remain sequential.

## Existing backlog cross-reference

| Quality task | Existing backlog relation |
|---|---|
| Q01–Q03 | Extends `T01–T03` and the REA documents without replacing them |
| Q04–Q07 | Covers the contract portions of `T17–T34` and `T41` |
| Q08–Q11 | Links to `T04–T16`, `T26`, `T33` and the maps handoffs |
| Q12–Q14 | Links to `T39–T45` and design-system audits |
| Q15–Q16 | Links to `T27–T34`, `T46–T48` |
| Q17–Q19 | Links to `T49–T52` |

## Verification checkpoints

### Checkpoint A after Q01–Q03

- Current claims, contradictions and REA decisions are anchored.
- No implementation begins from a stale or unverified claim.

### Checkpoint B after Q04–Q07

- Enabled lifecycle, replay, auth, privacy and cash behavior has contract
  fixtures for success and failure paths.

### Checkpoint C after Q08–Q14

- Maps, tracking, design, performance and degraded-network behavior are
  measured and explicit on representative fixtures.

### Checkpoint D after Q15–Q19

- Persistence, restore, readiness, device acceptance, artifact identity and
  rollback evidence are complete for the exact candidate.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Existing docs disagree on GPS cadence and stale thresholds | Freshness and battery regressions | Q02 and Q10 establish one contract before implementation |
| SQLite and PostgreSQL paths diverge | Data loss or unavailable pilot features | Q07 and Q15 run dialect-specific fixtures and parity gates |
| Map provider failure or CSP drift blanks a screen | Booking and tracking unavailable | Q08–Q09 add provider-source fields, fallback tests and CSP checks |
| Public tracking leaks private order data | Privacy and safety harm | Q06 and Q11 use allowlist and role matrix tests |
| Large scope hides regressions | Slow diagnosis | Thin slices, focused gates, checkpoints and exact evidence records |
| Provider or device access is missing | False release confidence | Record platform-specific blockers and continue independent fixtures |

## Definition of done

- Every task in `tasks/quality-todo.md` is checked with evidence.
- App and server typechecks, lint, full tests, contracts, persistence, parity,
  design, security and readiness gates pass in the Docker sandbox.
- Required Android flows pass on the physical OPPO CPH2127.
- The exact artifact, revision, monitoring, backup and rollback path are
  recorded.
- Required independent reviewers return `APPROVED` or `LGTM` on the final diff.
