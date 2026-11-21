import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';

const HOST = 'localhost:3001';
const REDIRECT = 'https://acme.app/callback';

/** Organization domains (ADR 0009): DNS proof before https API identifiers may use a host. */
describe('organization domains', () => {
  let t: TestApp;
  let orgId: string;
  let slug: string;
  let ownerId: string;
  let otherOrgId: string;
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    const owner = await t.user('Olivia');
    ownerId = owner.id;
    const other = await t.user('Oscar');
    ({ id: orgId, slug } = await t.org(owner.id, 'Acme'));
    otherOrgId = (await t.org(other.id, 'Rival')).id;
    token = await t.token(owner.id);
    otherToken = await t.token(other.id);
    await t.stepUp(token);
    await t.stepUp(otherToken);
  });

  const call = (bearer = token, org = orgId) => ({
    list: () => t.http().get(`/v1/organizations/${org}/domains`).auth(bearer, { type: 'bearer' }),
    add: (domain: string) =>
      t
        .http()
        .post(`/v1/organizations/${org}/domains`)
        .auth(bearer, { type: 'bearer' })
        .send({ domain }),
    verify: (id: string) =>
      t
        .http()
        .post(`/v1/organizations/${org}/domains/${id}/verify`)
        .auth(bearer, { type: 'bearer' }),
    remove: (id: string) =>
      t.http().delete(`/v1/organizations/${org}/domains/${id}`).auth(bearer, { type: 'bearer' }),
    createApi: (identifier: string, environment = 'DEVELOPMENT') =>
      t
        .http()
        .post(`/v1/organizations/${org}/applications`)
        .auth(bearer, { type: 'bearer' })
        .send({ name: 'Orders API', type: 'API', identifier, environment }),
  });

  /** Publishes the TXT record the API asked for, as the domain's owner would. */
  const publish = (record: { name: string; value: string }) =>
    t.dns.set(record.name, ['v=spf1 -all', record.value]);

  it('adds a domain and returns the TXT record to publish', async () => {
    const res = await call().add(' Acme.APP ').expect(201);
    expect(res.body).toMatchObject({
      domain: 'acme.app',
      verifiedAt: null,
      record: { type: 'TXT', name: '_authora-challenge.acme.app' },
    });
    const value = res.body.record.value as string;
    expect(value).toMatch(/^authora-domain-verification=[\w-]{43}$/); // 256 bits
    expect((await call().list().expect(200)).body).toEqual([res.body]);
    expect((await call().add('acme.app')).status).toBe(409);
    const audit = await t.prisma.auditEvent.findFirst({ where: { action: 'domain.added' } });
    expect(audit).toMatchObject({ targetId: res.body.id, metadata: { domain: 'acme.app' } });

    for (const domain of ['https://acme.app', 'acme.app/x', 'localhost', '10.0.0.1', 'acme.app.']) {
      expect((await call().add(domain)).status, domain).toBe(400);
    }
  });

  it('verifies a domain when the TXT record matches', async () => {
    const { body: d } = await call().add('acme.app').expect(201);
    publish(d.record);
    const res = await call().verify(d.id).expect(200);
    expect(res.body.verifiedAt).toBeTruthy();
    const verified = { action: 'domain.verified', outcome: 'SUCCESS' } as const;
    expect(await t.prisma.auditEvent.count({ where: verified })).toBe(1);
    // Verifying again is a no-op.
    await call().verify(d.id).expect(200);
    expect(await t.prisma.auditEvent.count({ where: verified })).toBe(1);
  });

  it('refuses verification with no record, a wrong value or a timed-out lookup', async () => {
    const { body: d } = await call().add('acme.app').expect(201);
    const name = d.record.name as string;
    const attempts: [string[] | NodeJS.ErrnoException | undefined, RegExp][] = [
      [undefined, /No TXT record found at _authora-challenge\.acme\.app/],
      [['authora-domain-verification=wrong'], /does not match/],
      [Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }), /timed out/],
    ];
    for (const [answer, message] of attempts) {
      if (answer) t.dns.set(name, answer);
      const res = await call().verify(d.id);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('domain_verification_failed');
      expect(res.body.error.message).toMatch(message);
    }
    const row = await t.prisma.organizationDomain.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.verifiedAt).toBeNull();
    // Every failed attempt is audited, with the reason.
    const failures = await t.prisma.auditEvent.findMany({
      where: { action: 'domain.verified', outcome: 'FAILURE' },
    });
    expect(failures).toHaveLength(3);
    expect(failures[0]!.metadata).toMatchObject({
      domain: 'acme.app',
      reason: 'domain_verification_failed',
    });
  });

  it('lets only one organization hold a domain verified', async () => {
    const { body: mine } = await call().add('acme.app').expect(201);
    // A pending claim by another organization does not block: verification decides.
    const { body: theirs } = await call(otherToken, otherOrgId).add('acme.app').expect(201);
    expect(theirs.record.value).not.toBe(mine.record.value);
    publish(mine.record);
    await call().verify(mine.id).expect(200);

    publish(theirs.record);
    const taken = await call(otherToken, otherOrgId).verify(theirs.id);
    expect(taken.status).toBe(409);
    expect(taken.body.error.message).toMatch(/verified by another organization/);

    await call().remove(mine.id).expect(204);
    await call(otherToken, otherOrgId).verify(theirs.id).expect(200);
  });

  it('accepts https identifiers on a verified domain or its subdomains only', async () => {
    const { body: d } = await call().add('acme.app').expect(201);
    const before = await call().createApi('https://api.acme.app');
    expect(before.status).toBe(400);
    expect(before.body.error.message).toBe(
      'Verify api.acme.app or acme.app under Domains before using it in an API identifier.',
    );

    publish(d.record);
    await call().verify(d.id).expect(200);
    await call().createApi('https://acme.app').expect(201);
    await call().createApi('https://api.acme.app/v1', 'PRODUCTION').expect(201);
    await call().createApi('https://eu.api.acme.app').expect(201);

    for (const identifier of [
      'https://evilacme.app',
      'https://acme.app.evil.example',
      'https://other.example',
      'https://localhost:4000',
    ]) {
      expect((await call().createApi(identifier)).status, identifier).toBe(400);
    }
    // Another organization cannot use the domain either.
    expect((await call(otherToken, otherOrgId).createApi('https://x.acme.app')).status).toBe(400);
  });

  it("namespaces URN identifiers by the organization's slug", async () => {
    await call().createApi(`urn:${slug}:orders`).expect(201);
    const other = await t.prisma.organization.findUniqueOrThrow({ where: { id: otherOrgId } });
    for (const identifier of ['urn:acme:orders', `urn:${other.slug}:orders`, `urn:${slug}x:a`]) {
      const res = await call().createApi(identifier);
      expect(res.status, identifier).toBe(400);
    }
    const res = await call().createApi('urn:example:orders');
    expect(res.body.error.message).toBe(
      `urn:example:orders: a URN identifier must start with urn:${slug}: (your organization's namespace)`,
    );
    expect((await call().createApi('urn:authaas:x')).body.error.message).toMatch(/reserved/);
  });

  it('keeps http://localhost exempt in development APIs only', async () => {
    await call().createApi('http://localhost:4000').expect(201);
    expect((await call().createApi('http://localhost:4001', 'PRODUCTION')).status).toBe(400);
  });

  it('members can list domains but not add, verify or remove them', async () => {
    const { body: d } = await call().add('acme.app').expect(201);
    const member = await t.user('Mia');
    await t.prisma.membership.create({
      data: { organizationId: orgId, userId: member.id, role: 'MEMBER' },
    });
    const memberToken = await t.token(member.id);
    await t.stepUp(memberToken);
    const as = call(memberToken);
    expect((await as.list().expect(200)).body).toHaveLength(1);
    for (const res of [await as.add('beta.app'), await as.verify(d.id), await as.remove(d.id)]) {
      expect(res.status).toBe(403);
    }
    expect(await t.prisma.organizationDomain.count()).toBe(1);
  });

  it('needs step-up to add or remove a domain', async () => {
    const { body: d } = await call().add('acme.app').expect(201);
    const fresh = await t.token(ownerId); // a new portal session, not stepped up
    for (const res of [await call(fresh).add('beta.app'), await call(fresh).remove(d.id)]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('step_up_required');
    }
    await call().remove(d.id).expect(204);
    expect(await t.prisma.organizationDomain.count()).toBe(0);
    const audit = await t.prisma.auditEvent.findFirst({ where: { action: 'domain.removed' } });
    expect(audit).toMatchObject({ targetId: d.id, metadata: { domain: 'acme.app' } });
  });

  it('keeps existing APIs working: registered before verification, or after removal', async () => {
    await t.webApp(orgId, 'acme-web', 'acme-secret', REDIRECT);
    // Registered before ADR 0009, on a domain nobody verified.
    const legacy = await t.prisma.application.create({
      data: {
        organizationId: orgId,
        name: 'Legacy API',
        type: 'API',
        clientId: 'api_legacy',
        identifier: 'https://legacy.example',
        redirectUris: [],
        postLogoutRedirectUris: [],
        allowedOrigins: [],
      },
    });
    const { body: d } = await call().add('acme.app').expect(201);
    publish(d.record);
    await call().verify(d.id).expect(200);
    await call().createApi('https://api.acme.app').expect(201);
    await call().remove(d.id).expect(204);
    expect((await call().createApi('https://new.acme.app')).status).toBe(400);

    for (const resource of ['https://legacy.example', 'https://api.acme.app']) {
      const verifier = randomBytes(32).toString('base64url');
      const auth = await t
        .http()
        .get('/oidc/auth')
        .set('host', HOST)
        .query({
          client_id: 'acme-web',
          response_type: 'code',
          scope: 'openid',
          redirect_uri: REDIRECT,
          state: 'st',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
          code_challenge_method: 'S256',
          resource,
        });
      expect(auth.headers.location, resource).toMatch(/\/interaction\//);
    }
    await t
      .http()
      .patch(`/v1/organizations/${orgId}/applications/${legacy.id}`)
      .auth(token, { type: 'bearer' })
      .send({ name: 'Legacy API v1' })
      .expect(200);
  });
});
