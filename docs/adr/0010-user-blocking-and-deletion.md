# 0010 — Blocking users, deleting organizations, deleting accounts

**Status:** accepted · 2026-11-24 · builds on 0002, 0006

## Context

Identities are global and belong to the person (0002); an organization sees a user only as its
pairwise `sub` in `organization_users`. Customers need to manage the people using their apps,
delete their organization and export its data; users need to see their sessions, sign out
everywhere and delete their account. None of this may let one organization reach another's
data, or let an organization delete or impair someone's identity.

## Decision

- **Users are addressed by pairwise subject.** `GET /v1/organizations/:org/users` searches the
  organization's `organization_users` rows only: subject prefix, email, status, first and last
  sign-in dates. The email shown and matched is the one the provider would release (the first
  verified email) and only while the user consents to `email` for one of the organization's
  apps. The detail lists consents and live grants for the organization's apps and the last 20
  hosted-login sign-ins from its audit log (IPs and user agents for Admins/Owners). Nothing
  returns the global user id. Every authorization records the organization link (not only
  hosted login), so single sign-on users appear and can be blocked.
- **Revoke** (Admin/Owner, step-up) deletes the user's grants for the organization's clients and
  every token and code under them, and removes those clients from the user's provider sessions.
  The sessions stay: they are the user's single sign-on across organizations.
- **Block** sets `organization_users.blockedAt` and revokes. It is enforced in the provider for
  that organization's clients only: a login-prompt check (`organization_access_blocked`) sends a
  signed-in blocked user to hosted login, which says why and refuses to finish
  (`access_blocked`, audited `auth.blocked` DENIED); `prompt=none` gets `login_required`; and
  `findAccount` returns nothing when a token or code of that organization's client is used, so
  refresh, code exchange and UserInfo fail even for tokens that survived. JWT access tokens for
  the organization's APIs live at most 15 minutes and are not tracked.
- **Remove from organization** = revoke + delete consents to its apps + block. There is no way
  for an organization to delete an identity. The blocked row stays, so the person cannot return
  unnoticed; unblock reverses it.
- **Organization deletion**: Owner, step-up, the exact name typed. In one transaction it revokes
  every grant, token and code of the organization's clients (and their session entries), then
  deletes the organization, cascading to applications and API resources (with consents),
  domains, invitations, memberships and `organization_users`. The platform organization cannot
  be deleted. `organization.deleted` is audited; the audit log has no foreign keys and remains.
- **Organization export** (Admin/Owner, 10 an hour): one JSON download, streamed (the audit log
  in keyset batches). Applications without secret hashes, members, domains, pending invitations,
  users by subject, and audit events whose actor is shown as the pairwise subject for the
  organization, never a global id.
- **Sessions & devices.** `session_activity` (keyed by session `uid`) records the IP and user
  agent of the browser at each authorization and the time of each token issued from the
  session; the cleanup job deletes rows whose session ended. The portal and API identify a
  session by its `uid`, never by its id, which is the session cookie's value. Portal JWTs carry
  `session_uid` (management audience only), so the account page marks the current session and
  "sign out everywhere else" (step-up) keeps it and its grants while deleting every other
  session, grant and token.
- **Account deletion**: step-up and the word `DELETE`. In one serializable transaction it refuses
  while the user is the only Owner of any organization (`last_owner`, 409, audited DENIED),
  deletes the user's provider sessions, grants, tokens and codes, and deletes the user row,
  cascading to passkeys, contacts, recovery codes and requests, consents, memberships,
  `organization_users` and session activity. Portal tokens and step-ups are revoked; every
  verified email gets a confirmation. `user.deleted` is audited with the former id.
- **Download my data** (5 an hour): profile, passkeys (no public keys), contacts, recovery-code
  counts (no hashes), recovery requests, memberships, each organization's subject and block
  state, consents, sessions and the user's own audit trail, streamed.

## Consequences

- A blocked person can create a new Authora account and appear as a new subject; an
  organization that needs stronger guarantees must verify identity in its own app.
- Sign-out and block reach opaque and refresh tokens at once, API JWTs within 15 minutes.
- After account deletion the old subjects are never issued again; organizations keep their own
  records keyed by them. Audit events keep the deleted id, without a way to resolve it.
- Revoking or deleting with a provider session in flight could re-add a client entry to that
  session; the grant it pointed to is gone, so the next authorization asks for consent again.
