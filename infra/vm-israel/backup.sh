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
# 5. Shop photos live beside the database as /data/media/<sha256>.<jpg|webp> and never change once written. They are read after the
#    snapshot, so every photo it names is in the archive, and sent before it. One tar holds them all: it is sent when the set of files changed since the last one, and at least weekly, because the
#    container deletes blobs after 30 days. When the photos cannot be sent the
#    database still is, but the backup counts as failed.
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
find "$DIR" -maxdepth 1 \( -name '.wind-*.db.tmp' -o -name '.media-*.tmp' \) -delete
STAMP=$(date +%F)
TMP=$(mktemp --suffix=.db.tmp "$DIR/.wind-XXXXXX") # empty: VACUUM INTO accepts an empty target
HDR=""; LIST=""; TAR=""
trap 'rm -f -- "$TMP" ${HDR:+"$HDR"} ${LIST:+"$LIST"} ${TAR:+"$TAR"}' EXIT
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
# Only finished files: an upload in progress has a dot name until it is complete.
photos() { find "$MEDIA" -maxdepth 1 -type f -regextype posix-extended -regex '.*/[0-9a-f]{64}[.](jpg|webp)' "$@"; }
list_photos() { photos -printf '%f\n' | LC_ALL=C sort > "$LIST" && SET=$(sha256sum < "$LIST") && SET=${SET%% *}; }
send_photos() { # called in a condition, where set -e does not act: every step checks itself
  local need
  [ -d "$MEDIA" ] && [ -n "$(photos -print -quit)" ] || return 0
  LIST=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX") && list_photos || return 1
  [ "$(cat "$DIR/media-ok" 2>/dev/null)" != "$SET" ] || [ -n "$(find "$DIR/media-ok" -mmin +10080)" ] || return 0
  # The archive waits on the database's own disk, so it is never allowed to fill it.
  need=$(photos -printf '%s\n' | awk '{ n += $1 + 1024 } END { printf "%.0f", n + 268435456 }') || return 1
  [ "$(df --output=avail -B1 "$DIR" | tail -1)" -gt "$need" ] || { echo "not enough free space beside the database for the photo archive" >&2; return 1; }
  TAR=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX") || return 1
  # A shop may delete a photo after the list was read: read it once more. A second failure is a photo that cannot be read.
  tar -C "$MEDIA" -cf "$TAR" -T "$LIST" || { list_photos && tar -C "$MEDIA" -cf "$TAR" -T "$LIST"; } || return 1
  curl -fsS -m 900 -X PUT -T "$TAR" -H @"$HDR" \
    "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/wind-media-$AT.tar" -o /dev/null || return 1
  rm -f -- "$TAR"; TAR=""
  printf '%s\n' "$SET" > "$DIR/media-ok" || return 1
  echo "shop photos copied off the VM: $(wc -l < "$LIST") -> $ACCOUNT/$CONTAINER/wind-media-$AT.tar"
}
PHOTOS=sent; send_photos || PHOTOS=failed # orders and money still leave the VM below
[ -z "$TAR" ] || { rm -f -- "$TAR"; TAR=""; }
curl -fsS -m 300 -X PUT -T "$DIR/wind-$STAMP.db" -H @"$HDR" \
  "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/$NAME" -o /dev/null
[ "$PHOTOS" = sent ] || { echo "the database was copied off the VM but the shop photos were not; last-ok not updated" >&2; exit 1; }
touch "$DIR/last-ok"
echo "backed up, verified and copied off the VM: wind-$STAMP.db -> $ACCOUNT/$CONTAINER/$NAME"
