import { createHash, randomBytes } from 'node:crypto';
import { createLocalJWKSet, decodeJwt, jwtVerify } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OidcService } from '../src/modules/oidc/index.js';
import { createTestApp, softAuthenticator, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const ISSUER = 'http://localhost:3001/oidc';
const REDIRECT = 'https://acme.example/callback';
const OTHER_REDIRECT = 'https://other.example/callback';
const API = 'https://api.acme.example';

/** API resources (ADR 0008): JWT access tokens for an organization's own API. */
describe('API resources', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let userId: string;
  let orgId: string;
  let orgSlug: string;
  let otherOrgId: string;
  let token: string;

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
    ({ id: orgId, slug: orgSlug } = await t.org(userId, 'Acme'));
    otherOrgId = (await t.org(userId, 'Other')).id;
    // https identifiers need a verified domain (ADR 0009; see domains.test.ts).
    await t.verifiedDomain(orgId, 'acme.example');
    await t.webApp(orgId, 'acme-web', 'acme-secret', REDIRECT);
    await t.webApp(otherOrgId, 'other-web', 'other-secret', OTHER_REDIRECT);
    token = await t.token(userId);
  });

  const createApi = (body: object, org = orgId, bearer = token) =>
    t
      .http()
      .post(`/v1/organizations/${org}/applications`)
      .auth(bearer, { type: 'bearer' })
      .send({ name: 'Orders API', type: 'API', ...body });

  const authorize = (
    b: ReturnType<typeof request.agent>,
    clientId: string,
    redirectUri: string,
    extra: Record<string, string>,
    verifier = randomBytes(32).toString('base64url'),
  ) =>
    b
      .get('/oidc/auth')
      .set('host', HOST)
      .query({
        client_id: clientId,
        response_type: 'code',
        scope: 'openid email',
        redirect_uri: redirectUri,
        state: 'st',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ...extra,
      });

  const path = (url: string) => {
    const u = new URL(url, `http://${HOST}`);
    return u.pathname + u.search;
  };

  describe('registration', () => {
    it('creates an API with an identifier and no client credentials', async () => {
      const res = await createApi({ identifier: API }).expect(201);
      expect(res.body).toMatchObject({
        type: 'API',
        identifier: API,
        hasSecret: false,
        clientSecret: null,
        redirectUris: [],
      });
      const audit = await t.prisma.auditEvent.findFirst({
        where: { action: 'application.created', targetId: res.body.id },
      });
      expect(audit?.metadata).toEqual({ type: 'API', identifier: API });
    });

    it('keeps identifiers unique across organizations and reserves the platform namespace', async () => {
      // Domains and URN namespaces belong to one organization; development loopback does not.
      await createApi({ identifier: 'http://localhost:4000' }).expect(201);
      const taken = await createApi({ identifier: 'http://localhost:4000' }, otherOrgId);
      expect(taken.status).toBe(409);
      expect(taken.body.error.code).toBe('conflict');
      await createApi({ identifier: API }).expect(201);
      expect((await createApi({ identifier: API })).status).toBe(409);

      for (const identifier of [
        'urn:authaas:management',
        'urn:authaas:anything',
        'http://api.acme.example',
        'https://api.acme.example/#x',
        'https://api.acme.example/?x=1',
        'not a uri',
      ]) {
        const res = await createApi({ identifier });
        expect(res.status, identifier).toBe(400);
      }
      const prod = await createApi({
        identifier: 'http://localhost:4001',
        environment: 'PRODUCTION',
      });
      expect(prod.status).toBe(400);
      await createApi({ identifier: `urn:${orgSlug}:orders` }).expect(201);
    });

    it('an API has no redirect URIs to change', async () => {
      const { body: api } = await createApi({ identifier: API }).expect(201);
      await t.stepUp(token);
      const res = await t
        .http()
        .patch(`/v1/organizations/${orgId}/applications/${api.id}`)
        .auth(token, { type: 'bearer' })
        .send({ redirectUris: [REDIRECT] });
      expect(res.status).toBe(400);
      await t
        .http()
        .patch(`/v1/organizations/${orgId}/applications/${api.id}`)
        .auth(token, { type: 'bearer' })
        .send({ name: 'Orders' })
        .expect(200);
    });

    it('members cannot create an API', async () => {
      const member = await t.user('Mia Member');
      await t.prisma.membership.create({
        data: { organizationId: orgId, userId: member.id, role: 'MEMBER' },
      });
      const res = await createApi({ identifier: API }, orgId, await t.token(member.id));
      expect(res.status).toBe(403);
      expect(await t.prisma.application.count({ where: { type: 'API' } })).toBe(0);
    });
  });

  it('an API cannot be used as an OIDC client', async () => {
    const { body: api } = await createApi({ identifier: API }).expect(201);
    const auth = await authorize(request.agent(t.app.getHttpServer()), api.clientId, REDIRECT, {});
    expect(auth.status).toBe(400);
    expect(auth.headers.location).toBeUndefined();

    const tokenRes = await t
      .http()
      .post('/oidc/token')
      .set('host', HOST)
      .auth(api.clientId, 'anything')
      .type('form')
      .send({ grant_type: 'client_credentials' });
    expect(tokenRes.status).toBe(401);
    expect(tokenRes.body.error).toBe('invalid_client');
  });

  it("issues a same-organization app a JWT for the API that verifies against the issuer's JWKS", async () => {
    await createApi({ identifier: API }).expect(201);
    const b = request.agent(t.app.getHttpServer());
    const verifier = randomBytes(32).toString('base64url');
    const auth = await authorize(b, 'acme-web', REDIRECT, { resource: API }, verifier);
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
    const details = await b.get(`/interaction/${uid}/api`).set('host', HOST).expect(200);
    expect(details.body.prompt).toBe('consent');
    const consent = await b
      .post(`/interaction/${uid}/api/consent`)
      .set('host', HOST)
      .send({ approve: true })
      .expect(200);
    const cb = new URL(
      (await b.get(path(consent.body.redirectTo)).set('host', HOST)).headers.location!,
    );
    expect(cb.searchParams.get('state')).toBe('st');

    const tokens = await t
      .http()
      .post('/oidc/token')
      .set('host', HOST)
      .auth('acme-web', 'acme-secret')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code: cb.searchParams.get('code'),
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      })
      .expect(200);

    const jwks = await t.http().get('/oidc/jwks').set('host', HOST).expect(200);
    const { payload, protectedHeader } = await jwtVerify(
      tokens.body.access_token,
      createLocalJWKSet(jwks.body),
      { issuer: ISSUER, audience: API, typ: 'at+jwt', algorithms: ['RS256'] },
    );
    const sub = t.app.get(OidcService).subjectFor(orgId, userId);
    expect(protectedHeader.typ).toBe('at+jwt');
    expect(payload).toMatchObject({ sub, client_id: 'acme-web', aud: API });
    expect(String(payload.scope).split(' ')).toEqual(expect.arrayContaining(['openid', 'email']));
    expect(payload.exp! - payload.iat!).toBe(15 * 60);
    // Same pairwise subject the app sees in its ID token.
    expect(decodeJwt(tokens.body.id_token).sub).toBe(sub);
  });

  it("refuses an API to another organization's app, and unknown resources", async () => {
    await createApi({ identifier: API }).expect(201);
    const b = request.agent(t.app.getHttpServer());

    const other = await authorize(b, 'other-web', OTHER_REDIRECT, { resource: API });
    expect(other.headers.location).toContain('error=invalid_target');

    const unknown = await authorize(b, 'acme-web', REDIRECT, {
      resource: 'https://unknown.example',
    });
    expect(unknown.headers.location).toContain('error=invalid_target');

    // The management API stays first-party only.
    const management = await authorize(b, 'acme-web', REDIRECT, {
      resource: 'urn:authaas:management',
    });
    expect(management.headers.location).toContain('error=invalid_target');

    // Even with a code that names the resource, the token endpoint checks the organization.
    const { provider } = t.app.get(OidcService);
    const verifier = randomBytes(32).toString('base64url');
    const grant = new provider.Grant({ accountId: userId, clientId: 'other-web' });
    grant.addOIDCScope('openid email');
    grant.addResourceScope(API, 'openid email');
    const code = await new provider.AuthorizationCode({
      accountId: userId,
      client: (await provider.Client.find('other-web'))!,
      grantId: await grant.save(),
      redirectUri: OTHER_REDIRECT,
      scope: 'openid email',
      resource: API,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
    } as never).save();
    const res = await t
      .http()
      .post('/oidc/token')
      .set('host', HOST)
      .auth('other-web', 'other-secret')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: OTHER_REDIRECT,
        code_verifier: verifier,
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_target');
  });
});
