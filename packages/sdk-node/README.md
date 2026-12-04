# @authaas/sdk-node

Official server-side Node.js SDK for **AuthaaS (Authora)** — passwordless authentication using **Passkeys (WebAuthn / FIDO2)** and **OpenID Connect (Authorization Code + PKCE `S256`)**.

Built on top of the OpenID-certified [`openid-client`](https://github.com/panva/openid-client) library with opinionated security defaults.

---

## Features

- **Passkey-first OIDC login**: Redirect users to Authora's hosted login (Face ID, Touch ID, Windows Hello, security keys, and synced passkeys).
- **PKCE `S256`, `state`, and `nonce` always enforced**: No implicit flow, no weak challenges.
- **Discovery-driven**: Automatically resolves OIDC endpoints and JWKS from `<issuer>/.well-known/openid-configuration`.
- **Rotating refresh tokens**: Built-in `refresh()` helper supporting single-use refresh token rotation and reuse detection.
- **API resource access tokens (RFC 8707)**: Request audience-bound `RS256` JWT access tokens (`typ: at+jwt`) for your own backend APIs.
- **Pairwise privacy-preserving `sub`**: Every organization receives a distinct, stable `sub` per user so identities cannot be correlated across tenants.
- **TypeScript-first**: Ships full `.d.ts` declarations and ESM exports (`Node >= 20`).

---

## Installation

```bash
npm install @authaas/sdk-node
```

---

## Prerequisites

1. Register an application in your **Authora Developer Portal**:
   - Choose **Web** (`WEB`) for server-side apps (gives you a `clientId` and `clientSecret`).
   - Add your exact callback URL (e.g. `http://localhost:8080/callback` in dev or `https://app.example.com/callback` in prod).
   - Optionally add a post-logout redirect URL (e.g. `https://app.example.com/`).
2. Add your credentials to `.env`:

```env
AUTHORA_ISSUER=https://auth.example.com/oidc
AUTHORA_CLIENT_ID=app_xxxxxxxxxxxxxxxxxxxxxx
AUTHORA_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
APP_ORIGIN=https://app.example.com
```

> **Note:** `http://` issuers are permitted only on loopback (`localhost`, `127.0.0.1`, `[::1]`) for local development. All non-local issuers must use `https://`.

---

## Quick Start (Express)

```ts
import express from 'express';
import session from 'express-session';
import { createAuthClient } from '@authaas/sdk-node';

const origin = process.env.APP_ORIGIN!;

const auth = await createAuthClient({
  issuer: process.env.AUTHORA_ISSUER!,
  clientId: process.env.AUTHORA_CLIENT_ID!,
  clientSecret: process.env.AUTHORA_CLIENT_SECRET,
  redirectUri: `${origin}/callback`,
  scope: 'openid profile email offline_access',
});

const app = express();
app.use(
  session({
    secret: process.env.SESSION_SECRET!,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:') },
  }),
);

// 1. Redirect user to Authora hosted login
app.get('/login', async (req, res) => {
  const { url, transaction } = await auth.startLogin();
  req.session.login = transaction; // keep PKCE verifier, state, and nonce server-side
  res.redirect(url);
});

// 2. Exchange authorization code & verify ID token
app.get('/callback', async (req, res) => {
  const transaction = req.session.login;
  delete req.session.login;
  if (!transaction) return res.redirect('/');

  const sessionTokens = await auth.finishLogin(new URL(req.originalUrl, origin), transaction);
  const profile = await auth.fetchUserInfo(sessionTokens);

  // Use `sessionTokens.sub` as the user primary key in your database
  req.session.user = {
    sub: sessionTokens.sub,
    name: profile.name,
    email: profile.email,
    idToken: sessionTokens.idToken,
    refreshToken: sessionTokens.refreshToken,
  };
  res.redirect('/');
});

// 3. Sign out of both your app and Authora
app.post('/logout', (req, res) => {
  const idToken = req.session.user?.idToken;
  req.session.destroy(() => {
    res.redirect(idToken ? auth.logoutUrl(idToken, `${origin}/`) : '/');
  });
});

app.listen(8080);
```

---

## Common Workflows

### Rotating Refresh Tokens

Include `offline_access` in `scope` to receive a `refreshToken` (Authora enforces explicit consent per OIDC Core §11):

```ts
const nextSession = await auth.refresh(currentRefreshToken);
// Persist `nextSession.refreshToken` right away — the previous refresh token is invalidated.
// Reusing an old refresh token revokes the entire grant for safety.
```

### Protecting a Separate Backend API (RFC 8707)

If your app calls a separate backend API registered in Authora, pass its `resource` identifier to `createAuthClient`:

```ts
const auth = await createAuthClient({
  issuer: process.env.AUTHORA_ISSUER!,
  clientId: process.env.AUTHORA_CLIENT_ID!,
  clientSecret: process.env.AUTHORA_CLIENT_SECRET,
  redirectUri: `${origin}/callback`,
  scope: 'openid profile email',
  resource: 'https://api.example.com',
});

// `session.accessToken` is now an RS256 JWT (`typ: at+jwt`) with `aud: https://api.example.com`.
// Note: Resource-bound JWT access tokens are meant for your API and do not work at `/oidc/me`.
```

Verify the JWT in your API using [`jose`](https://github.com/panva/jose):

```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';

const jwks = createRemoteJWKSet(new URL('https://auth.example.com/oidc/jwks'));

export async function verifyBearerToken(authHeader: string | undefined) {
  const token = authHeader?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new Error('Missing bearer token');

  const { payload } = await jwtVerify(token, jwks, {
    issuer: 'https://auth.example.com/oidc',
    audience: 'https://api.example.com',
    typ: 'at+jwt',
    algorithms: ['RS256'],
  });
  return payload;
}
```

### Revoking a Token

```ts
await auth.revoke(session.refreshToken ?? session.accessToken);
```

---

## API Reference

### `createAuthClient(options: AuthClientOptions): Promise<AuthClient>`

| Option         | Type     | Required       | Description                                                    |
| -------------- | -------- | -------------- | -------------------------------------------------------------- |
| `issuer`       | `string` | Yes            | OIDC issuer URL (e.g. `https://auth.example.com/oidc`).        |
| `clientId`     | `string` | Yes            | Application Client ID from the Authora Developer Portal.       |
| `clientSecret` | `string` | For `WEB` apps | Client secret for confidential apps; omit for public clients.  |
| `redirectUri`  | `string` | Yes            | Exact registered callback URL.                                 |
| `scope`        | `string` | No             | Space-separated OIDC scopes. Defaults to `'openid profile'`.   |
| `resource`     | `string` | No             | RFC 8707 API resource indicator (`aud` for JWT access tokens). |

### Methods on `AuthClient`

- **`startLogin(extra?: { prompt?: string; loginHint?: string })`**  
  Returns `Promise<{ url: string; transaction: LoginTransaction }>`. Store `transaction` (`codeVerifier`, `state`, `nonce`) in an `HttpOnly` encrypted cookie or server-side session between redirects.
- **`finishLogin(callbackUrl: string | URL, transaction: LoginTransaction)`**  
  Validates `state`, `nonce`, issuer, and authorization code with PKCE `S256`. Returns `Promise<AuthSession>` (`{ sub, claims, idToken, accessToken, refreshToken?, expiresAt? }`).
- **`refresh(refreshToken: string)`**  
  Exchanges a refresh token for a rotated `AuthSession`.
- **`fetchUserInfo(session: Pick<AuthSession, 'accessToken' | 'sub'>)`**  
  Fetches consented user claims (`name`, `email`, `email_verified`) from the UserInfo endpoint and verifies the `sub` matches.
- **`revoke(token: string)`**  
  Revokes an access token or refresh token at Authora's revocation endpoint.
- **`logoutUrl(idToken: string, postLogoutRedirectUri: string)`**  
  Returns the RP-initiated logout URL that ends the user's Authora SSO session and redirects back to a registered post-logout URI.

---

## Security Best Practices

- **Keep `transaction` and tokens server-side**: Store `LoginTransaction` and `AuthSession` in a server session or encrypted `HttpOnly` cookie, never in browser `localStorage`.
- **Key users by `sub`, not `email`**: `sub` is permanent and unique to your organization; `email` is only released when the user consents to the `email` scope.
- **Regenerate session IDs on callback**: Always rotate your app's session cookie ID inside `/callback` after `finishLogin()` succeeds to prevent session fixation.
