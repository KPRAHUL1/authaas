# 0002 — Global identity with pairwise subjects

**Status:** accepted · 2026-11-19

## Context

Product chose global identity: one person, one account and one set of passkeys across
every application on the platform. Without mitigation, every customer would see the same
user id and could correlate users across companies.

## Decision

- `users` are global. Organizations never see the internal user id.
- Tenant clients use OIDC **pairwise** subjects: `sub = HMAC(PAIRWISE_SECRET, orgId:userId)`.
  All applications of one organization share a `sub`; different organizations get
  unlinkable values. First-party clients (the portal) receive the internal id.
- `organization_users` records which users have signed in to an organization, keyed by
  that organization's pairwise subject.
- `PAIRWISE_SECRET` must never change: it would change every tenant's `sub`.

## Consequences

- oidc-provider requires a `sector_identifier_uri` when a pairwise client's redirect URIs
  span several hosts. Until we host sector documents, **all redirect URIs of one
  application must share a host** (validated by the API with a clear error). Customers
  create one application per host/environment, which they usually do anyway.
- Email and phone are recovery-only and are not released as claims until a consent screen
  exists (see 0003).
