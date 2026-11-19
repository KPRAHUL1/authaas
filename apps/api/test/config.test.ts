import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

/** Misconfiguration must fail at boot, not at a user's login. */
describe('environment validation', () => {
  const base = { ...process.env };
  const load = (overrides: Record<string, string | undefined>) => () =>
    loadEnv({ ...base, ...overrides });

  it('accepts the test configuration', () => {
    expect(load({})).not.toThrow();
  });

  it('refuses the code-logging SMS provider outside development', () => {
    expect(load({ NODE_ENV: 'production', SMS_PROVIDER: 'console' })).toThrow(
      /only allowed in development/,
    );
    expect(load({ NODE_ENV: 'production', SMS_PROVIDER: 'disabled' })).not.toThrow();
  });

  it('requires the key material for the selected key-encryption provider', () => {
    expect(load({ KEY_ENCRYPTION_PROVIDER: 'kms', KMS_KEY_ID: undefined })).toThrow(/KMS_KEY_ID/);
    expect(
      load({
        KEY_ENCRYPTION_PROVIDER: 'kms',
        KMS_KEY_ID: 'alias/authaas',
        KEY_ENCRYPTION_KEY: undefined,
      }),
    ).not.toThrow();
    expect(load({ KEY_ENCRYPTION_PROVIDER: 'local', KEY_ENCRYPTION_KEY: undefined })).toThrow(
      /KEY_ENCRYPTION_KEY/,
    );
  });

  it('requires the issuer to live on the auth origin', () => {
    expect(load({ OIDC_ISSUER: 'https://elsewhere.example/oidc' })).toThrow(/AUTH_ORIGIN/);
  });

  it('requires the WebAuthn RP ID to match the auth origin host', () => {
    expect(load({ WEBAUTHN_RP_ID: 'evil.example' })).toThrow(/WEBAUTHN_RP_ID/);
  });

  it('rejects short secrets', () => {
    expect(load({ PAIRWISE_SECRET: 'short' })).toThrow(/PAIRWISE_SECRET/);
  });
});
