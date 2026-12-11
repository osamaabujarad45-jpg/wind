# REA competitor analysis — method and runbook

Authorized competitive-architecture study (REA upstream:
https://github.com/morluto/rea, MIT; its `DISCLAIMER.md` governs).
We extract **patterns** — component shapes, state names, field semantics,
flow structure — that improve Wind, an independent app. We never copy
proprietary code, resources, artwork or parameter values, and static
REA commands never execute the target APK. Claims are tagged
**[O]** observation / **[I]** inference / **[U]** unknown; the claims
ledger is [LEDGER.md](LEDGER.md).

Complements `2026-11-15-competitor-apps-vs-wind.md` (demo-app mechanisms check).

Targets (installed on the owner's phone `SM-A5360`, pulled over adb):
`com.ubercab` (Uber rider), `com.haat.client`, `com.haat.haatdriver`,
`com.haat.courier` (HAAT — “hatt”), `com.shiplypalestinemobileapp`
(Shiply Palestine). Spec: `SPEC-rea-competitor-analysis.md` (repo root).

## Setup (provisioned host, outside the repo)

REA 7.1.0 requires Node `^22.23.4 || ^24.22.1 || >=26.12.1` — the repo's
Node 24.12.0 refuses to start it, so REA runs under its own pinned
portable Node. Jadx engine is REA's pinned
`jadx-headless-mcp-0.8.0-all.jar` (SHA-256
`4b9a01c2…a2372`, verify before use — REA guide “Supply tools”).

```powershell
# PowerShell equivalents of the REA guide (download + verify, then set env)
$env:REA_NODE = 'C:\path\to\node-v24.24.0-win-x64\node.exe'   # any >=24.22.1
$env:REA_JADX_MCP_JAR = "$HOME\.local\share\rea\android\jadx-headless-mcp-0.8.0-all.jar"
$env:JAVA_HOME = 'C:\path\to\jdk-21'                            # full JDK 21
$env:REA_JADX_HEAP_MIB = '8192'
$env:REA_JADX_OPERATION_TIMEOUT_MS = '900000'
node scripts/rea/rea.mjs doctor   # must report jadx healthy
```

## Commands

```bash
node scripts/rea/rea.mjs doctor                    # REA jadx readiness
node scripts/rea/rea.mjs pull                      # adb pull all splits -> .rea/targets/
node scripts/rea/rea.mjs inspect <package>         # one target, end to end
node scripts/rea/rea.mjs all                       # every target
node tests/rea-harness.test.mjs                    # summarizer unit tests
```

`all` runs, per package: `rea inspect-android-package --detail summary
--evidence_output …` (+ android/components view pages until coverage is
exhausted), `rea search-android-classes` for each probe in
`scripts/rea/targets.json`, and `rea inspect-apk-signature`. Raw bundles
stay in gitignored `.rea/evidence/`; distilled summaries land in
[evidence/](evidence/) (`<package>-summary.json`).

## Reading the evidence

- **Counts are method-dependent floors.** Class counts come from REA's
  package summary; probe `match_count` is capped at the 256-row page and
  counts display-name substring hits including library noise. Record the
  method; never quote a probe count as a product total.
- **`coverage` is part of the claim.** `complete` = whole inventory in
  the examined scope; `page`/`partial` = say so. Uber's component
  inventory is `partial` (109 declared) — REA's own limitations travel
  with every summary (`limitations`, `unknowns`).
- **Base APK only.** Jadx coverage is the pulled `base.apk`; config and
  native splits are inventoried on disk (`pulled_splits`) but their code
  is unexamined — native claims stay **[U]**.
- **Signatures not verified.** REA reports `signature_verification:
  "not_performed"`; `inspect-apk-signature` results in the summaries are
  REA's static reading, not authenticity proof.
- **Server behaviour is invisible.** Pricing, dispatch and billing rules
  live server-side; static client evidence cannot prove cost or
  data-loss claims. Those stay UNVERIFIED in the ledger.

## Legal frame (REA DISCLAIMER, summarized)

Lawful research on software you own or are authorized to examine.
Prohibited: circumventing protections, copying proprietary software or
its assets, unauthorized access/interception. Public availability of an
APK does not by itself authorize every operation on it — this workflow
stays static and local, and publications carry patterns only.

## Files

| File | What |
|---|---|
| `scripts/rea/targets.json` | packages, domains, class probes |
| `scripts/rea/rea.mjs` | doctor/pull/inspect/probe/all + summarizer |
| `docs/REA/evidence/<pkg>-summary.json` | distilled REA evidence (committed) |
| `docs/REA/LEDGER.md` | claims ledger ([O]/[I]/[U] × status) |
| `docs/REA/uber.md` · `haat.md` · `shiply.md` | per-app gap knowledge |
| `SPEC-rea-competitor-analysis.md` | spec (capability map, boundaries, success criteria) |
| `tasks/rea-plan.md` · `rea-todo.md` | plan and task list |
