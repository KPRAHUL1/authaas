# syntax=docker/dockerfile:1.7
# Hosted login UI: static files served by nginx. In AWS the ALB routes /oidc/* and
# /interaction/*/api to the API on the same host; everything else lands here.
#   docker build -f apps/login/Dockerfile -t authaas-login .

# Debian (glibc) build stage: Rollup's musl binary fails to parse react-dom on Alpine.
FROM node:26.13.1-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.3.0
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@authaas/login...

FROM nginxinc/nginx-unprivileged:1.30-alpine AS runtime
COPY apps/login/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/login/dist /usr/share/nginx/html
# nginx-unprivileged's non-root user (uid 101), stated explicitly.
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
