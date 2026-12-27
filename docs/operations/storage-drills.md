# Storage and host release drills

Three drills exercise Wind's storage durability and single-host release procedures end to end. None are part of `npm test`: they require a dedicated disposable Linux host with root, Docker, or a C compiler depending on the drill, and fail loudly instead of skipping when prerequisites are missing.

| Drill | Command | Needs |
| --- | --- | --- |
| SQLite storage, as the live server | `sudo node --disable-warning=ExperimentalWarning tests/power-cut-drill.mjs` | Dedicated disposable Linux host, root, `cc`, `mkfs.ext4` |
| PostgreSQL storage (`durable` + `fsync=off` `control`) | `sudo node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18` | Dedicated disposable Linux host, root, Docker, `cc`, `mkfs.ext4` |
| PostgreSQL killed-server slice only (partial; not a full storage drill) | `node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18 --part=kill` | Docker |
| Host release (provision, backup, restore, upgrade, rollback, abrupt restart) | `sudo node --disable-warning=ExperimentalWarning tests/host-release-drill.mjs --old=<old.tar.gz> --new=<new.tar.gz>` | Dedicated disposable Linux host, root, Docker, `openssl`, `tar`, `ldd`, standalone Node 24 binary, network on first image build, two release packages with different SHA-256 digests |

**When:**
- Run the storage drills before a release that changes the database, its settings, order writes, cash writes, or ledger posting, and before moving to another server or disk type.
- Run the host release drill before changing `infra/vm-israel/provision.sh`, `backup.sh`, `restore.sh`, `install-release.sh`, or `Caddyfile`, and before cutting a release package for the VM.

**Where:** ONLY on a dedicated disposable Linux host. Never on the live server, and never treat a `--privileged` container as isolation on an untrusted shared host.

**Ownership and teardown discipline (`tests/support/drill-owner.mjs`):**
- Every run gets one `runId`. Workspaces, loop mounts, Docker containers and Docker networks are recorded only **after** creation succeeds, by immutable identity (`dev`/`ino` for workspace and backing image, loop device `major:minor` + backing file inode + `.wind-drill-token`, immutable Docker container/network IDs carrying label `wind.drill.run=<runId>`).
- Before every fill, cut, detach, kill, or removal, ownership is re-verified. On any mismatch or doubt, the drill refuses, leaves the resource in place, and fails.
- On error, `SIGINT`, or `SIGTERM`, scheduling stops, all started workers and API processes are ended and awaited, and only owned resources are torn down. If a mount detachment is not positively confirmed, the workspace is preserved rather than deleted, and any teardown error makes the run fail (nonzero exit).
- `tests/support/storage-cut.c` opens the target directory with `O_NOFOLLOW`, validates that exact opened descriptor immediately before `EXT4_IOC_SHUTDOWN` (loop major 7, ext4, backing file canonical path + `dev`/`ino`, regular `.wind-drill-token` on the same device), and writes an `fsync`-ed `CUT-OK <runId> <step>` receipt only after the ioctl returns `0`. Missing or partial receipts are `INCOMPLETE` (nonzero exit).

**What each drill verifies (and its exact scope):**
- **SQLite (`tests/power-cut-drill.mjs`):** refused writes (`ENOSPC`, `EIO`, `EROFS`, `fsync` `EIO` with `"synced"` recorded only after the kernel sync syscall returns `0`, plus pending/acknowledged witness checks before every checkpoint-only advance), full and read-only disks, killed processes, ext4 shutdown at every disk operation and under load (full acknowledged witness checked before and after each resend), shift report reconciliation, guard refusal checks, and a `nosync` negative control.
- **PostgreSQL (`tests/postgres-cut-drill.mjs`):** concurrent parcel and cash journeys across ext4 shutdown and `SIGKILL` rounds (with `SIGKILL` exit `137` verified on kill rounds) while the API stays up and reconnects on its own; immutable original request/response witnesses checked before every resend, after resend, and again after the final quiescent restart; `ledger_entries`, `/admin/ledger`, and `/admin/cash` parity across every round and bit-for-bit equality before and after the final restart; plus an `fsync=off` negative control.
- **Host release (`tests/host-release-drill.mjs`):** offline provisioning on a 700 MB `/data` disk, private internal Docker subnet with container-only `169.254.169.254:80` DNAT, off-host backup and media tar verification, refusals of wrong/equal digests, damaged backups, failed uploads, and full disks, restore with session wipe, upgrade and rollback between two distinct packages, interrupted installs (`SIGTERM` and `SIGKILL`), and recovery after an abrupt restart (`SIGKILL` verified). Compares full 64-hex SHA-256 digests of the core SQLite business and money tables present in both releases (`users`, `orders`, `order_commands`, `order_actions`, `order_disputes`, `cash_entries`, `quotes`, `merchants`, `merchant_media`, `shop_orders`, `shop_ledger`, `security_events`). PostgreSQL double-entry `ledger_*` tables do not exist in SQLite and are verified in `tests/postgres-cut-drill.mjs`.

**Negative controls and partial runs:**
- Both storage drills include a negative control (`nosync` on SQLite, `fsync=off` on PostgreSQL). A negative control passes **only** after a proven `CUT-OK` receipt and minimum acknowledged writes (20 SQLite / 40 PostgreSQL) when an acknowledged record is objectively missing/altered or recovery fails due to verified storage damage. Any startup, connection, login, query, or tool error is classified `INCONCLUSIVE` and exits nonzero.
- Running a subset flag (`--part=kill`, `--part=durable`, etc.) can exit `0` for that slice without running the negative control or ext4 shutdown; partial slices are not complete storage-drill proof.
- None of these drills is a physical power cut: ext4 shutdown drops dirty kernel page-cache writes without flushing the ext4 log (a disk that lies about its own cache is outside these drills), and killing the host container rehearses an abrupt restart, not physical power loss.

**Run matrix (current branch status):**

| Check / Drill | Status | Latest verified revision / scope |
| --- | --- | --- |
| `tests/drill-owner.test.mjs` (harmless mocked ownership, teardown, receipt, negative-control & witness tests) | **PASSED** | Run in sandbox via `scripts/run-tests.mjs --filter=drill-owner` (no root, Docker, or mount) |
| `tests/support/storage-cut.c` (`cc -Wall -Wextra -Werror` shared + `CUT_TOOL`) & non-loop guard refusals | **PASSED** | Compiled with zero warnings; `/`, `/tmp`, wrong-arg checks refused (`exit=3`) |
| `tests/host-release-drill.mjs` & `tests/postgres-cut-drill.mjs` preflight refusal paths | **PASSED** | Missing args, equal digests, non-root, missing `openssl`/`tar`, bad `--part` refused (`exit=1`) |
| `tests/postgres-cut-drill.mjs --part=kill` (killed-server only + immutable row/money + `SIGTERM` cleanup) | **PASSED** | Throwaway PG 18.6 container; `SIGKILL` exit `137` verified; pre-resend, post-resend, and post-final-restart witnesses, `ledger_entries` and `/admin/cash` matched |
| `scripts/check-postgres-legacy.mjs` (child attestation, `--generate-only` `not_run` status, early refusal isolation) | **PASSED** | Throwaway PG 18.6 container (`--filter=chat`, `--generate-only`, `--require-major` mismatch, query override, non-loopback) |
| `tests/power-cut-drill.mjs` (loop mounts, `refuse`, `full`, `kill`, `power`, `load`, `nosync` control) | **NOT RUN — HELD** | Privileged loop/ext4 shutdown execution held pending lead review |
| `tests/postgres-cut-drill.mjs` `durable` (ext4 shutdown) & `control` (`fsync=off` negative control) | **NOT RUN — HELD** | Privileged loop/ext4 shutdown execution held pending lead review |
| `tests/host-release-drill.mjs` full privileged systemd/Caddy host run | **NOT RUN — HELD** | Privileged container/Docker network execution held pending lead review |
