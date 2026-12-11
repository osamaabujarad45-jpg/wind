# Spec: REA gap catalogue — what Wind misses vs Uber, HAAT, Shiply

Status: Specify phase. Owner request, 11 December 2026: "the full REA work … know what we
miss in our app from the three apps", processed with subagents, through
`/spec-driven-development` and `/planning-and-task-breakdown`. Follows
`REA-HANDOFF.md` and `SPEC-rea-competitor-analysis.md` (boundaries unchanged: patterns
only, static evidence only, no proprietary code, assets or UI; the Wind design system
decides every screen).

## Objective

One verified catalogue of capabilities the three reference apps show, which Wind lacks or
has only in part. Each gap carries its evidence, its Wind-side proof, its gates, and a
verdict. It then becomes ordered, vertically sliced tickets that an implementing agent can
take without re-deriving anything.

A gap counts only if **both** sides are anchored:

- **Competitor side:** an anchor in the REA evidence, tagged **[O]** observed (class,
  component, permission or listing text), **[I]** inferred, or **[U]** unknown. Class
  names are not behaviour; a capability inferred from names is [I].
- **Wind side:** `file:line` in current master (`93d082ff`, clean checkout
  `C:/w/wind-c17-93d0`) proving it is absent or partial. A grep that finds nothing is
  recorded together with the patterns searched.

## Inputs (read-only)

| Source | Where | Notes |
|---|---|---|
| Distilled evidence (11 Dec) | `docs/REA/evidence/*-summary.json` | Component inventory, class probes, unknowns |
| Raw REA bundles (11 Dec) | `C:/w/wind-rea-1211/.rea/evidence/<pkg>/{report,package,components-page-0}.json` | Full probe pages. Gitignored; never committed or quoted beyond identifiers |
| Current gap docs | `docs/REA/{uber,haat,shiply,LEDGER,README}.md` | C1–C18 (C17a closes C17) |
| Uber deep pass (31 Oct) | `research_notes/REA Uber app reverse engineering/` | Deep-link census, exported-component gates |
| November study apps | `C:/Users/osama/OneDrive/Documents/wind-competitors/` (`wind-comp-{uber,haat,shiply}/{STUDY,SPEC,REA-GAP-FIX-2026-11-17}.md`, `LEDGER.md`, `CROSS-APP-ANALYSIS.md`, `REA-SHIPLY-EVIDENCE-2026-11-17.md`, `REA-VERIFY-2026-11-17.md`) | Historical, partly superseded: a claim from there is a lead, not proof |
| Earlier Wind REA docs | `docs/REA/2026-11-15-*.md`, `docs/REA/2026-11-16-SHOP-LINE.md` | What earlier passes already decided |
| Wind requirements | `docs/requirements/SRS-2026-11-16-wind-one-app.md`, `CAPABILITY-MAP.md`, `SPEC-*.md` | The status of each requirement ID (N/P/E) |

## Output

1. `.scratch/rea-gaps/catalogue.md`: one row per gap, with the fields below, merged and
   de-duplicated across the three apps.
2. `.scratch/rea-gaps/plan.md`: dependency graph, phases, checkpoints, risks, and the
   owner questions.
3. **Coverage record**, at the top of the catalogue, one line per app. It gives: the
   package and version read; which evidence sources were read (summary JSON, raw probe
   pages, the November study, the listing); how many components or class families were
   walked versus present; and what was not read, and why. "No gap found" in an area is
   only claimed for areas the record says were read.
4. `.scratch/rea-gaps/issues/NN-<slug>.md`: one ticket per vertical slice, in the project
   tracker format (`docs/agents/issue-tracker.md`), with a `Status:` triage label.

### Gap record

| Field | Content |
|---|---|
| id | `G-<app>-NN` (U = Uber, H = HAAT, S = Shiply, X = shared) |
| capability | What a user can do, one line |
| competitor evidence | Package, version, anchor (component, class family, listing line), tag O/I/U |
| Wind today | `has` / `partial` / `missing`, with `file:line` or the grep patterns that found nothing |
| SRS link | Requirement ID and its status, or "none" |
| user value here | West Bank and Israel pilot context (cash-first, addressless, checkpoints, Arabic) |
| gates | money · schema · provider/contract · legal (G-LEGAL) · design · native build · none |
| size | XS / S / M / L (L must be split before it becomes a ticket) |
| simplicity | Why it passes the AGENTS.md rule "Competitor patterns: take the good, leave the bad": which existing screen or flow it reuses, and the UI it adds (rows, strings). A gap that adds complexity for small value is `skip`, whatever its parity |
| verdict | adopt · adapt · skip, with one reason |

## Boundaries

- **Always:** static evidence only. Verify Wind's status in code before calling anything
  a gap. Keep "already in Wind" findings, so a false gap is visibly rejected.
- **Ask first:** every money, privacy, provider, legal or new-dependency decision becomes
  an owner question in plan.md and is never decided in a ticket. So does running a target
  app, capturing traffic, or adding a target package. An additive schema change (a
  nullable column or a new table) is not an owner question: it follows the standing
  persistence gate, two reviews from two routes, neither the writer (AGENTS.md).
- **Never:** copy decompiled code, strings, resources or layouts; commit raw bundles or
  APKs; claim parity or coverage the evidence does not show; edit application code in
  this phase.

## Success criteria

- Every gap row has both anchors and a verdict; each [O]/[I]/[U] tag matches its anchor.
- The coverage record is present for all three apps.
- The lead verifies **every** `missing`/`partial` Wind anchor that backs an adopt or adapt
  verdict, and a sample of the others. Each verified row is marked "lead-verified". A
  non-GPT researcher's anchor that is not verified cannot back a ticket.
- Every rejected false gap is listed with the Wind `file:line` that already covers it.
- Every adopt/adapt gap maps to at least one ticket of size XS, S or M, with acceptance
  criteria, verification and dependencies. No ticket exceeds about 5 files.
- The owner questions are listed once, each with a recommendation.
- An independent review (a route other than the catalogue writers) returns APPROVED on the
  catalogue, plan and tickets.

## Method

Three read-only research subagents, one per app, on allowed routes (Kimi for Uber and HAAT,
Ember for Shiply; Uber first ran on Codex Hub, whose output T3 silently produced on the
personal instance, so Kimi re-ran it), all
using the same gap-record schema (brief: `C:/w/wind-tools/rea-gaps/brief.md`). The lead
merges, verifies the Wind anchors in code (see success criteria), de-duplicates the cross-app gaps (X),
then writes the plan and tickets. The researchers' reports are committed in `research/`
(identifiers and Wind anchors only), so every left-out and false-gap row keeps its full
anchors. The independent review went to Codex Hub `gpt-6.2-sol` (no researcher route).
