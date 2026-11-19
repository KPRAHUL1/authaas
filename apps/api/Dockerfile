# syntax=docker/dockerfile:1.7
# Identity API (NestJS). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t authaas-api .
# The same image runs database migrations as a one-off task:
#   docker run --rm -e DATABASE_URL=... authaas-api npm run migrate:deploy

FROM node:22.14-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.3.0
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@authaas/api...
# Self-contained production tree: the API, its workspace packages and prod dependencies only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @authaas/api deploy --prod --legacy /out

FROM node:22.14-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health/live || exit 1
CMD ["node", "dist/main.js"]
