# Wind 5 next-lead handoff

Status remains **HOLD**. This record supersedes the stale checkout values in the earlier handoff text. It records the integrated Wind 5 candidate, the evidence that is current, and the gates that still prevent a 9.9 release claim. Historical coordination details remain in [WIND5-DOT-MEMORY.md](./WIND5-DOT-MEMORY.md).

## Checkout identity

- Workspace `C:\Users\osama\OneDrive\Documents\ChatGPT\Fastship`
- Branch `codex/wind5-quality-1226`
- Current local `HEAD` `4e3d984e707007e549ee16ea20aa212f6b6eb44d` (`test: stabilize Wind 5 native and scenario gates`)
- Remote tracking branch `origin/codex/wind5-quality-1226` is still at `c5a8fc0d9c5ad5f3af3d45e447522a9d99d6555d`; the local branch is ahead by one commit. The new candidate has not been pushed yet.
- The prior committed handoff revision was tracked-clean. This documentation update is currently uncommitted. `.scratch/` remains untracked private evidence and must not be staged wholesale.
- Product persistence commit integrated into this branch `532b77298ebeabcdde4066ef94eb2eac6d128797` (`fix(chat): bind in-trip messages to driver assignment`)

## Live PR state

- PR [#382](https://github.com/osamaabujarad45-jpg/wind/pull/382) is open and draft on `codex/wind5-quality-1226` into `master`.
- The provider currently reports head `c5a8fc0d9c5ad5f3af3d45e447522a9d99d6555d`, the last pushed candidate. The local `4e3d984e` update is pending independent documentation review and push. The four reported PR checks passed on `c5a8fc0d`; they do not cover `4e3d984e`.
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

- **Evidence attribution.** The unit, browser-install, platform, PostgreSQL 16, audit, and load results below ran on the pushed lineage through `c5a8fc0d9c5ad5f3af3d45e447522a9d99d6555d`; the same logs were first recorded at `e07a579e`. They are reused here because `4e3d984e` changes only the native runner and scenario harness. They are not fresh executions on `4e3d984e`.

- Worker `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud` with Node `v24.12.0` and the prepared dependency tree.
- App and server typechecks passed. Expo lint passed on the candidate application tree. Remote log `/home/agent/gate-logs/wind-check.U482rH1A.log` is from the equivalent runner tree before the final workspace-default wording update.
- Contracts passed in 4 suites.
- Integrated unit gate passed **326 suites**, exit status `0`. It includes chat, chat-outbox, weak-network, SQLite push-outbox, security, persistence, design, and contract coverage. Log `/home/agent/gate-logs/wind-check.mqYDwq6p.log`.
- Browser install gate passed on Chromium 153.0.8010.12, Firefox 155.0, and WebKit 26.6 for Arabic/English install guide, reload, manifest, and icon checks on browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud`. Remote log `/home/agent/gate-logs/wind-check.RvDbPM23.log`. Earlier root operations candidate also passed 323 suites and native project generation. `git diff --check` passes.
- Platform gate passed native-runtime, phone-evidence, theme-context, deployment, and performance/PWA suites (10/10). Remote log `/home/agent/gate-logs/wind-check.CvqBIlCK.log`.
- Dependency audit passed with 0 high/critical findings and 11 reported moderate findings, all retained in the audit output.
- Load gate passed all read/mixed phases through 60-way concurrency with zero unexpected errors or timeouts. The 60-way mixed phase returned the expected 267 throttled 429 responses. The persisted audit/load log paths are unavailable in this checkout, so these claims remain remote-run evidence without a local log pointer.
- The approved physical artifact is only the prior navigation QA driver `ps.wind.app.testdriver`, version `1.1.22`, Android 12 OPPO CPH2127 serial `2ff2da7e`, APK SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849`. It proves Day/Night navigation-bar behavior only and is not the current release APK.
- Native runner recheck on Android worker `sbx_001m7pgka55ta1nnb9bb9ah8yrr` reached project generation and passed Android/iOS identity checks after the fixes, then the arm64 debug Gradle compile terminated after Gradle startup without producing an APK. The worker root was approximately 97% full with about 1.2 GB free. The final persisted log is `/home/agent/gate-logs/wind-check.UomIFK7m.log`. The general sandbox has no `wind-c74-android:node24` image. The dependency phase reported `292/885` cached tarballs byte-verified and `585/885` cache entries unavailable, with 8 of 885 entries unclassified by those counters.
- The exact candidate `4e3d984e` passed `npm run test:scenarios` and `npm run test:real-user-ui` on browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud`. The scenario run is `/home/agent/gate-logs/wind-check.Q0xRDqij.log`; the UI result was `258/258` stages and `32/32` resize paints with zero reported findings. The physical active-journey walk remains open.

## Independent review record

- Astra product review of the assignment-bound chat candidate returned **APPROVED**.
- Astra operations recheck of browser, provenance, private-file, and physical-device hardening returned **APPROVED**.
- SubQ independent persistence review returned **LGTM (APPROVED)** for commit `532b77298ebeabcdde4066ef94eb2eac6d128797`.
- A fresh Astra final review failed with `ECONNREFUSED`. Kimi failed after all pool backends failed. Ember could not run because the OpenRouter request exceeded available credits. These failures are recorded as unavailable evidence and are not approvals.
- The first cross-route operations review returned **CHANGES_REQUIRED** for the native runner defects. The final SubQ cross-route recheck returned **LGTM** for the source scope. The Android compile remains an environmental release blocker even after project generation succeeds.

## Open release gates

- **RG-04** Map first-frame, map recovery, locator drift, and the physical active-journey walk remain unproven.
- **RG-06A/B** PostgreSQL 16 parity passes on the pushed lineage through `c5a8fc0d` in remote log `/home/agent/gate-logs/wind-check.jdFtERk8.log`; the same log was first recorded at `e07a579e` and was not rerun on `4e3d984e`. Physical mid-write proof, PostgreSQL 18 parity on the exact final snapshot, backup/restore/rollback drills, and complete independent review coverage remain open.
- **RG-07** No current-candidate signed release APK set, manifest/signer/digest record, native D01-D15 walk, native audit, or TalkBack run at 200% exists. Native project generation now passes on the Android worker, but the arm64 Gradle compile still terminates after startup without an APK. The general sandbox lacks the Android image. No release APK was produced.
- **RG-08A/B** Owner inputs P0 A, P0 F, and P0 G, the staging target/provider, real staging delivery, parcel field walk, and counted-drawer reconciliation remain open.
- **RG-09** Final review, current CI/branch-protection inventory, deployment-runbook execution, live revision, health checks, and rollback proof remain open.

## Delivery rule

Keep release **HOLD** until every open gate has current evidence on the exact candidate SHA. The PR is current at pushed head `c5a8fc0d9c5ad5f3af3d45e447522a9d99d6555d` with four checks passed. The local candidate `4e3d984e` is one commit ahead and is not covered by those checks until it is pushed. After the remaining release gates and required reviews pass, run the deployment runbook in `docs/operations/deploy.md` and verify the live revision and rollback path. Do not stage `.scratch/`, secrets, generated/private evidence, or unrelated owner changes.
