import { z } from 'zod';

const csv = z
  .string()
  .min(1)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const secret = z.string().min(32, 'must be at least 32 characters');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /** Human-readable logs for local development; JSON (for CloudWatch) otherwise. */
  LOG_PRETTY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  API_PORT: z.coerce.number().int().default(4000),
  /** Number of reverse-proxy hops in front of the API (Vite dev proxy, ALB). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  AUTH_ORIGIN: z.string().url(),
  OIDC_ISSUER: z.string().url(),
  WEBAUTHN_RP_ID: z.string().min(1),
  WEBAUTHN_RP_NAME: z.string().min(1),
  MANAGEMENT_API_AUDIENCE: z.string().min(1),

  COOKIE_KEYS: csv.pipe(z.array(secret).min(1)),
  /** `local`: AES-256-GCM with KEY_ENCRYPTION_KEY. `kms`: AWS KMS key KMS_KEY_ID. */
  KEY_ENCRYPTION_PROVIDER: z.enum(['local', 'kms']).default('local'),
  KEY_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64url').length === 32, 'must be 32 bytes, base64url')
    .optional(),
  KMS_KEY_ID: z.string().min(1).optional(),
  PAIRWISE_SECRET: secret,

  SMTP_URL: z.string().url(),
  MAIL_FROM: z.string().min(3),
  /** `console` logs codes (development only); `disabled` turns off phone recovery. */
  SMS_PROVIDER: z.enum(['console', 'sns', 'disabled']).default('console'),

  PORTAL_ORIGIN: z.string().url(),
  PORTAL_CLIENT_ID: z.string().min(1),
});

export type Env = z.infer<typeof schema>;

/** Parses and validates process.env once at startup; fails fast with every problem listed. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  const env = parsed.data;
  if (new URL(env.OIDC_ISSUER).origin !== env.AUTH_ORIGIN) {
    throw new Error(
      'OIDC_ISSUER must be served from AUTH_ORIGIN (hosted login shares its cookies)',
    );
  }
  if (env.KEY_ENCRYPTION_PROVIDER === 'local' && !env.KEY_ENCRYPTION_KEY) {
    throw new Error('KEY_ENCRYPTION_KEY is required when KEY_ENCRYPTION_PROVIDER=local');
  }
  if (env.KEY_ENCRYPTION_PROVIDER === 'kms' && !env.KMS_KEY_ID) {
    throw new Error('KMS_KEY_ID is required when KEY_ENCRYPTION_PROVIDER=kms');
  }
  if (env.SMS_PROVIDER === 'console' && !['development', 'test'].includes(env.NODE_ENV)) {
    throw new Error('SMS_PROVIDER=console logs one-time codes and is only allowed in development');
  }
  const host = new URL(env.AUTH_ORIGIN).hostname;
  if (host !== env.WEBAUTHN_RP_ID && !host.endsWith(`.${env.WEBAUTHN_RP_ID}`)) {
    throw new Error('WEBAUTHN_RP_ID must equal AUTH_ORIGIN host or a registrable suffix of it');
  }
  return env;
}

export const ENV = Symbol('ENV');
