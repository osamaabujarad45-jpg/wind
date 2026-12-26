# Wind 5 Dot coordination memory

Last updated 2026-12-26 22:28 UTC.

This file is the durable coordination record for the Wind 4 to Wind 5 quality pass. Update it after every Dot check-in, patch decision, verification run, or change in release status. Keep private logs, screenshots, archives, credentials, and real-user data out of this file.

## Coordination links

- Private source branch for Dot: [dot/wind5-508418f3](https://github.com/osama-2000236/wind/tree/dot/wind5-508418f3)
- Private return channel: [issue #18](https://github.com/osama-2000236/wind/issues/18)
- Public coordination only: [issue #381](https://github.com/osamaabujarad45-jpg/wind/issues/381)
- T3 coordination thread: [Mobile app quality assessment](t3-thread://v2/df03bf3c-4d3a-48a0-99d2-0f5d8252ce8d/cc63a3c6-1d02-43c5-85c5-f1940cfd72fd)

## Source identities

- Wind 4 reference on public `master`: `184880a37422948e0e05886d9e62eef0c8c28044`.
- Original Wind 5 source commit: `39972b17de49604d31b59cb00e01fb5ad4dae12f`.
- Dot's verified portable source tree: `508418f37d7125b820e8c977338250a13b8a9307`, initially 1,214 tracked files.
- The exact release-gate candidate is archive/tree identity `8e8cd33277c3e400a0a9d1d401ee5f8b48d5315f`, 1,223 tracked files, in remote workspace `/home/agent/workspace/wind-gate-8e8cd`. The archive is the available identity for this run and is not a local Git ref. Its accepted patch stack has not been pushed, merged, or deployed.
- The local checkout is `codex/wind5-quality-1226` at `1047fedb` (`c5797b39` is an earlier memory checkpoint), four documentation commits ahead of the original Wind 5 source `39972b17`. It has unrelated uncommitted edits and `.scratch` artifacts. Do not treat that working tree as the canonical candidate or clean it without an explicit scope.

## What has been verified

- The design check, 29 distinct deterministic test entry points, contract checks, map accessibility, booking lifecycle, offline recovery, large-text geometry, and parcel acceptance passed on Node 24.24.0 with no installs in the latest ordered stack check.
- Accepted fixes cover map stop-label collisions and credits reachability, stale map-ready state and rotated location notices, offline Retry and saved-order reachability, clipped discounted delivery prices, admin browser text scaling, compact route plates, and closed-web map-sheet geometry.
- EN and AR exact-export browser reruns show 40/40 settled frames, 4/4 before-resize frames, 960/960 transient target hits, 1,200/1,200 settled target hits, a raw 48px grip, reachable controls, and no runtime errors.
- Cold reopen preserved the existing order set with zero new POSTs. The parcel retry evidence is lead-owned and must remain unchanged.

## Current holds and evidence limits

- The strict resize gate remains **HOLD**. The earlier frozen run reported 12/32 transient frames green and 20/32 red only on the `windBaseTile` current-area readiness flag. The later post-registration candidate captured 20/32 pass and 12/32 tile-only red in a separate run. These counts are not the same frame set and neither clears the gate. Geometry and control probes are green in both languages.
- A road-only synthetic tile fixture is insufficient proof of full exposed-area coverage. The accepted diagnostic shows that a ready flag can coexist with an empty visible strip. Do not sticky-set the flag, waive the gate, or lower thresholds.
- Results above are supplementary Node 24.24.0 synthetic/export evidence. Required Node 24.12.0 parity, live provider behavior, physical OPPO CPH2127 acceptance, and release/deployment evidence remain unclaimed.
- The required Docker alias sandbox was stopped at the last check. Another configured cloud sandbox was running. No local Docker, WSL, emulator, or production deployment is valid evidence for this pass.

## Accepted patch references

These are references only. Reapply only from the exact private issue comment and verify the postimage before integration.

- Lane 1 map labels and credits: full-index patch SHA-256 `3ba12f3311e81032ffc509b8ef0cdd0db55d93aecd9ce6f67264967ea13da441`.
- Lane 2 pin lifecycle and rotation: patch SHA-256 `9d0a358ff4194992c9573f566754f7f979262431a6e89a45c955f0a92d53c205`.
- Lane 3 offline and welcome/auth checks: patch SHA-256 `76683b64f884082d39eb55df8b12b7e30a3e59f901cf6602cf404264b9974f06`.
- Lane 4 shop/admin and large-text checks: patch SHA-256 `28900bcde6640c2c04209e1c1cb015f17680e3457a67ff9abf842e944fd36a69`.
- Lane 5 browser/scenario gate patch: patch SHA-256 `08fceb116063949363d20b203770029ec68a11d1a7c35db2a2f53a233f5c6299`.
- Recovered geometry product patches are recorded separately in issue #18. Do not apply duplicate earlier versions.

## Latest release-gate checkpoint 2026-12-26 21:56 UTC

- Dot has no active worker. Private issue #18 is unchanged since `2026-12-26T21:00:25Z`; the public coordination response at `2026-12-26T21:55:34Z` reports that all bounded work and the independent audit were handed back to the lead. No new patch, test run, push, deployment, or release claim came from Dot.
- Codex Hub `gpt-6.3-astra`, `high`, `priority` performed a read-only anti-slop and failure-classification audit of `.scratch/wind-candidate-8e8cd.tar`. It returned **HOLD** with no edits. It found no obvious duplicated local kit definitions, threshold weakening, or runner-registration theater in the examined candidate. It also confirmed that the 316-entry runner count is not full repository coverage and that synthetic checks cannot stand in for physical OPPO, native, live-provider, installed-web-app, or deployment evidence.
- The required sandbox `sbx_001m7pgka55ta1nnb9bb9ah8yrr` remains stopped. The reachable alternate `sbx_001m7sknp49sr4g8bytx182r0z2` reports host Node `22.22.1`; its available `node:24-bookworm-slim` image reports Node `24.24.0`. No configured sandbox provides Node `24.12.0`, and no install or provisioning was attempted. Running the exact candidate's runner list inside the Node 24.24.0 container exits 0 with 316 entries.
- The exact candidate still cannot clear the full matrix. Recorded failures include missing reviewed assets and operational scripts (`infra/osrm/west-bank.geojson`, the locality crosswalk CSV, backup/restore/install scripts, parcel-pricing and map corpora, and other operational fixtures), line-ending/generated-artifact mismatches, port 4191 contention, PostgreSQL refusal, a low-disk guard, and LF-sensitive source assertions. These are evidence classifications, not permission to patch or waive a gate.

## Taste and anti-slop decisions tracked

- No product design change was made during this gate pass. The decision was to preserve the canonical Wind system and avoid cosmetic or speculative polish while the evidence is incomplete. Alternatives considered were adding extra cards, pills, explanatory copy, decorative gradients, or a broad visual refresh. They were rejected because the system requires one clear hero and primary action, shared kit components, restrained text, and no generated-looking decoration. The current anti-slop review found no evidence that requires a new UI treatment.

## Active Dot lease issued 2026-12-26 20:17 UTC

All five workers were told to reuse the frozen stack and return one short evidence comment per lane. Lane 1 has first priority. A worker stops when it has no reproducible finding, duplicates another lane, or drifts into cosmetic suggestions.

1. **Tile readiness**. Build a contrasting full-area fixture with delayed, empty, and error tiles. Record per-resize generation, request/status, canvas backing size, and first painted exposed-strip frame. Make a minimal product patch only if a real coverage bug is proven.
2. **Booking integrity**. Attack stale GPS, denied location, rotation, provider failure, retry, cancel, reopen, and Order Again for pickup and drop-off. Prove one logical order and no write on reopen.
3. **Offline identity**. Exercise role and account changes with interrupted connection, cached orders, forced update, Retry, logout/login, and account switch. Prove no stale private data flashes.
4. **Blocked actions and text**. Run EN/AR at 320x568, 390x844, short landscape, and 200% text across Shop, merchant, admin, booking, and map controls. Use hit tests for blocked actions, totals, prices, grip, and first-row taps.
5. **Release matrix**. Run the integrated journey matrix on Node 24.12.0 when available. Keep tile readiness separate from settled geometry and report missing physical-device or live-provider access without substituting an emulator.

## Integration rules

- One writer per file. Preserve the Wind design system, 45% sheet cap, 48dp grip, Arabic/English parity, and cash wording.
- Accept only executed checks with the actual runtime recorded. A passing deterministic harness does not prove live provider or device acceptance.
- Review every Dot patch independently, verify its hash and postimage, apply it to a clean exact source, rerun affected checks, then rerun the integrated stack.
- Do not push, open a PR, merge, deploy, or change production until the required review, Node 24.12.0, Docker, device, and release gates pass.

## Second Dot lease issued 2026-12-26 20:26 UTC

A second Dot with five completed GPT-6.2 Astra workers requested new work. Their reported combined patch `3aa5705c73adf16f64eb631a0e0fff8a0165353d0641286502c4db7ac04613d6` and standalone receipt patch `c25929de583e2c4610be4a6cb7ca993979e4c032b4ff194c6db34e6c295a9083` remain unverified evidence from the earlier handoff. Their required canonical base is the private branch tree `508418f37d7125b820e8c977338250a13b8a9307` plus the accepted stack recorded in issue #18, which is the 1,219-file recovered candidate. They must prove that tree and run `git apply --check` before applying anything. A mismatch means the patch stays unapplied and is reported as evidence only. The five disjoint leases are money and cash correctness, bilingual place/search identity, driver lifecycle and presence, shop/merchant domain invariants, and receipts/support/recovery contracts. These lanes avoid the active Dot's transition, booking geometry, offline identity, blocked-action layout, and integrated journey files. The return route is private issue #18.

## New original-Dot results and follow-ups

- Lane 2 reported a reproducible duplicate-confirm and stale recovery race on the exact accepted tree `a96610b3435c8fb740a0f730226ec67eb658b59a`, with R3 patch SHA-256 `3b983ea3a57ed736e1ac28d38c5f55f6664b76579a0c0723ab5ed93e1de05d9d`. The report says seven new SQLite cases and 12 focused entry points passed on Node 24.24.0, but the new `tests/booking-confirm-reentry.test.mjs` is not yet registered in `scripts/run-tests.mjs`. It remains unintegrated evidence until the registration and exact-stack rerun pass.
- Lane 1 reported a current-view tile-paint R2 patch SHA-256 `58699eb806a7e50166168f3a34fcac51987d84e8e779bb12963c2515befb8b6e`. Its controlled fixture distinguishes stale backing, cached first draw, delayed strips, HTTP 503, and empty-200 tiles. The strict full-app 20/32 tile-readiness result remains unwaived and must be rerun on the exact final integration. Live-provider, physical-device, and first-display evidence remain pending.
- The accepted stack's `node scripts/run-tests.mjs --list` currently fails before any suite because `map-sheet-closed-web`, `remake-geometry`, `remake-route-compact`, `booking-confirm-reentry`, `shop-admin-pending-reachability`, and `offline-profile-cold-restore` are orphaned. A registration-only worker lease was issued in issue #18. No test logic or threshold changes are authorized.
- Lane 4 reported a reproducible admin pending-cancellation reachability defect. Its scoped patch SHA-256 is `99edd316fff43d196d344b7180a1a5b7a35de56f2794117e373aeeb33d66bd79`. This remains unintegrated evidence while the bundled candidate replay is pending, and no shared UI or threshold change is included.
- Lane 3 reported a reproducible cold offline identity and durable-invalidation defect. Its R6 patch SHA-256 is `47ce400387d13e1533f2160488d1d53bafc9c3f44b3be09e0f229add3c911fea`. This remains unintegrated evidence. The in-process scope passes, while the physical cold guarantee remains HOLD when storage refuses every durable invalidation write.
- 2026-12-26 20:42 UTC. Follow-up issue #18 comment requested release-gate registration for Lane 2 and exact full-app EN/AR retesting for Lane 1. No patch was applied locally because the dirty checkout does not match tree `a96610b3435c8fb740a0f730226ec67eb658b59a`.

## Independent checks on the dirty local diff

- The alternate remote sandbox had Docker 29.9.2, 8 CPUs, 15.64 GiB memory, and 2.9 GiB free `/tmp`. The required primary alias sandbox was stopped.
- In a separate remote workspace on Node 22.22.1 without dependencies, `tests/map-security.test.mjs` passed. A custom static map check passed the CSP hash, RTL direction, left rail class, short-pin rail CSS, closed credits wiring, and no plaintext tile host checks. `git diff --check` passed.
- Design, type, and TS-backed tests were blocked in that workspace because the runtime was Node 22.22.1 and `node_modules` was absent. No local build, npm install, emulator, or production run substituted for this gap.

## Update log

- 2026-12-26 22:28 UTC. Added the release-gate closure plan and checklist to `tasks/plan.md` and `tasks/todo.md` without overwriting historical unchecked work. The queue is RG-01 candidate integrity, RG-02 runtime, RG-03A/B provenance and generated parity, RG-04 tile readiness, RG-05A/B full matrix and failure rechecks, RG-06A/B persistence and operations, RG-07 exact OPPO artifact, RG-08A/B approved staging and controlled parcel flow, and RG-09 final review. A fresh Codex Hub GPT-6.3 Astra medium/priority recheck returned **APPROVED** after the prior broad-task, production-action, evidence-pointer, title and path findings were fixed. Release remains HOLD and no product source was changed.
- 2026-12-26 21:56 UTC. Checked both Dot issues again. Private #18 has no newer worker response after the 21:00 audit, and public #381 reports no active assigned worker. Posted a sanitized public checkpoint request, with no patches or release claim. The Codex Hub GPT-6.3 Astra high/priority read-only audit returned HOLD, found no obvious anti-slop duplication or threshold theater, and confirmed that 316 listed runner entries do not equal full repository coverage. The primary sandbox remains stopped, alternate host Node 22.22.1 and available container Node 24.24.0 are the only verified runtimes, and the exact candidate list exits 0 with 316 entries only under 24.24.0. No product files, thresholds, tests, source assets, push, merge or deployment were changed.
- 2026-12-26 21:00 UTC. Dot's independent release-risk audit on post-registration tree `8e8cd33277c3e400a0a9d1d401ee5f8b48d5315f` found no orphan, duplicate, or ordering contradiction in the runner. The six additions produce 316 unique listed entries and 158/158 shards, while the audit explicitly rejects treating 316 as all repository checks. The evidence ledger has 43 distinct direct entrypoints, with the six focused filters already inside that count. Release remains HOLD for required Node 24.12.0, strict tile readiness, incomplete full-matrix execution, physical OPPO, live provider, deployment, and the residual durable-storage/physical-cut guarantees.
- 2026-12-26 20:59 UTC. Ember was unavailable in the advertised OpenCode catalog for the documentation review. The permitted SubQ max review found eight precision issues, all were corrected, and a fresh Codex Hub GPT-6.3 Astra low/priority recheck returned **APPROVED** with `git diff --check` exit 0. The corrected memory was committed as `b502362d` and pushed on `codex/wind5-quality-1226`; unrelated dirty files remain untouched.
- 2026-12-26 20:59 UTC. Dot stopped Lane 5 safely when the approved cloud exposed only Node 24.24.0. The post-registration list and six focused stock filters passed, but the full 316-suite run did not start on the required runtime. The supplemental candidate matrix was interrupted at 220/252 captured cases, with no aggregate pass claim. Strict tile readiness remained 20/32 pass and 12/32 tile-only red, while geometry and hit probes stayed green. The old parcel scenario stopped on its pre-existing one-browser-POST assertion after one durable order and a receipt-only reopen; the newer collector remained untouched. No patch, push, PR, deployment, physical OPPO, or live-provider run was claimed.
- 2026-12-26 20:58 UTC. Dot's Lane 4 replay completed 12/12 bilingual layout cases, 36/36 initiation hit probes, 48px minimum grip, and 12/12 pending-cancellation blocked-action cases on the synthetic candidate. It made no code, copy, cap, or threshold change. This closes that browser witness only and does not clear map, provider, device, or production release gates.
- 2026-12-26 20:55 UTC. The local checkout remains dirty on `codex/wind5-quality-1226` at `c5797b39`, four documentation commits ahead of the Wind 5 source `39972b17`. The ten pre-existing tracked dirty files are `docs/design/SYSTEM.md`, `public/map.html`, `scripts/lib/ui-geometry-audit.mjs`, `src/app/_layout.tsx`, `src/app/auth.tsx`, `src/app/book.tsx`, `src/pin-sheet.tsx`, `src/route-preview.tsx`, `src/scene-map.tsx`, and `tests/map-host-3d.test.mjs`; none is named in the candidate release stack. A local `node scripts/run-tests.mjs --list` invocation executed the old runner and exited 1 with `native-runtime: not installed: node_modules/expo-image-loader, node_modules/expo-image-manipulator, node_modules/expo-image-picker`. The command is explicitly excluded from evidence. The post-run tracked status still showed the same pre-existing ten files plus this memory edit, and no candidate test files were present. Candidate release results remain HOLD until the exact post-registration tree runs in the remote Node 24.12.0 sandbox.
- 2026-12-26 20:54 UTC. `git wind-docker info` confirmed the required primary sandbox is stopped. Configured alternate `sbx_001m7sknp49sr4g8bytx182r0z2` is reachable with Docker 29.9.2, 8 CPUs, 15.64 GiB memory, 2.7 GiB free `/tmp` (2.9 GiB at the earlier check, so ephemeral free space changed), and Node 22.22.1. Alternate `sbx_001m9kqe602dv5zk91t84qqa8hh` is reachable with Docker 29.10.1, 8 CPUs, 15.64 GiB memory, 2.5 GiB free `/tmp`, and no `node` on PATH. Neither provides the required Node 24.12.0 runtime.
- 2026-12-26 20:53 UTC. Checked private issue #18 and public #381. No Dot response followed the 20:46 registration-only lease update recorded below. Posted a follow-up lease in private issue #18. Its bounds are one read-only or registration-only run per assigned worker, no product or threshold edits, one-writer ownership for `scripts/run-tests.mjs`, the exact second-Dot A–E files listed in the second-Dot lease above, and no files for the evidence-audit worker. Workers stop when their exact tree cannot be proven, Node 24.12.0 is unavailable, a lane has no reproducible finding, or the requested matrix completes, then return sanitized results only through issue #18. The lease covers Lane 5's exact release matrix, runner postimage reconciliation, second-Dot lanes A–E meaning money/cash, place identity, driver presence, shop/merchant invariants, and receipts/support/recovery, plus a read-only evidence audit. It preserves tree identities, no threshold changes, and the physical/live/deployment holds.
- 2026-12-26 20:46 UTC. Lane 3 and Lane 4 returned independent deterministic ACCEPT reports with the residual physical-storage and bundled-replay holds recorded above. The registration-only lease was updated with `offline-profile-cold-restore.test.mjs` and `shop-admin-pending-reachability.test.mjs`.
- 2026-12-26 20:44 UTC. Independent memory recheck returned **APPROVED** after verifying both Dot patch hashes, tree `a96610b3435c8fb740a0f730226ec67eb658b59a`, the Node 22 dependency blocker, and the unintegrated release holds. Issued a registration-only worker lease for `scripts/run-tests.mjs` in issue #18.
- 2026-12-26 20:29 UTC. Final independent recheck by Codex Hub GPT-6.3 Astra, low effort, returned **APPROVED** after the canonical-tree clarification. The reviewer confirmed the second-Dot base, apply-check requirement, mismatch handling, counts, links, holds, hashes, and private-data boundaries.
- 2026-12-26 20:26 UTC. Assigned the second Dot five disjoint cloud lanes in private issue #18. Their earlier artifacts are held as unverified until the exact tree and patch applicability are proven.
- 2026-12-26 20:24 UTC. Dot had not replied to the private lease, so a sanitized nudge was posted on public issue #381 directing workers to the private return channel. No new worker start or patch is claimed.
- 2026-12-26 20:22 UTC. Independent read-only review by Codex Hub GPT-6.3 Astra, low effort, returned **APPROVED**. The reviewer confirmed source identities, counts, holds, links, hashes, and release language with no required findings. A whitespace and secret-like-content scan found zero trailing-whitespace lines and zero secret-like lines. Dot has not replied to the 20:17 lease.
- 2026-12-26 20:17 UTC. Issued the five-lane high-value lease to Dot in private issue #18. Lane 1 tile readiness is the only unresolved strict browser gate. No new Dot response yet.
- 2026-12-26 19:11 UTC. Final ordered stack check passed 29/29 entry points on Node 24.24.0. Strict transition tile readiness remained HOLD at 20/32 tile-flag-only red.
- 2026-12-26 19:09 UTC. Fresh EN/AR exact-export run passed settled geometry and hit probes. The short 320x568 map is 194px, 34.15%, and landscape destination controls are contained.
- 2026-12-26 18:39 UTC. Dot returned the first five lane patches. Independent stack checks accepted them, with no pushes or deployment.
