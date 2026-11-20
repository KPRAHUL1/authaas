# 0007 — "Try sign-in" through a platform-owned test callback

**Status:** accepted · 2026-11-22

## Context

Developers want to run an application's real hosted sign-in from the portal and see the
result before writing code. Doing that must not add redirect URIs behind their back, and the
portal must never hold a confidential (WEB) application's client secret or receive tokens for
a client.

## Decision

- **Opt-in callback.** The portal owns one callback, `PORTAL_ORIGIN/try/callback`. An admin
  enables "Try sign-in" per application, which adds exactly that URI to the app's redirect URIs
  through the normal settings change: Owner/Admin only, step-up required (0006), audited as
  `application.updated`, visible in Settings and removable. Without it the provider refuses the
  test redirect like any unregistered URI.
- **Second host.** It is the only redirect URI exempt from the one-host rule (0002). Subjects
  are `HMAC(orgId:userId)` and do not depend on the redirect host, so `sub` is unchanged. The
  provider still demands a `sector_identifier_uri` for pairwise clients with several hosts;
  `toClientMetadata` declares `https://<orgId>.sector.invalid/`, a name that is never fetched
  (`sectorIdentifierUriValidate` returns false; clients come only from our database).
- **The flow.** The portal starts Authorization Code + PKCE (S256) for the app's `client_id`
  with `scope=openid profile email`; the verifier and `state` live in the starting browser's
  encrypted, HttpOnly cookie (10 minutes). The callback refuses a missing cookie or a `state`
  mismatch before calling the API.
- **Claims, not tokens.** The token endpoint would need a WEB app's secret, so the portal never
  calls it. `POST /v1/organizations/:orgId/applications/:id/try-sign-in` (`code`,
  `codeVerifier`) redeems the code inside the API: Owner/Admin of that organization only
  (non-members get 404), rate-limited, audited as `application.try_sign_in`. The code must
  belong to that app, have been sent to the test callback, match the PKCE verifier and belong
  to the caller (it only ever reveals the caller's own claims). The code is consumed on every
  attempt that finds it, valid or not, and the grant it came from is deleted, so nothing can be
  issued from it later. The response is the claims the app would receive for the consented
  scopes (`sub`, and `name`/`email` only if allowed); no access, ID or refresh token is created.

## Consequences

- One code path for WEB, SPA and NATIVE apps; the portal holds no client secrets and needs no
  CORS entry on customer apps.
- A code issued to an app's real redirect URIs cannot be redeemed here, and a code for the test
  callback cannot be redeemed at the token endpoint after this exchange.
- The test runs as the account signed in at the auth domain (normally the developer). Signing in
  creates the usual consent and organization-user records, so the first try ticks "first
  sign-in" on the checklist.
- The result is shown from a short-lived (5 minutes) encrypted cookie on the portal.
