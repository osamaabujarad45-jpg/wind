# Wind 5 next-lead handoff

Status remains **HOLD**. This is the **single canonical live status pointer** for branch `codex/wind5-quality-1226`. It records the integrated Wind 5 candidate, current executed evidence, and the open gates that still prevent a 9.9 release claim. Historical Dot records remain in [WIND5-DOT-MEMORY.md](./WIND5-DOT-MEMORY.md); detailed executed gate entries live in [tasks/evidence.md](../../tasks/evidence.md).

## Checkout identity

- Workspace `C:\Users\osama\OneDrive\Documents\ChatGPT\Fastship`
- Branch `codex/wind5-quality-1226`
- Committed `HEAD` and remote tracking ref (prior to this EAS migration commit): `7c5cdc5444b85e78a028b204880babf4b5c24b8e` (`docs: add anti-churn hygiene rules, reconcile Wind 5 handoff and Duet jobs`, on top of `2309f36d`, `b5460631`, `fa66546c`, and `4e3d984e`).
- Product persistence commit already on this branch: `532b77298ebeabcdde4066ef94eb2eac6d128797` (`fix(chat): bind in-trip messages to driver assignment`).
- Durable private evidence (OPPO screenshots, `oppo-app-study/`, authoritative navigation QA driver APK) is archived outside OneDrive under `C:\w\wind-private-evidence\2026-12-28\`. `.scratch/` is kept clear of disposable archives and must never be staged.

## Integrated change scope on top of `fa66546c` (`b5460631..7c5cdc54` + EAS migration)

- **Chat outbox & session fencing (`b5460631`):** `src/chat-outbox.ts`, `src/session.tsx`, `src/api.ts`, `tests/chat-outbox.test.mjs`, `tests/api-focus.test.mjs`, `tests/perf-and-ios-pwa.test.mjs`, `tests/profiles-focus-refresh.test.mjs` — shared per-account outbox store, cross-tab lock/merge, synchronous store retirement with chained retirement barrier, fail-closed non-null credential + revision `canWrite` fence, and safe forced-expiry vs chosen-sign-out cleanup.
- **Order screen, destination draft & pickup announcements (`b5460631`):** `src/app/order/[id].tsx`, `src/destination-change.tsx`, `src/order-announcements.ts`, `src/copy-ar.ts`, `src/copy-en.ts`, `tests/order-announcements.test.mjs`, `tests/destination-change-draft.test.mjs`, `scripts/run-tests.mjs` — timed actions visible above chat composer, restored `<Card>` surface for standalone pickup proposals, lifted destination draft owned by stable `OrderDetail` (with memoized seed and 0 lint warnings), pickup-proposal voice announcements, and `radius.md` send button.
- **Server open-search cooldown (`b5460631`):** `server/domain/open-search.ts`, `tests/open-search.test.mjs` — automatic `job_alerted_at` re-rings also update `updated_at` so client cooldown and server sweep share one timestamp.
- **Release tooling & APK metadata hardening (`2309f36d`):** `infra/vm-israel/publish-apk.sh`, `infra/vm-israel/provision.sh`, `docs/operations/deploy.md`, `scripts/build-phone-tests.ps1`, `scripts/check-phone-tests.mjs`, `scripts/test-device.sh`, `test.ps1`, `tests/israel-scripts.test.mjs` — `aapt` provisioning & literal bash-regex APK metadata verification (`versionCode` `1..2100000000`), `vc80 -> vc81+` guidance in `deploy.md`, 6 GiB native preflight before unpack, and complete dependency accounting (`cached + uncached + optionalAbsent`).
- **Docs & operating hygiene (`7c5cdc54`):** `AGENTS.md` (29 Dec anti-churn & workspace hygiene rules), `tasks/DUET-JOBS.md`, `tasks/plan.md`, `tasks/evidence.md`, `docs/operations/WIND5-DOT-MEMORY.md`, and this handoff.
- **EAS account migration (this commit):** `app.json` (`owner`, `extra.eas.projectId`, `updates.url` -> `@osama2362000s-team/wind` / `57c67fa8-8917-4d4d-b282-26f5a4ade2ff`), `scripts/native-runtime.json` (`1.1.22` hash `87494f25…`), `docs/operations/deploy.md`, `tasks/evidence.md`, and this handoff.

## Live PR and coordination state

- **PR [#382](https://github.com/osamaabujarad45-jpg/wind/pull/382)** is open and draft on `codex/wind5-quality-1226` into `master` (236 commits ahead of `origin/master` at `7c5cdc54`; repository `delete_branch_on_merge: true` enabled). Its four CI checks passed on `7c5cdc54` (`validate`, `verify`, `persistence`, `image`) and will re-run once this reviewed EAS migration commit is pushed.
- **Claude Duet draft PRs** targeting `codex/wind5-quality-1226` (all checks green on `fa66546c`, unblocked on `#383` to rebase onto `7c5cdc54`+):
  - **#394** (`duet/BUG-order-sheet`): prevents Cancel from covering offer Accept and parcel code on small phones.
  - **#395** (`duet/BUG-order-chat`): displays waiting message count on the order screen.
  - **#396** (`duet/BUG-ended-order`): states who ended a cancelled order and that nothing was charged (touches `server/main.ts` — review closely).
- **Wind 6 draft PRs** (**#390** `duet/U-1`, **#393** `duet/U-2`): remain held and unmerged until Wind 5 clears `RG-04`..`RG-09`.
- **Issue [#383](https://github.com/osamaabujarad45-jpg/wind/issues/383)** is the active Duet coordination channel (completed issues `#381` and `#254` closed).

## Navigation decision retained

- `plugins/with-navigation-buttons.js` is the sole navigation-bar owner. `src/theme-context.tsx` keeps `Appearance.setColorScheme` and no longer calls `NavigationBar.setStyle`; `app.config.js` no longer registers `expo-navigation-bar`.
- On API 26+, Day uses opaque `#F3F5FA` with dark controls and Night uses opaque `#0A1022` with light controls; API 29+ contrast enforcement is disabled after color selection; API 24–25 force an opaque dark bar with light controls.

## Current verification evidence

All heavy checks below ran serially in the configured remote Docker sandboxes via `pwsh -File test.ps1` on pinned Node `v24.12.0` (zero local builds, Docker Desktop runs, emulators, or simulators).

- **EAS migration candidate tree (`7c5cdc54-uncommitted-0bf4679e17efbee50ef258d71665f6f2e829cecf`, 29 Dec 2026):**
  - Worker `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud` (Node `v24.12.0`, `imp-host-c`, `9` vendor links; same `878/878` uncached-tarball provenance limit): **`typecheck`, `lint` (`0` warnings), `platform` (`native runtime 1.1.22 matches its record` -> `87494f25…`), `unit` (`327/327` suites), and `export` (`no retired API host`)**: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.2OKYmVzL.log`.
- **Prior code/test candidate tree (`fa66546c-uncommitted-3911286d5426be1def5ecae55102db79507222ba`, committed in `b5460631..7c5cdc54`, 29 Dec 2026):**
  - Worker `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud` (Node `v24.12.0`, prepared root `/home/agent/workspace/imp-host-c`, `9` vendor links verified; provenance limit: `878/878` required registry tarballs uncached in npm cache, versions verified against `package-lock.json` `669c2357…`):
    - **`typecheck` (app + server), `lint` (`expo lint`, 0 warnings), `platform` (`native-runtime` `1.1.22`, `phone-evidence`, `theme-context`, `deployment`, `perf-and-ios-pwa`), `contracts` (4/4), and `unit` (`327/327` suites incl. `chat-outbox`, `open-search`, `order-announcements`, `israel-scripts`, `destination-change-draft`, `design-budget`, `design-tokens`, `azure-infra`, `drill-owner`)**: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.7kfkniXK.log`.
    - **`persistence` (full PostgreSQL `18.6` / PostGIS `3.6.4` + all legacy suites)**: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.zdhPFUDv.log`.
    - **`export` (production web bundle `1,153` modules + `check-retired-hosts.mjs`)**: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.dhB2lzBX.log`.
  - Browser worker `sbx_001m9kqe602dv5zk91t84qqa8hh@sbx_cloud` (Node `v24.12.0`):
    - **`browser` (`scripts/check-install-browsers.mjs` — install guide AR/EN, reload, manifest, icon on Chromium `153.0.8010.12`, Firefox `155.0`, WebKit `26.6`)**: **PASS**, exit `0`, log `/home/agent/gate-logs/wind-check.Bny2fYKO.log`.
- **Historical evidence (attributed to prior SHAs, NOT current-candidate proof until rerun after commit):**
  - `4e3d984e`: `test:scenarios` + `test:real-user-ui` `258/258` stages and `32/32` resize paints, 0 findings (`/home/agent/gate-logs/wind-check.Q0xRDqij.log`, browser worker). Must rerun after this candidate lands because `src/app/order/[id].tsx` changed.
  - `1.1.21` Wave 3: `check-a11y.mjs` `272/272` views, 0 findings (`tasks/evidence.md`).
  - `e07a579e` / `c5a8fc0d`: PostgreSQL 16 parity (`/home/agent/gate-logs/wind-check.jdFtERk8.log`), dependency audit (`0` high/critical, `11` moderate), and 60-way load gate (`0` unexpected errors, `267` expected 429s; no local log pointer). Must rerun PG 16 parity because `server/domain/open-search.ts` changed.
  - Physical OPPO navigation QA driver (28 Dec baseline, **not** a release APK): `ps.wind.app.testdriver` `1.1.22`, `versionCode 1`, OPPO `CPH2127` serial `2ff2da7e`, APK SHA-256 `866d5519c51710a344df5bc159fdae4c84c83700684c50c3f34ffdd30ca8a849` (archived at `C:\w\wind-private-evidence\2026-12-28\nav-1.1.22\`). Caveats recorded in `tasks/evidence.md`: `versionCode` is `1`, its build-time native-runtime hash (`a66a492f…`) predates committed `c00c66fc…`, and its recorded signer digest (`41` chars) was truncated and must be re-read on a clean `vc81+` build. Proves Day/Night navigation bar only.

## Open release gates (keep HOLD until all close on final committed SHA)

- **RG-04 (Maps & UI):** Rerun `test:scenarios`, `test:real-user-ui`, and `check-a11y.mjs` on the committed candidate; prove hardware first-frame pixels across all 32 transient cases, `V7` (711 dp Tab S4), `V8` (iOS standalone insets), and the physical OPPO active-journey walk.
- **RG-06A/B (Persistence & Ops):** Rerun PostgreSQL 16 parity, `check:audit`, and `test:load` on the final committed SHA; complete physical mid-write I/O cut proof and disposable `backup.sh -> restore.sh -> install-release.sh` rollback drill with verified digests.
- **RG-07 (Physical Android `1.1.22 vc81+`):** EAS project migrated on 29 Dec to `@osama2362000s-team/wind` (`57c67fa8-8917-4d4d-b282-26f5a4ade2ff`) with verified `5947bab0…` release keystore parity (`NFR-10`), `wind-development` FCM V1 push key, all 4 project env vars (`GOOGLE_SERVICES_JSON` included), protected `production` OTA channel, and remote Android `versionCode` initialized to **`80`** (next `autoIncrement` build = **`vc81`**; full rollback backup of `osamaabujarad236` under `C:\w\wind-private-evidence\eas-migration-2026-12-29\`). Build signed dual-ABI (`arm64-v8a` + `armeabi-v7a`) `1.1.22 vc81+` release APK + 4 QA role APKs via EAS Build (`production-apk`), verify manifest/64-char signer (`5947bab0…`)/SHA-256/`87494f25…` native-runtime hash, and complete `vc80 -> vc81+` upgrade, `D01–D15`, `--native-audit`, active-journey field trip, lost-reply accept (`P0 C`), merchant walk, and 200% Arabic TalkBack.
- **RG-08A/B (Staging & Field):** Note `P0 A` (3-line ride/send/shop on SQLite) was already decided by the owner on 23 Dec (`docs/INDEX.md`). Remaining owner inputs: `P0 F` (`WIND_ALERT_USER_ID` + backup responder), `P0 G` (SMS provider identity & staging target). Then execute staging delivery + outage proof, controlled field walk, and `P0 E` counted-drawer reconciliation (`0` agorot).
- **RG-09 (Final Review & Rollout):** Dual non-writer approvals on final integrated candidate, green PR #382 CI, branch-protection inventory, updated 10-dimension scorecard (`tasks/plan.md`), merge to `master`, and rollout + live verification + rollback path per `docs/operations/deploy.md`.
