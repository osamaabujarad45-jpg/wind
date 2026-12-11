# Tasks: REA competitor analysis (SPEC-rea-competitor-analysis.md)

- [ ] Harness: `scripts/rea/targets.json` (5 packages, probes, domains)
  - Acceptance: valid JSON; unique packages; every target has ≥8 probes.
  - Verify: `node tests/rea-harness.test.mjs` targets-schema test.
  - Files: scripts/rea/targets.json
- [ ] Harness: `scripts/rea/rea.mjs` doctor/pull/inspect/probe/all/summarize
  - Acceptance: commands exist; failures throw with upstream first line;
    `.rea/` created only under repo root; summarizer is pure + exported.
  - Verify: unit tests (fixture summary → facts/exported/probes/unknowns).
  - Files: scripts/rea/rea.mjs, .gitignore
- [ ] Live pass: `node scripts/rea/rea.mjs all` on the connected phone
  - Acceptance: 5 `docs/REA/evidence/<pkg>-summary.json` with package
    facts, component coverage, probe coverage, unknowns preserved.
  - Verify: doctor healthy line + file listing + JSON parse of each.
  - Files: docs/REA/evidence/*.json (distilled only)
- [ ] Foundation docs: `docs/REA/README.md` + `docs/REA/LEDGER.md`
  - Acceptance: method/legal/setup complete; ledger has a row per claim
    created by the gap docs (filled in the same pass).
  - Verify: pointer check (`docs/REA/README.md` links resolve on disk).
  - Files: docs/REA/README.md, docs/REA/LEDGER.md
- [ ] `docs/REA/uber.md` (refresh; reuse 2026-10-31 evidence citations)
  - Acceptance: provenance, [O]/[I]/[U], Wind anchors file:line,
    adopt/skip table, not-checked list.
  - Verify: every Wind anchor grep-verified in this repo.
  - Files: docs/REA/uber.md
- [ ] `docs/REA/haat.md` (com.haat.client/haatdriver/courier)
  - Acceptance: same shape as uber.md, per-package sections.
  - Verify: every [O] claim cites its haat *-summary.json field.
  - Files: docs/REA/haat.md
- [ ] `docs/REA/shiply.md` (com.shiplypalestinemobileapp)
  - Acceptance: same shape; UK Shiply ambiguity recorded as [U].
  - Verify: every [O] claim cites shiply summary fields.
  - Files: docs/REA/shiply.md
- [ ] Verify: `tests/rea-harness.test.mjs` + run-tests.mjs registration
  - Acceptance: suite listed exactly once; gate refuses orphans already.
  - Verify: `node tests/rea-harness.test.mjs` locally, full gate later.
  - Files: tests/rea-harness.test.mjs, scripts/run-tests.mjs
- [ ] Gates + reviews + delivery (Docker sandbox, two routes, commit/PR)
  - Acceptance: typecheck+lint+tests green; two APPROVED/LGTM; PR open.
  - Verify: sandbox log paths + reviewer verdicts recorded in LEDGER.
  - Files: (all above)
