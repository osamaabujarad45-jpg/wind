#!/bin/sh
# Run on the VM: deploy.sh <image tag> <sha256:digest> <source revision>.
# The tag only names the release and its rollback container. The image is pulled and run by digest, and its revision
# label must be the gated commit, so a tag that moved after the release was checked cannot change what runs.
# Takes a verified backup, starts the new image beside a named rollback container, and goes back by itself if the new
# one does not start or is not ready after 30 checks (one to two and a half minutes). The database and routing graph stay on the host. Going back restores the
# code only: migrations are additive, and the backup is there if one ever is not.
# ponytail: nothing locks this; run one deploy at a time (add flock if deploys are ever automated).
set -eu
die() { echo "$1" >&2; exit 2; }
hex() { case "$1" in ''|*[!0-9a-f]*) return 1 ;; esac; [ "${#1}" -eq "$2" ]; }
[ $# -eq 3 ] || die "usage: deploy.sh <image tag> <sha256:digest> <source revision>"
tag=$1 digest=$2 revision=$3
case "$tag" in ''|*[!A-Za-z0-9._-]*) die "bad image tag" ;; esac
case "$digest" in sha256:*) hex "${digest#sha256:}" 64 || die "digest must be sha256:<64 hex>" ;; *) die "digest must be sha256:<64 hex>" ;; esac
hex "$revision" 40 || die "revision must be the full 40-hex commit"
postgres_rollback_refused() { die "PostgreSQL requires backend-aware migration and forward recovery; refusing SQLite rollback deploy"; }
if [ -f /srv/wind-api.env ]; then
  [ -r /srv/wind-api.env ] || die "cannot read the new container environment"
  if grep -Eq '^[[:blank:]]*WIND_DATABASE_URL(=.+)?$' /srv/wind-api.env; then postgres_rollback_refused; fi
fi
tiles_dir=${WIND_TILES_HOST_DIR:-/srv/wind-tiles}
case "$tiles_dir" in /*) ;; *) die "WIND_TILES_HOST_DIR must be an absolute path" ;; esac
case "$tiles_dir" in *:*) die "WIND_TILES_HOST_DIR must not contain ':'" ;; esac
[ -d "$tiles_dir" ] || die "tiles directory missing: $tiles_dir"
registry=windpsacr.azurecr.io
image=$registry/wind-api@$digest
old=wind-api-pre-$tag
# A tag deployed before still owns its rollback container: replacing it would lose the way back.
if docker inspect "$old" >/dev/null 2>&1; then die "$old exists: $tag was already deployed"; fi
# Read only a marker, so a restored or replaced env file cannot hide the live container's backend.
live_backend=$(docker inspect --type container --format '{{range .Config.Env}}{{if and (eq (index (split . "=") 0) "WIND_DATABASE_URL") (ne . "WIND_DATABASE_URL=")}}postgres{{end}}{{end}}' wind-api) \
  || die "cannot determine the live container database backend"
[ -z "$live_backend" ] || postgres_rollback_refused
# The VM's managed identity may only pull from this registry (AcrPull). The login lasts hours, so it is dropped however the pull ends.
token=$(/srv/azure-token.sh acr "$registry")
trap 'docker logout "$registry" >/dev/null 2>&1 || true' EXIT
printf '%s' "$token" | docker login --username 00000000-0000-0000-0000-000000000000 --password-stdin "$registry" >/dev/null
docker pull "$image"
docker logout "$registry" >/dev/null
trap - EXIT
built=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
if [ "$built" != "$revision" ]; then
  echo "image $digest was built from '$built', not $revision: not deploying" >&2
  exit 1
fi
id=$(docker image inspect --format '{{.Id}}' "$image")
/srv/wind-backup.sh
docker stop wind-api
docker rename wind-api "$old" || { docker start wind-api; exit 1; }
start() {
  docker run -d --name wind-api --restart unless-stopped --network windnet -p 127.0.0.1:4000:4000 \
    --env-file /srv/wind-api.env -v /srv/wind-data:/data -v "$tiles_dir:/app/web/tiles:ro" \
    --log-opt max-size=20m --log-opt max-file=5 \
    --health-cmd "node -e \"fetch('http://127.0.0.1:4000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))\"" \
    --health-interval 30s --health-timeout 5s --health-start-period 15s "$1" >/dev/null
}
rollback() {
  echo "$1: rolling back" >&2
  docker logs --tail 40 wind-api >&2 || true
  docker rm -f wind-api 2>/dev/null || true
  docker rename "$old" wind-api
  docker start wind-api
  exit 1
}
start "$image" || rollback "new image did not start"
[ "$(docker inspect --format '{{.Image}}' wind-api)" = "$id" ] || rollback "running image is not $digest"
for _ in $(seq 1 30); do
  if curl -fsS -m 3 http://127.0.0.1:4000/api/ready >/dev/null 2>&1; then
    echo "deployed $tag: $digest from $revision; rollback container: $old"
    exit 0
  fi
  sleep 2
done
rollback "new image is not ready"
