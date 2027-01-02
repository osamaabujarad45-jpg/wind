#!/usr/bin/env bash
# Remote half of test.ps1. Only run in its private Docker cloud sandbox archive.
set -euo pipefail
die() { echo "Wind setup failed: $*" >&2; exit 2; }
[[ -n ${SSH_CONNECTION:-} && -f source.tar ]] || die 'use test.ps1 over SSH'
case "$PWD" in
  /tmp/wind-check.????????|"$HOME"/workspace/wind-check.????????) ;;
  *) die 'use test.ps1 over SSH' ;;
esac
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
[[ -x "$HOME/node24/bin/node" ]] || die "expected prepared Node 24.12.0 runtime at $HOME/node24/bin/node"
[[ $(node -v) == v24.12.0 ]] || die 'expected Node 24.12.0'
# Reuse an approved prepared tree only if its lockfile, registry tarball integrity and vendored overrides match. Build a
# symlink farm instead of copying node_modules, because prepared Expo trees include native build output that can exhaust
# the cloud tmpfs.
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
deps=$(realpath -e "$(find_prepared_root)")
deps_node_modules=$(realpath -e "$deps/node_modules")
[[ -d "$deps/vendor" ]] || die "prepared dependency root has no vendor tree: $deps"
diff -qr vendor "$deps/vendor" >/dev/null || die "prepared vendor tree differs from the candidate"
find_reference_root() {
  local selected candidate selected_real candidate_real
  selected=$1
  selected_real=$(realpath -e "$selected/node_modules")
  for candidate in "$HOME"/workspace/* "$HOME"/workspace/*/*; do
    [[ -f "$candidate/package-lock.json" && -d "$candidate/node_modules" ]] || continue
    cmp -s package-lock.json "$candidate/package-lock.json" || continue
    candidate_real=$(realpath -e "$candidate/node_modules")
    [[ "$candidate_real" == "$selected_real" ]] && continue
    # A second prepared tree is useful only when it is byte-identical. Older
    # workspaces can share the lockfile while carrying a different valid tree.
    # Let the locked npm tarball checks below remain authoritative in that case.
    if diff -qr --exclude=.package-lock.json --exclude=.bin "$selected/node_modules" "$candidate/node_modules" >/dev/null 2>&1; then
      printf '%s' "$candidate"
      return
    fi
  done
}
reference=$(find_reference_root "$deps" || true)
mkdir node_modules
for package in "$deps"/node_modules/*; do
  [[ -e "$package" || -L "$package" ]] || continue
  name=${package##*/}
  if [[ "$name" == @* ]]; then
    mkdir "node_modules/$name"
    for scoped in "$package"/*; do
      [[ -e "$scoped" || -L "$scoped" ]] || continue
      ln -s "$scoped" "node_modules/$name/${scoped##*/}"
    done
  else
    ln -s "$package" "node_modules/$name"
  fi
done
[[ -e "$deps/node_modules/.bin" || -L "$deps/node_modules/.bin" ]] && ln -s "$deps/node_modules/.bin" node_modules/.bin
# Verify every lockfile link resolves to the same vendored path in the prepared tree. Nested links remain inside the
# prepared package symlinks, so the candidate's matching vendor tree is the only source of dependency bytes. For every
# applicable registry package whose tarball is present in npm's content-addressed cache, verify its lockfile sha512 blob
# and compare the active package tree with that tarball. A missing cache entry is reported as an evidence gap instead of
# being silently treated as verified. The prepared tree is still checked for lockfile versions and required packages.
DEPS_ROOT="$deps" REF_DEPS_ROOT="$reference" node --input-type=module <<'NODE'
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const deps = process.env.DEPS_ROOT;
const reference = process.env.REF_DEPS_ROOT;
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const links = Object.entries(packages).filter(([, entry]) => entry.link);
const digest = path => {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) return `link:${readlinkSync(path)}`;
  if (stat.isFile()) return `file:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
  if (stat.isDirectory()) return `dir:${readdirSync(path).filter(name => name !== 'node_modules').sort().map(name => `${name}=${digest(join(path, name))}`).join('|')}`;
  throw new Error(`unsupported prepared dependency entry ${path}`);
};
const applicable = entry => {
  const os = entry.os ?? [], cpu = entry.cpu ?? [];
  return (!os.length || os.includes(process.platform)) && (!cpu.length || cpu.includes(process.arch));
};
const cacheRoot = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE || join(process.env.HOME, '.npm');
const cachePath = integrity => {
  const [algorithm, encoded] = String(integrity).split('-', 2);
  assert.equal(algorithm, 'sha512', `unsupported dependency integrity algorithm ${algorithm}`);
  const hex = Buffer.from(encoded, 'base64').toString('hex');
  return join(cacheRoot, '_cacache', 'content-v2', algorithm, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
};
const sha512 = path => {
  const hash = createHash('sha512');
  hash.update(readFileSync(path));
  return hash.digest('base64');
};
const registry = Object.entries(packages).filter(([path, entry]) => path.startsWith('node_modules/') && !entry.link && entry.integrity && applicable(entry));
let optionalAbsent = 0;
if (reference) {
  execFileSync('diff', ['-qr', '--exclude=.package-lock.json', '--exclude=.bin', join(deps, 'node_modules'), join(reference, 'node_modules')], { stdio: 'inherit' });
}
const unpack = mkdtempSync(join(tmpdir(), 'wind-dependency-integrity-'));
let cachedCount = 0;
const uncached = [];
try {
  for (const [path, entry] of registry) {
    const actual = join(deps, path);
    if (!existsSync(actual)) {
      if (entry.optional) { optionalAbsent++; continue; }
      throw new Error(`prepared dependency is missing ${path}`);
    }
    const cached = cachePath(entry.integrity);
    const packageJson = JSON.parse(readFileSync(join(actual, 'package.json'), 'utf8'));
    assert.equal(packageJson.version, entry.version, `prepared package version mismatch ${path}`);
    if (!existsSync(cached)) {
      uncached.push(path);
      continue;
    }
    assert.equal(sha512(cached), entry.integrity.slice('sha512-'.length), `cached tarball integrity mismatch ${path}`);
    const packageRoot = mkdtempSync(join(unpack, 'entry-'));
    try {
      execFileSync('tar', ['-xzf', cached, '-C', packageRoot, '--no-same-owner', '--no-same-permissions']);
      const roots = readdirSync(packageRoot).filter(name => existsSync(join(packageRoot, name, 'package.json')));
      assert.equal(roots.length, 1, `locked tarball has no unique package root ${path}`);
      const extracted = join(packageRoot, roots[0]);
      assert.equal(digest(actual), digest(extracted), `prepared package bytes differ from locked tarball ${path}`);
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
    }
    cachedCount++;
  }
} finally {
  rmSync(unpack, { recursive: true, force: true });
}
for (const [path, entry] of links) {
  const target = path.endsWith('/node-forge') ? 'vendor/node-forge' : entry.resolved;
  assert.match(target, /^vendor\/[\w-]+$/);
  const actual = realpathSync(join(deps, path));
  const expected = realpathSync(join(deps, target));
  assert.equal(digest(actual), digest(expected), `prepared vendor bytes differ ${path}`);
  assert.equal(resolve(target).startsWith(resolve('vendor') + '/'), true, `unsafe vendor link ${path}`);
}
const requiredRegistry = registry.length - optionalAbsent;
console.log('Verified vendor links:', links.length, '| registry packages:', registry.length, '| required packages:', requiredRegistry, '| cached tarballs:', cachedCount,
  '| uncached tarballs:', uncached.length, '| optional packages absent:', optionalAbsent,
  '| accounted:', cachedCount + uncached.length + optionalAbsent, '| independent dependency tree:', reference || 'hidden npm lock',
  '| dependency symlink farm:', deps);
if (uncached.length) {
  console.warn(`WARNING dependency tarball cache incomplete: ${uncached.length}/${requiredRegistry} packages were not independently byte-verified`,
    uncached.slice(0, 12).join(', '), uncached.length > 12 ? '…' : '');
}
NODE
echo "Node $(node -v) | dependencies $deps | $(sha256sum package-lock.json)"
export TMPDIR="$PWD/.tmp"
mkdir "$TMPDIR"
native_dependency_mounts=(-v "$deps:$deps:ro")
if [[ "$deps_node_modules" != "$deps/node_modules" ]]; then
  native_dependency_mounts+=(-v "$deps_node_modules:$deps_node_modules:ro")
fi
native_gradle_mount=(--tmpfs /gradle:rw,size=2g)
if [[ -n ${WIND_GRADLE_ROOT:-} ]]; then
  gradle=$(realpath -m "$WIND_GRADLE_ROOT")
  mkdir -p "$gradle"
  native_gradle_mount=(-v "$gradle:/gradle")
fi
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
  local storage=2g memory=3g
  # Persistence runs both the current schema and the legacy HTTP corpus.
  # The tmpfs counts against the container's memory limit.
  if [[ $suite == persistence ]]; then storage=4g; memory=5g; fi
  if [[ $major == 16 ]]; then image=16-3.4; data=/var/lib/postgresql/data; fi
  export WIND_TEST_PG_BIN="/usr/lib/postgresql/$major/bin"
  for tool in pg_dump pg_restore psql; do
    [[ $("$WIND_TEST_PG_BIN/$tool" --version) == *" $major."* ]] || die "$tool major must be $major"
  done
  password=$(openssl rand -hex 20)
  pg=$(docker run -d --pull=never --label "wind.run=${PWD##*/}" --cpus=2 --memory="$memory" --shm-size=1g \
    --tmpfs "$data:rw,size=$storage" -p 127.0.0.1::5432 \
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
    tiles)
      # Generated maps are release/QA artifacts. Only the checkout and build intermediates are transient.
      output=$(mktemp -d "$HOME/gate-logs/maps.XXXXXXXX")
      echo "Map artifacts: $output"
      timeout -k 30s 60m node scripts/build-wb-tiles.mjs --output="$output/release" --fixtures="$output/qa"
      run node tests/map-camera-archive.mjs "$output/release" "$output/qa/cameras"
      echo "Pass WIND_TILES_DIR=$output/qa/overview (unit, scenarios, web-speed, android-browser) or WIND_TILES_DIR=$output/qa/cameras (screens)"
      ;;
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
        -e PATH=/node24/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
        -v "$PWD:/app" -v "$HOME/node24:/node24:ro" "${native_dependency_mounts[@]}" "${native_gradle_mount[@]}" -w /app --entrypoint bash wind-c74-android:node24 \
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
