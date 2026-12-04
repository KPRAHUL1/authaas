import { z } from 'zod';

/** Absolute URI, exact match at authorize time. No wildcards, no fragments. */
const exactUri = z
  .string()
  .url()
  .max(2048)
  .refine((v) => !v.includes('#') && !v.includes('*'), 'must not contain fragments or wildcards');

const origin = z
  .string()
  .url()
  .refine((v) => new URL(v).origin === v, 'must be an origin (scheme://host[:port]) with no path');

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100),
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const renameOrganizationSchema = createOrganizationSchema;

/** Deleting an organization: its exact current name, typed by the owner as confirmation. */
export const deleteOrganizationSchema = z.object({ confirmName: z.string().max(100) });

/** Deleting your own Authora account: the word DELETE, typed as confirmation. */
export const deleteAccountSchema = z.object({ confirm: z.literal('DELETE') });

const optionalDate = z.preprocess((v) => (v === '' ? undefined : v), z.coerce.date().optional());

/**
 * Searching an organization's users. `q` matches the start of a pairwise subject, or part of
 * the email address the user allowed this organization's apps to see. Dates filter on first
 * sign-in (`created*`) and last sign-in (`lastSeen*`).
 */
export const orgUserQuerySchema = z.object({
  q: z.string().trim().max(254).optional(),
  status: z.enum(['active', 'blocked']).optional(),
  createdFrom: optionalDate,
  createdTo: optionalDate,
  lastSeenFrom: optionalDate,
  lastSeenTo: optionalDate,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type OrgUserQuery = z.infer<typeof orgUserQuerySchema>;

/** Applications that sign users in (OIDC clients). */
export const clientTypeSchema = z.enum(['WEB', 'SPA', 'NATIVE']);
export const applicationTypeSchema = z.enum([...clientTypeSchema.options, 'API', 'M2M']);
export const environmentSchema = z.enum(['DEVELOPMENT', 'PRODUCTION']);

const clientApplicationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: clientTypeSchema,
  environment: environmentSchema.default('DEVELOPMENT'),
  redirectUris: z.array(exactUri).min(1).max(20),
  postLogoutRedirectUris: z.array(exactUri).max(20).default([]),
  allowedOrigins: z.array(origin).max(20).default([]),
});

/**
 * API identifier (RFC 8707 resource indicator, the access tokens' `aud`): an absolute https
 * URI or a URN, compared exactly. No fragment, query or wildcard. The API also allows
 * http://localhost in development, reserves the platform's own identifiers and checks
 * ownership (ADR 0009): an https host must be a verified domain of the organization or under
 * one, a URN must start with `urn:<organization slug>:`. The URN namespace may be 63
 * characters, not RFC 8141's 32, because organization slugs can be longer.
 */
export const apiIdentifierSchema = z
  .string()
  .trim()
  .max(255)
  .refine((v) => {
    if (/[#?*]/.test(v)) return false;
    if (/^urn:[a-z0-9][a-z0-9-]{0,62}:[!-~]+$/i.test(v)) return true;
    if (!/^https?:\/\/[!-~]+$/i.test(v)) return false;
    let url: URL;
    try {
      url = new URL(v);
    } catch {
      return false;
    }
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  }, 'must be an https URL or a urn: with no query, fragment or wildcard');

const apiResourceSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.literal('API'),
  environment: environmentSchema.default('DEVELOPMENT'),
  identifier: apiIdentifierSchema,
});

const scopeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9:._-]+$/i, 'must be an OAuth scope token without spaces');

const m2mClientSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.literal('M2M'),
  environment: environmentSchema.default('DEVELOPMENT'),
  scopes: z.array(scopeNameSchema).max(50).default([]),
});

export const createApplicationSchema = z.discriminatedUnion('type', [
  clientApplicationSchema,
  apiResourceSchema,
  m2mClientSchema,
]);
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

/** An API's identifier and an app's type never change; an API has only its name to update. */
// Spelled out rather than `.partial()`: zod keeps `.default([])` on partial fields, so an
// omitted list would arrive as [] and wipe the saved one.
export const updateApplicationSchema = z.object({
  name: clientApplicationSchema.shape.name.optional(),
  redirectUris: clientApplicationSchema.shape.redirectUris.optional(),
  postLogoutRedirectUris: z.array(exactUri).max(20).optional(),
  allowedOrigins: z.array(origin).max(20).optional(),
  scopes: z.array(scopeNameSchema).max(50).optional(),
});
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

/**
 * A DNS name an organization proves it controls (ADR 0009): lower-cased ASCII (punycode for
 * international names), at least two labels, no scheme, port, path or trailing dot.
 */
export const domainNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    'must be a domain name such as example.com, without https:// or a path',
  );

export const addDomainSchema = z.object({ domain: domainNameSchema });

export const contactTypeSchema = z.enum(['EMAIL', 'PHONE']);

export const startContactVerificationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('EMAIL'), value: z.string().trim().toLowerCase().email().max(254) }),
  // E.164
  z.object({
    type: z.literal('PHONE'),
    value: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{6,14}$/),
  }),
]);
export type StartContactVerificationInput = z.infer<typeof startContactVerificationSchema>;

export const otpCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) });

/** Recovery codes are shown as XXXX-XXXX-XXXX-XXXX; case, spaces and dashes are ignored. */
export const recoveryCodeSchema = z.object({
  code: z
    .string()
    .max(64)
    .transform((v) => v.toUpperCase().replace(/[^0-9A-Z]/g, ''))
    .pipe(z.string().length(16)),
});

export const renamePasskeySchema = z.object({ label: z.string().trim().min(1).max(64) });

/**
 * `verify` proves presence for sensitive changes; `add_passkey` also enrolls one. `context`
 * is the browser the portal is serving, shown on the verify page.
 */
export const stepUpStartSchema = z.object({
  purpose: z.enum(['verify', 'add_passkey']),
  context: z
    .object({ ip: z.string().max(64).optional(), userAgent: z.string().max(512).optional() })
    .optional(),
});

/** The code and PKCE verifier from a "Try sign-in" run (see ADR 0007). */
export const trySignInExchangeSchema = z.object({
  code: z.string().min(10).max(200),
  codeVerifier: z.string().regex(/^[\w.~-]{43,128}$/),
});

export const stepUpRedeemSchema = z.object({ code: z.string().min(20).max(100) });

export const signupStartSchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
});

export const memberRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export type MemberRoleInput = z.infer<typeof memberRoleSchema>;

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: memberRoleSchema,
});

export const changeRoleSchema = z.object({ role: memberRoleSchema });

export const acceptInvitationSchema = z.object({ token: z.string().min(20).max(200) });

export const WEBHOOK_EVENTS = [
  'auth.login',
  'org_user.blocked',
  'org_user.unblocked',
  'org_user.revoked',
  'consent.revoked',
  'auth.risk_flagged',
] as const;

export const webhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

const webhookUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((v) => !v.includes('#'), 'must not contain URL fragments');

export const createWebhookSchema = z.object({
  url: webhookUrlSchema,
  description: z.string().trim().max(200).optional(),
  events: z.array(webhookEventSchema).min(1).max(WEBHOOK_EVENTS.length),
});
export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;

export const updateWebhookSchema = z.object({
  url: webhookUrlSchema.optional(),
  description: z.string().trim().max(200).nullable().optional(),
  events: z.array(webhookEventSchema).min(1).max(WEBHOOK_EVENTS.length).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;

export const webhookDeliveryQuerySchema = z.object({
  status: z.enum(['PENDING', 'DELIVERED', 'FAILED']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type WebhookDeliveryQuery = z.infer<typeof webhookDeliveryQuerySchema>;

export const riskVerifySchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const riskEventQuerySchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED']).optional(),
  level: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type RiskEventQuery = z.infer<typeof riskEventQuerySchema>;

export const resolveRiskEventSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
