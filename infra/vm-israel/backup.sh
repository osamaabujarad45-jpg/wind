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
# 5. Shop photos live beside the database as /data/media/<sha256>.<jpg|webp> and never change once written. They are copied off the VM after the
#    database, so every photo the snapshot names is in the archive. One tar holds them all: it is sent when the set of files
#    changed since the last one, and at least weekly, because the container deletes blobs after 30 days.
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
find "$DIR" -maxdepth 1 \( -name '.wind-*.db.tmp' -o -name '.media-*.tmp' \) -mmin +60 -delete # left by a run that was killed (Sol recheck L4)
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
curl -fsS -m 300 -X PUT -T "$DIR/wind-$STAMP.db" -H @"$HDR" \
  "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/$NAME" -o /dev/null

PHOTOS=0
if [ -d "$MEDIA" ]; then
  LIST=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX")
  # Only finished files: an upload in progress has a dot name until it is complete.
  find "$MEDIA" -maxdepth 1 -type f -regextype posix-extended -regex '.*/[0-9a-f]{64}[.](jpg|webp)' -printf '%f\n' | LC_ALL=C sort > "$LIST"
  PHOTOS=$(wc -l < "$LIST")
fi
if [ "$PHOTOS" -gt 0 ]; then
  SET=$(sha256sum < "$LIST"); SET=${SET%% *}
  if [ "$(cat "$DIR/media-ok" 2>/dev/null || true)" != "$SET" ] || [ -n "$(find "$DIR/media-ok" -mmin +10080)" ]; then
    TAR=$(mktemp --suffix=.tmp "$DIR/.media-XXXXXX")
    tar --ignore-failed-read -C "$MEDIA" -cf "$TAR" -T "$LIST" # a photo its shop deletes meanwhile is skipped with a warning
    curl -fsS -m 900 -X PUT -T "$TAR" -H @"$HDR" \
      "https://$ACCOUNT.blob.core.windows.net/$CONTAINER/wind-media-$AT.tar" -o /dev/null
    printf '%s\n' "$SET" > "$DIR/media-ok"
    echo "shop photos copied off the VM: $PHOTOS -> $ACCOUNT/$CONTAINER/wind-media-$AT.tar"
  fi
fi
touch "$DIR/last-ok"
echo "backed up, verified and copied off the VM: wind-$STAMP.db -> $ACCOUNT/$CONTAINER/$NAME"
