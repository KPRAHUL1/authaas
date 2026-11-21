import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const REDIRECT = 'https://rp.example/callback';

/** Passkey autofill (conditional mediation) and the errors the hosted login turns into pages. */
describe('hosted login', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    const user = await t.user('Rita');
    await t.prisma.passkeyCredential.create({
      data: {
        userId: user.id,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'multiDevice',
        backedUp: true,
        label: 'Test key',
      },
    });
    const org = await t.org(user.id, 'RP');
    await t.webApp(org.id, 'rp-web', 'rp-secret', REDIRECT);
  });

  const authorize = (b: ReturnType<typeof request.agent>, params: Record<string, string> = {}) =>
    b
      .get('/oidc/auth')
      .set('host', HOST)
      .query({
        client_id: 'rp-web',
        response_type: 'code',
        scope: 'openid',
        redirect_uri: REDIRECT,
        code_challenge: createHash('sha256')
          .update(randomBytes(32).toString('base64url'))
          .digest('base64url'),
        code_challenge_method: 'S256',
        ...params,
      });

  /** A browser with a fresh sign-in interaction. */
  async function interaction() {
    const b = request.agent(t.app.getHttpServer());
    const uid = ((await authorize(b)).headers.location as string).split('/').pop()!;
    const post = (path: string, body: object = {}) =>
      b.post(`/interaction/${uid}/api${path}`).set('host', HOST).send(body);
    return { b, uid, post };
  }

  describe('passkey autofill (conditional mediation)', () => {
    it('offers discoverable-credential options with user verification', async () => {
      const { post } = await interaction();
      const res = await post('/login/options', { mediation: 'conditional' }).expect(200);
      expect(res.body.allowCredentials).toEqual([]);
      expect(res.body.userVerification).toBe('required');
      expect(res.body.rpId).toBe('localhost');
    });

    it('keeps the autofill and the explicit challenge apart', async () => {
      const { post } = await interaction();
      const autofill = await post('/login/options', { mediation: 'conditional' }).expect(200);
      // The user presses "Continue with a passkey" while the autofill request is open.
      const explicit = await post('/login/options').expect(200);
      expect(explicit.body.challenge).not.toBe(autofill.body.challenge);

      // ...then picks the passkey from the autofill list after all: its challenge still stands.
      const res = await post('/login/verify', {
        credential: device.assert(autofill.body.challenge),
        mediation: 'conditional',
      }).expect(200);
      expect(res.body.redirectTo).toMatch(/\/oidc\/auth\//);
    });

    it('verifies the explicit prompt against its own challenge', async () => {
      const { post } = await interaction();
      await post('/login/options', { mediation: 'conditional' }).expect(200);
      const explicit = await post('/login/options').expect(200);
      await post('/login/verify', { credential: device.assert(explicit.body.challenge) }).expect(
        200,
      );
    });

    it('never accepts an autofill assertion against the explicit challenge', async () => {
      const { post } = await interaction();
      const autofill = await post('/login/options', { mediation: 'conditional' }).expect(200);
      await post('/login/options').expect(200);
      const res = await post('/login/verify', {
        credential: device.assert(autofill.body.challenge),
      }).expect(400);
      expect(res.body.error.code).toBe('passkey_verification_failed');
    });

    it('consumes the autofill challenge even when verification fails', async () => {
      const { post } = await interaction();
      const autofill = await post('/login/options', { mediation: 'conditional' }).expect(200);
      const failed = await post('/login/verify', {
        credential: device.assert(autofill.body.challenge, { origin: 'https://evil.example' }),
        mediation: 'conditional',
      }).expect(400);
      expect(failed.body.error.code).toBe('passkey_verification_failed');
      const replay = await post('/login/verify', {
        credential: device.assert(autofill.body.challenge),
        mediation: 'conditional',
      }).expect(400);
      expect(replay.body.error.code).toBe('challenge_invalid');
    });

    it('binds autofill challenges to the interaction', async () => {
      const first = await interaction();
      const second = await interaction();
      const autofill = await first.post('/login/options', { mediation: 'conditional' }).expect(200);
      const res = await second
        .post('/login/verify', {
          credential: device.assert(autofill.body.challenge),
          mediation: 'conditional',
        })
        .expect(400);
      expect(res.body.error.code).toBe('challenge_invalid');
    });

    it('rejects other mediation values', async () => {
      const { post } = await interaction();
      const res = await post('/login/options', { mediation: 'silent' }).expect(400);
      expect(res.body.error.code).toBe('validation_failed');
    });
  });

  describe('error responses', () => {
    it('names the app home (the redirect URI origin) for "back to the app" links', async () => {
      const { b, uid } = await interaction();
      const res = await b.get(`/interaction/${uid}/api`).set('host', HOST).expect(200);
      expect(res.body.client).toMatchObject({ name: 'rp-web', homeUrl: 'https://rp.example' });
    });

    it('answers an unknown interaction with interaction_expired and a request id', async () => {
      const res = await request(t.app.getHttpServer())
        .get('/interaction/does-not-exist/api')
        .set('host', HOST)
        .expect(400);
      expect(res.body.error.code).toBe('interaction_expired');
      expect(res.body.error.requestId).toMatch(/^[\w-]{8,}$/);
    });

    it('tells a rate-limited browser when to retry', async () => {
      const { post } = await interaction();
      for (let i = 0; i < 30; i++) await post('/login/options').expect(200);
      const res = await post('/login/options').expect(429);
      expect(res.body.error.code).toBe('rate_limited');
      const retryAfter = Number(res.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(res.body.error.details).toEqual({ retryAfterSeconds: retryAfter });
    });

    const htmlAuthorize = (params: Record<string, string>) =>
      authorize(request.agent(t.app.getHttpServer()), params).set('accept', 'text/html');

    const errorPage = (location: string) => {
      const url = new URL(location, `http://${HOST}`);
      expect(url.host).toBe(HOST);
      expect(url.pathname).toBe('/error');
      return url.searchParams;
    };

    it('sends an unregistered redirect_uri to the error page without reflecting it', async () => {
      const res = await htmlAuthorize({ redirect_uri: 'https://evil.example/steal' });
      expect(res.status).toBe(303);
      expect(res.headers.location).not.toContain('evil');
      const params = errorPage(res.headers.location as string);
      expect(params.get('code')).toBe('invalid_redirect_uri');
      expect(params.get('ref')).toMatch(/^[\w-]{8,64}$/);
      expect([...params.keys()].sort()).toEqual(['code', 'ref']);
    });

    it('sends an unknown client to the error page', async () => {
      const res = await htmlAuthorize({ client_id: 'nope' });
      expect(res.status).toBe(303);
      expect(errorPage(res.headers.location as string).get('code')).toBe('invalid_client');
    });

    it('sends an expired sign-in (no interaction session) to the error page', async () => {
      const res = await request(t.app.getHttpServer())
        .get('/oidc/auth/expired-uid')
        .set('host', HOST)
        .set('accept', 'text/html');
      expect(res.status).toBe(303);
      expect(errorPage(res.headers.location as string).get('code')).toBe('interaction_expired');
    });

    it('keeps JSON error responses for non-browser clients', async () => {
      const res = await authorize(request.agent(t.app.getHttpServer()), {
        redirect_uri: 'https://evil.example/steal',
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_redirect_uri');
    });
  });
});
