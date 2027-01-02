#!/bin/bash
# Build a Wind API release tree in the cloud sandbox from a synced workspace (docs/operations/deploy.md, 16 November host).
# It mirrors the Dockerfile: production web export, runtime dependency closure, then the deploy.md assembly.
# Usage: WIND_API_HOST=<public host> WIND_TILES_DIR=<verified release> bash infra/vm-israel/build-release.sh <workspace> <label>
# Output: /home/agent/releases/wind-<label>.tar.gz plus its .sha256 file. It never touches the workspace's node_modules.
set -euo pipefail
# Docker and the VM package identical script bytes. Only the HTML URL changes.
stage_guide() {
  node --input-type=module - "$1" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const web = process.argv[2];
const source = readFileSync(web + '/install.js');
const publisher = readFileSync('infra/vm-israel/publish-apk.sh', 'utf8');
const pins = publisher.match(/^SIGNER=.*$/gm);
const signer = pins?.length === 1 && pins[0].match(/^SIGNER=([0-9a-f]{64})$/)?.[1];
if (!signer || !source.toString().split(/\r?\n/).includes(`const APK_SIGNER = '${signer}';`)) {
  throw new Error('APK signer pin mismatch');
}
const html = web + '/install.html';
const page = readFileSync(html, 'utf8');
const urls = page.match(/\/install\.js\?v=[\w.-]+/g);
if (urls?.length !== 1) throw new Error('Unexpected install guide script URL');
const hash = createHash('sha256').update(source).digest('hex');
writeFileSync(html, page.replace(urls[0], '/install.js?v=' + hash));
NODE
}
if [[ ${1:-} == --stage-guide ]]; then
  stage_guide "${2:?web export directory}"
  exit 0
fi

WS=${1:?workspace}; LABEL=${2:-candidate}
API_HOST=${WIND_API_HOST:?public API host name, e.g. windapp-ps.israelcentral.cloudapp.azure.com}
export PATH=/home/agent/node24/bin:$PATH
OUT=/home/agent/releases
STAGE=""
DB=""
DRY_PID=""
DRY_STARTED=0
cleanup() {
  local rc=$?
  set +e
  if [ -n "$DRY_PID" ] && kill -0 "$DRY_PID" 2>/dev/null; then
    kill "$DRY_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$DRY_PID" 2>/dev/null || break
      sleep 0.2
    done
    kill -KILL "$DRY_PID" 2>/dev/null || true
    wait "$DRY_PID" 2>/dev/null || true
  fi
  [ -z "$DB" ] || rm -f "$DB" "$DB"-wal "$DB"-shm
  [ -z "$STAGE" ] || rm -rf "$STAGE"
  rm -f /tmp/wind-release-export.log
  if [ "$DRY_STARTED" -eq 1 ]; then
    rm -f /tmp/wind-release-dry.log /tmp/wind-release-dry.pid /tmp/wind-release-ready.json /tmp/wind-release-report.log
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
STAGE=$(mktemp -d /tmp/wind-release-XXXXXX)
mkdir -p "$OUT"
cd "$WS"
TILES=$(realpath -e -- "${WIND_TILES_DIR:?set WIND_TILES_DIR to the verified West Bank release directory}")
node server/map-release.ts "$TILES" >/dev/null
rm -rf dist api-runtime
EXPO_PUBLIC_API_URL=https://$API_HOST EXPO_PUBLIC_SUPPORT_WHATSAPP=972597127547 WIND_RELEASE=1 WIND_LOCAL_TEST=0 \
  NODE_ENV=production EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1 EXPO_UNSTABLE_TREE_SHAKING=1 \
  NODE_OPTIONS=--max-old-space-size=3072 npx expo export --platform web --clear --output-dir dist >/tmp/wind-release-export.log 2>&1 \
  || { tail -30 /tmp/wind-release-export.log; exit 1; }
node scripts/runtime-dependencies.mjs api-runtime
T="$STAGE/windapi"; mkdir -p "$T"
cp -a server "$T/server"
cp -a api-runtime/src "$T/src"
cp -a api-runtime/node_modules "$T/node_modules"
# The export contains only the CI overview. Never ship it, even beside a valid manifest.
rm -rf -- dist/tiles
cp -a dist "$T/web"
node server/map-release.ts "$TILES" "$T/web/tiles"
unset WIND_TILES_DIR # dry-run the packaged files, independent of the source directory
stage_guide "$T/web"
cp assets/icon.png "$T/web/wind-icon.png"
install -m 755 infra/vm-israel/backup.sh "$T/backup.sh" # run by the unprivileged service user; writes the API's last-ok marker
install -m 755 infra/vm-israel/restore.sh "$T/restore.sh" # shipped with each release: sudo bash /opt/windapi/restore.sh <file>
mkdir "$T/scripts"; install -m 644 scripts/shift-reconcile.mjs "$T/scripts/" # the end-of-shift cash report, read-only (docs/operations/deploy.md)
# A release never carries secrets or local databases.
# -print -quit, not `| grep -q`: under pipefail a SIGPIPE'd find made the pipeline fail and the guard pass (Haiku PR #98 M-1).
if [ -n "$(find "$T" \( -name '.env' -o -name '.env.*' -o -name '*.db' -o -name '*.sqlite*' -o -name '*.pem' -o -name '*.key' \) -print -quit)" ]; then
  echo "secret or database file in release tree" >&2; exit 1; fi
# The packaged API must start on its own: a throwaway database on a spare port, parcel only, as production runs.
DB=$(mktemp /tmp/wind-release-db-XXXXXX); rm -f "$DB"
# Only the dry run may answer on :4010, and $! is the node process itself, not a subshell (Haiku PR #98 L-4).
if [ "$(curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:4010/ || true)" != "000" ]; then echo "port 4010 is already in use" >&2; exit 1; fi # any answer, even 503
cd "$T"
DRY_STARTED=1
NODE_ENV=production PORT=4010 HOST=127.0.0.1 DB_PATH="$DB" WEB_ROOT="$T/web" TZ=Asia/Hebron WIND_ENABLED_SERVICES=parcel \
  WIND_DRIVER_PRESENCE=off WIND_IDENTITY_MODE=operator-verified SUPPORT_CONTACT=+972597127547 WIND_TRUST_PROXY=1 WIND_PUSH_SUBJECT=https://$API_HOST \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning server/main.ts >/tmp/wind-release-dry.log 2>&1 &
DRY_PID=$!
echo "$DRY_PID" >/tmp/wind-release-dry.pid
cd "$WS"
ok=0; for i in $(seq 1 40); do if curl -fsS http://127.0.0.1:4010/api/ready >/tmp/wind-release-ready.json 2>/dev/null; then ok=1; break; fi; sleep 1; done
web=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4010/ || true)
# The packaged cash report must load its own files and read the packaged schema.
report=0; [ $ok -eq 0 ] || node --disable-warning=ExperimentalWarning "$T/scripts/shift-reconcile.mjs" --db "$DB" >/tmp/wind-release-report.log 2>&1 || report=$?
kill "$DRY_PID" 2>/dev/null || true; sleep 1; rm -f "$DB" "$DB"-wal "$DB"-shm
[ $ok -eq 1 ] || { echo "dry run did not become ready"; tail -30 /tmp/wind-release-dry.log; exit 1; }
[ $report -eq 0 ] || { echo "packaged cash report failed"; cat /tmp/wind-release-report.log; exit 1; }
echo "dry run ready: $(cat /tmp/wind-release-ready.json) web=$web"
[ "$web" = 200 ] || { echo "web root did not answer 200"; exit 1; }
# Installation takes root ownership. The service must still traverse the tree and read
# the runtime and web bundle when the builder used a private umask.
tar --mode='u+rwX,go+rX,go-w' -C "$STAGE" -czf "$OUT/wind-$LABEL.tar.gz" windapi
( cd "$OUT" && sha256sum "wind-$LABEL.tar.gz" > "wind-$LABEL.tar.gz.sha256" && cat "wind-$LABEL.tar.gz.sha256" )
rm -rf "$STAGE" dist api-runtime
echo "release $OUT/wind-$LABEL.tar.gz for https://$API_HOST"
