import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const REDIRECT = 'https://rp.example/callback';

/**
 * Drives the real hosted-login flow in-process: authorize -> passkey sign-in (software
 * authenticator) -> consent -> code. Each browser is a cookie-keeping supertest agent.
 */
describe('consent', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    const user = await t.user('Rita');
    userId = user.id;
    await t.prisma.passkeyCredential.create({
      data: {
        userId,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'multiDevice',
        backedUp: true,
        label: 'Test key',
      },
    });
    await t.prisma.verifiedContact.create({
      data: { userId, type: 'EMAIL', value: 'rita@example.com', verifiedAt: new Date() },
    });
    const org = await t.org(userId, 'RP');
    await t.webApp(org.id, 'rp-web', 'rp-secret', REDIRECT);
  });

  const browser = () => request.agent(t.app.getHttpServer());
  type Browser = ReturnType<typeof browser>;
  const path = (url: string) =>
    new URL(url, `http://${HOST}`).pathname + new URL(url, `http://${HOST}`).search;

  /** Starts an authorization request and signs in with the passkey; returns the next URL. */
  async function signIn(b: Browser, scope: string, extra: Record<string, string> = {}) {
    const verifier = randomBytes(32).toString('base64url');
    const auth = await b
      .get('/oidc/auth')
      .set('host', HOST)
      .query({
        client_id: 'rp-web',
        response_type: 'code',
        scope,
        redirect_uri: REDIRECT,
        state: 'st',
        nonce: 'n',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ...extra,
      });
    let next = auth.headers.location as string;
    let uid = next.split('/').pop()!;
    const details = await b.get(`/interaction/${uid}/api`).set('host', HOST).expect(200);
    if (details.body.prompt === 'login') {
      const options = await b
        .post(`/interaction/${uid}/api/login/options`)
        .set('host', HOST)
        .send({});
      const verified = await b
        .post(`/interaction/${uid}/api/login/verify`)
        .set('host', HOST)
        .send({ credential: device.assert(options.body.challenge) })
        .expect(200);
      next = (await b.get(path(verified.body.redirectTo)).set('host', HOST)).headers.location!;
      uid = next.split('/').pop()!;
    }
    return { next, uid, verifier };
  }

  const details = (b: Browser, uid: string) =>
    b
      .get(`/interaction/${uid}/api`)
      .set('host', HOST)
      .expect(200)
      .then((r) => r.body);

  /** Follows the post-interaction redirect to the client callback. */
  const callback = async (b: Browser, redirectTo: string) =>
    new URL((await b.get(path(redirectTo)).set('host', HOST)).headers.location!);

  async function tokens(code: string, verifier: string) {
    return t
      .http()
      .post('/oidc/token')
      .set('host', HOST)
      .auth('rp-web', 'rp-secret')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      })
      .expect(200)
      .then((r) => r.body);
  }

  it('shows the requested scopes and refuses to grant without approval', async () => {
    const b = browser();
    const { uid } = await signIn(b, 'openid profile email');
    const d = await details(b, uid);
    expect(d.prompt).toBe('consent');
    expect(d.consent.required).toBe(true);
    expect(d.consent.scopes.map((s: { scope: string }) => s.scope)).toEqual(
      expect.arrayContaining(['openid', 'profile', 'email']),
    );

    const bypass = await b.post(`/interaction/${uid}/api/consent`).set('host', HOST).send({});
    expect(bypass.status).toBe(400);
    expect(bypass.body.error.code).toBe('consent_required');
    expect(await t.prisma.userConsent.count()).toBe(0);
  });

  it('releases exactly the approved claims, including the verified email', async () => {
    const b = browser();
    const { uid, verifier } = await signIn(b, 'openid profile email');
    const approved = await b
      .post(`/interaction/${uid}/api/consent`)
      .set('host', HOST)
      .send({ approve: true })
      .expect(200);
    const cb = await callback(b, approved.body.redirectTo);
    expect(cb.searchParams.get('state')).toBe('st');
    const { access_token } = await tokens(cb.searchParams.get('code')!, verifier);
    const info = await t
      .http()
      .get('/oidc/me')
      .set('host', HOST)
      .auth(access_token, { type: 'bearer' });
    expect(info.body).toMatchObject({
      name: 'Rita',
      email: 'rita@example.com',
      email_verified: true,
    });

    const audit = await t.prisma.auditEvent.findFirst({ where: { action: 'consent.granted' } });
    expect(audit?.actorUserId).toBe(userId);
  });

  it('does not release email when only profile was requested', async () => {
    const b = browser();
    const { uid, verifier } = await signIn(b, 'openid profile');
    const approved = await b
      .post(`/interaction/${uid}/api/consent`)
      .set('host', HOST)
      .send({ approve: true });
    const cb = await callback(b, approved.body.redirectTo);
    const { access_token } = await tokens(cb.searchParams.get('code')!, verifier);
    const info = await t
      .http()
      .get('/oidc/me')
      .set('host', HOST)
      .auth(access_token, { type: 'bearer' });
    expect(info.body.email).toBeUndefined();
  });

  it('remembers consent across sign-ins, but asks again for new scopes or prompt=consent', async () => {
    const first = browser();
    const a = await signIn(first, 'openid profile');
    await first.post(`/interaction/${a.uid}/api/consent`).set('host', HOST).send({ approve: true });

    // New browser = new session: same scopes are remembered, no screen.
    const second = browser();
    const b = await signIn(second, 'openid profile');
    expect((await details(second, b.uid)).consent.required).toBe(false);
    await second.post(`/interaction/${b.uid}/api/consent`).set('host', HOST).send({}).expect(200);

    // A new scope needs the screen again.
    const third = browser();
    const d = await signIn(third, 'openid profile email');
    expect((await details(third, d.uid)).consent.required).toBe(true);

    // An explicit prompt=consent is always honoured.
    const fourth = browser();
    const e = await signIn(fourth, 'openid profile', { prompt: 'consent' });
    expect((await details(fourth, e.uid)).consent.required).toBe(true);
  });

  it('deny returns access_denied to the application and is audited', async () => {
    const b = browser();
    const { uid } = await signIn(b, 'openid profile');
    const denied = await b
      .post(`/interaction/${uid}/api/abort`)
      .set('host', HOST)
      .send({})
      .expect(200);
    const cb = await callback(b, denied.body.redirectTo);
    expect(cb.origin + cb.pathname).toBe(REDIRECT);
    expect(cb.searchParams.get('error')).toBe('access_denied');
    expect(cb.searchParams.get('code')).toBeNull();
    expect(await t.prisma.auditEvent.count({ where: { action: 'consent.denied' } })).toBe(1);
  });

  it('revoking access kills issued tokens and brings the screen back', async () => {
    const b = browser();
    const { uid, verifier } = await signIn(b, 'openid profile');
    const approved = await b
      .post(`/interaction/${uid}/api/consent`)
      .set('host', HOST)
      .send({ approve: true });
    const cb = await callback(b, approved.body.redirectTo);
    const { access_token } = await tokens(cb.searchParams.get('code')!, verifier);

    const token = await t.token(userId);
    const listed = await t
      .http()
      .get('/v1/me/consents')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({ clientId: 'rp-web', application: 'rp-web' }),
    ]);

    await t.http().delete('/v1/me/consents/rp-web').auth(token, { type: 'bearer' }).expect(204);
    await t
      .http()
      .get('/oidc/me')
      .set('host', HOST)
      .auth(access_token, { type: 'bearer' })
      .expect(401);

    const again = browser();
    const next = await signIn(again, 'openid profile');
    expect((await details(again, next.uid)).consent.required).toBe(true);
  });

  it("a user cannot revoke another user's consent", async () => {
    const other = await t.user('Mallory');
    await t.prisma.userConsent.create({ data: { userId, clientId: 'rp-web', scopes: ['openid'] } });
    await t
      .http()
      .delete('/v1/me/consents/rp-web')
      .auth(await t.token(other.id), { type: 'bearer' })
      .expect(404);
    expect(await t.prisma.userConsent.count({ where: { userId } })).toBe(1);
  });
});
