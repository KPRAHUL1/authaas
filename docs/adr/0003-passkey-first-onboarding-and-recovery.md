# 0003 — Passkey-first onboarding with optional recovery methods

**Status:** accepted · 2026-11-19

## Decision

- Sign-up requires no email: the user creates a discoverable passkey with user
  verification, then is offered (not forced) to add a recovery email or phone, verified
  with a 6-digit one-time code.
- Recovery: enter a verified recovery address → one-time code → enroll a **new passkey**.
  Recovery grants nothing else. Every verified contact is notified and the event is audited.
- `recovery/start` answers identically whether or not the address exists.
- OTPs: stored hashed, 10-minute lifetime, 5 attempts, single use, rate-limited per IP
  and per address. Phone delivery uses SNS or is disabled per environment.
- Consent is auto-approved for now; a consent screen is required before releasing contact
  claims to applications.

## Consequences

- Users who skip recovery and lose every passkey lose the account; the UI warns them and
  the portal account page keeps warning until a method is added.
- Recovery by email/phone is weaker than a passkey. It is throttled, notified and audited;
  stronger options (recovery codes, a second passkey prompt) are on the roadmap.
