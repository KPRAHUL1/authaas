import 'server-only';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

/** Read lazily so `next build` does not need runtime secrets. */
export const env = {
  get issuer() {
    return required('OIDC_ISSUER');
  },
  get origin() {
    return required('PORTAL_ORIGIN');
  },
  get clientId() {
    return required('PORTAL_CLIENT_ID');
  },
  get clientSecret() {
    return required('PORTAL_CLIENT_SECRET');
  },
  get sessionSecret() {
    return required('PORTAL_SESSION_SECRET');
  },
  /** Public docs site, for "read the guide" links. Runtime setting, so no rebuild per stage. */
  get docsUrl() {
    return (process.env.DOCS_URL || 'http://localhost:3003/docs').replace(/\/$/, '');
  },
  /** Server-to-server URL of the API (inside the VPC in AWS). */
  get apiUrl() {
    return required('API_INTERNAL_URL');
  },
};

/** The portal's own redirect URI for "Try sign-in" (ADR 0007); the API derives the same. */
export const tryCallbackUrl = () => `${env.origin}/try/callback`;
