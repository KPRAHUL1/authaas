import 'server-only';
import { createAuthClient, type AuthClient } from '@authaas/sdk-node';
import { env } from './env';
import { sessionStore, type PortalSession } from './session';

let client: Promise<AuthClient> | undefined;

/** The portal is a first-party client of our own OIDC provider ("dogfooding"). */
export function authClient(): Promise<AuthClient> {
  client ??= createAuthClient({
    issuer: env.issuer,
    clientId: env.clientId,
    clientSecret: env.clientSecret,
    redirectUri: `${env.origin}/auth/callback`,
    // `management` yields a JWT access token; `offline_access` keeps portal sessions alive.
    scope: 'openid profile management offline_access',
  }).catch((err: unknown) => {
    client = undefined;
    throw err;
  });
  return client;
}

/** Rotates the portal session using its refresh token and persists the updated cookie. */
export async function refreshSession(session: PortalSession): Promise<PortalSession> {
  if (!session.refreshToken) throw new Error('Missing refresh token');
  const tokens = await (await authClient()).refresh(session.refreshToken);
  const next: PortalSession = {
    accessToken: tokens.accessToken,
    idToken: tokens.idToken,
    refreshToken: tokens.refreshToken ?? session.refreshToken,
    expiresAt: tokens.expiresAt ?? Math.floor(Date.now() / 1000) + 300,
    name: session.name,
  };
  await sessionStore.set(next);
  return next;
}
