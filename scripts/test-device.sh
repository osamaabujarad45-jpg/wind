#!/usr/bin/env bash
# Remote half of test.ps1. Only run in its private Docker cloud sandbox archive.
set -euo pipefail
die() { echo "Wind setup failed: $*" >&2; exit 2; }
[[ -n ${SSH_CONNECTION:-} && -f source.tar && ( $PWD == /tmp/wind-check.???????? || $PWD == "$HOME"/workspace/wind-check.???????? ) ]] || die 'use test.ps1 over SSH'
revision=$1; shift
(( $# )) || die 'no suites requested'
if (( $# > 1 )) && [[ " $* " == *" native "* || " $* " == *" browser "* ]]; then
  die 'native and browser each need a separate archive'
fi
exec 9>"$HOME/.wind-test-device.lock"
flock -n 9 || die 'another Wind check owns this sandbox'
# The caller already verified and unpacked this job's archive. Keep the media suite's free-space reserve intact.
rm -- source.tar
echo "revision $revision | workspace $PWD | suites $*"
docker info --format 'Docker {{.ServerVersion}} | CPUs {{.NCPU}} | memory {{.MemTotal}}'
docker ps --format '{{.Names}} {{.Image}} {{.Status}}'
df -h .; free -h
export PATH="$HOME/node24/bin:$PATH" BICEP_COMMAND="$HOME/bicep/bicep"
export CI=1 EXPO_NO_TELEMETRY=1 NODE_OPTIONS=--max-old-space-size=3072
[[ $(node -v) == v24.12.0 ]] || die 'expected Node 24.12.0'
# Reuse an approved prepared tree only if its lockfile matches. Copy writable caches privately.
# A tree can carry the right lockfile and still miss packages, so compare every installed version too.
installed_matches() {
  node - "$1" <<'NODE'
const { readFileSync } = require('node:fs');
const root = process.argv[2];
const wrong = Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages).filter(([path, entry]) => {
  if (!path || entry.link || !entry.version || !path.startsWith('node_modules/')) return false;
  try { return JSON.parse(readFileSync(`${root}/${path}/package.json`, 'utf8')).version !== entry.version; } catch { return !entry.optional; }
});
if (wrong.length) { console.error(`Skipping ${root}: ${wrong.length} packages missing or at another version`); process.exit(1); }
NODE
}
# The browser suite copies only Playwright and checks its versions itself, so it passes "partial".
find_prepared_root() {
  local candidate
  if [[ -n ${WIND_PREPARED_ROOT:-} ]]; then
    [[ -f "$WIND_PREPARED_ROOT/package-lock.json" && -d "$WIND_PREPARED_ROOT/node_modules" ]] || die "prepared dependency root is incomplete: $WIND_PREPARED_ROOT"
    cmp -s package-lock.json "$WIND_PREPARED_ROOT/package-lock.json" || die "prepared dependency lock mismatch at $WIND_PREPARED_ROOT"
    [[ ${1:-} == partial ]] || installed_matches "$WIND_PREPARED_ROOT" || die "prepared dependencies are incomplete at $WIND_PREPARED_ROOT"
    printf '%s' "$WIND_PREPARED_ROOT"
    return
  fi
  for candidate in "$HOME"/workspace/* "$HOME"/workspace/*/*; do
    if [[ -f "$candidate/package-lock.json" && -d "$candidate/node_modules" ]] && cmp -s package-lock.json "$candidate/package-lock.json" \
      && if [[ ${1:-} == partial ]]; then [[ -d $candidate/node_modules/playwright && -d $candidate/node_modules/playwright-core ]]; else installed_matches "$candidate"; fi; then
      printf '%s' "$candidate"
      return
    fi
  done
  die 'no prepared dependency tree has the candidate package-lock.json'
}
if [[ $# == 1 && $1 == browser ]]; then
  # The browser worker has the matching Playwright image. No app dependencies or database needed.
  deps=$(find_prepared_root partial)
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
if [[ " $* " == *' unit '* ]]; then
  [[ $("$BICEP_COMMAND" --version) == *'0.48.1'* ]] || die 'expected Bicep 0.48.1'
fi
if [[ " $* " == *' native '* ]]; then
  docker image inspect wind-c74-android:node24 >/dev/null 2>&1 || die 'this worker has no wind-c74-android:node24 image'
  # Wind's own Gradle cache on this worker: a fresh one fills its disk, and one in memory gets the build killed.
  # Every Wind Android build uses it from a root container, one at a time.
  gradle=${WIND_GRADLE_CACHE:-$HOME/workspace/wind-apk-b606ac66-gradle}
  [[ -d $gradle/caches ]] || die "no Gradle cache at $gradle"
  # A long-lived QA API can share the image without touching Gradle. Only builders mount the cache.
  others=$(docker ps --format '{{.Names}}' --filter volume=/gradle)
  [[ -z $others ]] || die "another Android build is running: $others"
  free_kib=$(df --output=avail -k . | tail -n 1)
  (( free_kib >= 6 * 1024 * 1024 )) || die "the Android build needs 6 GiB free at $PWD, found $free_kib KiB"
fi
deps=$(find_prepared_root)
mkdir node_modules
# Android builds leave root-owned output inside packages; none of it is a dependency.
tar -C "$(realpath -e "$deps/node_modules")" --exclude='./.cache' --exclude='*/android/build' --exclude='*/android/.cxx' -cf - . | tar -C node_modules -xf -
# Both nested node-forge overrides use the same reviewed patch.
node --input-type=module <<'NODE'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import assert from 'node:assert/strict';
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const modules = realpathSync('node_modules');
assert.equal(modules, resolve('node_modules'), 'node_modules must be a private copy');
const links = Object.entries(packages).filter(([, entry]) => entry.link);
for (const [path, entry] of links) {
  const target = path.endsWith('/node-forge') ? 'vendor/node-forge' : entry.resolved;
  assert.match(target, /^vendor\/[\w-]+$/);
  const expected = resolve(target);
  // A linked parent would send the writes below into another checkout.
  assert.ok(path.startsWith('node_modules/') && !path.includes('..'), 'unexpected link path ' + path);
  let parent = dirname(path);
  while (!existsSync(parent)) parent = dirname(parent);
  assert.equal(realpathSync(parent), resolve(parent), 'linked parent of ' + path);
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
      # Root owns what the build writes. Hand it back even after a kill, or the workspace cannot be deleted.
      hand_back() {
        local status=$? ids
        trap - EXIT
        if ! ids=$(docker ps -aq --filter "label=wind.run=${PWD##*/}"); then
          status=1
          ids=
        fi
        if [[ -n $ids ]]; then docker rm -f $ids >/dev/null || status=1; fi
        docker run --rm --pull=never --label "wind.run=${PWD##*/}" --cpus=1 --memory=512m -v "$PWD:/app" --entrypoint find wind-c74-android:node24 \
          /app -xdev -uid 0 -exec chown -h "$(id -u):$(id -g)" {} + || status=1
        exit "$status"
      }
      trap hand_back EXIT
      trap 'exit 143' HUP INT TERM
      run docker run --rm --pull=never --label "wind.run=${PWD##*/}" --cpus=3 --memory=5600m \
        -e EXPO_PUBLIC_API_URL=https://windapp-ps.israelcentral.cloudapp.azure.com -e GRADLE_USER_HOME=/gradle \
        -e WIND_GRADLE_JVMARGS='-Xmx1670m -XX:MaxMetaspaceSize=640m -XX:+UseSerialGC' \
        -v "$PWD:/app" -v "$gradle:/gradle" -w /app --entrypoint bash wind-c74-android:node24 \
        scripts/check-native-projects.sh --compile-android ;;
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
