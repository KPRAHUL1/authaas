/**
 * Authora Browser / SPA SDK. A thin, opinionated layer over `oauth4webapi` (OpenID-certified):
 * public-client Authorization Code + PKCE S256, state and nonce always on, discovery-driven.
 *
 *   const auth = createBrowserAuthClient({ issuer, clientId, redirectUri });
 *   await auth.startLogin();                              // redirects to hosted login
 *   const session = await auth.finishLogin();             // on /callback
 */
import * as oauth from 'oauth4webapi';

export interface TransactionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BrowserAuthClientOptions {
  /** e.g. https://auth.example.com/oidc */
  issuer: string;
  /** SPA / Public application Client ID from the Authora Developer Portal. */
  clientId: string;
  /** Must exactly match a redirect URI registered for the application. */
  redirectUri: string;
  /** Default URI to return to after logout. Defaults to `${window.location.origin}/`. */
  postLogoutRedirectUri?: string;
  /** Defaults to "openid profile". Add "offline_access" to receive rotating refresh tokens. */
  scope?: string;
  /**
   * Identifier of one of your organization's APIs (RFC 8707). The access token is then a JWT
   * for that API (its `aud`); it no longer works at UserInfo.
   */
  resource?: string;
  /**
   * Storage for the ephemeral PKCE transaction between login redirect and callback.
   * Defaults to `window.sessionStorage` (never `localStorage`).
   */
  storage?: TransactionStorage;
  /** Storage key prefix for the ephemeral PKCE transaction. Defaults to "authaas:tx". */
  storageKey?: string;
  /** Optional custom fetch function (primarily for testing). */
  fetch?: typeof globalThis.fetch;
}

/** Ephemeral per-login PKCE secrets stored in `sessionStorage` until `/callback`. */
export interface BrowserLoginTransaction {
  codeVerifier: string;
  state: string;
  nonce: string;
  returnTo?: string;
}

export interface BrowserAuthSession {
  /** Pairwise subject: stable for your organization, unlinkable across organizations. */
  sub: string;
  claims: oauth.IDToken;
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  /** Epoch seconds. */
  expiresAt?: number;
  /** Optional relative path saved before redirecting to Authora. */
  returnTo?: string;
}

const isLoopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

const safeReturnTo = (value: string | undefined): string | undefined =>
  value && value.startsWith('/') && !value.startsWith('//') ? value : undefined;

function defaultStorage(): TransactionStorage {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    throw new Error('sessionStorage is not available; pass a custom `storage` option');
  }
  return window.sessionStorage;
}

function toSession(result: oauth.TokenEndpointResponse, returnTo?: string): BrowserAuthSession {
  const claims = oauth.getValidatedIdTokenClaims(result);
  if (!claims || !result.id_token) {
    throw new Error('Token response did not include an ID token');
  }
  return {
    sub: claims.sub,
    claims,
    idToken: result.id_token,
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    expiresAt: result.expires_in ? Math.floor(Date.now() / 1000) + result.expires_in : undefined,
    ...(returnTo ? { returnTo } : {}),
  };
}

/**
 * Creates a browser SPA OIDC client using public-client PKCE (`S256`) authentication.
 * Validation runs synchronously; OIDC discovery runs lazily on first use and is cached.
 */
export function createBrowserAuthClient(options: BrowserAuthClientOptions) {
  const issuer = new URL(options.issuer);
  if (issuer.protocol !== 'https:' && !isLoopback(issuer)) {
    throw new Error('The issuer must use https (http is allowed only for localhost development)');
  }
  if (!options.clientId) throw new Error('clientId is required');
  if (!options.redirectUri) throw new Error('redirectUri is required');

  const scope = options.scope ?? 'openid profile';
  const storageKey = options.storageKey ?? 'authaas:tx';
  const client: oauth.Client = {
    client_id: options.clientId,
    token_endpoint_auth_method: 'none',
  };
  const clientAuth = oauth.None();

  // `allowInsecureRequests` is enabled strictly for local http://localhost development.
  const requestOptions = {
    ...(issuer.protocol === 'http:' ? { [oauth.allowInsecureRequests]: true } : {}),
    ...(options.fetch ? { [oauth.customFetch]: options.fetch } : {}),
  };

  let discoveryPromise: Promise<oauth.AuthorizationServer> | undefined;
  // Deduplicates React StrictMode double-invocations on `/callback`.
  const inflightCallbacks = new Map<string, Promise<BrowserAuthSession>>();

  function discover(): Promise<oauth.AuthorizationServer> {
    discoveryPromise ??= (async () => {
      const res = await oauth.discoveryRequest(issuer, requestOptions);
      return oauth.processDiscoveryResponse(issuer, res);
    })().catch((err: unknown) => {
      discoveryPromise = undefined;
      throw err;
    });
    return discoveryPromise;
  }

  function getStorage(): TransactionStorage {
    return options.storage ?? defaultStorage();
  }

  async function buildLoginUrl(
    extra: { prompt?: string; loginHint?: string; returnTo?: string } = {},
  ): Promise<{ url: string; transaction: BrowserLoginTransaction }> {
    const as = await discover();
    if (!as.authorization_endpoint) {
      throw new Error('Issuer metadata is missing authorization_endpoint');
    }
    const transaction: BrowserLoginTransaction = {
      codeVerifier: oauth.generateRandomCodeVerifier(),
      state: oauth.generateRandomState(),
      nonce: oauth.generateRandomNonce(),
      ...(safeReturnTo(extra.returnTo) ? { returnTo: safeReturnTo(extra.returnTo) } : {}),
    };
    // Refresh tokens are only issued with explicit consent (OIDC Core §11).
    const prompt =
      extra.prompt ?? (scope.split(' ').includes('offline_access') ? 'consent' : undefined);
    const url = new URL(as.authorization_endpoint);
    url.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: options.redirectUri,
      response_type: 'code',
      scope,
      code_challenge: await oauth.calculatePKCECodeChallenge(transaction.codeVerifier),
      code_challenge_method: 'S256',
      state: transaction.state,
      nonce: transaction.nonce,
      ...(prompt ? { prompt } : {}),
      ...(options.resource ? { resource: options.resource } : {}),
      ...(extra.loginHint ? { login_hint: extra.loginHint } : {}),
    }).toString();

    return { url: url.href, transaction };
  }

  async function exchangeCallback(
    callbackUrl: string | URL,
    explicitTransaction?: BrowserLoginTransaction,
  ): Promise<BrowserAuthSession> {
    let tx = explicitTransaction;
    if (!tx) {
      const store = getStorage();
      const raw = store.getItem(storageKey);
      store.removeItem(storageKey);
      if (!raw) throw new Error('Login session expired or missing. Please sign in again.');
      tx = JSON.parse(raw) as BrowserLoginTransaction;
    }

    const as = await discover();
    const url = new URL(
      callbackUrl,
      typeof window !== 'undefined' ? window.location.origin : undefined,
    );
    const params = oauth.validateAuthResponse(as, client, url, tx.state);
    const tokenRes = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      clientAuth,
      params,
      options.redirectUri,
      tx.codeVerifier,
      requestOptions,
    );
    const result = await oauth.processAuthorizationCodeResponse(as, client, tokenRes, {
      expectedNonce: tx.nonce,
      requireIdToken: true,
    });
    return toSession(result, safeReturnTo(tx.returnTo));
  }

  return {
    /** Builds the hosted-login URL and PKCE transaction without redirecting. */
    buildLoginUrl,

    /** Saves the PKCE transaction in `sessionStorage` and redirects to Authora hosted login. */
    async startLogin(extra: { prompt?: string; loginHint?: string; returnTo?: string } = {}) {
      const { url, transaction } = await buildLoginUrl(extra);
      getStorage().setItem(storageKey, JSON.stringify(transaction));
      window.location.assign(url);
    },

    /**
     * Completes login on `/callback`: validates `state` & `nonce`, exchanges the authorization
     * code with PKCE `S256`, and returns the session. Concurrent calls for the same callback URL
     * (e.g. React StrictMode) share the same in-flight exchange.
     */
    async finishLogin(
      callbackUrl: string | URL = window.location.href,
      explicitTransaction?: BrowserLoginTransaction,
    ): Promise<BrowserAuthSession> {
      const key = typeof callbackUrl === 'string' ? callbackUrl : callbackUrl.href;
      if (explicitTransaction) {
        return exchangeCallback(callbackUrl, explicitTransaction);
      }
      let pending = inflightCallbacks.get(key);
      if (!pending) {
        pending = exchangeCallback(callbackUrl).finally(() => {
          setTimeout(() => inflightCallbacks.delete(key), 0);
        });
        inflightCallbacks.set(key, pending);
      }
      return pending;
    },

    /** Rotating refresh: the old refresh token stops working. Reusing it revokes the grant. */
    async refresh(refreshToken: string): Promise<BrowserAuthSession> {
      const as = await discover();
      const res = await oauth.refreshTokenGrantRequest(
        as,
        client,
        clientAuth,
        refreshToken,
        requestOptions,
      );
      return toSession(await oauth.processRefreshTokenResponse(as, client, res));
    },

    /** Profile claims (e.g. `name`, `email`) live at UserInfo; the ID token carries `sub`. */
    async fetchUserInfo(
      session: Pick<BrowserAuthSession, 'accessToken' | 'sub'>,
    ): Promise<oauth.UserInfoResponse> {
      const as = await discover();
      const res = await oauth.userInfoRequest(as, client, session.accessToken, requestOptions);
      return oauth.processUserInfoResponse(as, client, session.sub, res);
    },

    /** Revokes an access or refresh token at Authora. */
    async revoke(token: string): Promise<void> {
      const as = await discover();
      const res = await oauth.revocationRequest(as, client, clientAuth, token, requestOptions);
      await oauth.processRevocationResponse(res);
    },

    /** Builds the URL that ends the Authora SSO session and returns to `postLogoutRedirectUri`. */
    async logoutUrl(idToken?: string, postLogoutRedirectUri?: string): Promise<string> {
      const as = await discover();
      const fallback =
        postLogoutRedirectUri ??
        options.postLogoutRedirectUri ??
        (typeof window !== 'undefined' ? `${window.location.origin}/` : '/');
      if (!as.end_session_endpoint) return fallback;
      const url = new URL(as.end_session_endpoint);
      if (idToken) url.searchParams.set('id_token_hint', idToken);
      url.searchParams.set('post_logout_redirect_uri', fallback);
      return url.href;
    },

    /** Redirects the browser to Authora's RP-initiated logout endpoint. */
    async logout(idToken?: string, postLogoutRedirectUri?: string): Promise<void> {
      const url = await this.logoutUrl(idToken, postLogoutRedirectUri);
      window.location.assign(url);
    },
  };
}

export type BrowserAuthClient = ReturnType<typeof createBrowserAuthClient>;

/**
 * In-memory token store for browser SPAs. Avoids `localStorage` so tokens are not persisted
 * across XSS-exposed storage.
 */
export function createMemorySessionStore<T extends Pick<BrowserAuthSession, 'expiresAt'>>() {
  let current: T | null = null;
  return {
    get: () => current,
    set: (session: T | null) => {
      current = session;
    },
    clear: () => {
      current = null;
    },
    isExpired: (bufferSeconds = 30) => {
      if (!current?.expiresAt) return false;
      return current.expiresAt <= Math.floor(Date.now() / 1000) + bufferSeconds;
    },
  };
}
