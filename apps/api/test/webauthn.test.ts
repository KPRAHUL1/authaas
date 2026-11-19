import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasskeyService } from '../src/modules/identity/index.js';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

/** Server-side assertion verification against a real (software) ES256 authenticator. */
describe('passkey authentication', () => {
  let t: TestApp;
  let passkeys: PasskeyService;
  let device: ReturnType<typeof softAuthenticator>;
  let userId: string;
  let binding = 0;

  beforeAll(async () => {
    t = await createTestApp();
    passkeys = t.app.get(PasskeyService);
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    const user = await t.user();
    userId = user.id;
    await t.prisma.passkeyCredential.create({
      data: {
        userId,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'singleDevice',
        backedUp: false,
        label: 'Test key',
      },
    });
  });

  const challenge = async () => {
    const id = `test-${++binding}`;
    return { id, challenge: (await passkeys.authenticationOptions(id)).challenge };
  };

  it('accepts a valid assertion and updates the credential', async () => {
    const c = await challenge();
    await expect(passkeys.verifyAuthentication(c.id, device.assert(c.challenge))).resolves.toBe(
      userId,
    );
    const stored = await t.prisma.passkeyCredential.findFirstOrThrow({ where: { userId } });
    expect(stored.lastUsedAt).not.toBeNull();
    expect(Number(stored.counter)).toBe(1);
  });

  it('rejects a replayed assertion (challenge is single-use)', async () => {
    const c = await challenge();
    const assertion = device.assert(c.challenge);
    await passkeys.verifyAuthentication(c.id, assertion);
    await expect(passkeys.verifyAuthentication(c.id, assertion)).rejects.toMatchObject({
      code: 'challenge_invalid',
    });
  });

  it('consumes the challenge even when verification fails', async () => {
    const c = await challenge();
    await expect(
      passkeys.verifyAuthentication(
        c.id,
        device.assert(c.challenge, { origin: 'https://evil.example' }),
      ),
    ).rejects.toMatchObject({ code: 'passkey_verification_failed' });
    await expect(
      passkeys.verifyAuthentication(c.id, device.assert(c.challenge)),
    ).rejects.toMatchObject({
      code: 'challenge_invalid',
    });
  });

  it.each([
    ['a phishing origin', { origin: 'https://auth.evil.example' }],
    ['a different RP ID', { rpId: 'evil.example' }],
    ['missing user verification', { userVerified: false }],
    ['a registration ceremony type', { type: 'webauthn.create' }],
  ])('rejects %s', async (_name, opts) => {
    const c = await challenge();
    await expect(
      passkeys.verifyAuthentication(c.id, device.assert(c.challenge, opts)),
    ).rejects.toMatchObject({
      code: 'passkey_verification_failed',
    });
  });

  it('rejects an assertion for a different challenge', async () => {
    const c1 = await challenge();
    const c2 = await challenge();
    await expect(
      passkeys.verifyAuthentication(c1.id, device.assert(c2.challenge)),
    ).rejects.toMatchObject({
      code: 'passkey_verification_failed',
    });
  });

  it('rejects a revoked credential', async () => {
    await t.prisma.passkeyCredential.updateMany({
      where: { userId },
      data: { revokedAt: new Date() },
    });
    const c = await challenge();
    await expect(
      passkeys.verifyAuthentication(c.id, device.assert(c.challenge)),
    ).rejects.toMatchObject({
      code: 'passkey_not_recognized',
    });
  });

  it('rejects a disabled account even with a valid signature', async () => {
    await t.prisma.user.update({ where: { id: userId }, data: { status: 'DISABLED' } });
    const c = await challenge();
    await expect(
      passkeys.verifyAuthentication(c.id, device.assert(c.challenge)),
    ).rejects.toMatchObject({
      code: 'account_disabled',
    });
  });
});
