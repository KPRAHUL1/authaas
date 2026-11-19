import { exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';

describe('management API authentication', () => {
  let t: TestApp;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    userId = (await t.user()).id;
  });
  afterAll(() => t.app.close());

  const me = (token?: string) => {
    const req = t.http().get('/v1/me');
    return token ? req.auth(token, { type: 'bearer' }) : req;
  };

  it('accepts a valid token', async () => {
    const res = await me(await t.token(userId)).expect(200);
    expect(res.body.id).toBe(userId);
  });

  it('rejects a missing or malformed token', async () => {
    await me().expect(401);
    await me('not-a-jwt').expect(401);
  });

  it('rejects a token for another audience', async () => {
    await me(await t.token(userId, { aud: 'https://some-other-api' })).expect(401);
  });

  it('rejects a token without the management scope', async () => {
    await me(await t.token(userId, { scope: 'openid profile' })).expect(401);
  });

  it('rejects an expired token', async () => {
    await me(await t.token(userId, { exp: '-1m' })).expect(401);
  });

  it('rejects a token signed by a key not in our JWKS', async () => {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true });
    const key = { ...(await exportJWK(privateKey)), kid: 'attacker' };
    await me(await t.token(userId, { key })).expect(401);
  });

  it('rejects tokens of disabled users', async () => {
    const token = await t.token(userId);
    await t.prisma.user.update({ where: { id: userId }, data: { status: 'DISABLED' } });
    await me(token).expect(401);
  });
});
