import 'server-only';
import { createHash } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { cookies } from 'next/headers';
import { env } from './env';

export interface PortalSession {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  /** Epoch seconds when the access token expires. */
  expiresAt: number;
  name?: string;
}

const REFRESH_COOKIE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

const secure = () => env.origin.startsWith('https:');
// __Host- cookies must be Secure; plain names are used only on http://localhost.
const name = (base: string) => (secure() ? `__Host-${base}` : base);
const key = () => createHash('sha256').update(env.sessionSecret).digest();

async function seal(payload: object, maxAgeSeconds: number) {
  return new EncryptJWT({ ...payload })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSeconds}s`)
    .encrypt(key());
}

async function unseal<T>(value: string | undefined): Promise<T | null> {
  if (!value) return null;
  try {
    const { payload } = await jwtDecrypt(value, key());
    return payload as T;
  } catch {
    return null;
  }
}

/** Encrypted, HttpOnly cookie storage. Tokens never reach browser JavaScript. */
async function write(base: string, payload: object, maxAgeSeconds: number) {
  (await cookies()).set(name(base), await seal(payload, maxAgeSeconds), {
    httpOnly: true,
    secure: secure(),
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

async function read<T>(base: string) {
  return unseal<T>((await cookies()).get(name(base))?.value);
}

async function clear(base: string) {
  (await cookies()).delete(name(base));
}

export const sessionStore = {
  get: () => read<PortalSession>('portal_session'),
  set: (s: PortalSession) =>
    write(
      'portal_session',
      s,
      s.refreshToken
        ? REFRESH_COOKIE_MAX_AGE_SECONDS
        : Math.max(60, s.expiresAt - Math.floor(Date.now() / 1000)),
    ),
  clear: () => clear('portal_session'),
};

/** PKCE verifier, state and nonce between the login redirect and the callback. */
export const loginStore = {
  get: <T>() => read<T>('portal_login'),
  set: (t: object) => write('portal_login', t, 600),
  clear: () => clear('portal_login'),
};

/** "Try sign-in" (ADR 0007): PKCE verifier and state between the redirect and /try/callback. */
export const tryStore = {
  get: () =>
    read<{ orgId: string; appId: string; codeVerifier: string; state: string }>('portal_try'),
  set: (t: { orgId: string; appId: string; codeVerifier: string; state: string }) =>
    write('portal_try', t, 600),
  clear: () => clear('portal_try'),
};

/** The outcome of the last "Try sign-in", shown once on the app's try page (5 minutes). */
export interface TryOutcome {
  appId: string;
  claims?: Record<string, unknown>;
  scopes?: string[];
  error?: string;
}
export const tryResultStore = {
  get: () => read<TryOutcome>('portal_try_result'),
  set: (r: TryOutcome) => write('portal_try_result', r, 300),
};

/** Where to return after a step-up on the auth domain (see /account/step-up/done). */
export const stepUpStore = {
  get: () => read<{ returnTo: string }>('portal_stepup'),
  set: (returnTo: string) => write('portal_stepup', { returnTo }, 600),
  clear: () => clear('portal_stepup'),
};
