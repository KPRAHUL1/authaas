# 0009 — Domain verification for API identifiers

**Status:** accepted · 2026-11-23

## Context

API identifiers are unique across the platform (0008), first come, first served: any
organization could register `https://api.acme.app` before Acme does and block it. Squatters
get no tokens Acme's API would accept from Acme's apps, but Acme cannot use its own name.

## Decision

- **Organization domains.** An Owner/Admin adds a domain (lower-cased ASCII, punycode for
  international names). The API returns a TXT record: `_authora-challenge.<domain>` =
  `authora-domain-verification=<token>`, a 256-bit random token per claim (stored plainly: it is
  published in DNS). Adding and removing need step-up (0006); Members only read. Audited as
  `domain.added`, `domain.verified` (failed attempts too, as FAILURE with the reason) and
  `domain.removed`. At most 20 per organization.
- **Verification.** "Verify" looks up the TXT record with the system resolver (`node:dns`, one
  try per server, cancelled after 5 seconds), rate-limited to 20 per organization per 10
  minutes, and sets `verifiedAt` on an exact match. It is checked once; Authora does not watch
  the record afterwards. Verifying needs no step-up: DNS is the proof.
- **One organization at a time.** Any number of organizations may claim a name; verification
  decides. A partial unique index on `domain` where `verifiedAt` is set refuses a second one
  (409). DNS is checked before the index, so only someone who controls the zone learns that
  another organization holds the name.
- **Registration rules** (on top of 0008), checked when an API is created:
  - `https`: the host must equal a verified domain of the organization or be a subdomain of
    one (`acme.app` covers `api.acme.app`).
  - `urn:`: must start with `urn:<organization slug>:`. Slugs are unique and never change, so
    URNs are namespaced per organization without DNS. The namespace may be up to 63
    characters (RFC 8141 allows 32) because slugs can be longer.
  - `http://localhost` (loopback) in development APIs stays exempt, still unique platform-wide.
  - `urn:authaas:*` stays reserved.
- **Removal keeps APIs working.** Removing a domain stops new registrations under it; APIs
  already registered keep their identifier and tokens. Blocking removal while APIs use the
  domain would add a cross-check and no protection: verification is a point-in-time proof
  either way, and removal is what lets another organization verify the name. Delete the APIs to
  free their identifiers.
- **Grandfathering.** APIs registered before this decision are not re-checked; renaming one
  still works.

## Consequences

- An identifier can no longer be squatted under someone else's domain or URN namespace; the
  only shared space left is development loopback.
- A domain that changes hands keeps the previous organization's APIs (and their identifiers)
  until that organization deletes them. Tokens for them reach only that organization's apps
  (0008), but an API at the new owner's host that trusts Authora's issuer would accept them:
  such an API must be registered by its own organization, which then holds the identifier.
- Tests replace the TXT lookup (`TXT_LOOKUP` provider); no test queries real DNS.
- Periodic re-verification and expiry of stale claims are future work.
