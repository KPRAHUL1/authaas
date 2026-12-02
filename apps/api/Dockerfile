# syntax=docker/dockerfile:1.7
# Identity API (NestJS). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t authaas-api .
# The same image runs database migrations as a one-off task:
#   docker run --rm -e DATABASE_URL=... authaas-api node_modules/.bin/prisma migrate deploy \
#     --schema node_modules/@authaas/db/prisma/schema.prisma

FROM node:26.13.1-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.3.0
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@authaas/api...
# Self-contained production tree: the API, its workspace packages and prod dependencies only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @authaas/api deploy --prod --legacy /out

FROM node:26.13.1-alpine AS runtime
# Patch OS packages; drop npm/corepack (not needed at runtime, and a CVE source).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health/live || exit 1
CMD ["node", "dist/main.js"]
