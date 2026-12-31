#!/bin/bash
# Hourly SQLite backup for the Israel Central host (wind-backup.timer, as the service user).
# 1. It waits for the database lock that install-release.sh and restore.sh hold while they move /data/wind.db (the /data
#    directory itself), so it never reads a file in the middle of a swap (Sol recheck of PR #101, HIGH 3).
# 2. A missing or empty database is an error that changes nothing: the source is opened read-only, so the backup can never
#    create an empty file in its place, and the day's good copy and last-ok stay as they were.
# 3. A local snapshot, checked with PRAGMA quick_check and for the Wind tables, is published under its day's name only after the
#    checks (14 days kept on the VM: each run replaces its day's file, so the newest copy of each day stays).
# 4. The same file is uploaded off the VM to private Azure Blob storage with the VM's managed identity (no key on the VM; the
#    container keeps 30 days by lifecycle policy, one blob per run). Configured by WIND_BACKUP_ACCOUNT / WIND_BACKUP_CONTAINER (/etc/wind-backup.env).
# 5. Shop photos live beside the database as /data/media/<sha256>.<jpg|webp> and never change once written. The snapshot names
#    the photos to copy, and one tar holds exactly those: it is sent, before the database, when that set changed since the last
#    one, and at least weekly, because the container deletes blobs after 30 days. When a named photo is missing or damaged, or
#    the archive cannot be sent, the database still is, but the backup counts as failed. So the photos of a database copy whose
#    backup succeeded are in the newest archive at or before its own time.
# 6. Only after every off-host copy succeeds is /data/backups/last-ok touched: the API warns admins when it is older than
#    WIND_BACKUP_MAX_AGE_HOURS (3 on this host),
#    so a lost disk can never hide behind a good local copy (Sol ops review 21 Nov, HIGH 2; full review item 6).
set -euo pipefail
DIR=/data/backups; DB=/data/wind.db
MEDIA=/data/media # server/domain/shop-media.ts: beside the database
ACCOUNT=${WIND_BACKUP_ACCOUNT:-}; CONTAINER=${WIND_BACKUP_CONTAINER:-wind-backups}
# Azure's own naming rules, checked before either name is put in a URL (Sol recheck L5).
[ -z "$ACCOUNT" ] || [[ "$ACCOUNT" =~ ^[a-z0-9]{3,24}$ ]] || { echo "invalid WIND_BACKUP_ACCOUNT" >&2; exit 1; }
[ "${#CONTAINER}" -ge 3 ] && [ "${#CONTAINER}" -le 63 ] && [[ "$CONTAINER" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "invalid WIND_BACKUP_CONTAINER" >&2; exit 1; }
exec 8</data
flock -w 900 8 || { echo "the database lock was held for 15 minutes (install or restore); no backup taken" >&2; exit 1; }
[ -s "$DB" ] || { echo "no database at $DB (missing or empty); the existing backups and last-ok are unchanged" >&2; exit 1; }
mkdir -p "$DIR"
exec 9>"$DIR/.lock" # one backup at a time, so every temporary file found here was left by a run that was killed (Sol recheck L4)
flock -n 9 || { echo "another backup is running" >&2; exit 1; }
find "$DIR" -maxdepth 1 \( -name '.wind-*.db.tmp' -o -name '.media-*.tmp' -o -name '.deletions-*.tmp' \) -delete
STAMP=$(date +%F)
TMP=$(mktemp --suffix=.db.tmp "$DIR/.wind-XXXXXX") # empty: VACUUM INTO accepts an empty target
HDR=""; LIST=""; TAR=""
DELETIONS=""
trap 'rm -f -- "$TMP" ${HDR:+"$HDR"} ${LIST:+"$LIST"} ${TAR:+"$TAR"} ${DELETIONS:+"$DELETIONS"}' EXIT
DB_PATH="$DB" TARGET="$TMP" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const src = new DatabaseSync(process.env.DB_PATH, { readOnly: true, timeout: 5000 }); // never creates a file; tolerates active WAL writers
const escaped = process.env.TARGET.replace(/'/g, \"''\");
src.exec(\"VACUUM INTO '\" + escaped + \"'\"); src.close();
const copy = new DatabaseSync(process.env.TARGET, { readOnly: true, timeout: 5000 });
if (Object.values(copy.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw Error('snapshot failed integrity_check');
if (copy.prepare('PRAGMA foreign_key_check').all().length) throw Error('snapshot failed foreign_key_check');
const n = t => copy.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n; // a file without the Wind tables throws here
console.log(JSON.stringify({ users: n('users'), orders: n('orders'), cash: n('cash_entries'), events: n('security_events') }));
copy.close();"
mv -f "$TMP" "$DIR/wind-$STAMP.db"
find "$DIR" -maxdepth 1 -name 'wind-*.db' -mtime +13 -delete
# The database is no longer read, so the lock goes before the upload (up to 5 minutes): an install or restore is not refused for
# it. Nothing else writes this day's file: only this oneshot does, and an install stops it first (Haiku PR #103 L8).
exec 8<&-

if [ -z "$ACCOUNT" ]; then echo "local snapshot only: no off-host target configured; last-ok not updated" >&2; exit 1; fi
TOKEN=$(curl -fsS -m 10 -H 'Metadata: true' \
  'http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://storage.azure.com/' \
  | /opt/node/bin/node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(JSON.parse(s).access_token))")
AT=$(date -u +%Y%m%dT%H%M%SZ); NAME="wind-$AT.db"
# The bearer token goes to curl in a private header file, never on its command line (Haiku PR #101 M3).
HDR=$(mktemp); chmod 600 "$HDR"
printf 'Authorization: Bearer %s\nx-ms-version: 2023-11-03\nx-ms-blob-type: BlockBlob\nIf-None-Match: *\n' "$TOKEN" > "$HDR"; unset TOKEN
DELETION_NAME="wind-deletions-$AT.jsonl"
if [ -s /data/deletions.jsonl ]; then
  DELETIONS=$(mktemp --suffix=.tmp "$DIR/.deletions-XXXXXX")
  SOURCE_HASH=$(sha256sum /data/deletions.jsonl | awk '{print $1}')
  cp -- /data/deletions.jsonl "$DELETIONS"
  SNAPSHOT_HASH=$(sha256sum "$DELETIONS" | awk '{print $1}')
  SOURCE_HASH_AFTER=$(sha256sum /data/deletions.jsonl | awk '{print $1}')
  [ -n "$SOURCE_HASH" ] && [ "$SOURCE_HASH" = "$SNAPSHOT_HASH" ] && [ "$SOURCE_HASH" = "$SOURCE_HASH_AFTER" ] \
    || { echo "deletion ledger hash verification failed or ledger changed during snapshot" >&2; exit 1; }
  install -m 600 -- "$DELETIONS" "$DIR/wind-deletions-$STAMP.jsonl"
  find "$DIR" -maxdepth 1 -name 'wind-deletions-*.jsonl' -mtime +13 -delete
fi
send_photos() { # called in a condition, where set -e does not act: every step checks itself
  local need SET
  # The snapshot says which photos must leave the VM, so an archive that lacks one is never taken for complete.
  LIST=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX") || return 1
  DB_PATH="$DIR/wind-$STAMP.db" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
const names = db.prepare(\"SELECT 1 FROM sqlite_master WHERE name = 'merchant_media'\").get()
  ? db.prepare(\"SELECT DISTINCT sha256 || '.' || extension AS name FROM merchant_media ORDER BY 1\").all().map(r => r.name) : [];
if (names.some(n => !/^[0-9a-f]{64}[.](jpg|webp)$/.test(n))) throw Error('a photo name in the database is not valid');
process.stdout.write(names.map(n => n + '\\n').join(''));" > "$LIST" || return 1
  [ -s "$LIST" ] || return 0
  SET=$(sha256sum < "$LIST") && SET=${SET%% *} || return 1
  # Missing files are named by stat. A photo its shop deleted since the snapshot fails this run only; the next one is complete.
  need=$(cd "$MEDIA" && xargs -d '\n' stat -c %s -- < "$LIST" | awk '{ n += $1 + 1024 } END { printf "%.0f", n + 268435456 }') || return 1
  # Each file is named by its own SHA-256: damage is reported by the next backup and never replaces the good copy already sent.
  sed 's/^\([0-9a-f]*\)[.].*/\1  &/' "$LIST" | (cd "$MEDIA" && sha256sum --check --quiet --strict) || return 1
  SET="$ACCOUNT/$CONTAINER $SET" # a new target starts with a full copy
  [ "$(cut -d' ' -f1,2 "$DIR/media-ok" 2>/dev/null)" != "$SET" ] || [ -n "$(find "$DIR/media-ok" -mmin +10080)" ] || return 0
  # The archive waits on the database's own disk, so it is never allowed to fill it.
  [ "$(df --output=avail -B1 "$DIR" | tail -1)" -gt "$need" ] || { echo "not enough free space beside the database for the photo archive" >&2; return 1; }
  TAR=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX") && tar -C "$MEDIA" -cf "$TAR" -T "$LIST" || return 1
  curl -fsS -m 900 -X PUT -T "$TAR" -H @"$HDR" \
    "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/wind-media-$AT.tar" -o /dev/null || return 1
  rm -f -- "$TAR"; TAR=""
  printf '%s %s\n' "$SET" "wind-media-$AT.tar" > "$DIR/media-ok" || return 1
  echo "shop photos copied off the VM: $(wc -l < "$LIST") -> $ACCOUNT/$CONTAINER/wind-media-$AT.tar"
}
PHOTOS=sent; send_photos || PHOTOS=failed # orders and money still leave the VM below
[ -z "$TAR" ] || { rm -f -- "$TAR"; TAR=""; }
curl -fsS -m 300 -X PUT -T "$DIR/wind-$STAMP.db" -H @"$HDR" \
  "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/$NAME" -o /dev/null
[ "$PHOTOS" = sent ] || { echo "the database was copied off the VM but the shop photos were not; last-ok not updated" >&2; exit 1; }
if [ -n "$DELETIONS" ]; then
  curl -fsS -m 300 -X PUT -T "$DELETIONS" -H @"$HDR" \
    "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/$DELETION_NAME" -o /dev/null \
    || { echo "the database was copied off the VM but the deletion ledger was not; last-ok not updated" >&2; exit 1; }
fi
touch "$DIR/last-ok"
echo "backed up, verified and copied off the VM: wind-$STAMP.db -> $ACCOUNT/$CONTAINER/$NAME"
