#!/usr/bin/env bash
# Remote half of test.ps1. Only run in its private Docker cloud sandbox archive.
set -euo pipefail
die() { echo "Wind setup failed: $*" >&2; exit 2; }
[[ -n ${SSH_CONNECTION:-} && $PWD == /tmp/wind-check.???????? && -f source.tar ]] || die 'use test.ps1 over SSH'
revision=$1; shift
(( $# )) || die 'no suites requested'
if (( $# > 1 )) && [[ " $* " == *" native "* || " $* " == *" browser "* ]]; then
  die 'native and browser each need a separate archive'
fi
exec 9>"$HOME/.wind-test-device.lock"
flock -n 9 || die 'another Wind check owns this sandbox'
echo "revision $revision | workspace $PWD | suites $*"
docker info --format 'Docker {{.ServerVersion}} | CPUs {{.NCPU}} | memory {{.MemTotal}}'
docker ps --format '{{.Names}} {{.Image}} {{.Status}}'
df -h .; free -h
export PATH="$HOME/node24/bin:$PATH" BICEP_COMMAND="$HOME/bicep/bicep"
export CI=1 EXPO_NO_TELEMETRY=1 NODE_OPTIONS=--max-old-space-size=3072
[[ $(node -v) == v24.12.0 ]] || die 'expected Node 24.12.0'
# Reuse an approved prepared tree only if its lockfile matches. Copy writable caches privately.
find_prepared_root() {
  local candidate
  if [[ -n ${WIND_PREPARED_ROOT:-} ]]; then
    [[ -f "$WIND_PREPARED_ROOT/package-lock.json" && -d "$WIND_PREPARED_ROOT/node_modules" ]] || die "prepared dependency root is incomplete: $WIND_PREPARED_ROOT"
    cmp -s package-lock.json "$WIND_PREPARED_ROOT/package-lock.json" || die "prepared dependency lock mismatch at $WIND_PREPARED_ROOT"
    printf '%s' "$WIND_PREPARED_ROOT"
    return
  fi
  for candidate in "$HOME"/workspace/* "$HOME"/workspace/*/*; do
    if [[ -f "$candidate/package-lock.json" && -d "$candidate/node_modules" ]] && cmp -s package-lock.json "$candidate/package-lock.json"; then
      printf '%s' "$candidate"
      return
    fi
  done
  die 'no prepared dependency tree has the candidate package-lock.json'
}
if [[ $# == 1 && $1 == browser ]]; then
  # The browser worker has the matching Playwright image. No app dependencies or database needed.
  deps=$(find_prepared_root)
  mkdir node_modules
  for package in playwright playwright-core; do
    cp -a "$(realpath -e "$deps/node_modules/$package")" "node_modules/$package"
    node -e 'const p=process.argv[1]; require("node:assert/strict").equal(require("./"+p+"/package.json").version, require("./package-lock.json").packages[p].version)' "node_modules/$package"
  done
  version=$(node -p 'require("./node_modules/playwright/package.json").version')
  docker run --rm --init --pull=never --label "wind.run=${PWD##*/}" --network none --cpus=2 --memory=3g --shm-size=512m \
    -v "$PWD:/app:ro" -v "$HOME/node24:/node24:ro" -w /app "mcr.microsoft.com/playwright:v$version-noble" \
    timeout -k 10s 5m /node24/bin/node scripts/check-install-browsers.mjs
  exit
fi
[[ $("$BICEP_COMMAND" --version) == *'0.48.1'* ]] || die 'expected Bicep 0.48.1'
deps=$(find_prepared_root)
cp -a "$(realpath -e "$deps/node_modules")" node_modules
rm -rf -- "$PWD/node_modules/.cache"
# Both nested node-forge overrides use the same reviewed patch.
node --input-type=module <<'NODE'
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import assert from 'node:assert/strict';
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const links = Object.entries(packages).filter(([, entry]) => entry.link);
for (const [path, entry] of links) {
  const target = path.endsWith('/node-forge') ? 'vendor/node-forge' : entry.resolved;
  assert.match(target, /^vendor\/[\w-]+$/);
  const expected = resolve(target);
  mkdirSync(dirname(path), { recursive: true });
  rmSync(path, { recursive: true, force: true });
  symlinkSync(relative(dirname(resolve(path)), expected), path);
  assert.equal(realpathSync(path), expected, 'wrong vendor link ' + path);
}
console.log('Verified vendor links:', links.length);
NODE
echo "Node $(node -v) | dependencies $deps | $(sha256sum package-lock.json)"
export TMPDIR="$PWD/.tmp"
mkdir "$TMPDIR"
pg=
stop_pg() {
  if [[ -n $pg ]]; then
    docker rm -fv "$pg" >/dev/null
    pg=
  fi
  unset WIND_TEST_DATABASE_URL WIND_TEST_PG_BIN
}
trap stop_pg EXIT
trap 'exit 130' HUP INT TERM

start_pg() {
  local major=$1 image=18-3.6 data=/var/lib/postgresql password port version
  if [[ $major == 16 ]]; then image=16-3.4; data=/var/lib/postgresql/data; fi
  export WIND_TEST_PG_BIN="/usr/lib/postgresql/$major/bin"
  for tool in pg_dump pg_restore psql; do
    [[ $("$WIND_TEST_PG_BIN/$tool" --version) == *" $major."* ]] || die "$tool major must be $major"
  done
  password=$(openssl rand -hex 20)
  pg=$(docker run -d --pull=never --label "wind.run=${PWD##*/}" --cpus=2 --memory=3g --shm-size=1g \
    --tmpfs "$data:rw,size=2g" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=fastship_test -e POSTGRES_DB=fastship_test -e POSTGRES_PASSWORD="$password" \
    "postgis/postgis:$image" -c max_connections=300 -c fsync=off)
  port=$(docker port "$pg" 5432/tcp)
  [[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]] || die 'expected an isolated loopback port'
  export WIND_TEST_DATABASE_URL="postgresql://fastship_test:$password@$port/fastship_test"
  for i in {1..90}; do
    if version=$("$WIND_TEST_PG_BIN/psql" "$WIND_TEST_DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 \
      -c "SELECT current_setting('server_version_num')::int / 10000, postgis_lib_version()" 2>/dev/null); then
      [[ $version == "$major|${image#*-}."* ]] || die "wrong database $version"
      echo "PostgreSQL|PostGIS $version | $port | $("$WIND_TEST_PG_BIN/pg_dump" --version)"
      return
    fi
    sleep 1
  done
  die "PostGIS $image not ready"
}

run() { timeout -k 15s 40m taskset -c 0-2 "$@"; }
for suite in "$@"; do
  echo "Starting $suite $(date -u +%FT%TZ)"
  case $suite in
    typecheck) run npm run typecheck ;;
    lint) run npm run lint ;;
    unit) start_pg 18; run npm test ;;
    contracts) start_pg 18; run npm run test:contracts ;;
    persistence) start_pg 18; run npm run test:persistence ;;
    parity)
      start_pg 16
      for test in pg-dialect pg-contracts pg-cash pg-claims pg-shop pg-order-recipient pg-import ride-lifecycle dispatch eligibility ledger payments; do
        run node "tests/$test.mjs"
        echo "PASS pg16 $test"
      done ;;
    export)
      run env EXPO_PUBLIC_API_URL=https://windapp-ps.israelcentral.cloudapp.azure.com \
        EXPO_PUBLIC_SUPPORT_WHATSAPP=972597127547 WIND_RELEASE=1 WIND_LOCAL_TEST=0 NODE_ENV=production \
        EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1 EXPO_UNSTABLE_TREE_SHAKING=1 \
        node node_modules/expo/bin/cli export --platform web --max-workers 1 --output-dir .expo/web
      run node scripts/check-retired-hosts.mjs .expo/web ;;
    native)
      if docker image inspect wind-c74-android:node24 >/dev/null 2>&1; then
        # The worker's own Gradle cache: a fresh one fills its disk, and one in memory gets the build killed.
        gradle=${WIND_GRADLE_CACHE:-$HOME/workspace/wind-apk-b606ac66-gradle}
        [[ -d $gradle/caches ]] || die "no Gradle cache at $gradle"
        # The container runs as root for that cache, so it hands the workspace back for cleanup.
        run docker run --rm --pull=never --label "wind.run=${PWD##*/}" --cpus=3 --memory=5600m \
          -e EXPO_PUBLIC_API_URL=https://windapp-ps.israelcentral.cloudapp.azure.com -e GRADLE_USER_HOME=/gradle -e OWNER="$(id -u):$(id -g)" \
          -e WIND_GRADLE_JVMARGS='-Xmx1670m -XX:MaxMetaspaceSize=640m -XX:+UseSerialGC' \
          -v "$PWD:/app" -v "$gradle:/gradle" -w /app --entrypoint bash wind-c74-android:node24 \
          -c 'trap "chown -R $OWNER /app" EXIT; bash scripts/check-native-projects.sh --compile-android'
      else
        run env EXPO_PUBLIC_API_URL=https://windapp-ps.israelcentral.cloudapp.azure.com \
          bash scripts/check-native-projects.sh --compile-android
      fi ;;
    platform)
      for test in native-runtime phone-evidence theme-context deployment perf-and-ios-pwa; do
        run node "tests/$test.test.mjs"
      done ;;
    browser) die "run browser separately on the Playwright worker" ;;
    *) die "unknown suite $suite" ;;
  esac
  stop_pg
  echo "PASS $suite $(date -u +%FT%TZ)"
done
