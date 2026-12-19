# Orbit: one Node process serving the API and the built web app.
#   docker build -t orbit .
#   docker run --env-file .env -p 127.0.0.1:18094:8787 orbit
#   docker run --env-file .env orbit node apps/worker/dist/migrate.js   (migrations)

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

# Dependencies first, so they stay cached until a manifest or the lockfile changes.
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY apps/desktop/package.json apps/desktop/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@orbit/worker..." --filter "@orbit/web..."
COPY packages/shared packages/shared
COPY apps/web apps/web
COPY apps/worker apps/worker
RUN pnpm build
# The server's production dependencies only (no dev tools, no web build deps).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @orbit/worker deploy --prod /out

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=8787
WORKDIR /app
COPY --from=build /out/node_modules apps/worker/node_modules
COPY --from=build /out/package.json apps/worker/package.json
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY migrations-pg migrations-pg
# CA bundles for database TLS (deploy/rds-global-bundle.pem, vendored; see
# README). Used when DATABASE_SSL_CA points at one.
COPY deploy deploy
# Served as /docs/*.md, /llms.txt and /api/v1/reports/openapi.json.
COPY docs docs
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "apps/worker/dist/server.js"]
