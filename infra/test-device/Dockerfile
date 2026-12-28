# Historical image recipe. The SSH runner uses prepared Linux dependencies, Node and PostgreSQL clients
# on the remote Docker sandbox. It does not build this image or use the local Docker context.
# (WIND_NODE, not NODE_VERSION: the base image sets ENV NODE_VERSION=22.x, and an ENV overrides an ARG of the same name.)
FROM sandbox-node:local
ARG WIND_NODE=24.12.0
# The tarball's SHA-256, taken once from the release's SHASUMS256.txt and pinned here (bump with WIND_NODE), so a tampered
# download fails even when the same server also serves the checksum list.
ARG WIND_NODE_SHA256=bdebee276e58d0ef5448f3d5ac12c67daa963dd5e0a9bb621a53d1cefbc852fd
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates curl xz-utils postgresql-common >/dev/null \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null \
 && apt-get install -y -qq --no-install-recommends postgresql-client-16 postgresql-client-18 >/dev/null \
 && cd /tmp \
 && curl -fsSLO "https://nodejs.org/dist/v${WIND_NODE}/node-v${WIND_NODE}-linux-x64.tar.xz" \
 && echo "${WIND_NODE_SHA256}  node-v${WIND_NODE}-linux-x64.tar.xz" | sha256sum -c - \
 && tar -xJf "node-v${WIND_NODE}-linux-x64.tar.xz" -C /usr/local --strip-components=1 \
 && rm "node-v${WIND_NODE}-linux-x64.tar.xz" \
 && test "$(node -v)" = "v${WIND_NODE}" && npm -v && rm -rf /var/lib/apt/lists/*
