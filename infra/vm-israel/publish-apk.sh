#!/bin/bash
# Publish a signed Android APK on the install page (/install.html → /download/wind.apk). Run on the VM as root:
#   sudo bash publish-apk.sh /tmp/wind-1.1.6-vc43.apk <sha256> 1.1.6 43
# The SHA-256 is checked before anything moves. The versioned file is kept; wind.apk and latest.json are replaced
# atomically (a download in progress keeps reading the old file). Caddy serves /srv/wind-public (provision.sh).
set -euo pipefail
APK=${1:?apk file}
SHA=${2:?sha256 of the apk}
VERSION=${3:?version name, e.g. 1.1.6}
CODE=${4:?versionCode, e.g. 43}
[[ "$SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "invalid sha256" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "invalid version" >&2; exit 1; }
[[ "$CODE" =~ ^[1-9][0-9]{0,9}$ ]] && ((CODE <= 2100000000)) || { echo "invalid versionCode" >&2; exit 1; }
[ -f "$APK" ] || { echo "no such file: $APK" >&2; exit 1; }
echo "$SHA  $APK" | sha256sum -c - >/dev/null || { echo "sha256 mismatch" >&2; exit 1; }
# An APK is a zip: refuse anything else before it reaches phones.
[ "$(head -c 2 "$APK")" = "PK" ] || { echo "not an APK" >&2; exit 1; }
# Verify the metadata in the signed APK instead of trusting command-line labels. The VM must provide the same
# Android build-tools used by the release gate, or set AAPT_COMMAND to its pinned `aapt` binary.
AAPT_COMMAND=${AAPT_COMMAND:-aapt}
command -v "$AAPT_COMMAND" >/dev/null 2>&1 || { echo "missing aapt; set AAPT_COMMAND to the pinned Android build-tools binary" >&2; exit 1; }
BADGING=$("$AAPT_COMMAND" dump badging "$APK") || { echo "aapt could not inspect APK metadata" >&2; exit 1; }
PACKAGE=${WIND_APK_PACKAGE:-ps.wind.app}
[[ "$PACKAGE" =~ ^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$ ]] || { echo "invalid Android package" >&2; exit 1; }
MANIFEST_LINE=${BADGING%%$'\n'*}
MANIFEST_RE="^package: name='([^']+)' versionCode='([1-9][0-9]{0,9})' versionName='([^']*)'"
[[ "$MANIFEST_LINE" =~ $MANIFEST_RE ]] || { echo "APK package metadata is unreadable" >&2; exit 1; }
MANIFEST_PACKAGE=${BASH_REMATCH[1]}
MANIFEST_CODE=${BASH_REMATCH[2]}
MANIFEST_VERSION=${BASH_REMATCH[3]}
[[ "$MANIFEST_PACKAGE" == "$PACKAGE" ]] || { echo "APK package metadata does not match $PACKAGE" >&2; exit 1; }
[[ "$MANIFEST_CODE" == "$CODE" && "$MANIFEST_VERSION" == "$VERSION" ]] || {
  echo "APK metadata $MANIFEST_VERSION/vc$MANIFEST_CODE does not match requested $VERSION/vc$CODE" >&2; exit 1;
}
DIR=/srv/wind-public/download
install -d -m 755 /srv/wind-public "$DIR"
NAME="wind-$VERSION-vc$CODE.apk"
# One versionCode is one file for good: phones that hold it never see a second build under the same number.
KNOWN=
for OLD in "$DIR"/wind-*-vc"$CODE".apk; do
  [ -f "$OLD" ] || continue
  [ "$OLD" = "$DIR/$NAME" ] && echo "$SHA  $OLD" | sha256sum -c - >/dev/null 2>&1 || { echo "versionCode $CODE was already published as ${OLD##*/} with other content" >&2; exit 1; }
  KNOWN=1
done
if [ "${WIND_APK_ROLLBACK:-}" = 1 ] && [ -z "$KNOWN" ]; then echo "a rollback needs an APK already published here: $NAME" >&2; exit 1; fi
# A new code is above every code ever published here, not only the live one: after a rollback, phones still hold the higher build.
if [ -z "$KNOWN" ]; then
  for OLD in "$DIR"/wind-*-vc*.apk; do
    ISSUED=${OLD##*-vc}; ISSUED=${ISSUED%.apk}
    if [[ "$ISSUED" =~ ^[0-9]{1,10}$ ]] && ((CODE < 10#$ISSUED)); then echo "versionCode $CODE is lower than ${OLD##*/}, already published" >&2; exit 1; fi
  done
fi
# Android refuses a lower versionCode over a higher one, so an older build is
# published only as a deliberate rollback for new installs: sudo WIND_APK_ROLLBACK=1 bash publish-apk.sh …
if [ "${WIND_APK_ROLLBACK:-}" != 1 ] && [ -f "$DIR/latest.json" ]; then
  LIVE=$(sed -n 's/.*"versionCode":\([0-9]*\),.*/\1/p' "$DIR/latest.json"); LIVE_SHA=$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$DIR/latest.json")
  [[ "$LIVE" =~ ^[1-9][0-9]{0,9}$ && "$LIVE" -le 2100000000 && "$LIVE_SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "unreadable $DIR/latest.json" >&2; exit 1; }
  if ((CODE < 10#$LIVE)) || { ((CODE == 10#$LIVE)) && [ "$SHA" != "$LIVE_SHA" ]; }; then echo "versionCode $CODE is not newer than the published $LIVE" >&2; exit 1; fi
fi
install -m 644 "$APK" "$DIR/.$NAME.new" && mv -f "$DIR/.$NAME.new" "$DIR/$NAME"
cp -f "$DIR/$NAME" "$DIR/.wind.apk.new" && chmod 644 "$DIR/.wind.apk.new" && mv -f "$DIR/.wind.apk.new" "$DIR/wind.apk"
BYTES=$(stat -c %s "$DIR/wind.apk")
printf '{"version":"%s","versionCode":%s,"bytes":%s,"sha256":"%s","file":"%s","publishedAt":%s}\n' \
  "$VERSION" "$CODE" "$BYTES" "$SHA" "$NAME" "$(date +%s)000" > "$DIR/.latest.json.new"
chmod 644 "$DIR/.latest.json.new" && mv -f "$DIR/.latest.json.new" "$DIR/latest.json"
echo "published $NAME ($BYTES bytes)"
