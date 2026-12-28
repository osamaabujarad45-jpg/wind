# Wind 5 next-lead handoff

Status remains **HOLD**. This record supersedes the stale checkout values in the earlier handoff text. It records the integrated Wind 5 candidate, the evidence that is current, and the gates that still prevent a 9.9 release claim. Historical coordination details remain in [WIND5-DOT-MEMORY.md](./WIND5-DOT-MEMORY.md).

## Checkout identity

- Workspace `C:\Users\osama\OneDrive\Documents\ChatGPT\Fastship`
- Branch `codex/wind5-quality-1226`
- Current local `HEAD` `f9ced3126e0596aeda7586677c52612bf45ba65e` (`merge: integrate Wind 5 product quality candidate`)
- Remote tracking branch `origin/codex/wind5-quality-1226`, 92 commits behind the local branch
- Candidate source files were clean before this handoff update. Current tracked local edits are `docs/operations/WIND5-DOT-MEMORY.md`, `docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md`, `tasks/evidence.md`, `tasks/plan.md`, `scripts/test-device.sh`, and `scripts/check-native-projects.sh`. `test.ps1` is clean at `HEAD`; `.scratch/` is untracked private evidence and must not be staged wholesale.
- Product persistence commit integrated into this branch `532b77298ebeabcdde4066ef94eb2eac6d128797` (`fix(chat): bind in-trip messages to driver assignment`)

## Live PR state

- PR [#382](https://github.com/osamaabujarad45-jpg/wind/pull/382) is open and draft on `codex/wind5-quality-1226` into `master`.
- The provider currently reports head `3d1eb38f6d1d54300eb45c15f231136a3e1bdcef`, which is older than the local candidate. The local branch has not been pushed, and the PR body/check inventory is stale for this candidate.
- No merge, deployment, rollout, or PR closure has been performed.

## Integrated product and operations work

- Chat persistence is assignment-bound in `server/main.ts`, `src/chat-outbox.ts`, and `src/app/order/[id].tsx`. Reassignment closes stale chat, discards previous-assignment drafts, scopes retries and outbox entries, and preserves safety/cancel/problem priority. Request-ID replay remains idempotent before assignment validation.
- The navigation-bar fix makes `plugins/with-navigation-buttons.js` the sole native owner, removes the Expo runtime override, and covers API 24-25 guards and Android Day/Night mappings.
- Browser install, dependency provenance, case-insensitive private-file filtering, physical-device authenticity, native worker routing, and related release checks are hardened in the `scripts/`, `test.ps1`, and CI changes on this branch.
- The native runner now accepts its disk-backed worker workspace and `/tmp` workspace, defines every Gradle mount before use, mounts resolved dependency symlink targets into the container, ignores non-identical stale reference trees, verifies cached package bytes when available, and emits an explicit warning for uncached tarballs. Native Gradle uses an isolated job tmpfs by default and records stack traces.

## Navigation decision retained

- `plugins/with-navigation-buttons.js` is the sole navigation-bar owner. `src/theme-context.tsx` keeps `Appearance.setColorScheme` and no longer calls `NavigationBar.setStyle`. `app.config.js` no longer registers `expo-navigation-bar`.
- On API 26+, Day uses opaque `#F3F5FA` with dark controls and Night uses opaque `#0A1022` with light controls. API 29+ contrast enforcement is disabled after color selection. API 24-25 force an opaque dark bar and skip the light-appearance API, which is unavailable there.
- Deterministic tests cover Android Day/Night, the API 24-25 guard, plugin mapping, and removal of the Expo override. The physical OPPO run covers the prior navigation QA driver only. Its machine-readable record and screenshots remain under `.scratch/` and are private evidence.

## Current verification evidence

All heavy checks below ran in the configured remote Docker sandbox over SSH. No local build, Docker Desktop run, emulator, or simulator was used.

- Worker `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud` with Node `v24.12.0` and the prepared dependency tree.
- App and server typechecks passed. Expo lint passed on the candidate application tree. Remote log `/home/agent/gate-logs/wind-check.U482rH1A.log` is from the equivalent runner tree before the final workspace-default wording update.
- Contracts passed in 4 suites.
- Integrated unit gate passed **326 suites**, exit status `0`. It includes chat, chat-outbox, weak-network, SQLite push-outbox, security, persistence, design, and contract coverage. Log `/home/agent/gate-logs/wind-check.mqYDwq6p.log`.
- Current candidate browser gate passed on Chromium 153.0.8010.12, Firefox 155.0, and WebKit 26.6 for Arabic/English install guide, reload, manifest, and icon checks on browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud`. Remote log `/home/agent/gate-logs/wind-check.RvDbPM23.log`. Earlier root operations candidate also passed 323 suites and native project generation. `git diff --check` passes.
- Current candidate platform gate passed native-runtime, phone-evidence, theme-context, deployment, and performance/PWA suites (10/10). Remote log `/home/agent/gate-logs/wind-check.CvqBIlCK.log`.
- Current candidate dependency audit passed with 0 high/critical findings and 11 reported moderate findings, all retained in the audit output.
- Current candidate load gate passed all read/mixed phases through 60-way concurrency with zero unexpected errors or timeouts. The 60-way mixed phase returned the expected 267 throttled 429 responses. The persisted audit/load log paths are unavailable in this checkout, so these two claims remain remote-run evidence without a local log pointer.
- The approved physical artifact is only the prior navigation QA driver `ps.wind.app.testdriver`, version `1.1.22`, Android 12 OPPO CPH2127 serial `2ff2da7e`, APK SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849`. It proves Day/Night navigation-bar behavior only and is not the current release APK.
- Native runner recheck on Android worker `sbx_001m7pgka55ta1nnb9bb9ah8yrr` reached project generation and passed package identity checks after the fixes, then the arm64 debug Gradle compile terminated after Gradle startup without producing an APK. The final disk-backed-worker log is `/home/agent/gate-logs/wind-check.U4lzLZi9.log`. The general sandbox has no `wind-c74-android:node24` image. The dependency phase reported `292/885` cached tarballs byte-verified and an explicit `585/885` cache-gap warning on the Android worker.

## Independent review record

- Astra product review of the assignment-bound chat candidate returned **APPROVED**.
- Astra operations recheck of browser, provenance, private-file, and physical-device hardening returned **APPROVED**.
- SubQ independent persistence review returned **LGTM (APPROVED)** for commit `532b77298ebeabcdde4066ef94eb2eac6d128797`.
- A fresh Astra final review failed with `ECONNREFUSED`. Kimi failed after all pool backends failed. Ember could not run because the OpenRouter request exceeded available credits. These failures are recorded as unavailable evidence and are not approvals.
- The first cross-route operations review returned **CHANGES_REQUIRED** for the native runner defects. The final SubQ cross-route recheck returned **LGTM** for the source scope. The Android compile remains an environmental release blocker even after project generation succeeds.

## Open release gates

- **RG-04** Map first-frame, map recovery, locator drift, and the physical active-journey walk remain unproven.
- **RG-06A/B** PostgreSQL 16 parity now passes on the current candidate in remote log `/home/agent/gate-logs/wind-check.jdFtERk8.log`. Physical mid-write proof, PostgreSQL 18 parity on this exact snapshot, backup/restore/rollback drills, and complete independent review coverage remain open.
- **RG-07** No current-candidate signed release APK set, manifest/signer/digest record, native D01-D15 walk, native audit, or TalkBack run at 200% exists. Native project generation now passes on the Android worker, but the arm64 Gradle compile still terminates after startup without an APK. The general sandbox lacks the Android image. No release APK was produced.
- **RG-08A/B** Owner inputs P0 A, P0 F, and P0 G, the staging target/provider, real staging delivery, parcel field walk, and counted-drawer reconciliation remain open.
- **RG-09** Final review, current CI/branch-protection inventory, deployment-runbook execution, live revision, health checks, and rollback proof remain open.

## Delivery rule

Keep release **HOLD** until every open gate has current evidence on the exact candidate SHA. After the gates and required reviews pass, push the branch, refresh PR #382, run the deployment runbook in `docs/operations/deploy.md`, and verify the live revision and rollback path. Do not stage `.scratch/`, secrets, generated/private evidence, or unrelated owner changes.
