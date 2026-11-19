# 0004 — One fixed auth domain per environment (WebAuthn RP ID)

**Status:** accepted · 2026-11-19

## Decision

- Hosted login and the OIDC issuer share one origin per environment:
  `localhost:3001` (dev), `auth.staging.<domain>`, `auth.<domain>` (production).
- The WebAuthn RP ID is that host (`WEBAUTHN_RP_ID`). It is independent of the marketing
  site and the developer portal, so neither can run WebAuthn ceremonies for our users.
- The API validates at boot that the issuer lives on the auth origin and that the RP ID
  matches it.

## Consequences

- A passkey only works for the RP ID it was created for. **Changing the auth domain
  invalidates every passkey in that environment**; treat it as permanent.
- Per-tenant custom login domains (future) need DNS ownership verification, TLS
  provisioning, domain-to-tenant mapping and WebAuthn Related Origin Requests so that
  existing passkeys keep working. The RP ID is read from a single config point to make
  that change contained.
