/** Docs navigation, page order (for previous/next) and search index. One entry per page. */
export interface DocPage {
  title: string;
  href: string;
  /** Searched together with the title. */
  keywords: string;
}

export const DOCS_NAV: { section: string; pages: DocPage[] }[] = [
  {
    section: 'Get started',
    pages: [
      { title: 'Introduction', href: '/docs/', keywords: 'overview what is authaas passwordless' },
      {
        title: 'Quickstart',
        href: '/docs/quickstart/',
        keywords: 'install setup first app register client id node express 5 minutes',
      },
    ],
  },
  {
    section: 'Concepts',
    pages: [
      {
        title: 'How sign-in works',
        href: '/docs/concepts/how-it-works/',
        keywords: 'flow redirect hosted login authorization code pkce sequence',
      },
      {
        title: 'Passkeys',
        href: '/docs/concepts/passkeys/',
        keywords: 'webauthn fido2 biometric rp id synced cross-device',
      },
      {
        title: 'User identifiers',
        href: '/docs/concepts/user-identifiers/',
        keywords: 'sub pairwise subject user id global identity privacy',
      },
      {
        title: 'Scopes, claims and consent',
        href: '/docs/concepts/scopes-and-consent/',
        keywords: 'openid profile email offline_access consent screen deny',
      },
      {
        title: 'Sessions and tokens',
        href: '/docs/concepts/sessions-and-tokens/',
        keywords: 'id token access token refresh rotation lifetime logout revoke',
      },
      {
        title: 'Organizations and roles',
        href: '/docs/concepts/organizations/',
        keywords: 'owner admin member invitation team tenant',
      },
      {
        title: 'Account recovery',
        href: '/docs/concepts/recovery/',
        keywords: 'lost passkey recovery email phone otp code',
      },
    ],
  },
  {
    section: 'Guides',
    pages: [
      {
        title: 'Register an application',
        href: '/docs/guides/register-app/',
        keywords: 'portal redirect uri web spa native client secret rotate environment',
      },
      {
        title: 'Node.js and Express',
        href: '/docs/guides/express/',
        keywords: 'express server session callback node',
      },
      {
        title: 'Next.js',
        href: '/docs/guides/nextjs/',
        keywords: 'next app router route handler cookie',
      },
      {
        title: 'Single-page apps',
        href: '/docs/guides/spa/',
        keywords: 'react spa public client pkce browser cors',
      },
      {
        title: 'Mobile and native apps',
        href: '/docs/guides/native/',
        keywords: 'ios android react native system browser app auth custom scheme',
      },
      {
        title: 'Protecting your API',
        href: '/docs/guides/protect-api/',
        keywords: 'resource server access token userinfo backend authorization',
      },
      {
        title: 'Going to production',
        href: '/docs/guides/production/',
        keywords: 'checklist https launch secrets',
      },
    ],
  },
  {
    section: 'Reference',
    pages: [
      {
        title: 'Node SDK',
        href: '/docs/reference/sdk-node/',
        keywords:
          'createAuthClient startLogin finishLogin refresh fetchUserInfo logoutUrl revoke api',
      },
      {
        title: 'OIDC endpoints',
        href: '/docs/reference/oidc/',
        keywords: 'discovery authorize token userinfo jwks end session revocation parameters',
      },
      {
        title: 'Errors',
        href: '/docs/reference/errors/',
        keywords: 'error codes invalid_grant access_denied rate_limited request id',
      },
    ],
  },
  {
    // One page per tag of public/openapi/management-api.json (the [tag] page checks this list).
    section: 'Management API',
    pages: [
      {
        title: 'Overview',
        href: '/docs/reference/management-api/',
        keywords: 'openapi rest http bearer token portal roles step-up download spec',
      },
      {
        title: 'Current user',
        href: '/docs/reference/management-api/me/',
        keywords: 'me passkeys contacts recovery codes consents sessions step-up',
      },
      {
        title: 'Organizations',
        href: '/docs/reference/management-api/organizations/',
        keywords: 'organization create users audit events log',
      },
      {
        title: 'Applications',
        href: '/docs/reference/management-api/applications/',
        keywords: 'application client create update rotate secret try sign-in api resource',
      },
      {
        title: 'Domains',
        href: '/docs/reference/management-api/domains/',
        keywords: 'domain dns txt verify',
      },
      {
        title: 'Members and invitations',
        href: '/docs/reference/management-api/team/',
        keywords: 'team members role invite invitation accept',
      },
    ],
  },
  {
    section: 'Security',
    pages: [
      {
        title: 'Security model',
        href: '/docs/security/',
        keywords: 'threats phishing replay csrf tenant isolation data',
      },
    ],
  },
];

export const ALL_DOCS: DocPage[] = DOCS_NAV.flatMap((s) => s.pages);
