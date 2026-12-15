# Spec: quality-baseline

## Objective

Create one current, evidence-bound register of REA observations, Wind-side
behavior, open defects, release revision, and evidence tier. The register
must expose contradictions before implementation starts.

## Fit with Wind

One evidence register prevents duplicate feature work and leaves the customer journey unchanged.

## Tech stack

Node ESM scripts, JSON summaries, Markdown ledgers, Git revision metadata and
the existing REA harness.

## Commands

```text
git status --short --branch
git rev-parse HEAD
git worktree list
node scripts/rea/rea.mjs doctor
node tests/rea-harness.test.mjs
```

## Project structure

`docs/REA/LEDGER.md` remains the claims ledger. New baseline findings belong
in `docs/quality/` and reference current source paths, specs and tests.

## Code style

Every finding has a stable id, source, observed/inferred/unknown tag, current
status, verification command and limitation. A source-presence check never
counts as behavior proof.

## Testing strategy

Unit-test parsers and evidence summaries. Run pointer, JSON, whitespace and
ledger completeness checks in the Docker sandbox.

## Boundaries

- Always preserve source revision, evidence hash, coverage and limitations.
- Ask first before adding targets or expanding REA probes.
- Never execute target apps, capture their traffic, or commit raw bundles.

## Success criteria

- Every load-bearing claim has one current anchor and one verdict.
- Contradictory map, tracking, push and persistence documents are listed with
  an owner module and resolution task.
- No historical evidence is presented as proof for a new candidate.

## Baseline

Use [the revision and deployment comparison](docs/quality/baseline.md).
Repeat the comparison before Q18 to catch intervening releases.
