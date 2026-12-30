#!/usr/bin/env bash
# Render in the Linux sandbox with Playwright Chromium and an unpacked three@0.180.0.
# For an archive checkout, supply the result of git archive "$revision" scripts/art as $1.
set -euo pipefail
cd "$(dirname "$0")/../.."
revision=184880a37422948e0e05886d9e62eef0c8c28044
: "${THREE_DIR:?Set THREE_DIR to the absolute path of three@0.180.0}"
root=$PWD
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
if [[ $# -eq 0 ]]; then
  git archive "$revision" scripts/art > "$work/models.tar"
  set -- "$work/models.tar"
fi
[[ $(git get-tar-commit-id < "$1") == "$revision" ]] || { echo 'Expected the Wind 4 art archive' >&2; exit 1; }
tar -xf "$1" -C "$work" scripts/art
ln -s "$root/node_modules" "$work/node_modules"
cd "$work/scripts/art"
# Wind 6 Monochrome materials and a roof sign for the shared taxi. Keep the source models intact.
sed -i "s/#E05A2B/#2F3542/g;s/#F7C53C/#FFC72C/g;s/#2A2420/#111318/g;s/#332D29/#23272F/g;s/#A3457A/#94286A/g;s/#F6ECDC/#F5F6F8/g" kit.js
sed -i "s/export function car(paint = C.clay)/export function car(paint = C.yellow)/; /mesh(cabin(cab), body),/a\    mesh(rbox(0.54, 0.2, 0.48, 0.065), mat(C.white), [-0.12,1.61,0])," models-vehicles.js
node render.mjs --out "$root/assets/art/service" --size 256 --samples 48 --jobs 1 car parcel bag
