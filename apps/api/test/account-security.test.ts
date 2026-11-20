import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';

/** Passkey management from the account page: step-up ceremonies, add, rename, remove. */
describe('account security', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let userId: string;
  let token: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());
  afterEach(() => vi.useRealTimers());

  const addPasskey = (owner: string, d: ReturnType<typeof softAuthenticator>, label = 'Key') =>
    t.prisma.passkeyCredential.create({
      data: {
        userId: owner,
        credentialId: d.credentialId,
        publicKey: new Uint8Array(d.cosePublicKey),
        deviceType: 'singleDevice',
        backedUp: false,
        label,
      },
    });

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    userId = (await t.user('Rita')).id;
    await addPasskey(userId, device);
    await t.prisma.verifiedContact.create({
      data: { userId, type: 'EMAIL', value: 'rita@example.com', verifiedAt: new Date() },
    });
    token = await t.token(userId, { exp: '1h' });
  });

  const me = () => ({
    get: (path: string, tok = token) => t.http().get(`/v1/me${path}`).auth(tok, { type: 'bearer' }),
    post: (path: string, body: object = {}, tok = token) =>
      t.http().post(`/v1/me${path}`).auth(tok, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      t.http().patch(`/v1/me${path}`).auth(token, { type: 'bearer' }).send(body),
    delete: (path: string, tok = token) =>
      t.http().delete(`/v1/me${path}`).auth(tok, { type: 'bearer' }),
  });

  /** What the hosted-login account page does after the portal redirects the browser. */
  async function ceremony(purpose: 'verify' | 'add_passkey', d = device, tok = token) {
    const { body } = await me().post('/step-up', { purpose }, tok).expect(201);
    const id = new URL(body.url).pathname.split('/').pop()!;
    expect(body.url).toBe(`http://localhost:3001/account/verify/${id}`);
    const b = request.agent(t.app.getHttpServer());
    const base = `/interaction/account/api/ceremonies/${id}`;
    const options = await b.post(`${base}/options`).set('host', HOST).send({}).expect(200);
    const verified = await b
      .post(`${base}/verify`)
      .set('host', HOST)
      .send({ credential: d.assert(options.body.challenge) });
    return { id, base, b, verified };
  }

  describe('step-up', () => {
    it('is required to remove a passkey, change recovery methods or generate codes', async () => {
      const other = await addPasskey(userId, softAuthenticator(), 'Other');
      const contact = await t.prisma.verifiedContact.findFirstOrThrow({ where: { userId } });
      for (const res of [
        await me().delete(`/passkeys/${other.id}`),
        await me().delete(`/contacts/${contact.id}`),
        await me().post('/contacts/start', { type: 'EMAIL', value: 'new@example.com' }),
        await me().post('/recovery-codes'),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('step_up_required');
      }
      expect(await t.prisma.passkeyCredential.count({ where: { revokedAt: null } })).toBe(2);
      expect(await t.prisma.verifiedContact.count()).toBe(1);
    });

    it('a passkey ceremony unlocks changes for this portal session only', async () => {
      const other = await addPasskey(userId, softAuthenticator(), 'Other');
      const { verified } = await ceremony('verify');
      expect(verified.status).toBe(200);
      expect(verified.body.redirectTo).toBe('http://localhost:3000/account');
      expect((await me().get('/step-up').expect(200)).body.verifiedUntil).not.toBeNull();

      // Another session of the same user (e.g. a stolen token) is not stepped up.
      const otherSession = await t.token(userId);
      const res = await me().delete(`/passkeys/${other.id}`, otherSession);
      expect(res.body.error.code).toBe('step_up_required');

      await me().delete(`/passkeys/${other.id}`).expect(204);
      const audit = await t.prisma.auditEvent.findMany({ where: { actorUserId: userId } });
      expect(audit.map((a) => a.action)).toEqual(
        expect.arrayContaining(['auth.step_up', 'passkey.revoked']),
      );
      expect(t.sent.some((m) => m.text.includes('A passkey was removed'))).toBe(true);
    });

    it('expires after 5 minutes', async () => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      await ceremony('verify');
      const other = await addPasskey(userId, softAuthenticator(), 'Other');
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1000);
      const res = await me().delete(`/passkeys/${other.id}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('step_up_required');
      expect((await me().get('/step-up')).body.verifiedUntil).toBeNull();
    });

    it("rejects another user's passkey and single-use ceremonies", async () => {
      const mallory = await t.user('Mallory');
      const malloryKey = softAuthenticator();
      await addPasskey(mallory.id, malloryKey);
      const { verified } = await ceremony('verify', malloryKey);
      expect(verified.body.error.code).toBe('passkey_verification_failed');
      expect((await me().get('/step-up')).body.verifiedUntil).toBeNull();

      const ok = await ceremony('verify');
      expect(ok.verified.status).toBe(200);
      const again = await ok.b.post(`${ok.base}/options`).set('host', HOST).send({});
      expect(again.body.error.code).toBe('interaction_expired');
    });
  });

  it('the last passkey cannot be removed, even after step-up', async () => {
    const only = await t.prisma.passkeyCredential.findFirstOrThrow({ where: { userId } });
    await ceremony('verify');
    const res = await me().delete(`/passkeys/${only.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('last_passkey');
    expect(
      (await t.prisma.passkeyCredential.findUniqueOrThrow({ where: { id: only.id } })).revokedAt,
    ).toBeNull();
  });

  it('adds a passkey after verifying an existing one', async () => {
    const { verified, b, base } = await ceremony('add_passkey');
    expect(verified.status).toBe(200);
    const laptop = softAuthenticator();
    const added = await b
      .post(`${base}/passkey`)
      .set('host', HOST)
      .send({ credential: laptop.register(verified.body.options.challenge) })
      .expect(200);
    expect(added.body.redirectTo).toBe('http://localhost:3000/account');

    const list = (await me().get('/passkeys').expect(200)).body;
    expect(list).toHaveLength(2);
    const audit = await t.prisma.auditEvent.findMany({ where: { action: 'passkey.added' } });
    expect(audit).toHaveLength(1);
    expect(t.sent.some((m) => m.text.includes('A new passkey'))).toBe(true);
  });

  it('cannot enroll a passkey without first verifying in the ceremony', async () => {
    const { body } = await me().post('/step-up', { purpose: 'add_passkey' }).expect(201);
    const id = new URL(body.url).pathname.split('/').pop()!;
    const res = await t
      .http()
      .post(`/interaction/account/api/ceremonies/${id}/passkey`)
      .set('host', HOST)
      .send({ credential: softAuthenticator().register('x') });
    expect(res.body.error.code).toBe('interaction_expired');
    expect(await t.prisma.passkeyCredential.count()).toBe(1);
  });

  it('renames a passkey with an audit event and an alert', async () => {
    const pk = await t.prisma.passkeyCredential.findFirstOrThrow({ where: { userId } });
    await me().patch(`/passkeys/${pk.id}`, { label: 'Work laptop' }).expect(204);
    expect((await me().get('/passkeys')).body[0].label).toBe('Work laptop');
    expect(await t.prisma.auditEvent.count({ where: { action: 'passkey.renamed' } })).toBe(1);
    expect(t.sent.at(-1)!.text).toContain('Work laptop');
  });
});
