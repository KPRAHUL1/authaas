import { createLocalJWKSet, jwtVerify } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_HOST, createTestApp, type TestApp } from './helpers.js';

describe('M2M client_credentials', () => {
  let t: TestApp;
  let owner: string;
  let orgA: string;
  let orgB: string;
  let ownerToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    owner = (await t.user('Owner')).id;
    orgA = (await t.org(owner, 'Alpha')).id;
    orgB = (await t.org(owner, 'Beta')).id;
    await t.verifiedDomain(orgA, 'alpha.example.com');
    await t.verifiedDomain(orgB, 'beta.example.com');
    ownerToken = await t.token(owner);
  });

  const auth = () => ({ authorization: `Bearer ${ownerToken}` });
  const basic = (id: string, secret: string) =>
    `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

  it('creates an M2M client and issues scoped RS256 JWT tokens bound to an org API resource', async () => {
    await t
      .http()
      .post(`/v1/organizations/${orgA}/applications`)
      .set(auth())
      .send({
        name: 'Billing API',
        type: 'API',
        environment: 'PRODUCTION',
        identifier: 'https://api.alpha.example.com/billing',
      })
      .expect(201);

    await t
      .http()
      .post(`/v1/organizations/${orgB}/applications`)
      .set(auth())
      .send({
        name: 'Other Org API',
        type: 'API',
        environment: 'PRODUCTION',
        identifier: 'https://api.beta.example.com/orders',
      })
      .expect(201);

    const m2mRes = await t
      .http()
      .post(`/v1/organizations/${orgA}/applications`)
      .set(auth())
      .send({
        name: 'Invoice Worker',
        type: 'M2M',
        environment: 'PRODUCTION',
        scopes: ['invoices:read', 'invoices:write'],
      })
      .expect(201);

    expect(m2mRes.body.type).toBe('M2M');
    expect(m2mRes.body.clientId).toMatch(/^m2m_/);
    expect(m2mRes.body.hasSecret).toBe(true);
    expect(m2mRes.body.clientSecret).toBeTruthy();
    expect(m2mRes.body.scopes).toEqual(['invoices:read', 'invoices:write']);

    const clientId = m2mRes.body.clientId as string;
    const clientSecret = m2mRes.body.clientSecret as string;

    const tokenRes = await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, clientSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.alpha.example.com/billing',
        scope: 'invoices:read',
      })
      .expect(200);

    expect(tokenRes.body.token_type).toBe('Bearer');
    expect(tokenRes.body.scope).toBe('invoices:read');

    const jwksRes = await t.http().get('/oidc/jwks').set('host', AUTH_HOST).expect(200);
    const jwks = createLocalJWKSet(jwksRes.body);
    const verified = await jwtVerify(tokenRes.body.access_token as string, jwks, {
      issuer: process.env.OIDC_ISSUER!,
      audience: 'https://api.alpha.example.com/billing',
    });
    expect(verified.payload.client_id).toBe(clientId);
    expect(verified.payload.sub).toBe(clientId);
    expect(verified.payload.scope).toBe('invoices:read');

    // Unapproved scope is rejected
    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, clientSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.alpha.example.com/billing',
        scope: 'admin:all',
      })
      .expect(400);

    // Cross-organization API resource is rejected
    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, clientSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.beta.example.com/orders',
        scope: 'invoices:read',
      })
      .expect(400);

    // Platform management audience cannot be requested by customer M2M clients
    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, clientSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: process.env.MANAGEMENT_API_AUDIENCE!,
      })
      .expect(400);

    // Wrong secret is rejected
    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, 'wrong-secret'))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.alpha.example.com/billing',
      })
      .expect(401);
  });

  it('supports secret rotation and scope updates on M2M clients', async () => {
    await t
      .http()
      .post(`/v1/organizations/${orgA}/applications`)
      .set(auth())
      .send({
        name: 'Metrics API',
        type: 'API',
        environment: 'PRODUCTION',
        identifier: 'https://api.alpha.example.com/metrics',
      })
      .expect(201);

    const m2mRes = await t
      .http()
      .post(`/v1/organizations/${orgA}/applications`)
      .set(auth())
      .send({
        name: 'Metrics Collector',
        type: 'M2M',
        scopes: ['metrics:write'],
      })
      .expect(201);

    const id = m2mRes.body.id as string;
    const clientId = m2mRes.body.clientId as string;
    const oldSecret = m2mRes.body.clientSecret as string;

    // Rejects redirectUris on M2M update
    await t.stepUp(ownerToken);
    await t
      .http()
      .patch(`/v1/organizations/${orgA}/applications/${id}`)
      .set(auth())
      .send({ redirectUris: ['https://alpha.example.com/cb'] })
      .expect(400);

    // Updates scopes on M2M client
    const patched = await t
      .http()
      .patch(`/v1/organizations/${orgA}/applications/${id}`)
      .set(auth())
      .send({ scopes: ['metrics:write', 'metrics:read'] })
      .expect(200);
    expect(patched.body.scopes).toEqual(['metrics:write', 'metrics:read']);

    // Rotate secret
    const rotated = await t
      .http()
      .post(`/v1/organizations/${orgA}/applications/${id}/rotate-secret`)
      .set(auth())
      .expect(200);
    const newSecret = rotated.body.clientSecret as string;
    expect(newSecret).toBeTruthy();
    expect(newSecret).not.toBe(oldSecret);

    // Old secret fails, new secret succeeds
    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, oldSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.alpha.example.com/metrics',
        scope: 'metrics:write',
      })
      .expect(401);

    await t
      .http()
      .post('/oidc/token')
      .set('host', AUTH_HOST)
      .set('authorization', basic(clientId, newSecret))
      .type('form')
      .send({
        grant_type: 'client_credentials',
        resource: 'https://api.alpha.example.com/metrics',
        scope: 'metrics:write',
      })
      .expect(200);
  });
});
