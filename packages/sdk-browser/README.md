# @authaas/sdk-browser

Official browser SPA SDK for **AuthaaS (Authora)** — passwordless authentication using **Passkeys (WebAuthn / FIDO2)** and **OpenID Connect (Authorization Code + PKCE `S256`)** for pure frontend apps (React, Vite, Vue, Angular, or vanilla JS).

Built on top of the OpenID-certified [`oauth4webapi`](https://github.com/panva/oauth4webapi) library.

---

## Features

- **Public-client PKCE `S256` (`token_endpoint_auth_method: 'none'`)**: No client secrets shipped to the browser.
- **Synchronous setup + lazy OIDC discovery**: Instantiate once at module scope without top-level `await`.
- **Safe storage defaults**: Ephemeral PKCE state lives only in `sessionStorage` between redirect and callback; tokens stay strictly in memory (`createMemorySessionStore`).
- **React 19 StrictMode safe**: Concurrent `finishLogin()` calls for the same callback URL share a single token exchange so the authorization code is never consumed twice.
- **Rotating refresh tokens & RFC 8707 API tokens**: Full support for `offline_access` rotation, UserInfo, revocation, and RP-initiated logout.

---

## Installation

```bash
npm install @authaas/sdk-browser
```

---

## Prerequisites

1. Register a **Single-page app (`SPA`)** in your **Authora Developer Portal**:
   - Add your exact callback URL (e.g. `http://localhost:5173/callback` in dev or `https://app.example.com/callback` in prod).
   - Add your app's origin (e.g. `http://localhost:5173` or `https://app.example.com`) under **Allowed CORS origins** so the browser can call `/oidc/token`, `/oidc/me`, and `/oidc/token/revocation`.
   - Optionally add a **Post-logout redirect URI** (e.g. `http://localhost:5173/`).
2. Add your config to `.env` (for Vite):

```env
VITE_AUTHORA_ISSUER=http://localhost:3001/oidc
VITE_AUTHORA_CLIENT_ID=app_xxxxxxxxxxxxxxxxxxxxxx
```

> **Note:** `http://` issuers are allowed only on loopback (`localhost`, `127.0.0.1`, `[::1]`) for local development. Production issuers must use `https://`.

---

## Quick Start (React / Vite)

### 1. Create your auth client (`src/auth.js`)

```ts
import { createBrowserAuthClient, createMemorySessionStore } from '@authaas/sdk-browser';

export const auth = createBrowserAuthClient({
  issuer: import.meta.env.VITE_AUTHORA_ISSUER,
  clientId: import.meta.env.VITE_AUTHORA_CLIENT_ID,
  redirectUri: `${window.location.origin}/callback`,
  scope: 'openid profile email offline_access',
});

export const sessionStore = createMemorySessionStore();
```

### 2. Trigger sign-in and sign-out

```tsx
// Sign in button
<button onClick={() => auth.startLogin({ returnTo: '/account' })}>
  Sign in with Passkey
</button>

// Sign out button
<button
  onClick={async () => {
    const idToken = sessionStore.get()?.idToken;
    sessionStore.clear();
    await auth.logout(idToken);
  }}
>
  Sign out
</button>
```

### 3. Handle `/callback`

```tsx
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth, sessionStore } from './auth';

export function AuthCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    auth
      .finishLogin()
      .then(async (session) => {
        const profile = await auth.fetchUserInfo(session);
        sessionStore.set({ ...session, profile });
        navigate(session.returnTo ?? '/', { replace: true });
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Sign-in failed'));
  }, [navigate]);

  if (error) return <p>{error}</p>;
  return <p>Signing you in...</p>;
}
```

---

## API Reference

### `createBrowserAuthClient(options: BrowserAuthClientOptions): BrowserAuthClient`

| Option                  | Type                 | Required | Description                                                               |
| ----------------------- | -------------------- | -------- | ------------------------------------------------------------------------- |
| `issuer`                | `string`             | Yes      | OIDC issuer URL (e.g. `https://auth.example.com/oidc`).                   |
| `clientId`              | `string`             | Yes      | SPA Client ID from the Authora Developer Portal.                          |
| `redirectUri`           | `string`             | Yes      | Exact registered callback URI.                                            |
| `postLogoutRedirectUri` | `string`             | No       | Default post-logout URI (`${window.location.origin}/`).                   |
| `scope`                 | `string`             | No       | Space-separated OIDC scopes. Defaults to `'openid profile'`.              |
| `resource`              | `string`             | No       | RFC 8707 API resource indicator (`aud` for JWT access tokens).            |
| `storage`               | `TransactionStorage` | No       | Custom ephemeral transaction store (defaults to `window.sessionStorage`). |

### Methods

- **`startLogin(extra?: { prompt?: string; loginHint?: string; returnTo?: string })`** — Saves PKCE state in `sessionStorage` and redirects to Authora hosted login.
- **`buildLoginUrl(extra?)`** — Builds `{ url, transaction }` without redirecting.
- **`finishLogin(callbackUrl?, explicitTransaction?)`** — Validates `state`, `nonce`, and PKCE `S256`, exchanges the code, and returns `BrowserAuthSession` (`{ sub, claims, idToken, accessToken, refreshToken?, expiresAt?, returnTo? }`).
- **`refresh(refreshToken)`** — Exchanges a rotating refresh token for a new `BrowserAuthSession`.
- **`fetchUserInfo(session)`** — Fetches consented claims (`name`, `email`, `email_verified`) from `/oidc/me`.
- **`revoke(token)`** — Revokes an access or refresh token.
- **`logoutUrl(idToken?, postLogoutRedirectUri?)` / `logout(...)`** — Ends the Authora SSO session and redirects back to your app.
- **`createMemorySessionStore()`** — Lightweight in-memory session holder with `get()`, `set()`, `clear()`, and `isExpired(bufferSeconds)`.

---

## Security Notes

- **Avoid `localStorage` for tokens**: Keep access and refresh tokens in memory (`React` state / context or `createMemorySessionStore`).
- **Configure exact CORS origins**: In Authora Portal, add your exact origin (e.g. `https://app.example.com`) to **Allowed CORS origins** on the SPA app.
- **Prefer a backend (`@authaas/sdk-node`) when available**: If your app already has a Node/Next.js backend, confidential `WEB` clients keep tokens completely out of browser JavaScript.
