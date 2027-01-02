# Build the installable iPhone web app once. It uses the same public API origin as the native app.
FROM node:24.12.0-slim AS web-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci
COPY app.json app.config.js tsconfig.json index.js ./
COPY assets ./assets
COPY plugins ./plugins
COPY src ./src
COPY public ./public
COPY scripts/retired-api-hosts.json ./scripts/
ARG EXPO_PUBLIC_API_URL
# Support WhatsApp in international digits (e.g. 972597127547); unset hides the support buttons, as in the native build.
ARG EXPO_PUBLIC_SUPPORT_WHATSAPP=
ARG EXPO_PUBLIC_SUPPORT_CONTACT=
ARG WIND_BUILD_HEAP_MB=1536
ENV EXPO_PUBLIC_API_URL=${EXPO_PUBLIC_API_URL} EXPO_PUBLIC_SUPPORT_WHATSAPP=${EXPO_PUBLIC_SUPPORT_WHATSAPP} EXPO_PUBLIC_SUPPORT_CONTACT=${EXPO_PUBLIC_SUPPORT_CONTACT} WIND_RELEASE=1 WIND_LOCAL_TEST=0 NODE_ENV=production
# Metro tree shaking: drops unused library exports (674 -> 482 kB gzip, SPEC-web-bundle.md).
ENV EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1 EXPO_UNSTABLE_TREE_SHAKING=1
RUN NODE_OPTIONS="--max-old-space-size=${WIND_BUILD_HEAP_MB}" npx expo export --platform web --max-workers 1
# Production images mount the verified release read-only at /app/web/tiles.
# Never copy the checkout's QA archive into the runtime image.
RUN rm -rf /app/dist/tiles && mkdir /app/dist/tiles
COPY infra/vm-israel/build-release.sh infra/vm-israel/publish-apk.sh ./infra/vm-israel/
RUN bash infra/vm-israel/build-release.sh --stage-guide dist
COPY server ./server
COPY scripts/runtime-dependencies.mjs scripts/runtime-sources.mjs ./scripts/
RUN node scripts/runtime-dependencies.mjs api-runtime

# Wind API. Node 24 runs the TypeScript directly (node:http + node:sqlite).
FROM node:24.12.0-slim
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY server ./server
COPY --from=web-build /app/api-runtime/src ./src
COPY --from=web-build /app/api-runtime/node_modules ./node_modules
COPY --from=web-build /app/dist ./web
COPY assets/icon.png ./web/wind-icon.png
# TZ sets the calendar day for earnings and the admin dashboard.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 DB_PATH=/data/wind.db WEB_ROOT=/app/web TZ=Asia/Hebron
EXPOSE 4000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:4000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "server/main.ts"]
