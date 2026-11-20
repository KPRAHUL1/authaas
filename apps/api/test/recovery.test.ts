import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationService } from '../src/modules/notifications/index.js';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const REDIRECT = 'https://rp.example/callback';
const DAY = 24 * 60 * 60 * 1000;

/** Recovery codes, the 24-hour email/phone waiting period and sign-out after recovery. */
describe('account recovery', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    userId = (await t.user('Rita')).id;
    await t.prisma.passkeyCredential.create({
      data: {
        userId,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'singleDevice',
        backedUp: false,
        label: 'Old phone',
      },
    });
    await t.prisma.verifiedContact.create({
      data: { userId, type: 'EMAIL', value: 'rita@example.com', verifiedAt: new Date() },
    });
    const org = await t.org(userId, 'RP');
    await t.webApp(org.id, 'rp-web', 'rp-secret', REDIRECT);
  });

  /** A fresh browser on the hosted login page of a new authorization request. */
  async function hostedLogin() {
    const b = request.agent(t.app.getHttpServer());
    const verifier = randomBytes(32).toString('base64url');
    const auth = await b
      .get('/oidc/auth')
      .set('host', HOST)
      .query({
        client_id: 'rp-web',
        response_type: 'code',
        scope: 'openid',
        redirect_uri: REDIRECT,
        state: 'st',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
    const uid = (auth.headers.location as string).split('/').pop()!;
    const post = (path: string, body: object = {}) =>
      b.post(`/interaction/${uid}/api${path}`).set('host', HOST).send(body);
    return { b, uid, post };
  }
  type Login = Awaited<ReturnType<typeof hostedLogin>>;

  /** Delivery runs in the background, so the code arrives after the 202. */
  async function startEmail(login: Login) {
    const before = t.sent.length;
    await login.post('/recovery/start', { type: 'EMAIL', value: 'rita@example.com' }).expect(202);
    return vi.waitFor(() => {
      const sent = t.sent.slice(before).find((m) => m.text.includes('code is'));
      if (!sent) throw new Error('code not delivered yet');
      return sent.text.match(/\b(\d{6})\b/)![1]!;
    });
  }

  async function verifyEmail(login: Login) {
    const code = await startEmail(login);
    return login.post('/recovery/verify', { code });
  }

  /** Enrolls a new device with the registration options recovery granted. */
  const enroll = (login: Login, challenge: string) =>
    login.post('/recovery/passkey', { credential: softAuthenticator().register(challenge) });

  async function generateCodes() {
    const token = await t.token(userId);
    await t.stepUp(token);
    const res = await t
      .http()
      .post('/v1/me/recovery-codes')
      .auth(token, { type: 'bearer' })
      .expect(201);
    return res.body.codes as string[];
  }

  const requests = () => t.prisma.recoveryRequest.findMany({ where: { userId } });

  describe('recovery codes', () => {
    it('generates 10 high-entropy codes, stored only as hashes', async () => {
      const codes = await generateCodes();
      expect(codes).toHaveLength(10);
      expect(new Set(codes).size).toBe(10);
      for (const c of codes)
        expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
      const stored = JSON.stringify(await t.prisma.recoveryCode.findMany());
      for (const c of codes) expect(stored).not.toContain(c.replaceAll('-', ''));
      expect(
        await t.prisma.auditEvent.count({ where: { action: 'recovery_codes.generated' } }),
      ).toBe(1);
    });

    it('signs in immediately, once per code, and requires a new passkey', async () => {
      const [code] = await generateCodes();
      const login = await hostedLogin();
      // Case and separators are ignored.
      const used = await login.post('/recovery/code', { code: code!.toLowerCase() }).expect(200);
      expect(used.body.status).toBe('ready');
      const done = await enroll(login, used.body.options.challenge).expect(200);
      expect(done.body.redirectTo).toContain(`/oidc/auth/${login.uid}`);
      expect(await t.prisma.passkeyCredential.count({ where: { userId } })).toBe(2);

      const again = await (await hostedLogin()).post('/recovery/code', { code });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('recovery_code_invalid');
      const status = await t
        .http()
        .get('/v1/me/recovery-codes')
        .auth(await t.token(userId), { type: 'bearer' });
      expect(status.body.remaining).toBe(9);
    });

    it('regenerating invalidates the previous set', async () => {
      const [old] = await generateCodes();
      const [fresh] = await generateCodes();
      const login = await hostedLogin();
      expect((await login.post('/recovery/code', { code: old })).body.error.code).toBe(
        'recovery_code_invalid',
      );
      expect((await login.post('/recovery/code', { code: fresh })).body.status).toBe('ready');
    });

    it('is rate-limited per IP', async () => {
      const login = await hostedLogin();
      for (let i = 0; i < 10; i++) {
        await login.post('/recovery/code', { code: 'AAAA-AAAA-AAAA-AAAA' }).expect(400);
      }
      expect((await login.post('/recovery/code', { code: 'AAAA-AAAA-AAAA-AAAA' })).status).toBe(
        429,
      );
    });
  });

  describe('email recovery waiting period', () => {
    it('starts a 24-hour wait, alerts every contact, and completes only afterwards', async () => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      const first = await verifyEmail(await hostedLogin());
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('pending');
      const wait = new Date(first.body.availableAt).getTime() - Date.now();
      expect(wait).toBeGreaterThan(DAY - 60_000);
      expect(wait).toBeLessThanOrEqual(DAY);
      const alert = t.sent.find((m) => m.text.includes('recover your Authora account'))!;
      expect(alert.to).toBe('rita@example.com');
      expect(alert.text).toMatch(/http:\/\/localhost:3001\/account\/recovery\/cancel#[\w-]{40,}/);

      // Still waiting an hour before the end: no new request, no passkey options.
      vi.setSystemTime(Date.now() + DAY - 60 * 60_000);
      const early = await verifyEmail(await hostedLogin());
      expect(early.body).toEqual({ status: 'pending', availableAt: first.body.availableAt });
      expect(await requests()).toHaveLength(1);

      vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
      const login = await hostedLogin();
      const ready = await verifyEmail(login);
      expect(ready.body.status).toBe('ready');
      await enroll(login, ready.body.options.challenge).expect(200);
      const [req] = await requests();
      expect(req!.completedAt).not.toBeNull();
      expect(
        await t.prisma.auditEvent.count({
          where: { action: { in: ['recovery.requested', 'recovery.completed'] } },
        }),
      ).toBe(2);
    });

    it('is cancelled when an existing passkey signs in during the wait', async () => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      await verifyEmail(await hostedLogin());

      const owner = await hostedLogin();
      const options = await owner.post('/login/options').expect(200);
      await owner
        .post('/login/verify', { credential: device.assert(options.body.challenge) })
        .expect(200);
      const [req] = await requests();
      expect(req!.cancelledAt).not.toBeNull();
      expect(req!.cancelReason).toBe('passkey');

      // After 24 hours the cancelled request cannot be completed; a new wait starts instead.
      vi.setSystemTime(Date.now() + DAY + 60_000);
      const later = await verifyEmail(await hostedLogin());
      expect(later.body.status).toBe('pending');
      expect(await requests()).toHaveLength(2);
    });

    it('is cancelled when a recovery code is used during the wait', async () => {
      const [code] = await generateCodes();
      await verifyEmail(await hostedLogin());
      await (await hostedLogin()).post('/recovery/code', { code }).expect(200);
      expect((await requests())[0]!.cancelReason).toBe('recovery_code');
    });

    it('can be cancelled with the "this wasn\'t me" link', async () => {
      await verifyEmail(await hostedLogin());
      const link = t.sent.find((m) => m.text.includes('cancel it now'))!.text;
      const token = link.match(/cancel#([\w-]+)/)![1];
      const cancel = () =>
        t.http().post('/interaction/account/api/recovery/cancel').set('host', HOST).send({ token });
      await cancel().expect(200);
      await cancel().expect(404);
      const [req] = await requests();
      expect(req!.cancelReason).toBe('user');
      expect(await t.prisma.auditEvent.count({ where: { action: 'recovery.cancelled' } })).toBe(1);
    });

    it('expires 24 hours after the wait; a new request and wait are needed', async () => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      const first = await verifyEmail(await hostedLogin());
      vi.setSystemTime(Date.now() + 2 * DAY + 60_000);
      const alerts = () => t.sent.filter((m) => m.text.includes('recover your Authora account'));
      expect(alerts()).toHaveLength(1);

      const later = await verifyEmail(await hostedLogin());
      expect(later.body.status).toBe('pending');
      expect(new Date(later.body.availableAt).getTime()).toBeGreaterThan(
        new Date(first.body.availableAt).getTime() + DAY,
      );
      expect(alerts()).toHaveLength(2);
      const rows = await t.prisma.recoveryRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows.map((r) => r.cancelReason)).toEqual(['expired', null]);
      expect(rows[0]!.expiresAt.getTime() - rows[0]!.availableAt.getTime()).toBe(DAY);
    });

    it('a ready request cannot be completed once it has expired', async () => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      await verifyEmail(await hostedLogin());
      vi.setSystemTime(Date.now() + 2 * DAY - 60_000);
      const login = await hostedLogin();
      const ready = await verifyEmail(login);
      expect(ready.body.status).toBe('ready');
      vi.setSystemTime(Date.now() + 2 * 60_000);
      const res = await enroll(login, ready.body.options.challenge);
      expect(res.body.error.code).toBe('interaction_expired');
      expect(await t.prisma.passkeyCredential.count({ where: { userId } })).toBe(1);
    });

    it('a user has at most one open request, even with concurrent verifications', async () => {
      const [a, b] = [await hostedLogin(), await hostedLogin()];
      const codes = [await startEmail(a), await startEmail(b)];
      const results = await Promise.all([
        a.post('/recovery/verify', { code: codes[0] }),
        b.post('/recovery/verify', { code: codes[1] }),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(results[0]!.body).toEqual(results[1]!.body);
      expect(await requests()).toHaveLength(1);
      expect(t.sent.filter((m) => m.text.includes('recover your Authora account'))).toHaveLength(1);

      // Enforced by the database, not only by the service.
      const [open] = await requests();
      await expect(
        t.prisma.recoveryRequest.create({
          data: {
            userId,
            channel: 'EMAIL',
            cancelTokenHash: 'second',
            availableAt: open!.availableAt,
            expiresAt: open!.expiresAt,
          },
        }),
      ).rejects.toThrow(/Unique constraint/);
    });

    it('caps wrong codes at 20 a day per address, across sign-in attempts and IPs', async () => {
      const first = await hostedLogin();
      await startEmail(first);
      for (let i = 0; i < 20; i++) {
        const res = await first.post('/recovery/verify', { code: '000000' });
        expect(res.body.error.code).toBe('otp_invalid');
      }
      // The per-IP limit is separate; pretend the next attempt comes from elsewhere.
      for (const key of await t.redis.keys('rl:otp:verify:*')) await t.redis.del(key);

      const second = await hostedLogin();
      const res = await second.post('/recovery/verify', { code: await startEmail(second) });
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('rate_limited');
      expect(await requests()).toHaveLength(0);
    });
  });

  describe('starting recovery', () => {
    const start = (login: Login, value: string) =>
      login.post('/recovery/start', { type: 'EMAIL', value });

    it('answers the same, without waiting for delivery, whether or not the address exists', async () => {
      const notifications = t.app.get(NotificationService);
      // Delivery that never finishes, then delivery that fails.
      const send = vi
        .spyOn(notifications, 'send')
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockRejectedValueOnce(new Error('SMTP down'));
      try {
        const results = [
          await start(await hostedLogin(), 'rita@example.com').timeout(3000),
          await start(await hostedLogin(), 'rita@example.com'),
          await start(await hostedLogin(), 'nobody@example.com'),
        ];
        for (const res of results) {
          expect(res.status).toBe(202);
          expect(res.body).toEqual({ sent: true });
        }
        expect(send).toHaveBeenCalledTimes(2);
      } finally {
        send.mockRestore();
      }
    });
  });

  it('completing recovery signs the user out everywhere else', async () => {
    const other = (await t.user('Other')).id;
    const expiresAt = new Date(Date.now() + DAY);
    await t.prisma.oidcPayload.createMany({
      data: [
        { id: 's1', type: 'Session', accountId: userId, payload: {}, expiresAt },
        { id: 'g1', type: 'Grant', accountId: userId, payload: {}, expiresAt },
        {
          id: 'r1',
          type: 'RefreshToken',
          accountId: userId,
          grantId: 'g1',
          payload: {},
          expiresAt,
        },
        { id: 'a1', type: 'AccessToken', accountId: userId, grantId: 'g1', payload: {}, expiresAt },
        { id: 's2', type: 'Session', accountId: other, payload: {}, expiresAt },
        { id: 'g2', type: 'Grant', accountId: other, payload: {}, expiresAt },
      ],
    });
    const [code] = await generateCodes();
    const login = await hostedLogin();
    const used = await login.post('/recovery/code', { code }).expect(200);
    await enroll(login, used.body.options.challenge).expect(200);

    const left = await t.prisma.oidcPayload.findMany({
      where: { type: { in: ['Session', 'Grant', 'RefreshToken', 'AccessToken'] } },
    });
    expect(left.map((r) => r.id).sort()).toEqual(['g2', 's2']);
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'session.revoked_all' },
    });
    expect(audit.actorUserId).toBe(userId);
    expect(t.sent.some((m) => m.text.includes('signed out on every other device'))).toBe(true);
  });

  it('completing recovery ends earlier portal tokens, step-ups and ceremonies', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    const [code] = await generateCodes();
    const old = await t.token(userId);
    await t.stepUp(old);
    const ceremony = await t
      .http()
      .post('/v1/me/step-up')
      .auth(old, { type: 'bearer' })
      .send({ purpose: 'verify' })
      .expect(201);
    const ceremonyId = new URL(ceremony.body.url).pathname.split('/').pop()!;
    vi.setSystemTime(Date.now() + 2000);

    const login = await hostedLogin();
    const used = await login.post('/recovery/code', { code }).expect(200);
    await enroll(login, used.body.options.challenge).expect(200);

    const me = (tok: string) => t.http().get('/v1/me').auth(tok, { type: 'bearer' });
    expect((await me(old)).status).toBe(401);
    expect(await t.redis.keys(`stepup:${userId}:*`)).toEqual([]);
    const gone = await t
      .http()
      .get(`/interaction/account/api/ceremonies/${ceremonyId}`)
      .set('host', HOST);
    expect(gone.body.error.code).toBe('interaction_expired');
    // The browser that recovered signs in to the portal right away, with a newer token.
    await me(await t.token(userId)).expect(200);
  });
});
