# 0006 — Step-up for account changes; recovery codes and a 24-hour recovery wait

**Status:** accepted · 2026-11-20 · refines 0003

## Decision

- **Step-up.** Adding or removing a passkey, adding or removing a recovery contact and
  generating recovery codes need a user-verified passkey assertion from the last 5 minutes.
  The portal cannot run WebAuthn for the RP ID (0004), so it asks the API for a single-use
  ceremony (5 minutes, bound to the user and the portal session = access-token `jti`) and
  sends the browser to `/account/verify/<id>` on the auth domain. A successful assertion
  with one of that user's passkeys writes `stepup:<user>:<jti>` to Redis; the management API
  checks it server-side. For "add a passkey", the registration challenge is returned only
  in the response to that assertion, so a leaked ceremony link cannot enroll a key.
- **No lockout.** The last passkey cannot be removed.
- **Recovery codes.** 10 codes of 80 bits, shown once, stored as SHA-256, single use,
  regenerating replaces the set, rate-limited per IP. A code works immediately; the user
  must enroll a new passkey in the same hosted-login flow.
- **Email/phone recovery waits 24 hours.** A verified one-time code opens a
  `recovery_requests` row; all verified contacts get a "this wasn't me" cancel link
  (token hashed at rest, carried in the URL fragment). A passkey or recovery-code sign-in
  during the wait cancels it. After the wait, a fresh code lets the user enroll a passkey.
- **Completing recovery** (either path) deletes the user's other provider sessions, grants
  and every token under those grants, and is audited and notified.

## Consequences

- Users without a second passkey or recovery codes wait a day to recover; this is the
  price of not letting a taken-over inbox take over the account.
- Management-API access tokens are stateless JWTs (15 minutes) and are not revoked by
  recovery; they expire on their own and cannot pass step-up without a passkey.
