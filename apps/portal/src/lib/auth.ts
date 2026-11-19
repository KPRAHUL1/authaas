import 'server-only';
import { createAuthClient, type AuthClient } from '@authaas/sdk-node';
import { env } from './env';

let client: Promise<AuthClient> | undefined;

/** The portal is a first-party client of our own OIDC provider ("dogfooding"). */
export function authClient(): Promise<AuthClient> {
  client ??= createAuthClient({
    issuer: env.issuer,
    clientId: env.clientId,
    clientSecret: env.clientSecret,
    redirectUri: `${env.origin}/auth/callback`,
    // `management` is the resource scope that yields a JWT access token for the management API.
    scope: 'openid profile management',
  }).catch((err: unknown) => {
    client = undefined;
    throw err;
  });
  return client;
}
