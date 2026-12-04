import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createBrowserAuthClient, createMemorySessionStore } from '../src/index.js';

const b64u = (v: Buffer | string) => Buffer.from(v).toString('base64url');

function createMockOidcServer() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const issuer = 'https://auth.example.com/oidc';
  let tokenCalls = 0;
  let lastGrantType = '';

  const signIdToken = (claims: Record<string, unknown>) => {
    const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' }));
    const payload = b64u(JSON.stringify(claims));
    const sig = b64u(sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey));
    return `${header}.${payload}.${sig}`;
  };

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/me`,
        jwks_uri: `${issuer}/jwks`,
        revocation_endpoint: `${issuer}/token/revocation`,
        end_session_endpoint: `${issuer}/session/end`,
        response_types_supported: ['code'],
        subject_types_supported: ['pairwise'],
        id_token_signing_alg_values_supported: ['RS256'],
      });
    }

    if (url === `${issuer}/jwks`) {
      return Response.json({ keys: [publicJwk] });
    }

    if (url === `${issuer}/token`) {
      tokenCalls += 1;
      const body = new URLSearchParams(String(init?.body ?? ''));
      lastGrantType = body.get('grant_type') ?? '';
      const now = Math.floor(Date.now() / 1000);
      const idToken = signIdToken({
        iss: issuer,
        sub: 'pairwise_user_123',
        aud: 'app_spa_1',
        iat: now,
        exp: now + 300,
        ...(lastGrantType === 'authorization_code' ? { nonce: currentNonce } : {}),
      });
      return Response.json({
        access_token: lastGrantType === 'refresh_token' ? 'at_rotated' : 'at_initial',
        token_type: 'Bearer',
        expires_in: 600,
        id_token: idToken,
        refresh_token: lastGrantType === 'refresh_token' ? 'rt_2' : 'rt_1',
      });
    }

    if (url === `${issuer}/me`) {
      return Response.json({
        sub: 'pairwise_user_123',
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        email_verified: true,
      });
    }

    if (url === `${issuer}/token/revocation`) {
      return new Response(null, { status: 200 });
    }

    return new Response('Not found', { status: 404 });
  };

  let currentNonce = '';

  return {
    issuer,
    mockFetch,
    setNonce: (n: string) => {
      currentNonce = n;
    },
    get tokenCalls() {
      return tokenCalls;
    },
  };
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}

describe('@authaas/sdk-browser', () => {
  it('enforces https outside localhost development', () => {
    expect(() =>
      createBrowserAuthClient({
        issuer: 'http://auth.example.com/oidc',
        clientId: 'app_1',
        redirectUri: 'https://app.example.com/callback',
      }),
    ).toThrow(/https/);

    expect(() =>
      createBrowserAuthClient({
        issuer: 'http://localhost:3001/oidc',
        clientId: 'app_1',
        redirectUri: 'http://localhost:5173/callback',
      }),
    ).not.toThrow();
  });

  it('builds PKCE S256 login URL, exchanges code once under concurrent calls, refreshes, and logs out', async () => {
    const server = createMockOidcServer();
    const storage = memoryStorage();
    const auth = createBrowserAuthClient({
      issuer: server.issuer,
      clientId: 'app_spa_1',
      redirectUri: 'https://app.example.com/callback',
      postLogoutRedirectUri: 'https://app.example.com/',
      scope: 'openid profile email offline_access',
      resource: 'https://api.example.com',
      storage,
      fetch: server.mockFetch,
    });

    const { url, transaction } = await auth.buildLoginUrl({ returnTo: '/dashboard' });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://auth.example.com/oidc/auth');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('prompt')).toBe('consent');
    expect(parsed.searchParams.get('resource')).toBe('https://api.example.com');
    expect(transaction.returnTo).toBe('/dashboard');

    server.setNonce(transaction.nonce);
    storage.setItem('authaas:tx', JSON.stringify(transaction));

    const callbackUrl = `https://app.example.com/callback?code=code_123&state=${encodeURIComponent(
      transaction.state,
    )}`;

    // Simulate React StrictMode invoking finishLogin twice concurrently for the same URL.
    const [s1, s2] = await Promise.all([
      auth.finishLogin(callbackUrl),
      auth.finishLogin(callbackUrl),
    ]);
    expect(server.tokenCalls).toBe(1);
    expect(s1.sub).toBe('pairwise_user_123');
    expect(s1.accessToken).toBe('at_initial');
    expect(s1.refreshToken).toBe('rt_1');
    expect(s1.returnTo).toBe('/dashboard');
    expect(s2).toEqual(s1);

    const profile = await auth.fetchUserInfo(s1);
    expect(profile.email).toBe('ada@example.com');

    const refreshed = await auth.refresh(s1.refreshToken!);
    expect(refreshed.accessToken).toBe('at_rotated');
    expect(refreshed.refreshToken).toBe('rt_2');

    await expect(auth.revoke(refreshed.refreshToken!)).resolves.toBeUndefined();

    const logout = await auth.logoutUrl(refreshed.idToken);
    const logoutParsed = new URL(logout);
    expect(logoutParsed.pathname).toBe('/oidc/session/end');
    expect(logoutParsed.searchParams.get('id_token_hint')).toBe(refreshed.idToken);
    expect(logoutParsed.searchParams.get('post_logout_redirect_uri')).toBe(
      'https://app.example.com/',
    );
  });

  it('rejects unsafe external returnTo paths', async () => {
    const server = createMockOidcServer();
    const auth = createBrowserAuthClient({
      issuer: server.issuer,
      clientId: 'app_spa_1',
      redirectUri: 'https://app.example.com/callback',
      storage: memoryStorage(),
      fetch: server.mockFetch,
    });

    const { transaction } = await auth.buildLoginUrl({ returnTo: '//evil.example' });
    expect(transaction.returnTo).toBeUndefined();
  });

  it('tracks in-memory session expiry cleanly', () => {
    const store = createMemorySessionStore();
    expect(store.get()).toBeNull();
    expect(store.isExpired()).toBe(false);

    store.set({ expiresAt: Math.floor(Date.now() / 1000) + 10 });
    expect(store.isExpired(30)).toBe(true);
    expect(store.isExpired(5)).toBe(false);

    store.clear();
    expect(store.get()).toBeNull();
  });
});
