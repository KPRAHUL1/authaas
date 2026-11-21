# Architecture

## Request paths

```
Browser ──► auth.<domain>  ── /oidc/*, /interaction/*/api* ──► api (NestJS)
                           └─ everything else ───────────────► login (static)
Browser ──► portal.<domain> ─────────────────────────────────► portal (Next.js)
portal  ──► api:4000 (ECS Service Connect, private) — management API /v1/*
api     ──► PostgreSQL (RDS), Redis (ElastiCache), KMS, SES, SNS
```

Locally `infra/local/edge.nginx.conf` applies the same routing the ALB applies in AWS.

## API modules (`apps/api/src/modules`)

| Module          | Owns                                                                         |
| --------------- | ---------------------------------------------------------------------------- |
| `oidc`          | node-oidc-provider configuration, Postgres adapter, pairwise subjects        |
| `interaction`   | Hosted login: sign-in, sign-up, recovery, consent; account ceremonies        |
| `identity`      | Users, passkeys, contacts, OTPs, recovery codes/requests, step-up            |
| `management`    | Portal API: organizations, applications, domains, users, audit; tenant guard |
| `keys`          | Token-signing keys: generation, encryption at rest (local/KMS), rotation     |
| `audit`         | Append-only security and admin events                                        |
| `notifications` | Email (SMTP/SES) and SMS (SNS)                                               |
| `health`        | Liveness and readiness                                                       |

A module may import another module only through its `index.ts` (ESLint
`no-restricted-imports`). That boundary is what makes extracting a module into its own
service a mechanical change if scale ever requires it (signing and risk evaluation are
the likely first candidates).

## State

| Data                                         | Store      | Why                                                  |
| -------------------------------------------- | ---------- | ---------------------------------------------------- |
| Users, passkeys, contacts, tenants, apps     | PostgreSQL | Authoritative, relational, backed up                 |
| OIDC sessions, grants, codes, refresh tokens | PostgreSQL | Restarts and deploys must not log users out          |
| Session activity (device, IP, last active)   | PostgreSQL | Shown on the account page; cleaned with sessions     |
| Recovery codes (hashed), recovery requests   | PostgreSQL | Durable: codes are long-lived, waits last 24 hours   |
| WebAuthn challenges, OTPs, rate limits       | Redis      | Short-lived, atomic `GETDEL` / `INCR`                |
| Step-up timestamps, ceremonies and codes     | Redis      | 5-minute lifetime, server-side only                  |
| Portal access-token revocation watermarks    | Redis      | Outlive the 10-minute tokens they revoke             |
| Signing keys                                 | PostgreSQL | Encrypted under KMS; rotation keeps old keys in JWKS |
| Audit events                                 | PostgreSQL | Append-only, enforced by a database trigger          |

## Scaling

- API, login and portal are stateless; ECS target-tracking scales them on CPU.
- Every single-use guarantee (challenges, codes, OTPs) is atomic in Redis or Postgres, so
  any number of API instances can serve one login.
- Rate limits are shared across instances through Redis; WAF adds a per-IP edge limit.
- Expired OIDC artifacts are cleaned by an idempotent job on every instance.
- At 10,000 users this runs comfortably on the staging sizes. The first bottleneck at much
  larger scale is Postgres write volume on `oidc_payloads` and `audit_events`; the
  answers, in order, are vertical scaling, partitioning `audit_events` by month, and
  moving OIDC artifacts with TTLs to Redis.

## Security invariants

- Authorization Code + PKCE S256 only; no implicit flow; exact redirect-URI match.
- WebAuthn: user verification required; origin and RP ID pinned to the auth domain;
  challenges single-use and consumed before verification.
- Rate limits never replace cryptographic checks; a failed signature is always a denial.
- Tenants are isolated by a guard on every `:orgId` route (non-members get 404) and by
  queries that always include the organization id. Integration tests attack every route.
- Client secrets are stored as SHA-256 of 256-bit random values; plaintext is shown once.
- JWT access tokens are issued only for the management API (first-party portal) and for a
  customer's API resources (ADR 0008) to that organization's own apps; identifiers are unique
  platform-wide, and new ones must be on a DNS-verified domain of the organization or in its
  URN namespace (ADR 0009).
- "Try sign-in" redeems a code for claims only, never tokens, for admins of the app's
  organization, through a callback they enabled with step-up (ADR 0007).
- An organization manages users only by pairwise subject: it can revoke and block them for its
  own clients (enforced at authorization, the token endpoint and UserInfo) but never delete or
  affect a global identity (ADR 0010). Deleting an organization revokes every grant of its
  clients; deleting an account is refused while the user is an organization's last Owner.
- Tokens, cookies and query strings are never logged.
