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
  /** Server-to-server URL of the API (inside the VPC in AWS). */
  get apiUrl() {
    return required('API_INTERNAL_URL');
  },
};
