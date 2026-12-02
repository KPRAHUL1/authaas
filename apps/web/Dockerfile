# syntax=docker/dockerfile:1.7
# Public website + developer docs: static export served by nginx.
#   docker build -f apps/web/Dockerfile -t authaas-web .
# URLs shown on the site are baked in at build time:
#   --build-arg NEXT_PUBLIC_PORTAL_URL=https://portal.example.com (see apps/web/src/site.ts)

FROM node:26.13.1-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@11.3.0
WORKDIR /repo
ARG NEXT_PUBLIC_PORTAL_URL NEXT_PUBLIC_ISSUER NEXT_PUBLIC_DEMO_URL NEXT_PUBLIC_CONTACT_EMAIL NEXT_PUBLIC_SECURITY_EMAIL
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@authaas/web...

FROM nginxinc/nginx-unprivileged:1.30-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/out /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
