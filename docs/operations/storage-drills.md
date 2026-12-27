# Storage and host release drills

Three drills exercise Wind's storage durability and single-host release procedures end to end. None are part of `npm test`: they require Linux, root, Docker, or a C compiler depending on the drill, and fail loudly instead of skipping when prerequisites are missing.

| Drill | Command | Needs |
| --- | --- | --- |
| SQLite storage, as the live server | `sudo node --disable-warning=ExperimentalWarning tests/power-cut-drill.mjs` | Linux, root, `cc`, `mkfs.ext4` |
| PostgreSQL storage (`durable` + `fsync=off` `control`) | `sudo node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18` | Linux, root, Docker, `cc`, `mkfs.ext4` |
| PostgreSQL killed-server slice only (no loop mount or ext4 shutdown) | `node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18 --part=kill` | Docker |
| Host release (provision, backup, restore, upgrade, rollback, abrupt restart) | `sudo node --disable-warning=ExperimentalWarning tests/host-release-drill.mjs --old=<old.tar.gz> --new=<new.tar.gz>` | Linux, root, Docker, `openssl`, `tar`, `ldd`, standalone Node 24 binary, network on first image build, two release packages with different SHA-256 digests |

**When:**
- Run the storage drills before a release that changes the database, its settings, order writes, cash writes, or ledger posting, and before moving to another server or disk type.
- Run the host release drill before changing `infra/vm-israel/provision.sh`, `backup.sh`, `restore.sh`, `install-release.sh`, or `Caddyfile`, and before cutting a release package for the VM.

**Where:** on a throwaway Linux machine. Never on the live server.

**Safety on a shared Docker host:**
- The storage drills touch only disk images they create in their temporary folder. `tests/support/storage-cut.c` opens the target directory without following symlinks and validates that exact opened descriptor immediately before the ext4 shutdown ioctl: it refuses unless the descriptor is the mount point of an ext4 loop device whose sysfs `backing_file` matches the drill's image and whose `.wind-drill-token` file matches that run's random token.
- The host release drill creates a private internal Docker network (never `169.254.169.0/24` on the host bridge), redirects `169.254.169.254:80` only inside its own container via a systemd unit, refuses equal `--old` and `--new` package digests, mounts and copies only the standalone `node` binary (never `/usr` or a parent directory, and refuses binaries with non-base shared libraries), and removes only its own containers and network on exit, `SIGINT`, and `SIGTERM`.
- The PostgreSQL drill names its throwaway containers `wind-drill-pg-*` and removes only its own containers, mounts, and temporary folder on exit, `SIGINT`, and `SIGTERM`.

**What they verify:**
- **SQLite (`tests/power-cut-drill.mjs`):** refused writes (`ENOSPC`, `EIO`, `EROFS`, `fsync` `EIO` with `"synced"` recorded only after the sync syscall returns 0, and pending/acknowledged assertions before any checkpoint-only step advances), full and read-only disks, killed processes, ext4 shutdown at every disk operation and under load, shift report reconciliation, guard refusal checks, and a `nosync` negative control.
- **PostgreSQL (`tests/postgres-cut-drill.mjs`):** concurrent parcel and cash journeys across ext4 shutdown and `SIGKILL` rounds while the API stays up and reconnects on its own; `ledger_entries`, `/admin/ledger`, and `/admin/cash` consistency across every round and bit-for-bit equality before and after the final restart; plus an `fsync=off` negative control that must lose acknowledged writes or fail recovery.
- **Host release (`tests/host-release-drill.mjs`):** offline provisioning on a 700 MB `/data` disk, off-host backup and media tar verification, refusals of wrong digests, damaged backups, failed uploads, and full disks, restore with session wipe, upgrade and rollback between two distinct packages, interrupted installs (`SIGTERM` and `SIGKILL`), and recovery after an abrupt restart (container kill).

**What they do not show:** none of these drills is a physical power cut. "Unsynced writes dropped (ext4 shutdown)" drops dirty kernel page-cache writes without flushing the ext4 log; a disk that lies about flushing its own write cache is outside both storage drills. In `tests/host-release-drill.mjs`, killing and starting the container rehearses an abrupt restart and the runbook's recovery path, not a real power loss.

**Reading the result:** every part prints one `PASS` line, and the exit code is 0. Both storage drills include a negative control (`nosync` on SQLite, `fsync=off` on PostgreSQL) that must lose writes or break recovery, proving the drill can fail.
