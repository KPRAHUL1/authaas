# 0001 — Monorepo with a modular-monolith API

**Status:** accepted · 2026-11-19

## Context

The platform has an API, two web front ends, SDKs and shared types that change together.
The blueprint asks for a design that scales without premature microservices.

## Decision

- One repository (pnpm workspaces + Turborepo). Shared packages for schemas, error codes,
  database client and lint/TS config.
- One deployable API, split into modules with enforced boundaries (each module exposes
  only `index.ts`; ESLint blocks deep imports).
- Front ends deploy separately (login static, portal Next.js) so they scale and release
  independently of the API.

## Consequences

- Atomic changes across API, UI and SDK; one CI pipeline; no cross-service versioning.
- Horizontal scaling is by API instance count. A module is extracted into a service only
  when measured load, isolation or team ownership justifies it; boundaries make that a
  mechanical change rather than a rewrite.
