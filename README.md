# AuthaaS — Passwordless Authentication-as-a-Service

A developer-first identity provider. Customer applications redirect users to hosted login,
users sign in with **passkeys** (WebAuthn/FIDO2), and the application receives a standard
**OpenID Connect** result (Authorization Code + PKCE).

## Quick start (any machine with Docker)

```bash
node scripts/setup-env.mjs      # creates .env with random secrets (never committed)
docker compose up --build
```

| URL                   | What                                                       |
| --------------------- | ---------------------------------------------------------- |
| http://localhost:3000 | Developer portal — register organizations and applications |
| http://localhost:3001 | Auth domain: hosted login + OIDC issuer (`/oidc`)          |
| http://localhost:3002 | Sample customer app — try the full sign-in flow            |
| http://localhost:8025 | Mailpit — one-time codes and security emails land here     |

Passkeys work in current Chrome, Edge, Safari and Firefox on `localhost`.

## Development with hot reload

```bash
pnpm install
node scripts/setup-env.mjs                         # once
pnpm infra:up                                      # Postgres, Redis, Mailpit only
pnpm db:migrate && pnpm --filter @authaas/api build && pnpm db:seed
pnpm dev                                           # api, login, portal, sample app
```

`docker compose up` and `pnpm dev` bind the same ports — run one or the other.

## Tests

| Command                           | Covers                                                                                                                                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck`    | Every package; module-boundary lint rule in the API                                                                                                                                                            |
| `pnpm --filter @authaas/api test` | Integration: tenant isolation on every org route, management-token validation, OIDC PKCE/redirect/code-replay negatives, WebAuthn assertion negatives (software authenticator), OTP lockout, config guardrails |
| `pnpm test:e2e`                   | Real Chrome + virtual authenticator against a running stack: sign-up, refresh rotation, sign-out/in, recovery on a new device, portal journey                                                                  |

## Repository layout

```
apps/
  api/          NestJS modular monolith: OIDC provider, hosted-login API, management API
  login/        Hosted login UI (React, static, served on the auth domain)
  portal/       Developer portal (Next.js), a first-party OIDC client of the platform
  sample-app/   Reference customer integration
packages/
  db/           Prisma schema, migrations, generated client
  sdk-node/     Server SDK for customers (wraps the certified openid-client)
  shared/       Error codes and request schemas shared by API and UIs
  config/       TypeScript and ESLint presets
infra/
  terraform/    AWS: bootstrap (state, ECR, CI roles) + staging/production stacks
  local/        Local stand-in for the load balancer
tests/e2e/      Playwright end-to-end tests
docs/           Architecture decisions, deployment guide, runbooks
```

## Architecture in one paragraph

One deployable API (a **modular monolith**: modules talk only through their `index.ts`,
enforced by lint) behind an ALB, PostgreSQL for durable state (including OIDC sessions,
grants and refresh tokens), Redis for short-lived state (WebAuthn challenges, one-time
codes, rate-limit counters). Hosted login and the OIDC issuer share one fixed **auth
domain** per environment, which is also the WebAuthn RP ID. Identity is global, but each
customer organization receives a different **pairwise `sub`**, so organizations cannot
correlate users. API instances are stateless and scale horizontally; see
[docs/architecture.md](docs/architecture.md) and the [ADRs](docs/adr/).

## Deployment

Staging and production run on AWS (ECS Fargate, RDS, ElastiCache, ALB + WAF, KMS,
Secrets Manager, CloudWatch), defined in Terraform and deployed by GitHub Actions.
Nothing is provisioned automatically: follow [docs/deployment.md](docs/deployment.md).

## Status

MVP foundation. Not yet production-certified: see "Before production" in
[docs/deployment.md](docs/deployment.md) for the remaining launch gates
(penetration test, OIDC conformance suite, risk engine, restore/key-rotation rehearsals).
