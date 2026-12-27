# Storage drills

Two drills show that no acknowledged order or cash write is lost or doubled when storage refuses a write or stops suddenly. They are not part of `npm test`: they need root, loop mounts and a C compiler, and they fail instead of skipping without them.

| Drill | Command | Needs |
| --- | --- | --- |
| SQLite, as the live server | `sudo node --disable-warning=ExperimentalWarning tests/power-cut-drill.mjs` | Linux, root, `cc`, `mkfs.ext4` |
| PostgreSQL | `sudo node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18` | The same, and Docker |

**When:** before a release that changes the database, its settings, order writes or cash writes, and before moving to another server or disk type.

**Where:** on a throwaway Linux machine. Never on the live server.

**What it touches:** only disk images it makes in the temporary folder. The ext4 shutdown is refused unless the folder is itself the mount point of an ext4 disk on a loop device. The SQLite drill checks that refusal first, by asking only.

**What it does not show:** a physical power cut. "Unsynced writes dropped (ext4 shutdown)" means the file system forgets what was not synced. A disk that reports a sync it did not do is outside both drills.

**Reading the result:** every part prints one `PASS` line, and the exit code is 0. The `control` part must lose writes: it proves that the drill can fail.
