# Azure deployment preparation

This is IaC preparation, not an authorization or a production readiness claim. `server/db/runtime.ts` permits PostgreSQL through an isolated test path (`NODE_ENV=test`, `WIND_POSTGRES_TEST_ONLY=1`, loopback), or a staging path (`WIND_POSTGRES_STAGING=1`, non-loopback host, `sslmode=verify-full`, fixed `wp16_staging` schema). Neither is a reviewed production cutover path. Templates default `enableWorkloads=false`; keep that default until runtime, migration, restore, concurrency, security, region/quota, cost, provider and operating gates are evidenced. A successful Bicep build or what-if is not deployment approval.

## Local validation

Install the reviewed compiler from the official Bicep release at pinned version `0.48.1`, then run:

```powershell
az bicep install --version v0.48.1
node scripts/check-azure.mjs
node tests/azure-infra.test.mjs
```

The validation script compiles/lints the template and builds all three parameter examples with a fixed compile-only placeholder. It does not read operator secrets. The test checks compiled ingress/probe ports against the packaged API, the polling worker's minimum replica, and the separate graph-storage foundation. It has no deployment command, Azure login, or authenticated provider call.

## Production host from 21 November 2026 (Israel Central)

**11 December 2026, 09:03 UTC server & 09:36 UTC APK vc74 (Muse Spark lead):** release `/opt/wind-releases/20261211090333` from master `157070c8` (PR #252: REA competitor analysis for Uber/HAAT/Shiply + sender parcel tools — recipient edit and pickup-gated return-request endpoints, `return_requested_at`, orders search/counts). Package `wind-rea1211-157070c8.tar.gz`, SHA-256 `96dd46de…` (`5,504,494` bytes), built locally with the `build-release.sh` steps (production web export, runtime closure, secret scan, packaged `:4010` dry run ready + web 200) because the Docker cloud sandbox worker returned HTTP 500 (four attempts, ledger C17 in `docs/REA/LEDGER.md`); PR CI proved the gates instead — `validate`, `verify`, `persistence` (PostgreSQL 18 suites incl. `db-api`/`pg-contracts` at schema 56; PG16 parity 11/11 was later proven in the sandbox on `93d082ff`, PR #257 ledger C17a) and `image` all green on both the feature head and the master-merged head (`e7199271`). Reviews: Ember and SubQ findings fixed and rechecked APPROVED, Codex Hub LGTM, Kimi APPROVED (two independent routes). The stopped-database checkpoint is `/data/backups/pre-install-20261211090333.db`; the previous release is `/opt/wind-releases/20261206143801` (automatic fallback; SQLite `user_version` stays 3 and the additive column is ignored by the old tree). SSH from the operator PC first needed `188.161.2.42/32` added to the `ssh-admin` NSG rule (runbook: change the rule when the address changes) and the `wind-vm-prod-1121` key ACL tightened to owner-only. Post-install verification passed: installer dry run on a live-data copy, `/api/ready` and `/api/health` public, `check-deployment.mjs` 10/10, live `orders` table carries `return_requested_at` (and master's `quote_id`), anonymous `POST /api/orders/1/recipient` answers 401, backup timer fresh (`last-ok` 09:00 UTC). Signed APK 1.1.15 vc74 (EAS `0819f9cd-dde1-4046-bb09-c9214491b072`, `108,457,602` bytes, SHA-256 `747ed787…`) is on `/download/wind.apk` with `latest.json` updated (vc70 retained as `wind-vc70.apk`/`wind-1.1.14-vc70.apk`); physical A53 (`R5CTB0FJP9Z`) acceptance: app launches logged-in against this server, Home map renders, Orders shows the new بحث search field in Arabic with no truncation. API-level acceptance of the new sender tools is in `tests/order-recipient-return.test.mjs` (no synthetic prod orders were created for this release).

**6 December 2026, 14:38 UTC server & 14:49 UTC APK vc70 (Gemini 4 Neon lead):** release `/opt/wind-releases/20261206143801` from master `5b81664c` (PRs #176–#185: Design takeovers 3–8 and smart subagent routing docs). Package `release.tar.gz`, SHA-256 `0375a7e9…` (`4,827,187` bytes). The previous release is `/opt/wind-releases/20261206024739`, the stopped-database checkpoint is `/data/backups/pre-install-20261206143801.db`, and protected copies remain in `/root/wind-rollout-4D1jTuoe`. Before rollout: full 6-stage Docker cloud gate passed on clean `git archive 5b81664c` (`npm test` 202 suites, both typechecks, lint, `design-check.mjs`, web export, PostgreSQL 16 parity, PostgreSQL 18 persistence, packaged `:4010` dry run) and two independent deployment reviews approved (Claude Opus 5.5 `high` and AG-2 Gemini 4 Hydrogen `xhigh`). Preflight initially caught a stale `/data/backups/last-ok` (`backup.sh` in `20261206024739` was a legacy 579-byte local-only script); an off-VM backup was refreshed via hash-verified `/opt/wind-releases/20261205071715/backup.sh` (`3449f7e8…`), and installing `20261206143801` permanently restored the full 4,499-byte `/opt/windapi/backup.sh` (`3449f7e8…`) and 20,029-byte `/opt/windapi/restore.sh` (`e6afc240…`). Post-install verification passed: `wind-backup.service` verified off-VM upload (`windbakur0a1i9b/wind-backups/wind-20261206T143848Z.db`, `last-ok` age `0s`), `verify-db.cjs`, `/api/ready` (builds 10106/10113/10114), `/api/health`, live `map.html` (`no-cache` + 304 ETag), index, web bundle, install page/CSS, manifest, service worker, Wind Control `:4142`, and `node scripts/check-deployment.mjs --origin https://20.217.202.98.sslip.io` (10/10 PASS). Signed APK 1.1.14 vc70 (EAS `b95abb2b-f5a7-4b66-9063-dcc508bc0447`, `108,220,298` bytes, SHA-256 `35eacae9…`, v2 signer `5947bab0…`, `allowBackup=false`, 0 retired hosts) passed physical A53 (`R5CTB0FJP9Z`) acceptance against this server (Home 2D/3D map pan, West Bank Nablus autocomplete, live OSRM 33 min route + `₪ 34` ride / `₪ 20` parcel quote, Shop, Orders, Account RTL bidi isolation, `LOGCAT_CRASHES=0`, `font_scale=0.94` preserved). After two independent APK-publish approvals (Claude Opus 5.5 `high` and AG-2 Gemini 4 Hydrogen `xhigh`), `vc70` was atomically published to `/download/wind.apk` and `/download/latest.json` (`publishedAt: 1796568567000`, live HTTPS SHA-256 `35eacae9…` verified); rollback `wind-1.1.14-vc69.apk` (`59801b8a…`) remains on `/srv/wind-public/download` and in root-only `/root/wind-apk-vc70-*`. Scripts and logs: `C:\w\wind-tools\rollout-1206\`.

**6 December 2026, 02:47 UTC server & 03:27 UTC APK vc69 (Gemini 4 Neon lead):** release `/opt/wind-releases/20261206024739` from master `463f569c` (PRs #160, #165–#175: pre-deploy audit fixes in #173 including Help receipt/sign-out isolation, destination-reprice payment locking, server-issued fare `parts`, SQL heading corridor filtering, and `install-release.sh --verify-db` pre-commit SQLite checks, plus Design takeover 1 & 2 in #172/#175). Package `wind-pilot50-463f569c.tar.gz`, SHA-256 `81effece…`. The previous release is `20261205071715`, and the stopped-database checkpoint is `/data/backups/pre-install-20261206024739.db`. Before rollout: full Docker cloud gate passed on `463f569c` (`npm test` 199 suites, both typechecks, lint, web export, PostgreSQL 18 persistence, PostgreSQL 16 parity, standalone `:4010` dry run), `master` CI passed 4/4, and two independent deployment reviews approved (Claude Opus 5.5 and Gemini 4 Carbon `high`). All post-install checks passed: `verify-db.cjs` pre-commit and post-install (5 indexes, 14-column trigger exact match, `user_version=3`), `/api/ready` for client builds 10106/10113/10114, `/api/health`, live `map.html` (`no-cache` + 304 ETag), index, web bundle, install page/CSS, manifest, service worker, backup timer, and Wind Control `:4142`; `node scripts/check-deployment.mjs --origin https://20.217.202.98.sslip.io` passed 10/10. APK 1.1.14 vc69 (EAS `251f7227`, `108,214,010` bytes, SHA-256 `59801b8a…`, v2 signer `5947bab0…`, `allowBackup=false`, PR #173 bundle markers verified, 0 retired hosts) passed physical A53 (`R5CTB0FJP9Z`) acceptance against this server (Home drag, Orders, pin pan + reverse geocode, Nablus place search, OSRM route + `₪ 41` ride / `₪ 20` parcel quote, 3D/2D toggle, open `MapSheet`, Shop pill, Account, Help with live last receipt, Support inbox; `LOGCAT_CRASHES=0`, `font_scale=0.94` preserved). After two independent APK-publish approvals (Claude Opus 5.5 medium and AG-3 Gemini 4 Hydrogen `xhigh`), `vc69` was atomically published to `/download/wind.apk` and `/download/latest.json` with live HTTPS SHA-256 verified; rollback `wind-1.1.14-vc67.apk` (`373831db…`) remains on `/srv/wind-public/download` and in root-only `/root/wind-apk-vc69-ulgJE2u3`. Scripts and logs: `C:\w\wind-tools\rollout-1205c\`.

**5 December 2026, 07:17 UTC, shared map host on Android and map page revalidation (Claude Opus 5.5 lead):** release `/opt/wind-releases/20261205071715` from master `2a9fa21c`. It carries PRs #161 (docs), #162 (the single map host is back on Android: Metro swaps three navigation views that claimed touches) and #163 (`/map.html` and `/map/v1/map.html` are `no-cache` with a content ETag, so an unchanged page costs a 304 and a release reaches every installed app's map; the only server change, 10 lines of `server/main.ts`). Package `wind-pilot50-2a9fa21c.tar.gz`, SHA-256 `f23c852b…`; its 119 `server/` files match the commit. The previous release is `20261205020926`, and the stopped-database checkpoint is `/data/backups/pre-install-20261205071715.db`. Before rollout: two deployment reviews approved (GitHub Copilot and Kimi K3.1 Pro max; Codex Hub was at its usage limit), and the full Docker gate passed on `2a9fa21c`: `npm test` (197 suites), both typechecks, lint, the web export, PostgreSQL 18 persistence and PostgreSQL 16 parity. The rollout script retries the first map fetch after Caddy restarts (it was not needed this time) and now asserts `no-cache` on the map page's 200 and on the 304 for its ETag. Every post-install check passed: ready for client builds 10106, 10113 and 10114; health; live `map.html` (unchanged since `cf7e9529`), index, web bundle, install page, manifest and service worker byte-match `2a9fa21c`; the place-suggestion tables and order indexes; the backup timer; Wind Control. `node scripts/check-deployment.mjs --origin https://20.217.202.98.sslip.io`, run separately after the rollout, passed 10/10 (`check-deployment.log`). APK 1.1.14 vc67 (EAS `5ea019e5`, SHA-256 `373831db…`, signer `5947bab0…`) passed the A53 checks against this server: a one-finger drag on empty Home map space moves the map by the drag distance, pinch and the + button zoom, pin mode drags the map and updates the place card, place search answers, Orders stays opaque and Home returns without a grey flash. vc67 is on `/download/wind.apk`; vc66 stays on disk. Scripts and logs: `C:\w\wind-tools\rollout-1205b\`.

**5 December 2026, 02:09 UTC, map pin and touch fixes (Claude Opus 5.5 lead):** release `/opt/wind-releases/20261205020926` from master `cf7e9529`. It carries PRs #151 (a finger that stops the padding ease also stops the drawn pin), #152 (the G6 shared map host is off) and #154 (per-account Shop cart); server code is unchanged since `6db1d488`. Package `wind-pilot50-cf7e9529.tar.gz`, SHA-256 `7526d144…`. The previous release is `20261204122827`, and the stopped-database checkpoint is `/data/backups/pre-install-20261205020926.db`. Before rollout: two deployment reviews approved (Kimi K3.1 Pro max and GitHub Copilot), and the full Docker gate passed on `cf7e9529`: `npm test` (196 suites), both typechecks, lint, the web export, PostgreSQL 18 persistence and PostgreSQL 16 parity. The first post-install `map.html` fetch timed out (curl exit 28) just after Caddy restarted, so the script stopped after the commit with the new release live. A re-run of every post-install check passed: ready for client builds 10106, 10113 and 10114; health; live `map.html`, index, web bundle, install page, manifest and service worker byte-match `cf7e9529`; the place-suggestion tables and order indexes; the backup timer; Wind Control. `check-deployment.mjs` passed 10/10. APK 1.1.14 vc66 (EAS `0b020894`, SHA-256 `d8eab0ee…`, signer `5947bab0…`) passed the A53 checks against this server: the map takes drag and pinch, the pin stays at the padded centre during a drag, a finger stops a recentre ease without the pin drifting, and place search answers. vc66 is on `/download/wind.apk`; vc64 stays on disk. Scripts and logs: `C:\w\wind-tools\rollout-1205\`.

**4 December 2026, 12:28 UTC, pilot-50 (Gemini 4 Neon lead):** release `/opt/wind-releases/20261204122827` from master `6db1d488` (PRs #143–#150). Package `wind-pilot50-6db1d488.tar.gz`, SHA-256 `81f02d51…`. The previous release is `20261203223430`, and the stopped-database checkpoint is `/data/backups/pre-install-20261204122827.db`. Before rollout: two deployment reviews (Claude Opus 5.5 high and AG-3 Hydrogen xhigh; the first caught a `wind-backup.time` typo in the rollout script), the full `npm test` (196 suites), PostgreSQL 18 persistence, the 60-user load harness and a 50-user ride/parcel/shop stress run. Post-install checks passed: ready for client builds 10106, 10113 and 10114; health; live `map.html`, web bundle, install page and service worker byte-match `6db1d488`; the composite order indexes exist; the backup timer is active. APK 1.1.14 vc65 (EAS `50d3e648`, SHA-256 `4e33e053…`, signer `5947bab0…`) was built from `6db1d488` but is **not published**: on Android the G6 single map host keeps touches from reaching the map (fix: PR #152). The EAS build ids and their commits come from `eas build:list` (4 December). Script and log: `C:\w\wind-tools\rollout-1204\`.

**3 December 2026:** release `20261203151810` from `6a1577f3` (PRs #140 and #141: approved slices, migration 48, place pins), then release `20261203223430` from `261b710f` (PR #142, place-suggestion phone digits) with APK 1.1.14 vc64 (EAS `edd28e24`, SHA-256 `b17a8526…`, signer `5947bab0…`) on `/download/wind.apk`. Logs: `C:\w\wind-tools\rollout-1203\` and `C:\w\wind-tools\rollout-1203-r3\`.

**29 November 2026, 1.1.10 (Astra 6.2 lead):** release `/opt/wind-releases/20261129133606` from master `7875359c` (PR #130, owner-only Wind Control, service-area and geography fixes, install QR). APK 1.1.10 versionCode 52 (EAS `8e26c7d1`, SHA-256 `e576f73a…`, signer `5947bab0…`). The stopped-database checkpoint is `/data/backups/pre-install-20261129133606.db`. Admin login is refused on both public origins; the owner's cashier runs only on the private listener `127.0.0.1:4142` through the Wind Control launcher ([Wind Control](wind-control.md)). Full record: `C:\w\wind-tools\launch-qr\release-continuation.md`.

**Earlier, from 28 November 2026, 19:04 UTC:** release `/opt/wind-releases/20261128190420` from master `fa20946d` (tree `96b54a72`: PRs #126, #127 and #128). Package `wind-integrated-96b54a72…-readable.tar.gz`, SHA-256 `67c74be6…`, `server/main.ts` SHA-256 `b755a026…`. The previous release is `20261128031941`, and the checkpoint is `/data/backups/pre-install-20261128190420.db`. The read under the stopped API found zero merchants and no stored `rideBase`/`ridePerKm`/`parcelPrice`/`parcelLarge` rows, so the new defaults apply. APK 1.1.9 versionCode 51 (EAS `d5ae6a33`, SHA-256 `84a6a5eb…`, signer `5947bab0…`) is `/download/wind.apk`. The retained rollback APK 1.1.8 vc49 is in the root-only stage `/root/wind-rollout-S0XoR7tE`. `check-deployment.mjs` passed 10/10 afterwards. On the A53 with vc51, a Tulkarm local parcel quoted ₪10 and an in-town ride ≈ ₪12. Script and log: `C:\w\wind-tools\rollout-1128\` (`remote.sh`, `rollout.log`).

Native push for this host: see "Firebase and native push" below (Android push on since 26 November).

Production moved to a new Pay-As-You-Go Azure subscription (`bb245244-…`) at the owner's decision. The subscription has
**no spending limit**: watch its cost in the portal. The student host below stays up for installs built for its address until
its data is backed up and those installs are rebuilt.

- **Public address:** `https://20.217.202.98.sslip.io` (static IP `wind-ip`, 20.217.202.98). This is the repository
  variable `WIND_API_URL`. The EAS `production` and `preview` variable `EXPO_PUBLIC_API_URL` must be changed to it before the next APK.
  Keep the IP: every APK built for it depends on it.
- **Host:** resource group `wind-prod`, region `israelcentral` (closest to the pilot). VM `wind-vm`, `Standard_D2ls_v6`,
  Ubuntu 24.04, 64 GB Standard SSD. The classic B-series and B2s_v2 have no quota in this region on this subscription.
  - NSG `wind-nsg`: 80 and 443 from the Internet; 22 only from the operator's address (rule `ssh-admin`). Change the rule
    when that address changes.
  - SSH: `ssh -i ~/.ssh/wind-vm-prod-1121 windadmin@20.217.202.98`.
- **Runtime:** `sudo bash infra/vm-israel/provision.sh <host> <backup-account> [tls-alias]` (idempotent; the Caddyfile is validated before it replaces the working one).
  - Copy `infra/vm-israel/Caddyfile` beside `provision.sh`. For the production admin listener and the owner's Windows launcher, follow [Wind Control cutover and recovery](wind-control.md).
  - With no third argument, provisioning keeps the saved TLS alias. Pass an explicit empty third argument to remove the alias from Caddy.
  - Node 24.22.3 (checksum-verified) in `/opt/node`. On an existing VM, `sudo bash provision.sh --node-only` stages and verifies the pinned runtime, then acquires the database lock for the switch. It prints the previous runtime's location before the switch. The running API adopts the new runtime on its next restart. Verify the backup marker, API readiness and running binary version after rollout.
  - If a host crash leaves `/opt/node` missing, confirm the recovery path printed by the upgrade and restore it while holding the same locks. Run `sudo flock -x /opt/.wind-node-runtime.lock flock -x /data mv -T -- /opt/wind-node-previous.<suffix>/node /opt/node`. Verify `/opt/node/bin/node -v` and the API readiness endpoint before continuing the release.
  - Caddy terminates TLS.
  - `wind-api.service` runs `/opt/windapi` as the unprivileged user `wind` (not root), on 127.0.0.1:4000. It has
    `ProtectSystem=strict` and write access only to `/data`.
  - `/etc/wind-api.env` (0600) holds the same keys as the student host, with `WIND_PUSH_SUBJECT` set to the new address.
  - `wind-backup.timer` runs `backup.sh` (`infra/vm-israel/backup.sh`) every hour on the hour (UTC) as `wind`, with the API's confinement. It writes a local snapshot to `/data/backups` (one file per day, replaced by each run, 14 days), checks it with `PRAGMA quick_check`, and uploads it to private Azure Blob storage: account `windbakur0a1i9b`, container `wind-backups`, same resource group. Shared keys and public access are off. The VM's managed identity has the create-only role from `infra/vm-israel/backup-access.bicep` on that container. Use a separate identity to read backups for restore. A lifecycle rule deletes blobs after 30 days. Blob and container soft delete retain deleted objects for 14 more days. It waits for the database lock (never reading during an install or restore), opens the database read-only, so a missing or empty file is an error that leaves the day's copy and the marker unchanged, and publishes the snapshot only after `quick_check` and a read of the Wind tables. Only after the upload succeeds does it touch `/data/backups/last-ok`, the marker the API watches; admins are warned (once per outage, at most once a day) when it is older than `WIND_BACKUP_MAX_AGE_HOURS` (3 hours on this host, set in `/etc/wind-api.env` by `provision.sh`; 26 when unset, for nightly jobs). `/etc/wind-backup.env` names the account; it holds no secret.
  - **Road routing:** `wind-osrm.service` runs OSRM in Docker on 127.0.0.1:5000 (loopback only, read-only, memory 1 GiB, the image pinned to the digest in `infra/osrm/build-west-bank.sh`) over the West Bank graph in `/srv/osrm`, a link to a dated build. `provision.sh` installs Docker and the unit (last, so a Docker problem only leaves routing off). The unit cannot start, and `OSRM_URL=http://127.0.0.1:5000` is not added to `/etc/wind-api.env`, until a finished build is there (its `BUILD-MANIFEST`, written after the route corpus passed). A point OSRM has to move more than 2 km to reach a road is outside the graph: no road route for it, the estimate instead. Without it the API gives marked straight-line estimates at once; while it is down, within 3 seconds; either way the app draws no route line. The container runs read-only as `nobody` with no capabilities; a re-run of `provision.sh` restarts it only when the unit or the promoted graph changed, or it is down.
    - Docker adds its own iptables rules and turns on IPv4 forwarding on this host; only the loopback port is published, and the NSG still admits only 22, 80 and 443.
    - Copy `infra/osrm/build-west-bank.sh`, `infra/osrm/west-bank.geojson` and `infra/vm-israel/provision.sh` from the merged master to the VM (`scp` to `/home/windadmin/`), then build a graph beside the live one (a few minutes; osmium is capped at 2 GiB, so the API keeps its memory): `sudo sh infra/osrm/build-west-bank.sh infra/osrm/west-bank.geojson /srv/osrm-<date>`. If Geofabrik's "latest" link points at a file not yet published (22 Nov), the build stops: download the newest dated extract that answers (try yesterday's date) to a local file, `curl -fsSL -o /home/windadmin/israel-and-palestine.osm.pbf https://download.geofabrik.de/asia/israel-and-palestine/israel-and-palestine-<yymmdd>.osm.pbf`, and pass that file as the third argument, which also makes the build reproducible. Check the six `route` lines in its `BUILD-MANIFEST` (each a real distance in metres and a duration).
    - Promote it with one rename (`mv -T` refuses to replace a real directory, and a leftover `/srv/osrm.next` must be removed first or the link lands inside it): `sudo rm -f /srv/osrm.next && sudo ln -s /srv/osrm-<date> /srv/osrm.next && sudo mv -T /srv/osrm.next /srv/osrm`, re-run `sudo bash provision.sh 20.217.202.98.sslip.io windbakur0a1i9b fastship-api.israelcentral.cloudapp.azure.com` (it restarts `wind-osrm`, waits until it answers, and adds `OSRM_URL` once; a crash loop that hit the start limit is reset by the same re-run), then `sudo systemctl restart wind-api`; the API reads `OSRM_URL` only when it starts. Confirm with `curl -fsS 'http://127.0.0.1:5000/route/v1/driving/35.0279,32.3116;35.2034,31.9038?overview=false'` and the admin routing status (`GET /api/admin/routing`, `healthy: true` after the first route). Also check a point outside the graph is not routed as if inside: Tel Aviv to Ramallah (`34.7818,32.0853;35.2034,31.9038`) should show a large `waypoints[0].distance`. Roll back by pointing the link at the previous build the same way and re-running `provision.sh`. Keep the live build and the one before it; delete older `/srv/osrm-<date>` directories by name.
- **Release:** `infra/vm-israel/build-release.sh` runs in the Docker sandbox on a synced checkout of master. It does the
  production web export for `WIND_API_HOST` (default: this address), the runtime dependency closure, and the deploy.md assembly.
  Publish the signed Captain app with safety-proof revision support before installing the first API that requires it. Older
  builds receive `426 client_update_required` on proof actions for orders with a resolved safety hold. Verify an app upgrade
  and completion after a synthetic safety hold before rollout. After support takes custody of a return, verify that customer
  and public tracking stop showing the Captain's pickup ETA.
  It refuses any secret or database file, dry-runs the packaged API on :4010 and writes a tarball with its SHA-256.
  Before launching the installer, verify the automatic fallback release. If it predates verified-email proofs, complete the [email rollback checks](#email-checks-before-rolling-back-to-an-older-release). Verify the settings in the environment file and service overrides before the installer can switch releases. Keep ingress closed if the fallback configuration cannot be verified.
  If account profiles are active on the database, verify that both the candidate and the automatic fallback support [the active profile schema and configuration](#account-profiles-on-the-sqlite-pilot).
  1. Copy the tarball and `infra/vm-israel/install-release.sh` to the VM.
  2. Run `sudo bash install-release.sh /tmp/wind-release.tar.gz <sha256>`. It:
     - takes the database lock (the `/data` directory itself; restore and the backup job take the same lock, so none of them runs during another);
     - checks the hash and unpacks the archive's `windapi/` directory to `/opt/wind-releases/<time>`;
     - dry-runs the candidate as `wind` on :4010 against a copy of the live data. It removes push registrations from the copy and starts the candidate with only the settings required for local startup. A failure leaves the live service untouched.
     - refuses to start while the ingress hold `/etc/wind-ingress-hold` exists (a restore awaiting reconciliation);
     - freezes: stops Caddy, writes the ingress hold, stops a running backup, then stops the API and checks both stopped (an uncertain stop changes nothing and reopens the previous release once it is ready). While the hold exists Caddy refuses to start, at boot too (`provision.sh` installs that check as a Caddy drop-in), so a power loss mid-install reboots closed. Before switching, the installer syncs both release paths and the verified checkpoint path to the hold;
     - takes the rollback checkpoint `/data/backups/pre-install-<time>.db` from the stopped database (checked, kept 30 days), so it holds every acknowledged write and sign-out;
     - points `/opt/windapi` (a symlink) at the new release in one rename and starts it with Caddy still stopped. Once `/api/ready` answers the install commits: nothing is rolled back after that, the hold is removed and Caddy starts. A host with a real `/opt/windapi` directory has it moved to `/opt/wind-releases/legacy-<time>` on the first run, under the hold.
     - on a failure or signal before the commit, points `/opt/windapi` back. Only if the candidate was started is the database replaced by the checkpoint (staged beside it first; the candidate's file stays as `wind.db.failed-<time>`). The candidate stays as `/opt/wind-releases/<time>-failed`. The hold is lifted and Caddy reopens only when the previous release is ready (a first install that stops before the switch puts Caddy back as it was, with nothing behind it yet); otherwise the hold stays and the script prints MANUAL RECOVERY NEEDED (exit 2).
     - keeps the active release, the previous one and the three newest others.
     - pauses `wind-backup.timer` and stops a running backup (a backup from a release before the shared lock takes no lock, and a newer one would wait on this lock), checks none is queued, and restarts the timer when it ends. A stopped backup leaves the previous copies and `last-ok` as they were, and is started again at the end (rather than wait for the next hourly run).
     - Requires the loaded Caddy hold check and API missing-database check from `provision.sh`. `restore.sh` also requires the API's Firebase link check and the API and backup service checks for `/etc/wind-db-swap`.
     - **Power loss during install or restore.** The synced ingress hold keeps Caddy closed on reboot. The API requires `/data/wind.db` once `/data/.wind-db-expected` exists. During a restore swap, `/etc/wind-db-swap` also blocks API and backup startup until the selected database and its sidecars are durable. If the ingress hold was ever lifted, use the current database as the authoritative source for reconciling later writes.
       1. Keep the ingress hold and any swap marker in place. Stop `wind-api`, `wind-backup.timer` and `wind-backup.service` before examining the database files.
       2. Select the recovery point while traffic remains held.
          - **Interrupted install.** Read `/etc/wind-ingress-hold` for the previous release, candidate and checkpoint paths. A `freezing` hold precedes the switch. If it names a `legacy-<time>` directory that does not exist yet, check whether the previous release is still a real directory at `/opt/windapi`. A `switching` hold records the verified checkpoint, or `none` if there was no database. Compare the recorded paths with `readlink /opt/windapi`. If the database is missing or you cannot tell whether the checkpoint was put back, select the verified checkpoint. If no checkpoint is available, identify the recovery point with ingress still closed.
          - **Interrupted restore.** [Assemble a verified snapshot from the intended database and its matching WAL](restore.md#assemble-a-snapshot-after-an-interrupted-israel-restore).
       3. Complete the [SQLite runtime and provider journal checks](restore.md#check-the-sqlite-runtime-before-restore) for the selected API revision and recovery point. If changing the release pointer, follow manual rollback step 5 once the selected release's settings are verified. When restoring a snapshot, use the reviewed restore script by its fixed release directory path, without `--open`. It starts the API. If keeping the current database after an interrupted install, start `wind-api` with the checked release and keep the ingress hold in place.
       4. Check `curl -fsS http://127.0.0.1:4000/api/ready` and the expected orders. If the recovery involved a restore, reapply later account changes and complete [email reconciliation and read-back](restore.md#reconcile-restored-recovery-email). Then use manual rollback step 7 to restart the backup timer, confirm its next run and reopen ingress.
     - Hourly backups (PR #103) reach a host only when `provision.sh` is re-run there: it rewrites the timer and adds `WIND_BACKUP_MAX_AGE_HOURS=3` to `/etc/wind-api.env`. Check with `systemctl list-timers wind-backup.timer` (next run within the hour) and `sudo grep WIND_BACKUP_MAX_AGE_HOURS /etc/wind-api.env`. The API reads the key only when it starts, so the 3-hour limit applies after the next install or `sudo systemctl restart wind-api`; confirm the running process has it with `sudo cat /proc/$(systemctl show -p MainPID --value wind-api)/environ | tr '\0' '\n' | grep WIND_BACKUP`. Either order is safe: a release from before the change ignores the key, and without the key a newer release keeps 26 hours. `provision.sh` replaces a key that is not a whole number of hours from 1 to 336, so a bad value cannot stop the newer release from starting.
     - First upgrade of a host provisioned before PR #101: re-run `provision.sh` first, so the hold check is in the Caddy unit and the missing-database check in the API unit, and confirm both with `systemctl cat caddy wind-api`.
  3. Check with `node scripts/check-deployment.mjs --origin https://20.217.202.98.sslip.io`.
- **Rollback:**
  - `/opt/windapi-old-20261121125020` holds master `8df0f778` (PR #97); `/opt/windapi` is `078da0a2` (PR #99), installed with install-release.sh on 21 November.
  - Releases keep SQLite `user_version` 3, so the previous tree can open the database. A database created by the current schema is not rebuilt. An older database may be rebuilt once, on first start (`security_events`, `users`, `courier_block_reviews`; `server/db/sqlite-schema.ts`): drivers with no recognized vehicle become `pending`, and the `users` rebuild drops any column it does not list. Duplicate pending subscriptions are rejected on each start. Rolling back to the previous tree does not undo these changes; to return to the data from before an install, restore that install's own snapshot. `install-release.sh` writes `/data/backups/pre-install-<time>.db` (checked, kept 30 days) before every swap and prints its path; the old tree has the same `<time>`.
  1. Freeze cash writes and return decisions, as the release notes below say, and close every open Cash tab.
  2. Find the previous release: `ls -dt /opt/wind-releases/*` (`readlink /opt/windapi` is the active one).
  3. Write and sync the persistent hold before rollback preparation. Keep any earlier hold and complete its checks before lifting it. Run `sudo sh -c 'printf "%s\n" "manual rollback in progress" >> /etc/wind-ingress-hold && sync' && sudo systemctl stop caddy`.
  4. Before switching to a release that predates verified-email proofs, complete the [email rollback checks](#email-checks-before-rolling-back-to-an-older-release). Proceed with the hold in place once the fallback configuration has been verified.
     For an older release that reads legacy account roles, complete the [SQLite profile rollback](#account-profiles-on-the-sqlite-pilot) before switching the release pointer.
  5. Stop `wind-api`, then run `sudo ln -sfn /opt/wind-releases/<previous> /opt/windapi.next && sudo mv -T /opt/windapi.next /opt/windapi`.
  6. For a code-only rollback, keep `/data/wind.db` and start `wind-api`. If also replacing the database, follow the backup restore procedure below. The restore starts the API. Finish its reconciliation with the hold in place.
  7. Check `curl -fsS http://127.0.0.1:4000/api/ready`. Once the authoritative database is ready and reconciliation is complete, run `sudo systemctl start wind-backup.timer` and verify its next scheduled run with `systemctl list-timers wind-backup.timer`. Then run `sudo rm /etc/wind-ingress-hold && sudo sync && sudo systemctl start caddy` and run the deployment check.
  - **Backup restore.** Make sure the current `provision.sh` unit guards are loaded for Caddy and `wind-api`. Complete the [SQLite runtime checks](restore.md#check-the-sqlite-runtime-before-restore) for the selected API and snapshot before running the restore command. If recovering a displaced database, [assemble a verified snapshot with its matching WAL](restore.md#assemble-a-snapshot-after-an-interrupted-israel-restore) first. Run `sudo bash /opt/wind-releases/<reviewed-release>/restore.sh <file>` using the reviewed release directory even if rollback changed `/opt/windapi`. The file is a daily `wind-<date>.db`, a `pre-install-<time>.db`, or a blob fetched from the container (`curl` with a managed-identity token, as in `backup.sh`). The service user reads it. If it cannot read the file, `restore.sh` refuses and prints no command. Stage such a file by hand only after checking it. It must be a regular file outside `/data` with no links in its path (`namei -l '<file>'` shows every component). Then let root read only that file and the service user write the copy, with the pipeline failing if the read fails. Run `set -o pipefail; cd / && sudo cat -- '<file>' | sudo -u wind sh -c 'umask 077; cat > "$1"' sh /data/backups/staged.db`, and restore `/data/backups/staged.db`. If a file under `/data` cannot be read, fetch the backup again from the blob container and check the host for planted links before proceeding. The script takes the database lock and checks a staged copy (`PRAGMA integrity_check`, `foreign_key_check`, and that `users`, `orders` and `cash_entries` exist). It removes sessions, push registrations and numeric email codes, then retires pending recovery email links. It stops Caddy, syncs the restore hold, then stops the API and keeps the replaced database and its sidecars as `wind.db.before-restore-<attempt>` before swapping and starting. A failed start, readiness check or interrupted swap puts the previous database back. Ingress reopens only if the previous API is ready and no prior hold remains. A failed recovery prints MANUAL RECOVERY NEEDED (exit 2).
  - After a successful restore, the default is to keep the hold across reboots. Reapply later blocks, deletions, demotions and password resets with ingress closed. Complete [email reconciliation and read-back](restore.md#reconcile-restored-recovery-email) before reopening as in step 7. Use `--open` only for a reconciled copy and host. An earlier hold, recovery email records in either database, a displaced journal that cannot be checked, or a missing or empty database on an initialized host keeps ingress closed. An install requires the hold to be cleared.
- **First admin or a lost admin:** create a new account with `enroll` (it refuses a phone that already has an account). In Bash on the VM, replace the phone and name placeholders, then run the command below. It reads the password without echoing it or putting it in shell history. Sign in with the account at once. Do not `verify-phone` and `promote` a row someone else may have created by self-service signup: an existing or ambiguous row is an account-recovery case (delete it with `delete-account` after checking with its owner, then enroll). The 21 November admin was enrolled this way.

  ```bash
  sudo -v && (
    IFS= read -rs -p 'New admin password: ' admin_password || exit 1
    printf '\n' >&2
    printf '%s' "$admin_password" | sudo -n bash -c 'set -a; . /etc/wind-api.env; set +a; cd /opt/windapi && sudo -E -u wind env NODE_ENV=production DB_PATH=/data/wind.db /opt/node/bin/node server/main.ts enroll 05XXXXXXXX admin ADMIN_NAME --phone-verified'
  )
  ```
- **Admin commands** run as the service user with its environment, so the files stay owned by `wind`:
  `sudo bash -c 'set -a; . /etc/wind-api.env; set +a; cd /opt/windapi && sudo -E -u wind env NODE_ENV=production DB_PATH=/data/wind.db /opt/node/bin/node server/main.ts verify-phone 05XXXXXXXX --phone-verified'`
  Then run the same with `promote 05XXXXXXXX`.
- **21 November releases:** master `8df0f778` (PR #97), then `078da0a2` (PR #99, customer polish). Deployment check 10/10 on each. The first backup was written. The database
  is fresh: users register again, then an admin is made with the admin commands above.
- **Open:**
  - Back up `/data/wind.db` from the student host once its account can be signed in again.
  - Rebuild the APKs for this address (needs a new EAS token).
  - Then retire `4.223.118.16.sslip.io` (add it to `scripts/retired-api-hosts.json`).

## Production host from 16 November 2026 (student Azure subscription; history, replaced by the Israel host on 21 November)

The 15 November subscription (`7bd97ddb…`, host `windapp-ps.swedencentral.cloudapp.azure.com`) went into the
Warned, read-only state at 20:35 UTC. Azure stopped its VM and its registry answers `REGISTRY_NOT_READY`.
Production moved to a VM on a separate student subscription. The 15 November section below describes the old host.

- **Public address:** `https://4.223.118.16.sslip.io`. This is the EAS `production` and `preview` variable
  `EXPO_PUBLIC_API_URL` on the EAS project `@osamaabujarad236s-organization/wind` (`app.json` `extra.eas.projectId`
  `4da8c458-…`). It is also the repository variable `WIND_API_URL`.
  - The name comes from sslip.io and the static IP `4.223.118.16`. Keep that IP, or every installed APK breaks.
  - Installs built for an older address keep calling it until they are reinstalled.
- **Host:**
  - Subscription `b664239e-…` (Free Trial, spending limit on), resource group `wind-prod`, Sweden Central.
  - VM `wind-vm`: Ubuntu 24.04, D2als_v6. The NSG allows 22, 80 and 443 only.
  - SSH: `ssh -i ~/.ssh/wind-vm-prod windadmin@4.223.118.16`.
  - The student subscription must not get new Azure resources, and its other resource groups are not Wind's.
- **Runtime:** no Docker.
  - systemd `wind-api.service` runs `/opt/node/bin/node server/main.ts` from `/opt/windapi` as root, on port 4000.
    It listens on loopback only.
  - The node binary is Node 24.
  - Caddy (`/etc/caddy/Caddyfile`) terminates TLS with Let's Encrypt and proxies to `localhost:4000`.
  - The unit sets `NODE_ENV`, `PORT`, `DB_PATH=/data/wind.db` and `TZ`.
  - The drop-in `/etc/systemd/system/wind-api.service.d/10-master.conf` adds `EnvironmentFile=/etc/wind-api.env`
    (root, 0600). That file holds:
    - `SUPPORT_CONTACT`
    - `WIND_PUSH_SUBJECT=https://4.223.118.16.sslip.io`
    - `WIND_TRUST_PROXY=1`
    - `WIND_IDENTITY_MODE=self-service`
    - `WIND_ENABLED_SERVICES=parcel`
    - `WIND_DRIVER_PRESENCE=off`
    - `WEB_ROOT=/opt/windapi/web`
  - Not configured yet: Firebase (closed-app push), OSRM and email. Their keys stayed on the old subscription.
- **Release:** build the same tree the Dockerfile builds, on the test PC, then swap it in.
  1. Run `npx expo export --platform web --clear` with `EXPO_PUBLIC_API_URL=https://4.223.118.16.sslip.io`,
     `EXPO_PUBLIC_SUPPORT_WHATSAPP=972597127547`, `WIND_RELEASE=1`, `WIND_LOCAL_TEST=0`, `NODE_ENV=production`,
     `EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1` and `EXPO_UNSTABLE_TREE_SHAKING=1` (the Dockerfile's build arguments).
  2. Run `node scripts/runtime-dependencies.mjs api-runtime`.
  3. Assemble the tree: `server/`, `api-runtime/src` as `src/`, `api-runtime/node_modules` as `node_modules/`,
     `dist/` as `web/`, and `assets/icon.png` as `web/wind-icon.png`. Add `infra/vm-student/backup.sh` as `backup.sh`
     (mode 750); `wind-backup.timer` runs it from `/opt/windapi`.
  4. Stage it as `/opt/windapi-new`.
  5. Dry-run it on another port with a throwaway `DB_PATH`.
  6. Stop the service, move `/opt/windapi` aside, move the new tree in, and start the service.
  7. Check with `node scripts/check-deployment.mjs --origin https://4.223.118.16.sslip.io`.
- **Rollback:** stop the service, move the current tree aside and restore the previous `/opt/windapi-old-<date>`,
  then start the service. The database stays `/data/wind.db` (it holds the accounts made since 16 November).
  Going back to the pre-master server (`/opt/windapi-old-20261116`) also needs `10-master.conf` removed and
  `systemctl daemon-reload`, and that server cannot read master's schema: it would need its own empty database
  (`/data/pre-master-20261116/wind.db`).
- **Release notes, 19 November (PR #97):**
  - **Before rolling back past this release**, have the finance lead freeze office payouts and balance adjustments used to settle
    captains. Stop scheduled and manual finance ledger imports. Record the time the freeze began and retain it throughout rollback.
    An older binary can restore promo relief in its balance view for a discounted `RETURN_NO_FARE` return and classify newer
    entries differently during import. Keep the database and any orders written during rollback.
  - **Cashier builds and order** (cashier protocol 1.1.5, client build 10105):
    - Cashiers record cash in the web app this host serves (`WEB_ROOT`): reloading it gives the release's own bundle.
      A browser tab still on an older bundle gets the update screen (Reload) for a new cash write; its own pending
      request still replays.
    - Production refuses new cash writes from any bundle below 10105, and from one that sends no build header at all
      (builds before the forced-upgrade gate). Supported cashier builds: the web app of this release, and native 1.1.5
      or later.
    - A native 1.1.4 admin install that taps a cash write gets 426 and the whole app shows the update screen, without a
      Download action (`EXPO_PUBLIC_UPDATE_URL` is unset on this EAS project), until the app is closed and reopened.
      Nothing is written. Tell native admins to record cash in the web app until a 1.1.5 APK is published.
    - A cashier who sees “This device could not save the cash entry’s state” stops using that device for cash: the entry
      is checked against the captain’s balance and any correction is recorded from another device. If that device later
      restores the entry after a restart, do not press Retry on it there; check the balance from another device first.
    - Cash entry in the web app needs a browser with Web Locks (every current browser, over https): it keeps two tabs from
      settling one saved entry each. A browser without them shows a notice and takes no cash entries.
    - Order: release the server first. A native 1.1.5 build sends typed payouts that the 16 November API would book as
      ordinary adjustments, so no 1.1.5 APK reaches a cashier before this server is live.
  - **Return decisions during a rollback:** freeze return confirmations and office intake with cash writes. The previous API prices an office return without the carrier rule and cannot read the typed commands.
  - **Cash writes during a rollback** (Sol R10-H3): the previous API does not know typed payouts or the 1.1.5 cashier
    protocol and would book a current tab's payout as an ordinary adjustment. Freeze cash writes and close every open Cash
    tab before stopping the service, keep them frozen while the previous API runs, and reopen them only after re-release.
    A cashier bundle older than 1.1.5 gets the update screen for new cash writes on this release (same-id replay still
    answers it), so after a client-only rollback the office also waits for re-release before recording cash.
  - **After re-release**, reconcile the captains on orders marked `RETURN_NO_FARE` or linked to a `trip_pay` cash entry. Compare
    booked fares, discounts, credits, payouts and any pending handovers with the office receipts and current cash balances.
    For PostgreSQL, also compare captain receivables and operating-expense journals to those entries before resuming imports.
    The finance lead records any differences and resolves them before reopening payouts and import.
  - Captain pay (SRS DRV-17/18): a failed parcel or freight delivery pays the booked fare per leg. Support custody recovery pays
    one leg. A courier block waits for a second admin's clearing review on either database. On API startup, missing shipping and shop
    reviews are recovered from custody-block audits for drivers who can still settle cash. The review keeps the original
    block time and is due two working days after recovery. The API logs skipped reviews for departed drivers. Every pre-pickup
    cancellation after assignment and every failed pickup goes to support review. Validated distance informs the suggested
    credit, capped at the booked fare. A support or finance decision grants or denies the credit. The office records
    disbursements with the Pay driver action after pending handovers are resolved.
  - Return and shop handover decisions use the web bundle served by this release. Support records an office handback with
    `confirm_office_return` with `carrier: captain`, `carrier: staff` or `carrier: support` and enters the holding details on the returned order.
    When support collects the goods from the captain during the return, it records `support_takeover` at that moment (the order
    stays returning; the captain's code no longer closes it and the captain is paid the trip so far), then `carrier: support` at the office
    (`captain` and `staff` are refused after a takeover). Blocking that captain afterwards is not a custody block: no block review.
    The extra office leg is paid only for `captain`, and not when support collected the goods or the captain was blocked
    holding them (a block review decides that pay). A verified handback at the return endpoint uses `confirm_sender_return`. For an overdue shop
    handover, `cancel_handover_exception` carries the timestamp of the open exception. The 16 November API now in production refuses these commands. The eligibility custody recovery (PostgreSQL only) closes an office return with the same `carrier`.
  - Goods COD writes stay off unless `WIND_GOODS_COD=on` (G-COD), whatever the database schema allows.
  - `WIND_SQLITE_QUOTES` defaults to off. Set it to `1` on SQLite to enable immutable quotes, quote-bound bookings and quote maintenance.
  - Shop delivery (off in this pilot) needs admin builds of 1.1.5 or later before it is switched on. A 1.1.4 admin cannot cancel an overdue handover exception, because the cancellation must now name the exception episode: the request is refused and nothing changes. A 1.1.4 support build's plain `confirm_return` keeps its one-return-leg price and is not office intake: goods kept at the office are confirmed with the web bundle's typed office action, because a plain confirmation made from this release on cannot be shelved afterwards (before this release it could). Plain confirmations recorded before this release keep their office meaning. In production, a plain `confirm_return` from a build older than this release gets the update screen (426), as cash writes do, so no new order is priced without its carrier; support uses the web bundle. The office return names who brought the goods: the captain (office leg paid), staff after the return point (no office leg), or support that took the goods from the captain (the trip so far only, recorded as custody taken). After a custody transfer or a custody block, the captain's return code no longer closes the order.
  - Command replay: a reply scrubbed by this release replays as a re-read under current authorization. An earlier
    tree reading the same database returns the scrubbed marker as it is; the client then re-reads the order.
  - Before rides are enabled on any database (G-RIDE), audit duplicate active rides and reconcile any row it returns:
    `SELECT customer_id, COUNT(*) FROM orders WHERE service='ride' AND status IN ('assigned','at_pickup','in_transit') GROUP BY customer_id HAVING COUNT(*) > 1;`
    The fence that prevents new ones assumes one API writer at a time, which this single-service swap gives.
- **Data:** the database started fresh on 16 November. Users register again; the old data is only on the disabled
  subscription.
  - `/data/pre-master-20261116/` keeps the pre-master database and the QA journey database.
  - `wind-backup.timer` runs `/opt/windapi/backup.sh` daily at 00:00 UTC. It writes `/data/backups/wind-<date>.db`
    with `VACUUM INTO` (temp file, then rename, so a second run the same day works) and keeps 14 days.
  - Backups live on the same disk as the database: a disk loss loses them too. An off-host copy needs a place the
    owner chooses (no new resources may be created in the student subscription).
- **Admin commands** run on the VM with the service environment, for example:
  `cd /opt/windapi && sudo bash -c 'set -a; . /etc/wind-api.env; set +a; NODE_ENV=production DB_PATH=/data/wind.db /opt/node/bin/node server/main.ts verify-phone 05XXXXXXXX --phone-verified'`
  and then `... server/main.ts promote 05XXXXXXXX`. In production, `promote` requires a verified phone.
- **Builds:** the EAS project `@osamaabujarad236s-organization/wind` holds a copy of the Android upload keystore
  (SHA-256 `5947bab0…`, the same signer as every installed APK). Its remote Android versionCode continues from 35.
  It continues the old sequence: 36 and 37 were its first builds, so read the live value (`eas build:version:get -p android`)
  before any manual set. `GOOGLE_SERVICES_JSON` (secret on the old project, so it could not be copied) and the FCM V1
  key must be uploaded again before closed-app push works; the server's Firebase key is also not set on this host.
  `EXPO_PUBLIC_UPDATE_URL` is not set here: the old target sits on the disabled subscription, and the forced-upgrade
  screen needs a durable APK link before `WIND_MIN_CLIENT_BUILD` is ever set.

## Production host on Azure, 15 November (subscription now disabled)

**Since 15 November 2026** production runs on Azure subscription "Azure subscription 1" (tenant `birzeit822.onmicrosoft.com`, Pay-As-You-Go), resource group `wind-prod` in **Sweden Central**. The owner chose Azure over the AWS host of 12–15 November; that host is kept, with the API stopped, as history below.

- **Public address:** `https://windapp-ps.swedencentral.cloudapp.azure.com`, the DNS label of the static public IP `wind-ip` (20.91.140.253). The name belongs to that IP resource: deleting `wind-ip` releases it and breaks every installed APK, so keep the IP even if the VM is replaced. It is Azure-owned; an owned domain removes this dependency. It is the repository variable `WIND_API_URL` and the EAS `production` variable `EXPO_PUBLIC_API_URL`. Retired addresses are listed in `scripts/retired-api-hosts.json`: `app.config.js` refuses them and CI scans the exported bundles for them.
- **Host:** VM `wind-vm`, `Standard_D2als_v6` (2 vCPU, 4 GiB, AMD, NVMe), Ubuntu 24.04, 32 GiB StandardSSD, 2 GiB swap file. This new Pay-As-You-Go subscription was refused every B-series size (quota 0, and an automatic quota request failed), so this size costs about USD 63/month. Request `standardBasv2Family` quota (Help + support → Service and subscription limits); once granted, move to `Standard_B2als_v2` (about USD 28). That size has no NVMe, so the move is a new VM from a snapshot of the OS disk, attached to the same NIC and `wind-ip`, not an in-place resize.
- **TLS:** Caddy (`infra/vm/Caddyfile` at `/srv/Caddyfile`) holds a Let's Encrypt certificate for the public name and answers on 80 and 443 directly; there is no CDN in front. It sets `X-Forwarded-For` to the caller's address (an incoming one is ignored), which `WIND_TRUST_PROXY=1` tells the API to use.
- **Network:** NSG `wind-nsg` admits 443 and 80 from anywhere. SSH (22, key `~/.ssh/wind-azure` on the owner's PC, user `windadmin`) is admitted only from the owner's address by rule `ssh-setup`, which the PC's off-VM copy (`scripts/backup-azure.ps1`) also uses; when that address changes, update the rule. `az vm run-command invoke -g wind-prod -n wind-vm --command-id RunShellScript --scripts ...` needs no open port.
- **Credentials:** none stored on the VM. Its system-assigned managed identity has **AcrPull** on registry `windpsacr` and the custom role **Wind backup writer** (create and write blobs; no read, list or delete) on the container `windpsbackup/wind-backups` only. `/srv/azure-token.sh` (`infra/vm/azure-token.sh`) turns that identity into short-lived tokens for `deploy.sh` and the backup. GitHub signs in as the app registration `wind-release-image` through OIDC, trusted only for this repository's `master` (immutable owner and repository ids), with **AcrPush** on `windpsacr` and nothing else.
- **Settings:** `/srv/wind-api.env` (root, 0600) holds the same keys as before, with `WIND_PUSH_SUBJECT=https://windapp-ps.swedencentral.cloudapp.azure.com`, `OSRM_URL=http://wind-osrm:5000` and `WIND_TRUST_PROXY=1`.
- **Cron:** `infra/vm/wind.cron` at `/etc/cron.d/wind`: nightly backup 03:10 UTC, watchdog every minute.
- **Backups:** `windpsbackup` is zone-redundant, shared-key and public access are off (identity only), blob versioning is on, and deleted blobs and versions are kept 30 days.
- **APK downloads:** storage account `windpsrelease`, container `downloads` with blob-level anonymous read (a blob opens by its exact URL; the container cannot be listed). `https://windpsrelease.blob.core.windows.net/downloads/wind.apk` is always the newest signed APK; it is the EAS variable `EXPO_PUBLIC_UPDATE_URL`, which the forced-upgrade screen opens. Build it with `npx eas-cli build -p android --profile production-apk` (the production environment and keystore, as an installable APK; the `production` profile makes the Play Store AAB), upload it to `downloads/wind.apk` and a versioned `downloads/wind-<versionCode>.apk`. To force older installs onto it, set `WIND_MIN_CLIENT_BUILD` in `/srv/wind-api.env` to the new build's `CLIENT_BUILD` (`src/api-client.ts`: major×10000 + minor×100 + patch of the `app.json` version, so 10101 for 1.1.1), **not** the Android versionCode. The file is read only when the container is created, so recreate `wind-api` with the `docker run` line from `infra/vm/deploy.sh` (a restart keeps the old value), then check `docker exec wind-api printenv WIND_MIN_CLIENT_BUILD` and `curl -s -o /dev/null -w '%{http_code}' -H 'X-Wind-Client: 1' http://127.0.0.1:4000/api/ready` (426). Builds from before the forced-upgrade gate (commit 7d17ccc5, part of the 1.0.13 line) send no `X-Wind-Client` header and pass this global check (`server/domain/runtime-readiness.ts`): they need the new APK link sent to them directly. Production cash writes have their own build gate (`cashClientFenced`), which refuses them.
- **Data:** create it before the first `docker run` with `install -d -o 1000 -g 1000 -m 700 /srv/wind-data`: the image runs as `node` (uid 1000), and a directory Docker creates for the mount is root's, which stopped the first Azure start with `unable to open database file` (15 November).
- **Scripts:** `apt-get install -y docker.io jq sqlite3`, then `install -m 0755` each of `infra/vm/{azure-token,deploy,wind-backup,wind-restore,wind-watchdog}.sh` to `/srv/`, `infra/vm/Caddyfile` to `/srv/Caddyfile` and `infra/vm/wind.cron` to `/etc/cron.d/wind` (0644). After changing one, copy it again and compare SHA256.
- **Caddy:** started once by hand; its certificate lives in the `caddy_data` volume:

```sh
docker run -d --name caddy --restart unless-stopped --network windnet -p 80:80 -p 443:443 \
  -e WIND_ORIGIN=windapp-ps.swedencentral.cloudapp.azure.com -v /srv/Caddyfile:/etc/caddy/Caddyfile:ro \
  -v caddy_data:/data -v caddy_config:/config --log-opt max-size=20m --log-opt max-file=3 caddy:2.10.2-alpine
```

### Releasing an image

`infra/vm/deploy.sh` takes the tag, the pushed digest and the source revision. It logs in to ACR with the VM's managed identity, pulls and runs the image by digest, and checks the `org.opencontainers.image.revision` label before the backup or the switch. The tag names the rollback container. The script refuses a tag that already has one, and the release workflow refuses a tag the registry already holds. The rollback restarts the old container with its original environment. The script therefore refuses a PostgreSQL URL in the proposed environment or the current container before it pulls an image. `tests/deploy-script.test.mjs` covers a moved tag, a proposed PostgreSQL environment, and a live PostgreSQL container with an old SQLite env file. After changing the script, copy it to `/srv/deploy.sh` and compare SHA256 before releasing.

1. Require applicable gates and CI on the actual merge SHA. Confirm remote `master` still equals that green candidate, then run `gh workflow run release-image.yml --ref master -f tag=<tag>`. The workflow is master-only and refuses an existing tag; it does not check the candidate's CI itself.
2. Record the workflow URL, its exact `headSha`, the pushed digest and the matching revision label.
3. Verify the automatic fallback container before running the deploy command. If it predates verified-email proofs, complete the [email rollback checks](#email-checks-before-rolling-back-to-an-older-release). Verify its stored environment and recreate the fallback with the required settings if they differ. Keep ingress closed if the fallback configuration cannot be verified.
4. Run the `sudo /srv/deploy.sh …` line from the workflow summary on the VM, over SSH or `az vm run-command invoke`.

The **Uptime** workflow checks `$WIND_API_URL/api/ready` hourly from outside Azure. A failed run emails whoever last changed its schedule, under their GitHub notification settings.

### The AWS host (history, 12–15 November 2026)

From 12 to 15 November 2026 production ran on AWS account `083712835043`, Region `eu-north-1`, from the CloudFormation stack `wind` (`infra/aws/wind.yaml`; why: `docs/operations/aws-migration-study.md`). Azure stopped the old VM over billing and then disabled the subscription; the Azure resources are left untouched until the owner deletes them.

- **Public address:** `https://dlvxzw3gj596d.cloudfront.net` (CloudFront). It is AWS-owned and stays the same when the host is replaced, so the app does not need a rebuild for a host move. It lasts only as long as that distribution: the stack keeps it (and the host and the backup bucket) on `delete-stack` (`DeletionPolicy: Retain`); deleting it by hand breaks every installed APK. An owned domain removes this dependency. It is the repository variable `WIND_API_URL`, read by CI, the release workflow and Uptime. Before ever changing it, remember that every installed APK has the address built in.
- **Host:** EC2 `t3.small` `wind-host` with an Elastic IP, Ubuntu 24.04 from a pinned AMI (a changed AMI would replace the host and its database; the OS patches itself in place), 30 GiB encrypted gp3 that survives instance deletion (a replacement would need it attached and mounted by hand), 2 GiB swap. Preview every stack update as a change set and refuse any that replaces `Host` or `Edge`. Docker runs `wind-api`, `wind-osrm` and `caddy` on the `windnet` network, SQLite at `/srv/wind-data/wind.db`, as on Azure.
- **TLS:** CloudFront to the host is HTTPS. Caddy (`infra/vm/Caddyfile`, at `/srv/Caddyfile`) holds a Let's Encrypt certificate for the host's sslip.io name (stack output `OriginName`). The security group admits 443 only from CloudFront's origin-facing prefix list, and 80 only for certificate checks and redirects. That list serves every CloudFront distribution, so ours also sends `X-Wind-Edge` (the stack's `EdgeSecret`, kept in `/srv/caddy.env` as `WIND_EDGE_SECRET`) and Caddy answers 403 without it. IPv6 is off at the edge, so per-address limits see one address per caller, and errors are never cached at the edge. Caddy passes CloudFront's `X-Forwarded-For` through unchanged, so the API's per-address limits key on the caller (`server/domain/client-address.ts` takes the last entry, which CloudFront writes).
- **Shell:** Systems Manager Session Manager or `aws ssm send-command` with the `wind` CLI profile. There is no SSH port and no key.
- **Credentials:** none stored on the host. Its instance role may pull `wind-api` from ECR, add objects to `wind-backups-083712835043`, and take Systems Manager sessions (`AmazonSSMManagedInstanceCore`). GitHub assumes `wind-release-image` through OIDC only from `release-image.yml` on `master`.
- **Settings:** `/srv/wind-api.env` (root, 0600) holds the same keys as before, with `WIND_PUSH_SUBJECT=https://dlvxzw3gj596d.cloudfront.net`, `OSRM_URL=http://wind-osrm:5000` and `WIND_TRUST_PROXY=1`. The Firebase admin key was re-issued on 12 November (the old one stayed on the Azure disk).
- **Cron:** `infra/vm/wind.cron` at `/etc/cron.d/wind`: nightly backup 03:10 UTC, watchdog every minute.
- **Caddy:** started once by hand; its certificate lives in the `caddy_data` volume (keep it: sslip.io is not on the Public Suffix List, so Let's Encrypt's weekly limit is shared with every sslip.io user and a re-issue can be refused):

```sh
docker run -d --name caddy --restart unless-stopped --network windnet -p 80:80 -p 443:443   -e WIND_ORIGIN=<OriginName> --env-file /srv/caddy.env -v /srv/Caddyfile:/etc/caddy/Caddyfile:ro   -v caddy_data:/data -v caddy_config:/config --log-opt max-size=20m --log-opt max-file=3 caddy:2.10.2-alpine
```

After the move to Azure the stack is kept with `wind-api` stopped, so nothing writes to its copy of the database. Delete it only with the owner's approval.

### The first Azure VM (history, until 12 November 2026)

Production ran on Azure VM `wind-vm` in an earlier subscription (rg `wind-prod`, Sweden Central, `windapi236.swedencentral.cloudapp.azure.com`), image registry `windprodacr`, backups in Blob `windprodstore/wind-backups`. The last image there was `wind-api:20261110-help-ref` (`sha256:56d4df47…6cdd`, revision `bd51d592`). An extra, unused Container App also named `wind-api` cost about USD 3 a day. Delete all of it only with the owner's approval, after AWS has run well for two weeks.

### Firebase and native push (project `wind-development`, set up 7 November 2026)

The backend stays on the VM. Firebase delivers closed-app Android alerts in production and supports gated email verification and password reset links. The production app `ps.wind.app` is registered. The organization EAS project has held `GOOGLE_SERVICES_JSON` and the FCM V1 key since 26 November. Email/Password is enabled, client sign-up is disabled, and the minimum password length is 12 characters. The repository is `osamaabujarad45-jpg/wind`.

**State on 26 November 2026, 21:55 UTC: Android push is on in production.**
- Firebase: `wind-development` remains the production project. Email/Password is on, client sign-up is off, the minimum password length is 12, and the server key is limited to Identity Toolkit.
- EAS: the organization project holds that project's FCM V1 key for `ps.wind.app`. `GOOGLE_SERVICES_JSON` (it names only `ps.wind.app`; phone-test and sandbox builds skip it, `app.config.js`) is set for `production` and `preview`.
- Server: release `20261126212854` (master `816d3e17`, PR #121's delivery gate) is live. `WIND_EXPO_PUSH_ENABLED=1` was added to `/etc/wind-api.env`, and the API was restarted and reported ready. To turn push off: `sudo cp -p /etc/wind-api.env.pre-push-20261126 /etc/wind-api.env`, `sudo systemctl restart wind-api`, then check `curl -fsS http://127.0.0.1:4000/api/ready`. This host is SQLite with in-process sending, so step 5's PostgreSQL worker note does not apply here.
- APK: 1.1.6 versionCode 44 is EAS build `fa71b101`, built from `816d3e17`. Its SHA-256 is `a3bff23942e5e974ac7d18cb68aaa4ae02dde9db9f0d7853f163d1c395a628ac`, and it embeds the `wind-development` config. It was published on the VM with `sudo bash infra/vm-israel/publish-apk.sh <apk> <sha256> 1.1.6 44` as `/download/wind.apk`.
- Acceptance on the A53:
  - The test customer `Push Test (Wind QA)` (user 5) allowed notifications, and its Android token registered.
  - A push sent from the production host through Expo got the receipt `ok`, arrived with Wind in the background, and opened the Support screen.
  - **Step 6 passed at 22:27–22:30 UTC.**
    - Customer side: Wind had no running process (`pidof` empty). A real order (order id 4, Tulkarm small parcel) went through accept, arrival, pickup and delivery with the real handover code. All four status pushes arrived ("قبل سائق طلبك…", "وصل السائق…", "طلبك في الطريق…", "تم التوصيل…"), the first while the app was not running.
    - Captain side: the A53 was then signed in as the QA captain and Wind fully closed. A posted job (id 5) produced "طلب توصيل جديد متاح. افتح ويند لقبوله." within the 12-second check window. The QA captain accepted it, and the customer then cancelled it.
    - Sign-out removed the customer's token, and the next sign-in registered the captain's.
  - Still open: the app's own support-reply push, which was not exercised.
- QA accounts, all made with the operator CLI on the host: `server/main.ts enroll <phone> <customer|driver|admin> "<name>" --phone-verified [vehicle, drivers only, default car]`, with the password piped on stdin and run as the service with `sudo systemd-run --pipe --wait --collect -p User=wind -p EnvironmentFile=/etc/wind-api.env -p 'Environment=NODE_ENV=production DB_PATH=/data/wind.db' -p WorkingDirectory=/opt/windapi /opt/node/bin/node server/main.ts enroll …`. A driver still needs admin approval.
  - `Wind QA operator` (admin, user 6) was used for operator QA before Wind Control. The [Wind Control cutover](wind-control.md) restricts production administration to the owner's account, user 1.
  - `Wind QA captain` (user 7) and `Push Test (Wind QA)` (user 5) were blocked right after the trip on 26 November; blocking removed their push tokens.
  - Order 4 left the usual ₪3 commission on the QA captain's cash ledger.
  - The credentials are in the operator's private store.
- The APK was published under the owner's explicit instruction of 26 November, shortly before step 6 passed.
- Still off:
  - Password reset email: no Firebase reset keys are on the host. Verify email first (design §0 item 6 and §10).
- The new service-account and API keys for `wind-development` are kept outside the repository in the operator's private store.
- Native push is Android only. The server tells iPhones `delivering: false`, so they keep their local alerts.

### Turning on Firebase email verification and password reset

Firebase email links stay off until the lead has two independent approvals for the candidate and completes the provider and client checks below. Production and rollback keep `WIND_FIREBASE_EMAIL_LINKS` and `WIND_FIREBASE_RESET_LINKS` unset until the lead explicitly enables them. Cloudflare takes precedence whenever its email settings are present.

1. Rehearse against an isolated Firebase Auth project with the Firebase-hosted default action handler for both templates. A custom action URL changes all email templates. Keep Email/Password enabled, client sign-up disabled and the minimum password length at 12 characters. Reserve admin account creation/deletion for Wind's backend and keep the `wind-recovery-` UID namespace exclusive to it. Authorize the Wind HTTPS hostname in Firebase Authentication settings.
2. In the private server environment, set `WIND_FIREBASE_API_KEY` to the Identity Toolkit key and `WIND_FIREBASE_SERVICE_ACCOUNT` to the base64-encoded service-account JSON for the same project. Set `WIND_FIREBASE_EMAIL_CONTINUE_URL` to the reviewed public Wind HTTPS origin plus `/recovery-email`. Confirm this page responds with no-store and no-referrer and receives the code in a URL fragment. Set `WIND_FIREBASE_EMAIL_LINKS=1` first in staging for verification only. After the verification checks pass, also set `WIND_FIREBASE_RESET_LINKS=1` in staging for the dedicated reset flow. The public key must sign in the just-created UID and return the expected Firebase project before any mail can go out. Password-reset mail uses the authenticated project-specific API.
3. Confirm the new SQLite tables `recovery_email_proofs` and `firebase_email_attempts` exist with `PRAGMA user_version` still at 3. PostgreSQL migration 44 must be applied with the explicit schema runner. Count users whose `email_verified_at` is set without a proof row matching user ID, exact email and timestamp. Those users need to confirm their address again before email recovery. If contact verification is required, first identify users who have no trusted phone or operator approval and arrange a verified contact path for them. The old timestamp could have been written by a legacy reset. Keep the numeric `email_codes` table intact. Count and inventory old `firebase_resets` and any matching legacy Firebase users before rollout. Legacy rows carry no authority in this release and the sweeper expires them without deleting their Firebase users. Reconcile any old provider accounts separately after confirming ownership.
4. Use a disposable Wind account and inbox on the intended client build. A blank email at sign-up is allowed. An unknown identifier and a user without a proven email should both get the same generic reset reply and no email. In Profile, choose **Send link**, confirm with the current password or Microsoft, open the email link, then use **Continue** to get the code. Return to the original signed-in session, paste the code and confirm with a fresh credential. Before trying reset, confirm another Wind session cannot use the verification code. Test both locales.
5. Ask for a reset, open the emailed link, set a new password at Firebase and press **Continue**. Paste the code into Wind's recovery form and enter the same new password. A plain sign-in with it must fail before adoption. After adoption, confirm local sign-in succeeds, old sessions are revoked and the temporary Firebase UID is deleted. Prove the hosted handler preserves the continuation fragment in both email flows. The mocked automated tests cover Wind's side of the protocol. Use the client that recognizes `emailResetLinkProof` before enabling production. Signed-in email edits and Cloudflare verification also require the updated reauthentication form.
6. On a failed provider check or rollback, disable both switches. With the same project credentials still present, allow the candidate's cleanup sweep to retry retired or expired UIDs. Inspect counts by state and project without printing email addresses or codes. Failed or uncertain provider creates are rechecked for up to two days. Complete [provider journal preparation and cleanup handoff](restore.md#prepare-the-provider-journal) before removing credentials, changing projects or moving databases. Follow the [email rollback checks](#email-checks-before-rolling-back-to-an-older-release) before starting an older release. The additional tables remain readable by the candidate and numeric code data stays compatible with the previous release.

Set the private `WIND_FIREBASE_RECIPIENT_KEY` to 32 random bytes encoded as base64url. Use the same key on every API instance that writes this database. This key lets the journal coordinate cleanup by recipient without retaining the email address. Keep it with the deployment and restore configuration. Reconcile pending attempts before changing it.

The provider rehearsal must confirm that the admin account import rejects duplicate addresses and UIDs, writes the ownership claim with the temporary UID, and returns that claim on sign-in and administrative lookup. Use an isolated project and the scoped service account. The ownership claim protects cleanup even when a profile field changes. The SQLite restore script retires attempts and keeps the cleanup journal before starting the API. Keep ingress closed until later verified email changes have been reconciled with the last authoritative database and incident timeline. [Identity Platform account import](https://cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/batchCreate) · [Restore procedure](restore.md)

### Account profiles on the SQLite pilot

Keep `WIND_PROFILE_SWITCHING=0` for the first deployment. Compare the existing role to the profile preview with `WIND_PROFILE_SHADOW=1`. Before activating profile switching, publish the reviewed signed client, verify the install link and the old-client update screen on the A53, and rehearse the activation and rollback on isolated SQLite copies.

SQLite binds browser notifications to the session that registers them from the updated client, including during the shadow deployment. Older clients keep their subscriptions and show a generic update until the browser opens the updated Wind client and renews its subscription.

For activation on the Israel host, hold ingress and take a verified checkpoint of the stopped database. Set `WIND_PROFILE_SWITCHING=1` and `WIND_MIN_CLIENT_BUILD=10107` or later, then restart the reviewed release. Check Personal booking, Captain work and cash, and the Shop inbox before lifting the hold. Any automatic fallback from that point must support activated profiles and use the same mode configuration. Review the same compatibility before starting or restoring a Docker container.

To fall back to a release that uses legacy roles, keep the hold in place and stop the API and backup timer. Take a fresh checkpoint and rehearse the conversion and the older API against a copy of the current database. Run the reviewed candidate's offline command as the service user under the database lock, including after a shadow deployment with profile switching disabled. Shop cash settlement works during shadow operation and can affect what an older release reports as payable. For the Israel deployment, substitute the fixed path of that candidate in this command.

```sh
sudo systemd-run --wait --pipe --collect -p User=wind -p EnvironmentFile=/etc/wind-api.env \
  -p WorkingDirectory=/opt/wind-releases/<reviewed-release> \
  /usr/bin/flock -x /data /usr/bin/env WIND_PROFILE_SWITCHING=0 DB_PATH=/data/wind.db \
  /opt/node/bin/node server/main.ts rollback-profiles --confirm
```

The command keeps orders and cash rows. It restores pending driver rows for applications and rechecks and revokes sessions whose legacy role or status is being restored. It pauses shops whose owners would lose their Shop inbox. It detaches browser subscriptions from their sessions so the older API can update them by endpoint. It refuses if an affected shop has an outstanding balance backed by cleared captain cash, if an inaccessible shop has any outstanding balance, or if an account would lose access to outstanding work or cash. A later job can make the older API hold the cleared cash again. On refusal, keep the current release and use it to finish or settle those obligations. When the command succeeds, set `WIND_PROFILE_SWITCHING=0` and restore a `WIND_MIN_CLIENT_BUILD` supported by the selected fallback's web bundle and signed APK. Check `/api/ready` both with the fallback's `X-Wind-Client` build number and without it. Verify the approval queue, current orders, shop pauses and balances and backup schedule before reopening ingress. Keep the current database if it contains acknowledged work since activation.

An older API can overwrite stock when saving item details. Keep concurrent stock changes and detail edits off the same item while that API is active. If an installed build omits stock from detail edits, use the availability switch only until a compatible client or API is active again.

### Email checks before rolling back to an older release

Complete these checks before switching to an older release or launching a deployment that can automatically fall back to it.

1. Complete [provider journal preparation](restore.md#prepare-the-provider-journal) before removing credentials. Remove `WIND_FIREBASE_API_KEY` and `WIND_FIREBASE_SERVICE_ACCOUNT` from the fallback's startup environment so its legacy Firebase reset stays off.
2. Audit the email verification timestamps in the data the fallback could open, including any checkpoint it could restore. The older Cloudflare reset flow trusts the timestamp alone. If any timestamp lacks proven ownership, or the audit is incomplete, verify both issuance and redemption are unavailable before authorizing the fallback. Unset `WIND_EMAIL_FROM` to stop Cloudflare verification, recovery and support code sends. Require a fresh API process on fallback and verify the selected release generates its numeric email code key in memory on every start (`codeKey = randomBytes(32)`). A new process cannot validate previously issued codes. If either safeguard cannot be verified, reconcile the timestamps before permitting this fallback to take traffic.
3. Before deploying, verify the effective systemd environment, including overrides, or the Docker fallback container's stored environment. On systemd, also verify the live fallback process uses the required settings if a failed stop could leave it running. Keep ingress closed if these checks cannot be confirmed.

### Turning on native push (Android), from scratch

Web Push needs only `WIND_PUSH_SUBJECT`. A closed Android app needs Firebase:

1. Create a Firebase project, add an Android app with the package in `app.json`, and download `google-services.json` (only the `ps.wind.app` client).
2. Make it available to EAS builds: `npx eas-cli@latest env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment production --environment preview --visibility sensitive`. `app.config.js` reads it. Do this only for builds that contain the delivery gate (PR #121); an older build mutes its local alerts as soon as it registers.
3. In Firebase, generate a service account key and upload it with `npx eas-cli@latest credentials` under Android > Google Service Account > FCM V1. Do not commit this key.
4. Deploy the server with the delivery gate first, then build the APK and install it on the test phone with a test account.
5. Add `WIND_EXPO_PUSH_ENABLED=1` to the host's env file (`/etc/wind-api.env` on the Israel host) and restart. On PostgreSQL the separate worker sends the push, so set it on the API and the worker together. The switch is host-wide: keep the Firebase build on the test phone only, and do not distribute it to pilot users until step 6 passes (the 26 November exception is recorded in the State block above). Phones on the new build pick the change up at their next launch, foreground or within 10 minutes; builds without Firebase never register and are unaffected.
6. Prove a push lands before announcing it: with the app closed, trigger a job or status event for the test account and confirm the notification arrives and opens the right screen. The `delivering` flag only says the switch is on; a broken FCM key would leave updated phones muted and silent. If it does not arrive, remove the setting and restart: phones turn their local alerts back on within 10 minutes or at their next foreground.

## Over-the-air JavaScript updates (EAS Update, from 1.1.16)

Set up on 11 December 2026 so a JavaScript-only fix no longer needs a full APK (EAS free builds are scarce: 12 of 15 used at vc74).
`expo-updates` is a native module, so only builds from **1.1.16** onwards receive updates; vc74 (1.1.15) and older never do. An
update reaches only builds with the same runtime version (the same `expo.version`): one published for 1.1.16 never reaches 1.1.17.

- **Configuration:** `app.json` sets `runtimeVersion: { policy: "appVersion" }` and `updates.url` (`https://u.expo.dev/<projectId>`),
  checked on launch with no wait (`fallbackToCacheTimeout: 0`): the app opens on the bundle it has and applies a downloaded update on
  the next launch. `eas.json` gives the `production` profile (and `production-apk`, which extends it) the channel `production`, and
  `preview` the channel `preview`.
- **Why `appVersion`, not `fingerprint`:** `app.config.js` output depends on EAS-only values (the Google services file path, map key
  flags), so a fingerprint computed where an update is published could differ from the build's and the update would never arrive.
  The runtime is the `app.json` version instead, and `tests/native-runtime.test.mjs` refuses a change to the native inputs (the
  resolved version of every native package in `package-lock.json`, transitive ones included; `app.json` apart from its version,
  `updates` included; `app.config.js`; each `eas.json` build profile's update channel, following `extends`; `plugins/`; the local module under `modules/`; the bytes of `assets/`) under an unchanged
  version. It cannot see EAS
  environment **values**: changing `GOOGLE_SERVICES_JSON`, a Google Maps key or `WIND_GOOGLE_MAPS` changes the native app, so treat it
  as a native release (new version and APK). **A native change needs a new
  `expo.version` and `CLIENT_BUILD`, then `node scripts/native-runtime.mjs --record`, and a new APK.** A change with no native effect
  is recorded without a bump.
- **Publish (only a reviewed, merged, gated master commit, the same gates as an APK):**
  `WIND_RELEASE=1 npx eas-cli@latest update --channel production --environment production --message "<commit> <summary>"` from a
  clean worktree of that commit (in PowerShell: `$env:WIND_RELEASE='1'; npx eas-cli@latest update ...`). `--environment production` bakes the production `EXPO_PUBLIC_*` values, as an APK build does;
  `WIND_RELEASE=1` makes `app.config.js` run its release checks (public HTTPS `EXPO_PUBLIC_API_URL`, no retired host), which
  `eas update` would otherwise skip because it is not an EAS build. Afterwards `npx eas-cli@latest update:list --branch production`
  must show the new group with runtime version `1.1.16` (the current `app.json` version).
- **First time only:** check the `production` channel with `npx eas-cli@latest channel:view
  production` (a branch `production` linked to it; create or link with `channel:create` / `channel:edit production --branch
  production` if missing). Then run `npx eas-cli@latest channel:protect production`, so only Release Managers, Admins and Owners can
  publish or roll out to it, and protect the production environment variables in the Expo dashboard. The JavaScript must stay
  compatible with the live server, exactly like an APK.
- **Acceptance before wide release:** there is no separate preview build, so a production update starts with
  `--rollout-percentage 10` once 1.1.16 is widely installed (until then the A53 is effectively the only receiver). On the A53,
  force-close and reopen twice; the update applies on the second launch. Check the change on screen and `LOGCAT_CRASHES=0`, then
  widen the rollout. A preview-channel check needs its own `preview` build first. Record the update group id, commit and runtime
  version here.
- **Widen or roll back:** `npx eas-cli@latest update:edit` widens a rollout; `npx eas-cli@latest update:republish --group <previous group id>` (it republishes to that group's own branch,
  `production`; `--group` and `--branch` cannot be combined)
  returns installs to the earlier bundle; `npx eas-cli@latest update:rollback` (interactive: pick the `production` branch) can
  also roll back to the embedded bundle.
  `expo-updates` can also fall back to the embedded bundle when an update fails to launch, but that is a last resort, not a plan.
- **Who can publish, and code signing:** once `production` is protected (first-time step above), only Release Managers, Admins
  and Owners can publish to it; they can still publish from any tree, so the review and gate rule above stays the control, and an
  update reaches every install of that runtime version without a store review. Keep organization members and tokens minimal. Update code signing (`updates.codeSigningCertificate`) depends on the Expo
  plan and adding it later is a native change (new version): **owner decision** before the first production publish.
- **Forced upgrade is unchanged:** `WIND_MIN_CLIENT_BUILD` still compares `CLIENT_BUILD`; an update never changes the native version.

## Owner-run review after gates

West Europe is the report's staging baseline, subject to review. Production region, service quota, data-location, latency, SKU availability, network/DNS and HA remain unapproved. On a protected operator workstation, after Azure access and approval exist, inspect the resolved parameters (never print secret env vars), then run an authenticated what-if:

```powershell
$env:FASTSHIP_PG_ADMIN_PASSWORD = Read-Host 'PostgreSQL admin password' -AsSecureString | ConvertFrom-SecureString -AsPlainText
az deployment group what-if --resource-group <reviewed-resource-group> --name fastship-staging-review --template-file infra/main.bicep --parameters infra/examples/staging.bicepparam
Remove-Item Env:FASTSHIP_PG_ADMIN_PASSWORD
```

The interactive example above is illustrative of secret sourcing only; validate the shell's secure-input behavior in the approved environment before use. Bicepparam files contain no secrets. Do not run `az deployment group create` from CI. Review the complete what-if, resource provider registration, policy/RBAC impact, each SKU/region/quota, private connectivity, data residency, cost calculator output and recovery procedure. Infrastructure deployment itself requires separate explicit owner authorization.

GitHub Actions has `contents:read` only and runs compile/lint/static policy tests. No Azure federated credential, role assignment, environment approval, authenticated what-if, or deploy job is configured. If later added, use a dedicated federated identity on a protected GitHub Environment, exact organization/repository/branch or environment subject, and the narrowest resource-group deployment role plus separately scoped resource permissions. Never grant subscription-wide Owner or Contributor. Require protected approval for any Azure access and keep deployment manual.

Build and publish images from one reviewed source revision; pin each image by digest, preserve build logs, SBOM, provenance/attestation, vulnerability scan and source commit association. Current root-owned Docker base image digest/pinning review and actual worker entrypoint support are unresolved. Never infer provenance from a mutable tag.

## Rollout and rollback gates

Keep `enableWorkloads=false` until staging passes independent review and the migration and single-writer gates. The template permits workload activation only in staging with private service networking. Production cutover requires its own reviewed changes and rehearsal. API liveness is `/api/health`. Readiness is `/api/ready` for essential database and migration state. Keep SMS, push, and routing provider availability outside database readiness. The API stays at one replica until WP10 approves scaling. The worker has no HTTP health probe and uses `server/worker.ts` after the packaged entrypoint is verified. Use a versioned, durable OSRM graph sized and priced for the region.

Current local persistence evidence used PostgreSQL 18; this template selects Flexible Server PostgreSQL 16. Treat major-version and PostGIS compatibility as an explicit migration/driver test gate. Verify schema import, extensions, locks, transaction behavior, query semantics and restore against the selected Azure major version before enabling workloads. Local PostgreSQL 18 success does not establish PostgreSQL 16 compatibility.

With `enablePrivateServiceNetworking` enabled, the File private endpoint and DNS can be provisioned while applications remain disabled. Upload the complete reviewed graph from an approved host with private connectivity and named file-write permission. Record extract timestamp/checksum, profile/version, build image digest, generated-file checksums and route-corpus results. Verify the mounted region.osrm and companion files against that manifest. A volume at /data hides files baked into the image; an empty share is never a valid graph. Confirm the OSRM internal FQDN is non-empty in the what-if and that the API's `OSRM_URL` resolves inside the environment. Actual SMB identity preview availability, RBAC propagation, region support, permissions and graph startup remain staging checks. Never use complete deployment mode to erase retained resources.

API ingress and probes explicitly use port4000, matching the packaged runtime, with HOST0.0.0.0. API and database-polling worker each retain one replica when enabled; a worker without an event scaler must not scale to zero. Neither application receives a fabricated database DSN, provider secret or cloud test bypass.

When `enableWorkloads` is true the template binds `SUPPORT_CONTACT`, `WIND_IDENTITY_MODE`, `WIND_DATABASE_URL` from Key Vault using the assigned identity, `WIND_POSTGRES_STAGING=1`, `OSRM_URL` from the internal OSRM ingress, and `DB_PATH=/data/wind.db` on the mounted `wind-data` share. It also grants AcrPull to the runtime identity. Provide a reachable `supportContact`. Azure rejects the deployment if it is blank. The PostgreSQL connection URL requires `sslmode=verify-full`. The non-loopback PostgreSQL runtime path requires the staging flag.

`enablePrivateServiceNetworking` is required for staging workload activation. It selects Premium ACR, disables public access for ACR and Web PubSub, and configures private endpoints and VNet-linked DNS. With both flags at their defaults, the registry and Web PubSub have public endpoints and workloads are disabled. Keep `enableWorkloads=false` while establishing private DNS and pushing the approved image digests from a VNet-connected runner. Verify registry access from that runner and from the Container Apps network before enabling workloads. Use the staging registry for this rehearsal. The existing release workflow uses the pilot registry. [ACR private endpoints](https://learn.microsoft.com/azure/container-registry/container-registry-private-endpoints)

With ACS enabled, the API gets `WIND_ACS_KEY` from the versionless `acs-key` secret in the private Key Vault using its managed identity. Seed it through the secure `acsAccessKey` deployment parameter when needed, or create it through the private vault before enabling workloads. On later deployments, omit the bootstrap parameter. Azure checks the existing secret metadata before deploying the API. For rotation, create a new Key Vault version, confirm that the active revision picks it up through a staging delivery, then retire the old ACS key. [Container Apps Key Vault references](https://learn.microsoft.com/azure/container-apps/manage-secrets)

`/data` preserves the mounted path while the workload moves through staging. With `WIND_DATABASE_URL` set, the runtime selects PostgreSQL and errors on an invalid configuration. The API keeps one replica until the routing quota and presence state can be shared across replicas.

Deploy migration once under the database advisory lock. The runtime's only non-loopback PostgreSQL gate uses the hardcoded `wp16_staging` search path, so the migration must create and populate that schema before the API or worker starts. With the Key Vault URL loaded into the operator shell (never echoed), run once:

```bash
WIND_POSTGRES_STAGING=1 WIND_DATABASE_URL='postgresql://…?sslmode=verify-full' \
  npm run db:migrate:staging -- --confirm
```

`scripts/migrate-postgres.mjs` refuses loopback URLs, any URL option beyond a single `sslmode=verify-full`, and a missing `--confirm`. It creates `wp16_staging` and applies the required migrations under `MIGRATION_LOCK`. It verifies the migration ledger before reporting success. `/api/ready` must then return `ok: true`, `backend: postgres`, and schema 49 or later, with all required migrations through 49 present. Migration 24 was skipped. Migration 44 adds the email proof and cleanup tables. Migration 45 prepares account profiles and session modes. Migration 46 preserves terminal service-area refusals for old booking commands. Migration 47 adds moderated public place suggestions. Migration 48 lets a paused declared parcel or freight job re-issue its active capacity reservation and stop loads with an approved or inspected scope revision. Every other change to an active reservation, its stops or its declared scope stays refused, and a certificate whose stops or declared scope no longer match cannot commit. Migration 49 adds the lookup indexes SQLite already has (subscriptions by user and status, sessions by user, security events by action) and an optional session binding on web push subscriptions that is removed with its session. The operator-run script initializes staging. Use the separately reviewed importer for a legacy-data cutover.

`server/migrate.ts` separately restricts its import CLI to test mode, loopback and an isolated schema. Its `--freeze-writes` holds the SQLite lock only while taking the snapshot, releasing it before import. Production needs a reviewed importer and a continuously enforced freeze of every SQLite writer.

**Cutover boundary:** schema creation and controlled import write PostgreSQL, but do not by themselves make it authoritative. Returning to SQLite is allowed only while SQLite is still authoritative, continuously frozen, and compatible with the prior image, with no new authoritative PostgreSQL writes. Once sign-in/session creation, smoke tests, workers or other new business writes make PostgreSQL authoritative, freeze and recover forward there. Never restart a stale SQLite-backed container or re-import the old SQLite snapshot over that history. Image rollback must retain a compatible PostgreSQL backend/schema; backend reversal needs reconciled writes, two-vendor review and owner authorization. Prove the boundary in a staging readiness-failure drill after a new PostgreSQL write.

Record the candidate revision, snapshot checksum, import and reconciliation totals, readiness response, and start and finish times for the rehearsal. Before switching traffic, compare the timed recovery against the approved recovery point and recovery time objectives. Keep evidence of a PostgreSQL recovery after a new business write so the rollback decision uses the correct source of record.

## Microsoft API references pinned by this template

- [Container Apps and managed environments](https://learn.microsoft.com/azure/templates/microsoft.app/2026-07-01/managedenvironments) and [Container Apps](https://learn.microsoft.com/azure/templates/microsoft.app/2024-03-01/containerapps).
- [PostgreSQL Flexible Server 2024-08-01](https://learn.microsoft.com/azure/templates/microsoft.dbforpostgresql/2024-08-01/flexibleservers), [PostgreSQL extensions and allowlisting](https://learn.microsoft.com/azure/postgresql/extensions/how-to-create-extensions), and [private VNet networking](https://learn.microsoft.com/azure/postgresql/network/how-to-networking).
- [Storage account 2026-06-01](https://learn.microsoft.com/azure/templates/microsoft.storage/2026-06-01/storageaccounts) and [Container Apps Azure Files mount with managed identity](https://learn.microsoft.com/azure/container-apps/storage-mounts-azure-files).
- [Private endpoint and storage DNS configuration](https://learn.microsoft.com/azure/storage/common/storage-private-endpoints), [Web PubSub 2024-03-01](https://learn.microsoft.com/azure/templates/microsoft.signalrservice/2024-03-01/webpubsub), and [Key Vault 2023-07-01](https://learn.microsoft.com/azure/templates/microsoft.keyvault/2023-07-01/vaults).
- [Container Apps liveness/readiness probes](https://learn.microsoft.com/azure/container-apps/health-probes). API liveness is `/api/health`; readiness is `/api/ready` for essential DB/migration state.
