import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OidcService } from '../src/modules/oidc/index.js';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const REDIRECT = 'https://rp.example/callback';
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');

describe('OIDC protocol', () => {
  let t: TestApp;
  let oidc: OidcService;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    oidc = t.app.get(OidcService);
    userId = (await t.user('Rita')).id;
    orgId = (await t.org(userId, 'RP')).id;
    await t.webApp(orgId, 'rp-web', 'rp-secret', REDIRECT);
  });
  afterAll(() => t.app.close());
  afterEach(() => vi.useRealTimers());

  const authorize = (params: Record<string, string>) =>
    t
      .http()
      .get('/oidc/auth')
      .set('host', 'localhost:3001')
      .query({
        client_id: 'rp-web',
        response_type: 'code',
        scope: 'openid',
        redirect_uri: REDIRECT,
        state: 's',
        ...params,
      });

  describe('authorization endpoint', () => {
    it('requires PKCE', async () => {
      const res = await authorize({});
      expect(res.headers.location).toContain('error=invalid_request');
    });

    it('rejects the plain PKCE method', async () => {
      const res = await authorize({ code_challenge: challenge, code_challenge_method: 'plain' });
      expect(res.headers.location).toContain('error=invalid_request');
    });

    it('never redirects to an unregistered redirect_uri', async () => {
      const res = await authorize({
        redirect_uri: 'https://rp.example/callback/extra',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    });

    it('does not support the implicit flow', async () => {
      const res = await authorize({
        response_type: 'id_token token',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      expect(res.headers.location).toContain('error=unsupported_response_type');
    });

    it('starts a hosted-login interaction for a valid request', async () => {
      const res = await authorize({ code_challenge: challenge, code_challenge_method: 'S256' });
      expect(res.status).toBe(303);
      expect(res.headers.location).toMatch(/^\/interaction\/[\w-]+$/);
    });
  });

  describe('token endpoint', () => {
    /** Issues a code the way a completed interaction would. */
    async function issueCode() {
      const { provider } = oidc;
      const client = await provider.Client.find('rp-web');
      const grant = new provider.Grant({ accountId: userId, clientId: 'rp-web' });
      grant.addOIDCScope('openid');
      const grantId = await grant.save();
      const code = new provider.AuthorizationCode({
        accountId: userId,
        client: client!,
        grantId,
        redirectUri: REDIRECT,
        scope: 'openid',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      } as never);
      return { code: await code.save(), grantId };
    }

    const exchange = (code: string, overrides: Record<string, string> = {}, secret = 'rp-secret') =>
      t
        .http()
        .post('/oidc/token')
        .set('host', 'localhost:3001')
        .auth('rp-web', secret)
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT,
          code_verifier: verifier,
          ...overrides,
        });

    it('rejects a wrong client secret', async () => {
      const { code } = await issueCode();
      const res = await exchange(code, {}, 'wrong-secret');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('invalid_client');
    });

    it('rejects a wrong PKCE verifier', async () => {
      const { code } = await issueCode();
      const res = await exchange(code, { code_verifier: randomBytes(32).toString('base64url') });
      expect(res.body.error).toBe('invalid_grant');
    });

    it('rejects a redirect_uri different from the authorization request', async () => {
      const { code } = await issueCode();
      const res = await exchange(code, { redirect_uri: 'https://rp.example/other' });
      expect(res.body.error).toBe('invalid_grant');
    });

    it('exchanges a code once, with a pairwise subject', async () => {
      const { code } = await issueCode();
      const res = await exchange(code).expect(200);
      const [, payload] = (res.body.id_token as string).split('.');
      const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
      expect(claims.sub).toBe(oidc.subjectFor(orgId, userId));
      expect(claims.sub).not.toBe(userId);
    });

    it('rejects code replay and revokes the tokens already issued from it', async () => {
      const { code, grantId } = await issueCode();
      const first = await exchange(code).expect(200);
      const replay = await exchange(code);
      expect(replay.body.error).toBe('invalid_grant');

      const userinfo = await t
        .http()
        .get('/oidc/me')
        .set('host', 'localhost:3001')
        .auth(first.body.access_token, { type: 'bearer' });
      expect(userinfo.status).toBe(401);
      expect(await t.prisma.oidcPayload.count({ where: { grantId } })).toBe(0);
    });

    it('accepts a refresh token once when it is used concurrently, and revokes the grant', async () => {
      const { provider } = oidc;
      const { grantId } = await issueCode();
      const refreshToken = await new provider.RefreshToken({
        accountId: userId,
        client: (await provider.Client.find('rp-web'))!,
        grantId,
        scope: 'openid',
      } as never).save();
      const refresh = () =>
        t
          .http()
          .post('/oidc/token')
          .set('host', 'localhost:3001')
          .auth('rp-web', 'rp-secret')
          .type('form')
          .send({ grant_type: 'refresh_token', refresh_token: refreshToken });

      const results = await Promise.all([refresh(), refresh(), refresh(), refresh()]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 200)) {
        expect(r.body.error).toBe('invalid_grant');
      }
      // Treated as reuse: the grant and everything issued under it is gone.
      expect(await t.prisma.oidcPayload.count({ where: { id: grantId, type: 'Grant' } })).toBe(0);
    });
  });

  it("signing out at the provider ends the user's portal access tokens", async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    const device = softAuthenticator();
    await t.prisma.passkeyCredential.create({
      data: {
        userId,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'singleDevice',
        backedUp: false,
        label: 'Key',
      },
    });
    const portalToken = await t.token(userId);
    vi.setSystemTime(Date.now() + 2000);

    // Sign in on hosted login, then sign out through RP-initiated logout.
    const b = request.agent(t.app.getHttpServer());
    const host = 'localhost:3001';
    const auth = await b.get('/oidc/auth').set('host', host).query({
      client_id: 'rp-web',
      response_type: 'code',
      scope: 'openid',
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const uid = (auth.headers.location as string).split('/').pop()!;
    const ix = (path: string) => b.post(`/interaction/${uid}/api${path}`).set('host', host);
    const options = await ix('/login/options').send({}).expect(200);
    const login = await ix('/login/verify')
      .send({ credential: device.assert(options.body.challenge) })
      .expect(200);
    await b.get(new URL(login.body.redirectTo, 'http://x').pathname).set('host', host);
    const page = await b.get('/oidc/session/end').set('host', host).expect(200);
    const xsrf = (page.text as string).match(/name="xsrf" value="([^"]+)"/)![1];
    await b
      .post('/oidc/session/end/confirm')
      .set('host', host)
      .type('form')
      .send({ xsrf, logout: 'yes' })
      .expect(303);

    await vi.waitFor(async () => {
      const res = await t.http().get('/v1/me').auth(portalToken, { type: 'bearer' });
      expect(res.status).toBe(401);
    });
  });

  it('gives each organization a different, stable subject for the same user', () => {
    expect(oidc.subjectFor('org-a', userId)).toBe(oidc.subjectFor('org-a', userId));
    expect(oidc.subjectFor('org-a', userId)).not.toBe(oidc.subjectFor('org-b', userId));
  });
});
