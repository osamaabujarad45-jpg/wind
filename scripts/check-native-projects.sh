#!/usr/bin/env bash
# Run last, in a disposable checkout. Prebuild can change package.json.
set -euo pipefail
if [[ $# -gt 1 || ( $# -eq 1 && ${1:-} != --compile-android ) ]]; then
  echo 'Expected no argument or --compile-android' >&2; exit 2
fi
[[ ! -e android && ! -e ios ]] || { echo 'Native checks need a fresh archive' >&2; exit 2; }
: "${EXPO_PUBLIC_API_URL:?Set the public API origin}"
export WIND_APP_FLAVOR=consumer WIND_RELEASE=1 WIND_LOCAL_TEST=0 EXPO_NO_TELEMETRY=1
node node_modules/expo/bin/cli prebuild --platform all --no-install
trap 'echo "Native check failed on line $LINENO: $BASH_COMMAND" >&2' ERR
test -s android/app/src/main/AndroidManifest.xml
grep -E "^[[:space:]]*applicationId[[:space:]]+['\"]ps\.wind\.app['\"][[:space:]]*$" android/app/build.gradle
grep -E 'PRODUCT_BUNDLE_IDENTIFIER[[:space:]]*=[[:space:]]*"?ps\.wind\.app"?;' ios/*.xcodeproj/project.pbxproj
test -s ios/Wind/Info.plist
echo 'PASS Android and iOS project generation (no iOS compilation or installation)'
if [[ ${1:-} == --compile-android ]]; then
  # A small worker sets WIND_GRADLE_JVMARGS. CI keeps the project's own memory settings.
  (cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --max-workers=1 --no-daemon --no-parallel --no-configuration-cache --stacktrace \
    ${WIND_GRADLE_JVMARGS:+"-Dorg.gradle.jvmargs=$WIND_GRADLE_JVMARGS" -Pkotlin.compiler.execution.strategy=in-process})
  apk=android/app/build/outputs/apk/debug/app-debug.apk
  test -s "$apk"
  unzip -tq "$apk"
  sha256sum "$apk"
  echo 'PASS Android arm64 debug compilation (no release signing or installation)'
fi
