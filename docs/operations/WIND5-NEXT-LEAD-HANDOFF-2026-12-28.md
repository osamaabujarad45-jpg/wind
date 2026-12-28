# Wind 5 next-lead handoff (historical, `3d1eb38f`)

> Do not use the branch, revision, PR state or steps below as current: they describe `3d1eb38f`. The work continued on PR #392 (`lead/integration-1228`): current results are in [`tasks/evidence.md`](../../tasks/evidence.md), and the native hash is the one in `scripts/native-runtime.json`. The `.scratch` links work only on the owner's PC.

Status at handoff is **HOLD**. This document was the transfer record for the navigation-bar and physical-device work. It supplements the historical coordination memory in [`WIND5-DOT-MEMORY.md`](./WIND5-DOT-MEMORY.md). Verify every fact against the live checkout before delivery.

## Checkout identity at that time

- Workspace `C:\Users\osama\OneDrive\Documents\ChatGPT\Fastship`
- Branch `codex/wind5-quality-1226`
- Committed `HEAD` `3d1eb38f6d1d54300eb45c15f231136a3e1bdcef`
- Remote tracking branch `origin/codex/wind5-quality-1226`
- The checkout is dirty. Do not reset, clean, stash, or overwrite another worker's changes.
- At the start of this handoff, the tracked dirty paths were `app.config.js`, `app.json`, `docs/operations/WIND5-DOT-MEMORY.md`, `plugins/with-navigation-buttons.js`, `scripts/check-jobs-pages.mjs`, `scripts/native-runtime.json`, `src/api-client.ts`, `src/app/driver/index.tsx`, `src/map-sheet.tsx`, `src/theme-context.tsx`, `src/trip-search.tsx`, `tests/captain-night-slice3.test.mjs`, `tests/theme-context.test.mjs`, and `tests/trip-search-race.test.mjs`. The handoff file itself is untracked until deliberately staged. `.scratch/` is also untracked and contains prior evidence.
- The active candidate includes existing dirty work in `scripts/check-jobs-pages.mjs`, `src/api-client.ts`, `src/app/driver/index.tsx`, `src/map-sheet.tsx`, `src/trip-search.tsx`, `tests/captain-night-slice3.test.mjs`, and `tests/trip-search-race.test.mjs`, in addition to the navigation scope listed below. Review the complete `git status` and `git diff` before taking ownership.
- `.scratch/` contains private evidence, archives, patches and screenshots. Do not stage it wholesale.

## PR state at that time

- PR [#382](https://github.com/osamaabujarad45-jpg/wind/pull/382) is open as a draft on `codex/wind5-quality-1226` into `master`.
- Live provider state at handoff is head `3d1eb38f6d1d54300eb45c15f231136a3e1bdcef`, mergeable, with no pending or failed checks reported by the PR API and zero unresolved review threads. The API did not return the complete check-run inventory, so the next lead must re-read the full CI list before delivery. It is not approved for merge or deployment.
- The PR body is historical and still describes the earlier `1.1.21` candidate and older gate wording. At that time this handoff plus the live checkout held the `1.1.22` navigation evidence and release HOLD state.

## Completed navigation scope

The final navigation fix is present in these files.

- [`src/theme-context.tsx`](../../src/theme-context.tsx) keeps `Appearance.setColorScheme` for the resolved Android theme and contains no `NavigationBar.setStyle` call.
- [`plugins/with-navigation-buttons.js`](../../plugins/with-navigation-buttons.js) is the sole navigation-bar owner. It synchronizes on activity creation and `onNightModeChanged`.
- On API 26 and newer, Day uses `#F3F5FA` with dark controls and Night uses `#0A1022` with light controls. API 29+ contrast enforcement is disabled after the opaque color is selected.
- On API 24 and 25, the plugin forces the dark opaque bar and skips `isAppearanceLightNavigationBars`, which is unavailable below API 26.
- [`app.config.js`](../../app.config.js) registers the custom plugin and no longer registers `expo-navigation-bar`.
- `package.json` and `package-lock.json` are unchanged from `HEAD` and contain no `expo-navigation-bar` reference. Do not stage them for this scope.
- [`tests/theme-context.test.mjs`](../../tests/theme-context.test.mjs) covers Android Day/Night scheme changes, API 28 no-Expo-override behavior, plugin Day/Night mapping, the API 24–25 guard and removal of the Expo navigation override.
- [`scripts/native-runtime.json`](../../scripts/native-runtime.json) records version `1.1.22` and native hash `a66a492f64173638b4d00044d0315d58d9e32d93c08490d9a81ed707bc583428`.

## Verified evidence

All heavy checks and builds below ran in the remote Docker sandbox over SSH. No local build or emulator substituted for them.

- Worker `sbx_001m7pgka55ta1nnb9bb9ah8yrr@sbx_cloud`
- Image `wind-c74-android:node24`
- Node `v24.12.0`
- App and server typecheck passed.
- `expo lint` passed with no findings.
- Native-runtime verification passed.
- Focused suite passed `15/15`, including theme, native-runtime, captain Night, and trip-search race tests.
- Exact driver artifact package `ps.wind.app.testdriver`
- Version `1.1.22`, version code `1`
- APK SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849`
- Signer SHA-256 `fac61745dc0903786fb6f899b8332667591033b9c`
- Physical device `OPPO CPH2127`, Android `12.0`, serial `2ff2da7e`
- Day and Night were selected through the app's appearance control on the physical phone. Day showed the pale navigation strip with dark controls. Night showed the dark navigation strip with light controls.
- Machine-readable evidence is in [`.scratch/driver-nav-fixed.json`](../../.scratch/driver-nav-fixed.json). The rebuilt APK is [`.scratch/wind-driver-1.1.22-navigationbar-authoritative.apk`](../../.scratch/wind-driver-1.1.22-navigationbar-authoritative.apk). Day and Night screenshots are [Day](../../.scratch/oppo-driver-1.1.22-navigationbar-day-authoritative.png) and [Night](../../.scratch/oppo-driver-1.1.22-navigationbar-night-authoritative.png).

## Independent review

- Final Codex Hub `gpt-6.3-astra`, priority service, high effort, read-only review returned **APPROVED**.
- The review confirmed that the native plugin is authoritative, the Expo runtime override and dependency are gone, Day/Night mappings are correct on API 26+, API 24–25 skip unsupported light-icon APIs, focused tests are deterministic, and the handoff keeps release **HOLD**.
- The earlier Astra review that approved an API 29 gate is superseded by this final review. Do not restore the Expo call without a new review and fresh Day/Night evidence.

## Evidence limits and decisions

- The connected physical phone is Android 12. API 24–25 behavior is covered by deterministic source assertions and compiled native code. No API 24 or API 25 physical-device run exists, and the project forbids substituting an emulator.
- A local `tests/native-runtime.test.mjs` run saw a different hash because the local `node_modules` snapshot differs from the prepared remote dependency tree. The required remote Docker run passed and is the authoritative result.
- The current artifact is a signed QA driver APK. It does not close the release APK, native D01–D15, TalkBack, staging, deployment or rollout gates.
- No commit, push, merge, deployment or PR closure was performed. The project handoff requires those actions to wait until the release gates pass.

## Remaining release gates

- **RG-04**. Prove first visible hardware frames, close the map-download recovery and customer-location locator-drift failures, and complete the physical OPPO active-journey field trip. Keep strict tile readiness separate from settled geometry.
- **RG-06A/B**. Finish the physical mid-write cut proof, PostgreSQL 16/18 parity, integrated backup/restore/rollback drills and the two independent reviews.
- **RG-07**. Build the required signed release APK set on the approved Android worker, verify manifest, signer and digest, then complete native D01–D15, `--native-audit` and TalkBack at 200 percent.
- **RG-08A/B**. Resolve owner inputs P0 A, P0 F and P0 G, confirm the staging target and provider, prove real staging delivery, and complete the controlled parcel field walk with counted-drawer reconciliation.
- **RG-09**. Obtain the final independent review and release decision, verify CI and branch protection, then follow the deployment runbook and confirm the live revision and rollback path.

## Procedure at that time

1. Read this file and the historical coordination memory. They describe `3d1eb38f`, not the current revision.
2. Run `git status --short --branch` and inspect the complete diff. Preserve unrelated candidate changes and `.scratch` evidence.
3. Verify the current PR state for PR #382 before taking any delivery action. The historical handoff describes it as draft/HOLD, but the live provider state must be checked.
4. Use the existing remote Docker sandbox and one job at a time. Do not run local builds, start Docker Desktop or substitute an emulator.
5. Re-run the affected checks after any source or configuration change. For a final candidate, run the full required design, type, registered-test, contract, persistence, browser and packaging gates on the exact tree.
6. Use the connected physical OPPO through the Device tools. Recheck any native artifact after rebuilding and record the exact package, version, signer and digest.
7. Obtain fresh independent reviews for every new logical scope. Authentication, money, persistence and deployment changes require two independent reviewer routes.
8. Do not commit, push, merge, deploy or close the PR while RG-04, RG-06A/B, RG-07, RG-08A/B or RG-09 is open.
