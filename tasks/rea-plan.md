# Plan: REA competitor analysis (module order per SPEC-rea-competitor-analysis.md)

## Components & dependencies

1. `rea-harness` — `scripts/rea/targets.json` + `rea.mjs`. No deps.
   - `doctor`: REA jadx readiness (Node/JDK/JAR), exact remediation on fail.
   - `pull`: `pm path` + `adb pull` every split of each target package to
     `.rea/targets/<pkg>/` (unique filenames, base.apk first).
   - `inspect`: `inspect-android-package --detail summary
     --evidence_output .rea/evidence/<pkg>/package.json` + `--view`
     android/components pages until `coverage.exhausted`; summarizer
     distills facts + exported-component rows into
     `docs/REA/evidence/<pkg>-summary.json`.
   - `probe`: `search-android-classes` per query in targets.json; record
     `coverage` + match count + names (bounded).
   - `signature`: `inspect-apk-signature` — failure recorded as unknown.
2. `rea-foundation` — `docs/REA/README.md` (method/legal/setup) +
   `LEDGER.md` skeleton with claim rows created as evidence lands.
3. `uber-gap` / `haat-gap` / `shiply-gap` — parallel once summaries exist.
   Uber reuses 2026-10-31 evidence citations and re-verifies Wind-side
   anchors; HAAT/Shiply derive from fresh summaries + public listing
   facts, every claim [O]/[I]/[U]-tagged.
4. `rea-verify` — tests/rea-harness.test.mjs (+ run-tests registration),
   Docker sandbox gates, two-route independent review, then deliver.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| REA 7.1.0 needs Node ≥24.22.1 but repo/host default is 24.12.0 | Harness `REA_NODE` escape hatch; doctor prints REA's exact refusal; setup pins portable Node 24.x in README. |
| Uber base.apk is 176 MB; split libs (native .so, configs) invisible to base-only jadx pass | Record limitation verbatim from REA evidence; inventory splits via `inspect-artifact` on the pulled set; mark native claims [U]. |
| Class probes return display names (JADX aliases), counts are floors | Ledger records method per count; never report a single absolute class count as product truth. |
| Evidence bundles are large | `.rea/` gitignored; only distilled summaries committed. |
| Anti-flag/IP risk in framing | Skill template header in every doc; patterns only; short factual identifiers only. |

## Parallel vs sequential

Sequential: harness → live `all` pass → summaries. Parallel after that:
the three gap docs + ledger rows. Verify last (tests can be written
against fixtures while the live pass runs, but the gate runs once, at
the end, on the final diff).

## Verification checkpoints

- After harness: unit test green locally (node:test, no APK).
- After live pass: 5 summary JSONs present, doctor healthy, ledger
  coverage rows filled from real `coverage` fields.
- Final: Docker sandbox typecheck/lint/tests + pointer/whitespace;
  two APPROVED/LGTM reviews on the exact diff.
