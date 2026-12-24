#!/bin/bash
# Restore drill for the Israel Central host: sudo bash restore-drill.sh <copy> <blob-name> [<photo-archive>]
# Proves that an OFF-HOST backup restores and serves, without touching /data, the live API or ingress (NFR-06).
# The VM's identity may only create backup blobs (role "Wind backup blob creator"), so the operator fetches the copy:
#   az storage blob list --account-name windbak46bd7fea -c wind-backups --auth-mode login --prefix wind-<yyyymmdd> --query "[].name" -o tsv
#   az storage blob download --account-name windbak46bd7fea -c wind-backups --auth-mode login -n <blob-name> -f wind-drill.db
#   scp wind-drill.db windadmin@<host>:/home/windadmin/   (then delete the local copy)
# Fetch the shop photos the same way: the newest wind-media-<stamp>.tar at or before the copy's hour (photos are sent only when they change).
# The drill then:
# 1. checks the copy (quick_check, foreign keys, the Wind tables) and compares its row counts with the live database, opened read-only;
# 2. starts the installed release as the service user on 127.0.0.1:4011 against a private copy, with every push registration
#    removed and no provider settings (the same isolation as the installer's dry run), and waits for /api/ready;
# 3. prints the observed RPO (age of the blob, from its UTC name) and the restore time (checks + ready; add the download),
#    then deletes its private copy. It takes no database lock and changes nothing outside its own temp dir.
# When the copy names shop photos the archive is required: the drill unpacks it beside the copy and checks every named photo
# against its SHA-256 name.
# A real restore is restore.sh (docs/operations/restore.md).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root: sudo bash restore-drill.sh <copy> <blob-name>" >&2; exit 1; }
SRC=$(realpath -s -- "${1:?copy of an off-host backup}"); NEWEST=${2:?its blob name, wind-<yyyymmdd>T<hhmmss>Z.db}
PHOTO_TAR=${3:+$(realpath -s -- "$3")}
cd / # the service user's commands never start in a directory it cannot read
[[ "$NEWEST" =~ ^wind-[0-9]{8}T[0-9]{6}Z[.]db$ ]] || { echo "blob name must look like wind-20261129T150009Z.db" >&2; exit 1; }
[ -s "$SRC" ] || { echo "no such copy: $SRC" >&2; exit 1; }
[ -z "$PHOTO_TAR" ] || [ -s "$PHOTO_TAR" ] || { echo "no such photo archive: $PHOTO_TAR" >&2; exit 1; }
PORT=4011; REL=$(readlink -f /opt/windapi); LIVEDB=/data/wind.db
[ -f "$REL/server/main.ts" ] || { echo "no installed release at /opt/windapi" >&2; exit 1; }
[ "$(curl -s -o /dev/null -m 2 -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)" = 000 ] || { echo "port $PORT is in use" >&2; exit 1; }

START=$(date +%s%N)
WORK=$(mktemp -d /tmp/wind-drill.XXXXXXXX); PID="" # a fixed parent, whatever TMPDIR says
# $PID is the sudo wrapper; whatever still listens on the drill port is ours too (the port was free at the start).
cleanup() {
  [ -z "$PID" ] || { kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; }
  fuser -k -TERM "$PORT/tcp" >/dev/null 2>&1 || true
  case "$WORK" in /tmp/wind-drill.????????) rm -rf -- "$WORK" ;; esac
}
trap cleanup EXIT
chmod 700 "$WORK"; chown wind:wind "$WORK"
install -m 600 -o wind -g wind "$SRC" "$WORK/wind.db"
STAMP=${NEWEST#wind-}; STAMP=${STAMP%.db}
TAKEN=$(date -u -d "${STAMP:0:4}-${STAMP:4:2}-${STAMP:6:2} ${STAMP:9:2}:${STAMP:11:2}:${STAMP:13:2}" +%s)
BYTES=$(stat -c %s "$WORK/wind.db")

# Checks on the copy, then its counts beside the live database's (both opened read-only by the service user).
CHECK=$(sudo -u wind env COPY="$WORK/wind.db" LIVE="$LIVEDB" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const tables = ['users', 'orders', 'cash_entries', 'security_events', 'merchants', 'sessions'];
const counts = db => Object.fromEntries(tables.map(t => [t, db.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n]));
const copy = new DatabaseSync(process.env.COPY, { readOnly: true });
const quick = Object.values(copy.prepare('PRAGMA quick_check').get())[0];
const fk = copy.prepare('PRAGMA foreign_key_check').all().length;
const restored = counts(copy); copy.close();
const live = new DatabaseSync(process.env.LIVE, { readOnly: true });
const now = counts(live); live.close();
if (quick !== 'ok' || fk !== 0) { console.error(JSON.stringify({ quick, fk })); process.exit(1); }
console.log(JSON.stringify({ quick, foreignKeyViolations: fk, restored, live: now }));")
PHOTOS=0
if [ -z "$PHOTO_TAR" ]; then
  # A copy that names photos is not restorable without them, so the drill cannot pass by leaving them out.
  sudo -u wind env COPY="$WORK/wind.db" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.COPY, { readOnly: true });
const n = db.prepare(\"SELECT 1 FROM sqlite_master WHERE name = 'merchant_media'\").get() ? db.prepare('SELECT COUNT(*) AS n FROM merchant_media').get().n : 0; db.close();
if (n) { console.error('this copy names ' + n + ' shop photos: pass the newest wind-media archive at or before its time'); process.exit(1); }"
else
  install -d -m 700 -o wind -g wind "$WORK/media" # where the API started below looks for them: beside its database
  sudo -u wind tar --no-same-owner -C "$WORK/media" -xf - < "$PHOTO_TAR"
  PHOTOS=$(sudo -u wind env COPY="$WORK/wind.db" MEDIA="$WORK/media" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite'), { createHash } = require('node:crypto'), { readFileSync } = require('node:fs');
const db = new DatabaseSync(process.env.COPY, { readOnly: true });
const known = db.prepare(\"SELECT 1 FROM sqlite_master WHERE name = 'merchant_media'\").get() ? db.prepare('SELECT DISTINCT sha256, extension FROM merchant_media').all() : [];
db.close();
const bad = known.filter(p => { try { return createHash('sha256').update(readFileSync(process.env.MEDIA + '/' + p.sha256 + '.' + p.extension)).digest('hex') !== p.sha256; } catch { return true; } });
if (bad.length) { console.error('photos missing or damaged in the archive: ' + bad.length + ' of ' + known.length); process.exit(1); }
console.log(known.length);")
fi
# Like the installer's dry run, the copy's background jobs must not reach real people.
sudo -u wind env DB="$WORK/wind.db" /opt/node/bin/node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB);
db.exec('BEGIN; DELETE FROM push_subscriptions; DELETE FROM native_push_tokens; COMMIT'); db.close();"

. /etc/wind-api.env
cd "$REL"
sudo -u wind env -i PATH=/opt/node/bin:/usr/bin:/bin \
  NODE_ENV=production PORT=$PORT HOST=127.0.0.1 DB_PATH="$WORK/wind.db" TZ=Asia/Hebron WEB_ROOT="$REL/web" \
  SUPPORT_CONTACT="${SUPPORT_CONTACT:-}" WIND_PUSH_SUBJECT="${WIND_PUSH_SUBJECT:-}" WIND_TRUST_PROXY="${WIND_TRUST_PROXY:-}" \
  WIND_IDENTITY_MODE="${WIND_IDENTITY_MODE:-}" WIND_PROFILE_SWITCHING="${WIND_PROFILE_SWITCHING:-0}" \
  WIND_MIN_CLIENT_BUILD="${WIND_MIN_CLIENT_BUILD:-}" WIND_ENABLED_SERVICES="${WIND_ENABLED_SERVICES-parcel}" \
  /opt/node/bin/node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning server/main.ts > "$WORK/api.log" 2>&1 &
PID=$!
cd /
READY=""
for i in $(seq 1 90); do
  kill -0 "$PID" 2>/dev/null || break
  READY=$(curl -fsS -m 3 "http://127.0.0.1:$PORT/api/ready" 2>/dev/null) && break || READY=""; sleep 1
done
END=$(date +%s%N)
[ -n "$READY" ] || { echo "the restored copy did not become ready" >&2; tail -20 "$WORK/api.log" >&2; exit 1; }
printf '{"release":"%s","blob":"%s","bytes":%s,"rpoMinutes":%s,"rtoSeconds":%s,"photos":%s,"ready":%s,"check":%s}\n' \
  "$REL" "$NEWEST" "$BYTES" "$(( ($(date +%s) - TAKEN) / 60 ))" "$(( (END - START) / 1000000000 ))" "$PHOTOS" "$READY" "$CHECK"
