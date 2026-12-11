# Spec: REA competitor analysis — Uber, HAAT, Shiply (Wind/Fastship)

>
> Method: [morluto/rea](https://github.com/morluto/rea) (REA) static Android
> analysis + the repo skill `rea-uber-gap-analysis`. Lawful competitive-
> architecture study of apps the owner is authorized to examine on their own
> device: extract **patterns** (shapes, state names, field semantics, layout
> slots) that improve an independent app. Never reproduce proprietary code,
> artwork, drawables, style docs or parameter values. Every reference-app
> claim is **[O]**bservation / **[I]**nference / **[U]**nknown with an
> artifact-bound evidence anchor. See `docs/REA/README.md` for the runbook
> and `docs/REA/LEDGER.md` for the claims ledger.

## Phase 0 — Capability map (approved by owner instruction, 11 Dec 2026)

One request bundles several independently testable capabilities, so the map
comes before any module spec.

| Module id | Responsibility | Depends on |
|---|---|---|
| `rea-harness` | `scripts/rea/rea.mjs`: doctor → phone APK pull → REA package/component/class evidence → distilled JSON summaries. Pinned REA/JADX/runtime, `.rea/` gitignored. | — |
| `rea-foundation` | `docs/REA/README.md` method + `docs/REA/LEDGER.md` claims ledger ([O]/[I]/[U], VERIFIED/PARTIAL/UNVERIFIED) over all targets. | `rea-harness` |
| `uber-gap` | Refresh of the 2026-10-31 Uber REA (`research_notes/REA Uber app reverse engineering/`) against the phone's current build + current Wind code. | `rea-harness`, `rea-foundation` |
| `haat-gap` | HAAT (client/driver/courier) patterns vs Wind shop/delivery: addressless locations, cash-first payment, restaurant/menu shapes, courier flow. | `rea-harness`, `rea-foundation` |
| `shiply-gap` | Shiply Palestine parcel patterns vs Wind parcels: balance/invoice views, in-flight edit, return/resend, recipient search/classification. | `rea-harness`, `rea-foundation` |
| `rea-verify` | Harness unit test in the integration gate; independent two-route review; lint/typecheck/pointer gates in the Docker sandbox. | all above |

Build order: `rea-harness` → `rea-foundation` → `uber-gap`, `haat-gap`,
`shiply-gap` (parallel) → `rea-verify`. No cycles.

### Assumptions (surfaced immediately, per spec-driven-development)

```
ASSUMPTIONS I'M MAKING:
1. Targets are the apps already installed on the owner's phone SM-A5360:
   com.ubercab (Uber rider), com.haat.client + com.haat.haatdriver +
   com.haat.courier (HAAT — "hatt"), com.shiplypalestinemobileapp (Shiply
   Palestine). The UK Shiply marketplace (shiply.com) and the "coming soon"
   haat.ps are recorded as [U] ambiguities, not targets.
2. "Full REA code" = REA used at its pinned upstream release (rea-agents
   npm, MIT) plus this repo's harness code — not a vendored copy of the
   10,570-file upstream tree, which would break this repo's typecheck/lint
   gates. REA upstream HEAD at authoring: 7280b29; installed CLI: 7.1.0.
3. "Do not stop until 100%" waives the spec skill's stop-after-Specify
   gate for this task only: Specify → Plan → Tasks → Implement run in one
   delivery, each phase still written down before the next starts.
4. Evidence bundles and APKs stay local under gitignored `.rea/`; only
   distilled summaries (package facts, component inventory rows, probe
   counts) are committed under `docs/REA/evidence/`.
5. No app UI changes: Wind design system governs any future screen built
   from these patterns; this spec changes no screen, string or token.
→ Proceeding on these; correct any line and the affected module reopens.
```

## Objective

Give Wind a repeatable, evidence-bound REA pipeline and per-competitor
gap knowledge that an implementing agent can act on without re-deriving
anything: for Uber (refresh), HAAT and Shiply (new), what the shipped app
declares and exposes structurally **[O]**, what that implies **[I]**, what
stays unknown **[U]**, and what Wind already has / lacks / should adopt or
skip — each claim anchored to an REA evidence file and, for Wind-side
claims, to `file:line` in this repo.

Success = every module above has its artifact; every load-bearing claim in
`docs/REA/*.md` traces to `docs/REA/evidence/<pkg>-summary.json` or a
prior-evidence citation; `node scripts/rea/rea.mjs all` reproduces the
summaries from the phone APKs; the integration gate stays green.

## Tech Stack

- REA CLI `rea-agents@7.1.0` (global npm install; upstream
  https://github.com/morluto/rea, MIT). Commands used (kebab-case per
  `rea <command> --help`): `doctor --provider jadx`,
  `inspect-android-package --detail summary --evidence_output`,
  `search-android-classes`, `inspect-apk-signature`.
- Node.js `>=24.22.1` for REA 7.1.0 (repo runtime stays 24.12; REA runs
  under its own pinned portable Node — see `docs/REA/README.md`).
- JDK 21 (full JDK, `jdk.compiler` present) + jadx-headless-mcp `0.8.0`
  JAR pinned by REA (`REA_JADX_MCP_JAR`, SHA-256
  `4b9a01c23845c123c217840182d2b5f2c26a7ca20dec3d08810b310fc80a2372`).
- Harness: plain Node ESM (`node:*` only), matching `scripts/*.mjs` style.

## Commands

```bash
# Doctor (REA jadx readiness; exact remediation printed on failure)
node scripts/rea/rea.mjs doctor

# Pull the five installed packages' splits from the connected phone
node scripts/rea/rea.mjs pull

# Full pass: doctor + pull + package/component evidence + class probes
#   + signature, distilled to docs/REA/evidence/<package>-summary.json
node scripts/rea/rea.mjs all

# Harness unit test (also registered in scripts/run-tests.mjs)
node tests/rea-harness.test.mjs
```

Environment (set in shell; harness never invents machine paths):
`REA_NODE` (Node ≥24.22.1 binary for REA), `REA_CLI` (path to
`rea-agents/scripts/rea.mjs`, else `npm root -g` resolution, else `rea`
on PATH), `REA_JADX_MCP_JAR`, `JAVA_HOME`, `REA_JADX_HEAP_MIB`,
`REA_JADX_OPERATION_TIMEOUT_MS`, `ADB` (else
`%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`, else PATH).

## Project Structure

```
scripts/rea/targets.json   Target packages, labels, probe queries (config, not code)
scripts/rea/rea.mjs        Harness: doctor/pull/inspect/probe/all + summarizer
tests/rea-harness.test.mjs Summarizer + targets-config unit tests (no APK needed)
docs/REA/README.md         Method, setup, legal frame, how to read evidence
docs/REA/LEDGER.md         Claims ledger: [O]/[I]/[U] × VERIFIED/PARTIAL/UNVERIFIED
docs/REA/uber.md           Uber gap knowledge (refresh)
docs/REA/haat.md           HAAT gap knowledge (new)
docs/REA/shiply.md         Shiply gap knowledge (new)
docs/REA/evidence/         Distilled per-package summaries (committed, small)
.rea/                      APKs + raw REA evidence bundles (gitignored, local only)
tasks/rea-plan.md          Phase 2 plan for this spec
tasks/rea-todo.md          Phase 3 task list with acceptance + verify
```

## Code Style

Harness follows `scripts/check-*.mjs` conventions — `node:*` imports,
top-level `main()` guarded by an `import.meta.url` check so tests can
import the summarizer, `spawnSync` with `windowsHide: true`, failures
throw with the exact upstream stderr first line (never a silent skip):

```js
import { spawnSync } from 'node:child_process';

export function runRea(args, { timeoutMs = 900_000 } = {}) {
  const r = spawnSync(reaNode(), [reaCli(), ...args], {
    encoding: 'utf8', windowsHide: true, timeout: timeoutMs,
    env: reaEnv(), maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error || r.status !== 0) {
    throw new Error(`rea ${args[0]} failed: ${firstLine(r.stderr || r.stdout || r.error)}`);
  }
  return JSON.parse(r.stdout);
}
```

## Testing Strategy

- Unit: `tests/rea-harness.test.mjs` (node:test) — summarizer against a
  synthetic REA summary fixture (exported-component extraction, probe
  coverage pass-through, unknown preservation) + targets.json schema
  checks (unique packages, non-empty probes, domains subset).
- Live evidence pass (`rea.mjs all`) is the acceptance run, recorded in
  `docs/REA/LEDGER.md` with per-package artifact SHA-256.
- Gates per this repo's delivery rules: Docker cloud sandbox
  typecheck+lint+tests (one job), pointer/whitespace checks; two
  independent read-only reviews (Ember first, then a second route).

## Boundaries

- Always: static REA commands only (target APK never executed); cite
  evidence file + SHA-256 per claim; record REA limitations verbatim in
  summaries; keep APKs/bundles out of git (`.rea/` ignored).
- Ask first: executing a target app, capturing its traffic, or touching
  its backend; adding a target package; raising any probe budget.
- Never: copy decompiled source, resources, drawables or strings beyond
  short factual identifiers (class/component names, permission names);
  commit APKs or raw evidence bundles; circumvention of any protection.

## Success Criteria

1. `rea.mjs doctor` reports jadx healthy on a correctly provisioned host
   and prints REA's exact remediation otherwise.
2. `rea.mjs all` produces `docs/REA/evidence/<package>-summary.json` for
   all five installed packages, each with package facts, full component
   inventory (coverage status), probe counts and `unknowns` preserved.
3. `docs/REA/{uber,haat,shiply}.md` each contain: provenance, [O] facts
   with evidence anchors, [I] readings, [U] unknowns, Wind-side anchors
   (`file:line`), adopt/skip table, and an explicit not-checked list.
4. `docs/REA/LEDGER.md` lists every load-bearing claim with verdict
   VERIFIED/PARTIAL/UNVERIFIED and the check that produced it; no
   VERIFIED claim lacks an anchor.
5. `tests/rea-harness.test.mjs` passes inside the integration gate;
   typecheck + lint pass in the Docker sandbox.
6. Two independent reviewers return APPROVED/LGTM on the final diff.

## Open Questions

- [U] Whether "hatt" also intends haat.ps (coming-soon services platform)
  — no shipped Android package exists to analyze today; recorded, not
  blocking. Reopen when it ships.
- [U] Whether UK Shiply (shiply.com marketplace) patterns are wanted in
  addition to Shiply Palestine — different product shape; recorded.
- [U] Server-side behaviour (pricing, dispatch rules) is not observable
  by static client analysis; billing/data-loss claims stay UNVERIFIED
  until proven server-side.

## Implementation addendum (2026-12-11, rea-implement module)

Delivered into the Wind app from the patterns above (no proprietary code
or assets; Wind design system governs all new UI text/layout):

- **Shiply parcel sender tools** — `POST /api/orders/:id/recipient`
  (sender-only in-flight recipient name/phone edit, conditional update,
  replay via fresh read), `POST /api/orders/:id/return-request`
  (sender-only, pickup-gated, idempotent; new `return_requested_at`:
  SQLite additive + PostgreSQL v56 + fresh PG schema),
  orders-screen search + moving/returned counts, order-screen edit and
  return actions. Tests: `tests/order-recipient-return.test.mjs`.
- **Deferred with evidence** (not silently skipped): scheduled shop
  delivery (shop domain has zero `scheduled_for` handling — needs a
  dispatch/pricing spec); free-delivery progress (needs a fee policy);
  in-flight per-parcel invoices (money rules, spec first); digital
  wallet/payments (PMA provider + owner contract, CAPABILITY-MAP);
  UK Shiply / haat.ps readings ([U] C15).
