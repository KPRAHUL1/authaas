/**
 * Test configuration derived from the developer's .env (or CI variables): same services,
 * but an isolated `authaas_test` database and Redis logical DB 1. TEST_DB_NAME and TEST_REDIS_DB
 * override them, so parallel runs (e.g. two worktrees) don't wipe each other's data.
 */
export function testEnv(base: Record<string, string | undefined>): Record<string, string> {
  const db = new URL(base.DATABASE_URL ?? 'postgresql://authaas:authaas@localhost:5432/authaas');
  const name = base.TEST_DB_NAME ?? 'authaas_test';
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error(`Invalid TEST_DB_NAME: ${name}`);
  db.pathname = `/${name}`;
  const redis = new URL(base.REDIS_URL ?? 'redis://localhost:6379');
  redis.pathname = `/${Number(base.TEST_REDIS_DB ?? 1)}`;
  const secret = 'test-secret-value-with-at-least-32-characters';
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATABASE_URL: db.href,
    REDIS_URL: redis.href,
    AUTH_ORIGIN: 'http://localhost:3001',
    OIDC_ISSUER: 'http://localhost:3001/oidc',
    WEBAUTHN_RP_ID: 'localhost',
    WEBAUTHN_RP_NAME: 'Authora Test',
    MANAGEMENT_API_AUDIENCE: 'urn:authaas:management',
    COOKIE_KEYS: secret,
    KEY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
    PAIRWISE_SECRET: secret,
    SMTP_URL: 'smtp://localhost:1025',
    MAIL_FROM: 'test@authaas.local',
    SMS_PROVIDER: 'console',
    PORTAL_ORIGIN: 'http://localhost:3000',
    PORTAL_CLIENT_ID: 'authaas-portal',
    TRUST_PROXY: '0',
  };
}
