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

export const applicationTypeSchema = z.enum(['WEB', 'SPA', 'NATIVE']);
export const environmentSchema = z.enum(['DEVELOPMENT', 'PRODUCTION']);

export const createApplicationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: applicationTypeSchema,
  environment: environmentSchema.default('DEVELOPMENT'),
  redirectUris: z.array(exactUri).min(1).max(20),
  postLogoutRedirectUris: z.array(exactUri).max(20).default([]),
  allowedOrigins: z.array(origin).max(20).default([]),
});
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

export const updateApplicationSchema = createApplicationSchema
  .omit({ type: true, environment: true })
  .partial();
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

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
