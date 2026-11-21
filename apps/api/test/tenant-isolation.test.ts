import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';

/** Adversarial cross-tenant access: every org-scoped route, attempted by a non-member. */
describe('tenant isolation', () => {
  let t: TestApp;
  let alice: string;
  let mallory: string;
  let orgA: string;
  let orgM: string;
  let appA: string;
  let domainA: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    const a = await t.user('Alice');
    const m = await t.user('Mallory');
    orgA = (await t.org(a.id, 'Alpha')).id;
    orgM = (await t.org(m.id, 'Mallory')).id;
    appA = (await t.webApp(orgA, 'alpha-web', 'alpha-secret', 'https://alpha.example/cb')).id;
    domainA = (await t.verifiedDomain(orgA, 'alpha.example')).id;
    alice = await t.token(a.id);
    mallory = await t.token(m.id);
  });
  afterAll(() => t.app.close());

  const routes = (org: string, app: string) =>
    [
      ['get', `/v1/organizations/${org}`],
      ['patch', `/v1/organizations/${org}`],
      ['delete', `/v1/organizations/${org}`],
      ['get', `/v1/organizations/${org}/export`],
      ['get', `/v1/organizations/${org}/users`],
      ['get', `/v1/organizations/${org}/users/some-sub`],
      ['post', `/v1/organizations/${org}/users/some-sub/revoke`],
      ['post', `/v1/organizations/${org}/users/some-sub/block`],
      ['delete', `/v1/organizations/${org}/users/some-sub`],
      ['get', `/v1/organizations/${org}/audit-events`],
      ['get', `/v1/organizations/${org}/applications`],
      ['post', `/v1/organizations/${org}/applications`],
      ['get', `/v1/organizations/${org}/applications/${app}`],
      ['patch', `/v1/organizations/${org}/applications/${app}`],
      ['post', `/v1/organizations/${org}/applications/${app}/rotate-secret`],
      ['delete', `/v1/organizations/${org}/applications/${app}`],
      ['get', `/v1/organizations/${org}/domains`],
      ['post', `/v1/organizations/${org}/domains`],
      ['post', `/v1/organizations/${org}/domains/${app}/verify`],
      ['delete', `/v1/organizations/${org}/domains/${app}`],
    ] as const;

  it('the owner can read their organization', async () => {
    await t
      .http()
      .get(`/v1/organizations/${orgA}/applications/${appA}`)
      .auth(alice, { type: 'bearer' })
      .expect(200);
  });

  it.each(routes('ORG', 'APP'))('a non-member gets 404 for %s %s', async (method, template) => {
    const path = template
      .replace('ORG', orgA)
      .replace('APP', template.includes('/domains/') ? domainA : appA);
    const http = t.http();
    const res = await http[method](path)
      .auth(mallory, { type: 'bearer' })
      .send({
        name: 'pwned',
        type: 'WEB',
        redirectUris: ['https://evil.example/cb'],
      });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it("another tenant's application cannot be reached through your own organization", async () => {
    for (const [method, template] of routes('ORG', 'APP').filter(([, p]) => p.includes('APP'))) {
      const path = template
        .replace('ORG', orgM)
        .replace('APP', template.includes('/domains/') ? domainA : appA);
      const http = t.http();
      const res = await http[method](path)
        .auth(mallory, { type: 'bearer' })
        .send({ name: 'pwned' });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it('nothing was modified by the attempts', async () => {
    const app = await t.prisma.application.findUniqueOrThrow({ where: { id: appA } });
    expect(app.name).toBe('alpha-web');
    expect((await t.prisma.organization.findUniqueOrThrow({ where: { id: orgA } })).name).toBe(
      'Alpha',
    );
    expect(await t.prisma.application.count({ where: { organizationId: orgA } })).toBe(1);
    expect(await t.prisma.organizationDomain.count({ where: { organizationId: orgA } })).toBe(1);
  });

  it("a user cannot revoke another user's passkey or session", async () => {
    const a = await t.prisma.membership.findFirstOrThrow({ where: { organizationId: orgA } });
    const passkey = await t.prisma.passkeyCredential.create({
      data: {
        userId: a.userId,
        credentialId: 'alice-cred',
        publicKey: Buffer.from([1]),
        deviceType: 'multiDevice',
        backedUp: true,
        label: 'Alice key',
      },
    });
    await t.prisma.oidcPayload.create({
      data: {
        id: 'alice-session',
        type: 'Session',
        uid: 'alice-session',
        accountId: a.userId,
        payload: { uid: 'alice-session' },
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await t.stepUp(mallory);
    await t
      .http()
      .delete(`/v1/me/passkeys/${passkey.id}`)
      .auth(mallory, { type: 'bearer' })
      .expect(404);
    await t
      .http()
      .delete('/v1/me/sessions/alice-session')
      .auth(mallory, { type: 'bearer' })
      .expect(404);
    expect(
      (await t.prisma.passkeyCredential.findUniqueOrThrow({ where: { id: passkey.id } })).revokedAt,
    ).toBeNull();
  });
});
