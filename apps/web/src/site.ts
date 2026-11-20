/**
 * Public URLs of the platform, baked in at build time (static site).
 * Set NEXT_PUBLIC_* when building for staging or production.
 */
export const site = {
  name: 'Authora',
  tagline: 'Passwordless authentication for every app',
  portalUrl: process.env.NEXT_PUBLIC_PORTAL_URL ?? 'http://localhost:3000',
  issuer: process.env.NEXT_PUBLIC_ISSUER ?? 'http://localhost:3001/oidc',
  demoUrl: process.env.NEXT_PUBLIC_DEMO_URL ?? 'http://localhost:3002',
  /** Placeholder until a real inbox exists: change before launch. */
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'contact@example.com',
  securityEmail: process.env.NEXT_PUBLIC_SECURITY_EMAIL ?? 'security@example.com',
};
