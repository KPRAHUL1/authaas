# 0008 — API resources and JWT access tokens for customer APIs

**Status:** accepted · 2026-11-22

## Context

Customers want their own APIs to accept access tokens from their apps and verify them locally,
as with Auth0 APIs. Until now only the first-party management API (`urn:authaas:management`)
got JWT access tokens; customer apps got opaque tokens for UserInfo.

## Decision

- **An application type, not a client.** `ApplicationType.API` rows carry an `identifier` and no
  secret, redirect URIs or origins. The client loader never returns them, so an API cannot
  authorize, call the token endpoint or sign anyone in. `clientId` is only an internal handle.
  No machine-to-machine (client credentials) grant.
- **Identifier rules.** An absolute `https` URI or a `urn:`; `http` only on loopback for
  development APIs; no query, fragment or wildcard; at most 255 characters; compared exactly as
  typed; immutable. `urn:authaas:*` (and `MANAGEMENT_API_AUDIENCE`) is reserved.
- **Globally unique.** All organizations share one issuer and APIs verify `iss` and `aud`, so an
  identifier registered by two organizations would let one mint tokens the other's API accepts.
  A unique index on `applications.identifier` (not per organization or environment) prevents it.
- **Same organization only.** `getResourceServerInfo` resolves a resource indicator (RFC 8707)
  to an active API of the requesting client's organization; anything else, and first-party
  clients, get `invalid_target`, at authorization, token and refresh time. The management
  resource keeps its first-party-only rule.
- **Token format** (RFC 9068): RS256, `typ: at+jwt`, signed with the provider keys (verifiable
  at the issuer's JWKS), 15 minutes, with `iss`, `sub` (the organization's pairwise subject, the
  same value its apps see), `aud` = identifier, `client_id`, `scope`, `iat`, `exp`, `jti`.
- **Scopes.** An API recognizes the OpenID scopes `openid profile email`; the token's `scope`
  lists those the user consented to. Consent counts scopes requested for a resource, so nothing
  reaches an API that the consent screen did not show.
- `ttl.AccessToken` honours a resource server's `accessTokenTTL`; the management resource now
  states the 10 minutes its tokens always had (the old 15-minute value was overridden).

## Consequences

- Tokens are stateless: deleting an API stops new tokens, but issued ones stay valid until they
  expire. Refresh for a deleted API fails with `invalid_target`.
- First come, first served: an organization can block an identifier another wants (a squatter
  gets no tokens the other's API accepts). Superseded by 0009: `https` identifiers now need a
  verified domain and URNs the organization's namespace. Deleting an API frees its
  identifier, so APIs should be retired before deletion.
- Custom permission scopes and client credentials are future work.
