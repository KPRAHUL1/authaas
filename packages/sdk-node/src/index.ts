/**
 * Authora Node SDK. A thin, opinionated layer over `openid-client` (OpenID-certified):
 * Authorization Code + PKCE S256, state and nonce always on, discovery-driven.
 *
 *   const auth = await createAuthClient({ issuer, clientId, clientSecret, redirectUri });
 *   const { url, transaction } = await auth.startLogin();   // store transaction server-side
 *   const session = await auth.finishLogin(callbackUrl, transaction);
 */
import * as oidc from 'openid-client';

export interface AuthClientOptions {
  /** e.g. https://auth.example.com/oidc */
  issuer: string;
  clientId: string;
  /** Required for confidential (WEB) applications; omit for public clients. */
  clientSecret?: string;
  /** Must exactly match a redirect URI registered for the application. */
  redirectUri: string;
  /** Defaults to "openid profile". Add "offline_access" to receive a refresh token. */
  scope?: string;
  /**
   * Identifier of one of your organization's APIs (RFC 8707). The access token is then a JWT
   * for that API (its `aud`), checked by the API itself; it no longer works at UserInfo.
   */
  resource?: string;
}

/** Per-login secrets. Keep server-side (or in an encrypted, HttpOnly cookie) between redirects. */
export interface LoginTransaction {
  codeVerifier: string;
  state: string;
  nonce: string;
}

export interface AuthSession {
  /** Pairwise subject: stable for your organization, unlinkable across organizations. */
  sub: string;
  claims: oidc.IDToken;
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  /** Epoch seconds. */
  expiresAt?: number;
}

const isLoopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

function toSession(
  tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers,
): AuthSession {
  const claims = tokens.claims();
  if (!claims || !tokens.id_token) throw new Error('Token response did not include an ID token');
  return {
    sub: claims.sub,
    claims,
    idToken: tokens.id_token,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: tokens.expires_in ? Math.floor(Date.now() / 1000) + tokens.expires_in : undefined,
  };
}

export async function createAuthClient(options: AuthClientOptions) {
  const issuer = new URL(options.issuer);
  if (issuer.protocol !== 'https:' && !isLoopback(issuer)) {
    throw new Error('The issuer must use https (http is allowed only for localhost development)');
  }
  const config = await oidc.discovery(
    issuer,
    options.clientId,
    undefined,
    options.clientSecret ? oidc.ClientSecretBasic(options.clientSecret) : oidc.None(),
    issuer.protocol === 'http:' ? { execute: [oidc.allowInsecureRequests] } : undefined,
  );
  const scope = options.scope ?? 'openid profile';

  return {
    /** Builds the hosted-login URL. Redirect the browser to `url`; persist `transaction`. */
    async startLogin(extra: { prompt?: string; loginHint?: string } = {}) {
      const transaction: LoginTransaction = {
        codeVerifier: oidc.randomPKCECodeVerifier(),
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
      };
      // Refresh tokens are only issued with explicit consent (OIDC Core §11).
      const prompt =
        extra.prompt ?? (scope.split(' ').includes('offline_access') ? 'consent' : undefined);
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: options.redirectUri,
        scope,
        code_challenge: await oidc.calculatePKCECodeChallenge(transaction.codeVerifier),
        code_challenge_method: 'S256',
        state: transaction.state,
        nonce: transaction.nonce,
        ...(prompt ? { prompt } : {}),
        ...(options.resource ? { resource: options.resource } : {}),
        ...(extra.loginHint ? { login_hint: extra.loginHint } : {}),
      });
      return { url: url.href, transaction };
    },

    /** Validates the callback (state, issuer, code) and exchanges the code with the PKCE verifier. */
    async finishLogin(
      callbackUrl: string | URL,
      transaction: LoginTransaction,
    ): Promise<AuthSession> {
      const tokens = await oidc.authorizationCodeGrant(config, new URL(callbackUrl), {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        idTokenExpected: true,
      });
      return toSession(tokens);
    },

    /** Rotating refresh: the old refresh token stops working. Reusing it revokes the session. */
    async refresh(refreshToken: string): Promise<AuthSession> {
      return toSession(await oidc.refreshTokenGrant(config, refreshToken));
    },

    /** Profile claims (e.g. `name`) live at UserInfo; the ID token carries identity only. */
    async fetchUserInfo(
      session: Pick<AuthSession, 'accessToken' | 'sub'>,
    ): Promise<oidc.UserInfoResponse> {
      return oidc.fetchUserInfo(config, session.accessToken, session.sub);
    },

    async revoke(token: string) {
      await oidc.tokenRevocation(config, token);
    },

    /** URL that ends the Authora session and returns to a registered post-logout URI. */
    logoutUrl(idToken: string, postLogoutRedirectUri: string) {
      return oidc.buildEndSessionUrl(config, {
        id_token_hint: idToken,
        post_logout_redirect_uri: postLogoutRedirectUri,
      }).href;
    },
  };
}

export type AuthClient = Awaited<ReturnType<typeof createAuthClient>>;
