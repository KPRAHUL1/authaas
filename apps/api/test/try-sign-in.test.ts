import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OidcService } from '../src/modules/oidc/index.js';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const REDIRECT = 'https://acme.example/callback';
const TRY = 'http://localhost:3000/try/callback';

/** "Try sign-in" (ADR 0007): the portal's test callback and the claims-only exchange. */
describe('try sign-in', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let orgId: string;
  let appId: string;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    device = softAuthenticator();
    const owner = await t.user('Olivia Owner');
    ids.OWNER = owner.id;
    orgId = (await t.org(owner.id, 'Acme')).id;
    appId = (await t.webApp(orgId, 'acme-web', 'acme-secret', REDIRECT)).id;
    for (const role of ['ADMIN', 'MEMBER'] as const) {
      const u = await t.user(role);
      ids[role] = u.id;
      await t.prisma.membership.create({ data: { organizationId: orgId, userId: u.id, role } });
    }
    const outsider = await t.user('Oscar Outsider');
    ids.OUTSIDER = outsider.id;
    await t.org(outsider.id, 'Elsewhere');
    for (const [k, id] of Object.entries(ids)) tokens[k] = await t.token(id);

    await t.prisma.passkeyCredential.create({
      data: {
        userId: ids.ADMIN!,
        credentialId: device.credentialId,
        publicKey: new Uint8Array(device.cosePublicKey),
        deviceType: 'multiDevice',
        backedUp: true,
        label: 'Test key',
      },
    });
    await t.prisma.verifiedContact.create({
      data: { userId: ids.ADMIN!, type: 'EMAIL', value: 'ada@example.com', verifiedAt: new Date() },
    });
  });

  const app = (p = '') => `/v1/organizations/${orgId}/applications/${appId}${p}`;
  const as = (who: string) => ({
    patch: (body: object) =>
      t.http().patch(app()).auth(tokens[who]!, { type: 'bearer' }).send(body),
    exchange: (body: object) =>
      t.http().post(app('/try-sign-in')).auth(tokens[who]!, { type: 'bearer' }).send(body),
  });
  const enable = async () => {
    await t.stepUp(tokens.ADMIN!);
    await as('ADMIN')
      .patch({ redirectUris: [REDIRECT, TRY] })
      .expect(200);
  };

  /** A code as hosted login would issue it after sign-in and consent. */
  async function issueCode(
    opts: { accountId?: string; redirectUri?: string; clientId?: string } = {},
  ) {
    const { provider } = t.app.get(OidcService);
    const clientId = opts.clientId ?? 'acme-web';
    const verifier = randomBytes(32).toString('base64url');
    const accountId = opts.accountId ?? ids.ADMIN!;
    const grant = new provider.Grant({ accountId, clientId });
    grant.addOIDCScope('openid email');
    const grantId = await grant.save();
    const code = await new provider.AuthorizationCode({
      accountId,
      client: (await provider.Client.find(clientId))!,
      grantId,
      redirectUri: opts.redirectUri ?? TRY,
      scope: 'openid email',
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
    } as never).save();
    return { code, verifier, grantId };
  }

  describe('enabling the test callback', () => {
    it('goes through the step-up-protected settings path, for admins only', async () => {
      const noStepUp = await as('ADMIN').patch({ redirectUris: [REDIRECT, TRY] });
      expect(noStepUp.status).toBe(403);
      expect(noStepUp.body.error.code).toBe('step_up_required');

      await t.stepUp(tokens.MEMBER!);
      expect((await as('MEMBER').patch({ redirectUris: [REDIRECT, TRY] })).status).toBe(403);

      // The portal callback is the one host allowed besides the app's own.
      await enable();
      await t.stepUp(tokens.ADMIN!);
      const otherHost = await as('ADMIN').patch({
        redirectUris: [REDIRECT, 'https://evil.example/callback'],
      });
      expect(otherHost.status).toBe(400);
    });

    it('a code cannot reach the test callback while it is not registered', async () => {
      const res = await request(t.app.getHttpServer())
        .get('/oidc/auth')
        .set('host', HOST)
        .query({
          client_id: 'acme-web',
          response_type: 'code',
          scope: 'openid',
          redirect_uri: TRY,
          code_challenge: createHash('sha256').update('x'.repeat(43)).digest('base64url'),
          code_challenge_method: 'S256',
        });
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    });
  });

  it('runs the real hosted sign-in and returns the claims, never tokens', async () => {
    await enable();
    const b = request.agent(t.app.getHttpServer());
    const verifier = randomBytes(32).toString('base64url');
    const auth = await b
      .get('/oidc/auth')
      .set('host', HOST)
      .query({
        client_id: 'acme-web',
        response_type: 'code',
        scope: 'openid email',
        redirect_uri: TRY,
        state: 'st',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      })
      .expect(303);
    const path = (url: string) => {
      const u = new URL(url, `http://${HOST}`);
      return u.pathname + u.search;
    };
    let uid = (auth.headers.location as string).split('/').pop()!;
    const options = await b
      .post(`/interaction/${uid}/api/login/options`)
      .set('host', HOST)
      .send({});
    const login = await b
      .post(`/interaction/${uid}/api/login/verify`)
      .set('host', HOST)
      .send({ credential: device.assert(options.body.challenge) })
      .expect(200);
    uid = (await b.get(path(login.body.redirectTo)).set('host', HOST)).headers
      .location!.split('/')
      .pop()!;
    const consent = await b
      .post(`/interaction/${uid}/api/consent`)
      .set('host', HOST)
      .send({ approve: true })
      .expect(200);
    const cb = new URL(
      (await b.get(path(consent.body.redirectTo)).set('host', HOST)).headers.location!,
    );
    expect(cb.origin + cb.pathname).toBe(TRY);
    const code = cb.searchParams.get('code')!;

    const res = await as('ADMIN').exchange({ code, codeVerifier: verifier }).expect(200);
    expect(res.body).toEqual({
      claims: {
        sub: t.app.get(OidcService).subjectFor(orgId, ids.ADMIN!),
        email: 'ada@example.com',
        email_verified: true,
      },
      scopes: ['openid', 'email'],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);

    // The code is spent and the test grant is gone: the app's own token endpoint gets nothing.
    const replay = await t
      .http()
      .post('/oidc/token')
      .set('host', HOST)
      .auth('acme-web', 'acme-secret')
      .type('form')
      .send({ grant_type: 'authorization_code', code, redirect_uri: TRY, code_verifier: verifier });
    expect(replay.body.error).toBe('invalid_grant');
    const audit = await t.prisma.auditEvent.findFirst({
      where: { action: 'application.try_sign_in' },
    });
    expect(audit).toMatchObject({ outcome: 'SUCCESS', actorUserId: ids.ADMIN, targetId: appId });
  });

  describe('the exchange', () => {
    it('is refused to members and to other organizations', async () => {
      await enable();
      const { code, verifier } = await issueCode();
      expect((await as('MEMBER').exchange({ code, codeVerifier: verifier })).status).toBe(403);
      expect((await as('OUTSIDER').exchange({ code, codeVerifier: verifier })).status).toBe(404);
      // The code was not touched by the refused callers.
      await as('ADMIN').exchange({ code, codeVerifier: verifier }).expect(200);
    });

    it('refuses a PKCE mismatch and burns the code', async () => {
      await enable();
      const { code, verifier } = await issueCode();
      const wrong = await as('ADMIN').exchange({
        code,
        codeVerifier: randomBytes(32).toString('base64url'),
      });
      expect(wrong.status).toBe(400);
      expect((await as('ADMIN').exchange({ code, codeVerifier: verifier })).status).toBe(400);
      const audit = await t.prisma.auditEvent.findFirst({
        where: { action: 'application.try_sign_in', outcome: 'FAILURE' },
      });
      expect(audit?.actorUserId).toBe(ids.ADMIN);
    });

    it("cannot redeem codes for the app's real callback, another user, or another app", async () => {
      await enable();
      const realCallback = await issueCode({ redirectUri: REDIRECT });
      const someoneElse = await issueCode({ accountId: ids.OWNER });
      await t.webApp(orgId, 'acme-other', 'other-secret', 'https://acme.example/other');
      const otherApp = await issueCode({
        clientId: 'acme-other',
        redirectUri: 'https://acme.example/other',
      });
      for (const [name, c] of Object.entries({ realCallback, someoneElse, otherApp })) {
        const res = await as('ADMIN').exchange({ code: c.code, codeVerifier: c.verifier });
        expect(res.status, name).toBe(400);
      }
      // The app's real callback still cannot use the burned code either.
      const res = await t
        .http()
        .post('/oidc/token')
        .set('host', HOST)
        .auth('acme-web', 'acme-secret')
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code: realCallback.code,
          redirect_uri: REDIRECT,
          code_verifier: realCallback.verifier,
        });
      expect(res.body.error).toBe('invalid_grant');
    });
  });
});
