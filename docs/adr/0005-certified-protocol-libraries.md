# 0005 — Certified protocol libraries, no hand-written crypto

**Status:** accepted · 2026-11-19

## Decision

- OIDC provider: `oidc-provider` (OpenID Certified). We configure it; we do not implement
  OAuth endpoints.
- WebAuthn: `@simplewebauthn/server`; we never parse attestation or verify signatures
  ourselves.
- SDK: wraps `openid-client` (OpenID Certified relying party).
- Storage adapter persists provider models in Postgres so sessions, grants and refresh
  tokens survive restarts and deploys.
- Client secrets are stored as SHA-256 hashes. oidc-provider compares plaintext secrets,
  so `Client.prototype.compareClientSecret` is overridden; this is safe only because all
  HS* (client-secret-keyed) algorithms are disabled.

## Consequences

- Upgrading oidc-provider must re-check the `compareClientSecret` override and the
  pairwise/sector validation behavior (covered by `apps/api/test/oidc.test.ts`).
- Before launch, run the OpenID Foundation conformance suite against staging.
