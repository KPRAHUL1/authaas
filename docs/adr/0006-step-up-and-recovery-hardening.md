# 0006 — Step-up for account changes; recovery codes and a 24-hour recovery wait

**Status:** accepted · 2026-11-20 · refines 0003

## Decision

- **Step-up.** Adding or removing a passkey, adding or removing a recovery contact,
  generating recovery codes, inviting an admin or owner, changing a member's role, rotating a
  client secret and changing an application's redirect or post-logout URIs need a
  user-verified passkey assertion from the last 5 minutes.
  The portal cannot run WebAuthn for the RP ID (0004), so it asks the API for a single-use
  ceremony (5 minutes, bound to the user and the portal session = access-token `jti`) and
  sends the browser to `/account/verify/<id>` on the auth domain. The verify page shows when
  the ceremony was requested and the IP and user agent the portal saw. A successful assertion
  with one of that user's passkeys does not grant the step-up: it sends the browser back to
  `PORTAL_ORIGIN/account/step-up/done` with a one-time code (2 minutes), which the portal
  redeems with its own access token. Only a token whose `jti` is the ceremony's session gets
  `stepup:<user>:<jti>` in Redis; a mismatch burns the code and is audited. A ceremony link
  relayed to the user therefore unlocks nothing for the relayer. For "add a passkey", the
  registration challenge is returned only in the response to that assertion, so a leaked
  ceremony link cannot enroll a key.
- **No lockout.** The last passkey cannot be removed; removals lock the user row, so
  concurrent removals cannot pass the check together.
- **Recovery codes.** 10 codes of 80 bits, shown once, stored as SHA-256, single use,
  regenerating replaces the set, rate-limited per IP. A code works immediately; the user
  must enroll a new passkey in the same hosted-login flow.
- **Email/phone recovery waits 24 hours.** A verified one-time code opens a
  `recovery_requests` row; all verified contacts get a "this wasn't me" cancel link
  (token hashed at rest, carried in the URL fragment). A passkey or recovery-code sign-in
  during the wait cancels it. After the wait, a fresh code lets the user enroll a passkey for
  24 hours (`expiresAt`); after that the request expires and recovery needs a new request,
  wait and alerts. A partial unique index allows one open request per user. Wrong one-time
  codes are capped at 20 a day per recovery address, and starting recovery answers with the
  same status and timing whether or not the address exists (delivery runs in the background).
- **Completing recovery** (either path) deletes the user's other provider sessions, grants
  and every token under those grants, and is audited and notified.
- **Revoking portal access tokens.** They are stateless JWTs, so a per-user watermark
  `revoked_before:<user>` (epoch seconds, 20-minute TTL) is written on completing recovery,
  on revoking a session from the account page and on sign-out at the provider
  (`end_session.success`). `AccessTokenGuard` rejects tokens with `iat` before it; the same
  moment deletes the user's step-ups and open ceremonies. The watermark is whole seconds and
  compared strictly, so the token the recovering browser receives next keeps working; revoking
  a session exempts the caller's own token (`jti`).

## Consequences

- Users without a second passkey or recovery codes wait a day to recover; this is the
  price of not letting a taken-over inbox take over the account.
- Portal access tokens do not name their provider session, so revoking any session, or
  signing out anywhere, ends every portal token of the user (other browsers sign in again
  through SSO). A token issued in the same second as a revocation survives it.
- Refresh tokens and authorization codes are consumed with a conditional update; a concurrent
  second use is treated as reuse (`invalid_grant`, grant revoked).
