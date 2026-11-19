# syntax=docker/dockerfile:1.7
# Sample customer app (local demo only; not deployed to AWS).
#   docker build -f apps/sample-app/Dockerfile -t authaas-sample-app .

FROM node:22.23.4-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.3.0
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@authaas/sample-app...
RUN pnpm --filter @authaas/sample-app deploy --prod --legacy /out

FROM node:22.23.4-alpine AS runtime
# Patch OS packages; drop npm/corepack (not needed at runtime, and a CVE source).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3002
CMD ["node", "dist/server.js"]
