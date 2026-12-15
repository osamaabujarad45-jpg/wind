# Capability Map: Wind quality initiative from REA patterns

Status: approved by owner, 12 December 2026.

This initiative turns the existing Uber, HAAT and Shiply REA evidence into a
release-quality program for Wind/Fastship. It audits the current application,
closes verified gaps, and adds measurable gates for correctness, maps,
tracking, design, performance, security and operations. It does not copy
competitor code, assets, strings or proprietary parameters. Existing REA
artifacts remain the evidence source and the existing app-completion plan is
preserved.

## Evidence boundary

- Uber evidence is static REA analysis plus the dated device observations in
  `docs/REA/uber.md` and `research_notes/REA Uber app reverse engineering/`.
- HAAT evidence covers the installed client, driver and courier packages in
  `docs/REA/haat.md`.
- Shiply evidence covers the installed Palestine package and public listing
  claims in `docs/REA/shiply.md`.
- A claim is tagged observed, inferred or unknown in the source ledger. Static
  client evidence cannot prove server pricing, dispatch, billing, native split
  behavior or production reliability.
- Wind behavior is anchored to current source, specs, tests, design system
  documents and release evidence. Existing `tasks/plan.md` and `tasks/todo.md`
  contain unfinished app-completion work and are not overwritten.

## Modules and dependency direction

| Module id | Responsibility | Depends on |
|---|---|---|
| `quality-baseline` | Reconcile REA claims, current Wind behavior, open findings, release revision and evidence tiers into one traceable register. Reuse the existing REA harness and ledger. | — |
| `rea-synthesis` | Convert observed and inferred competitor patterns into Wind-specific adopt/skip decisions, with an explicit unknowns register. | `quality-baseline` |
| `journey-contracts` | Define customer, driver, courier, shop and admin state machines, command idempotency, uncertain outcomes, stale data rules, API contracts and compatibility boundaries. | `rea-synthesis` |
| `lifecycle-recovery` | Make retries, replay, offline recovery, notifications, exception custody, terminal-state behavior and lost-response handling consistent across journeys. | `journey-contracts` |
| `maps-routing` | Make map rendering, pin/camera ownership, route geometry, ETA ranges, provider selection, fallback, attribution, geography and cost controls explicit and testable on web and Android. | `journey-contracts`, `lifecycle-recovery` |
| `tracking-dispatch` | Make GPS collection, presence, dispatch, push, reconnect, freshness, privacy and stop-after-completion behavior reliable for active jobs and public tracking. | `journey-contracts`, `lifecycle-recovery` |
| `experience-accessibility` | Apply the canonical Wind design system to every affected flow, Arabic/English RTL copy, map overlays, loading/error states, TalkBack, large text, reduced motion and keyboard access. | `journey-contracts`, `lifecycle-recovery` |
| `security-privacy` | Verify authentication, authorization, session revocation, PII minimization, public-link privacy, input validation, rate limits, secrets, dependency security and auditability. | `quality-baseline`, `journey-contracts` |
| `money-custody` | Verify cash, quotes, commissions, refunds, COD boundaries, ledger invariants, approval controls and SQLite/PostgreSQL parity. Keep provider-gated payments disabled until separately approved. | `quality-baseline`, `journey-contracts`, `security-privacy`, `lifecycle-recovery` |
| `performance-resilience` | Establish and enforce app, API, database, map, GPS, battery, offline, retry, timeout, observability and recovery budgets using representative fixtures. | `maps-routing`, `tracking-dispatch`, `money-custody`, `security-privacy` |
| `persistence-operations` | Prove SQLite/PostgreSQL parity, backup/restore, migrations, diagnostics, alerts, deployment health and rollback readiness. | `security-privacy`, `money-custody`, `performance-resilience` |
| `test-release-operations` | Build the test matrix, Docker evidence, physical-device acceptance, dependency and artifact checks, staged rollout, monitoring and support readiness. | `persistence-operations`, `experience-accessibility` and their prerequisites |

The build starts with `quality-baseline` → `rea-synthesis` → `journey-contracts`.
Then `lifecycle-recovery` and `security-privacy` precede `money-custody`.
Verify `maps-routing` and `tracking-dispatch` before the affected
`experience-accessibility` and `performance-resilience` checks.
Finish with `persistence-operations` → `test-release-operations`.

The existing `rea-harness` and `rea-foundation` work is a prerequisite input
to `quality-baseline`, not a second competing module. Feature-specific work
already shipped in `CAPABILITY-MAP.md` and `SPEC-rea-competitor-analysis.md`
is verified again only where this initiative's quality criteria require it.

## Patterns this map allows us to evaluate

- Uber's observable lifecycle and map/provider separation, bounded ETA validity
  and exported-component hygiene.
- HAAT's addressless-city flow, saved locations, scheduled delivery, fee
  progress, componentized checkout and event-driven driver/courier updates.
- Shiply's sender dashboard counts, in-flight recipient controls, return/resend
  requests, parcel search/classification and statement/invoice concepts.

These are candidate patterns. Each one must be checked against Wind's product
rules, the Palestinian operating context, the design system and the current
server contract before implementation. Wallets, surge, pooling, unsupported
payments and other explicitly gated products remain out of scope until their
own contract and owner decision exist.

## Decisions

- The [initiative](SPEC-quality-initiative.md) covers a cash-only Android parcel
  pilot. Keep existing service flags and verify the live configuration separately.
  Every other enabled line still needs compatibility checks before rollout.
- The [quality plan](tasks/quality-plan.md) and [checklist](tasks/quality-todo.md)
  cross-reference the existing backlog. Preserve its open work.
- Reuse existing REA evidence. Keep the operating geography, service hours,
  providers and quotas unchanged. No new competitor targets or runtime studies.
- Use [the timing and privacy contracts](docs/quality/contracts.md) and the
  initiative's performance targets. Evidence for device, support, provider,
  restore and rollback readiness belongs to the exact release candidate.
