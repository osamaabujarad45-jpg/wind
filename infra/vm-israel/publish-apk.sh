#!/bin/bash
# Publish a signed Android APK on the install page (/install.html → /download/wind.apk). Run on the VM as root:
#   sudo bash publish-apk.sh /tmp/wind-1.1.6-vc43.apk <sha256> 1.1.6 43
# Caddy serves /srv/wind-public/download. Validate a private snapshot, never the mutable upload.
set -euo pipefail
APK=${1:?apk file}
SHA=${2:?sha256 of the apk}
VERSION=${3:?version name, e.g. 1.1.6}
CODE=${4:?versionCode, e.g. 43}
[[ "$SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "invalid sha256" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "invalid version" >&2; exit 1; }
[[ "$CODE" =~ ^[1-9][0-9]{0,9}$ ]] && ((CODE <= 2100000000)) || { echo "invalid versionCode" >&2; exit 1; }
[ -f "$APK" ] || { echo "no such file: $APK" >&2; exit 1; }
ROOT=/srv/wind-public
DIR="$ROOT/download"
install -d -m 755 "$ROOT"
exec 9<"$ROOT"
flock -n 9 || { echo "APK publication in progress" >&2; exit 1; }
STAGE=$(mktemp -d "$ROOT/.apk-stage.XXXXXXXX")
trap 'rm -rf -- "$STAGE"' EXIT
install -m 644 -- "$APK" "$STAGE/wind.apk"
APK="$STAGE/wind.apk"
echo "$SHA  $APK" | sha256sum -c - >/dev/null || { echo "sha256 mismatch" >&2; exit 1; }
# An APK is a zip: refuse anything else before it reaches phones.
[ "$(head -c 2 "$APK")" = "PK" ] || { echo "not an APK" >&2; exit 1; }
APKSIGNER_COMMAND=${APKSIGNER_COMMAND:-apksigner}
SIGNER=5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c
CERTS=$("$APKSIGNER_COMMAND" verify --verbose --print-certs "$APK") || { echo "APK signature verification failed" >&2; exit 1; }
grep -Fxq 'Verified using v2 scheme (APK Signature Scheme v2): true' <<< "$CERTS" || { echo "missing APK v2 signature" >&2; exit 1; }
FINGERPRINTS=$(sed -n '/^Signer #[0-9][0-9]* certificate SHA-256 digest: /p' <<< "$CERTS")
[[ "$FINGERPRINTS" == "Signer #1 certificate SHA-256 digest: $SIGNER" ]] || { echo "unexpected APK signer" >&2; exit 1; }
# Verify the metadata in the signed APK instead of trusting command-line labels. The VM must provide the same
# Android build-tools used by the release gate, or set AAPT_COMMAND to its pinned `aapt` binary.
AAPT_COMMAND=${AAPT_COMMAND:-aapt}
command -v "$AAPT_COMMAND" >/dev/null 2>&1 || { echo "missing aapt; set AAPT_COMMAND to the pinned Android build-tools binary" >&2; exit 1; }
BADGING=$("$AAPT_COMMAND" dump badging "$APK") || { echo "aapt could not inspect APK metadata" >&2; exit 1; }
PACKAGE=ps.wind.app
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
install -d -m 755 "$DIR"
NAME="wind-$VERSION-vc$CODE.apk"
# One versionCode is one file for good: phones that hold it never see a second build under the same number.
KNOWN=
for OLD in "$DIR"/wind-*-vc"$CODE".apk; do
  [ ! -L "$OLD" ] || { echo "refusing mutable APK link" >&2; exit 1; }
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
# Repair a lone legacy alias only with the original verified artifact. Otherwise
# a missing manifest could silently allow a downgrade, or mask a mixed pair.
if [ -f "$DIR/latest.json" ]; then
  LIVE=$(sed -n 's/.*"versionCode":\([0-9]*\),.*/\1/p' "$DIR/latest.json"); LIVE_SHA=$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$DIR/latest.json")
  [[ "$LIVE" =~ ^[1-9][0-9]{0,9}$ && "$LIVE" -le 2100000000 && "$LIVE_SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "unreadable $DIR/latest.json" >&2; exit 1; }
  if [ -f "$DIR/wind.apk" ]; then
    echo "$LIVE_SHA  $DIR/wind.apk" | sha256sum -c - >/dev/null || { echo "inconsistent live APK" >&2; exit 1; }
  elif [[ "$SHA" != "$LIVE_SHA" || "$CODE" != "$LIVE" ]]; then
    echo "restore missing APK with the original build first" >&2; exit 1
  fi
  if [[ "${WIND_APK_ROLLBACK:-}" != 1 ]] && ((CODE < 10#$LIVE)); then echo "versionCode $CODE is not newer than the published $LIVE" >&2; exit 1; fi
  if [[ "$CODE" == "$LIVE" && "$SHA" != "$LIVE_SHA" ]]; then echo "conflicting live versionCode" >&2; exit 1; fi
elif [ -f "$DIR/wind.apk" ]; then
  echo "$SHA  $DIR/wind.apk" | sha256sum -c - >/dev/null || { echo "restore missing metadata with the original build first" >&2; exit 1; }
fi
# Both public aliases follow one pointer. During the one-time migration each alias
# still resolves to the old inode, even if interrupted after just one replacement.
point_to() {
  ln -s -- "$1" "$STAGE/link"
  mv -Tf -- "$STAGE/link" "$DIR/$2"
}
if [ ! -L "$DIR/.current" ] && { [ -f "$DIR/wind.apk" ] || [ -f "$DIR/latest.json" ]; }; then
  PRIOR=$(mktemp -d "$ROOT/.apk-release.XXXXXXXX")
  for FILE in wind.apk latest.json; do
    if [ -f "$DIR/$FILE" ]; then ln -L -- "$DIR/$FILE" "$PRIOR/$FILE"; fi
  done
  chmod 755 "$PRIOR"
  point_to "../${PRIOR##*/}" .current
fi
for FILE in wind.apk latest.json; do
  if [ "$(readlink "$DIR/$FILE" || true)" != ".current/$FILE" ]; then
    point_to ".current/$FILE" "$FILE"
  fi
done

# The retained filename is immutable. Once exposed it reserves the code even
# if this process dies before promotion. A retry must supply identical bytes.
if [ -z "$KNOWN" ]; then ln "$APK" "$DIR/$NAME"; fi
RELEASE=$(mktemp -d "$ROOT/.apk-release.XXXXXXXX")
ln "$DIR/$NAME" "$RELEASE/wind.apk"
BYTES=$(stat -c %s "$RELEASE/wind.apk")
printf '{"version":"%s","versionCode":%s,"bytes":%s,"sha256":"%s","signerSha256":"%s","file":"%s","publishedAt":%s}\n' \
  "$VERSION" "$CODE" "$BYTES" "$SHA" "$SIGNER" "$NAME" "$(date +%s)000" > "$RELEASE/latest.json"
# Caddy revalidates by mtime. Rollback and same-second publishes must advance
# Last-Modified even when the two builds have the same size.
for FILE in wind.apk latest.json; do
  if [ -f "$DIR/$FILE" ]; then
    LAST=$(stat -L -c %Y "$DIR/$FILE")
    if (( $(stat -L -c %Y "$RELEASE/$FILE") <= LAST )); then touch -d "@$((LAST + 1))" "$RELEASE/$FILE"; fi
  fi
done
chmod 644 "$RELEASE/latest.json"
chmod 755 "$RELEASE"
point_to "../${RELEASE##*/}" .current
# The lock is still held. A retry after SIGKILL also collects incomplete
# generations. Never follow links or remove retained versioned downloads.
for OLD in "$ROOT"/.apk-release.???????? "$ROOT"/.apk-stage.????????; do
  [[ -d "$OLD" && ! -L "$OLD" && "$OLD" != "$RELEASE" && "$OLD" != "$STAGE" ]] || continue
  rm -f -- "$OLD/wind.apk" "$OLD/latest.json" "$OLD/link"
  rmdir --ignore-fail-on-non-empty -- "$OLD"
done
echo "published $NAME ($BYTES bytes)"
