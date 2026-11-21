import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_HOST,
  createTestApp,
  enrollPasskey,
  exchangeCode,
  hostedLogin,
  type TestApp,
} from './helpers.js';

const A = { id: 'alpha-web', secret: 'alpha-secret', redirectUri: 'https://alpha.example/cb' };
const B = { id: 'beta-web', secret: 'beta-secret', redirectUri: 'https://beta.example/cb' };

/** Organization settings (ADR 0010): rename, delete (owners, step-up, typed name), export. */
describe('organization settings', () => {
  let t: TestApp;
  let orgA: string;
  let orgB: string;
  let rita: string;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    const owner = await t.user('Olivia');
    const bob = await t.user('Bob');
    orgA = (await t.org(owner.id, 'Alpha')).id;
    orgB = (await t.org(bob.id, 'Beta')).id;
    await t.webApp(orgA, A.id, A.secret, A.redirectUri);
    await t.webApp(orgB, B.id, B.secret, B.redirectUri);
    await t.verifiedDomain(orgA, 'alpha.example');
    await t.prisma.application.create({
      data: {
        organizationId: orgA,
        name: 'Alpha API',
        type: 'API',
        clientId: 'alpha-api',
        identifier: 'https://api.alpha.example',
        redirectUris: [],
        postLogoutRedirectUris: [],
        allowedOrigins: [],
      },
    });
    await t.prisma.invitation.create({
      data: {
        organizationId: orgA,
        email: 'new@example.com',
        role: 'MEMBER',
        tokenHash: 'hash-1',
        invitedById: owner.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const admin = await t.user('Adam');
    const member = await t.user('Mia');
    await t.prisma.membership.createMany({
      data: [
        { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
        { organizationId: orgA, userId: member.id, role: 'MEMBER' },
      ],
    });
    rita = (await t.user('Rita')).id;
    tokens.owner = await t.token(owner.id);
    tokens.admin = await t.token(admin.id);
    tokens.member = await t.token(member.id);
    tokens.bob = await t.token(bob.id);
    for (const k of Object.keys(tokens)) await t.stepUp(tokens[k]!);
  });

  const as = (who: string) => ({
    get: (p: string) => t.http().get(p).auth(tokens[who]!, { type: 'bearer' }),
    patch: (p: string, b: object) =>
      t.http().patch(p).auth(tokens[who]!, { type: 'bearer' }).send(b),
    del: (p: string, b: object = {}) =>
      t.http().delete(p).auth(tokens[who]!, { type: 'bearer' }).send(b),
  });
  const org = (id: string, p = '') => `/v1/organizations/${id}${p}`;

  describe('rename', () => {
    it('admins and owners rename; members cannot; other tenants get 404', async () => {
      expect((await as('admin').patch(org(orgA), { name: 'Alpha Inc' })).body.name).toBe(
        'Alpha Inc',
      );
      const member = await as('member').patch(org(orgA), { name: 'pwned' });
      expect(member.status).toBe(403);
      expect((await as('bob').patch(org(orgA), { name: 'pwned' })).status).toBe(404);
      expect((await as('owner').patch(org(orgA), { name: 'x' })).status).toBe(400);
      expect((await t.prisma.organization.findUniqueOrThrow({ where: { id: orgA } })).name).toBe(
        'Alpha Inc',
      );
      expect(await t.prisma.auditEvent.count({ where: { action: 'organization.renamed' } })).toBe(
        1,
      );
    });
  });

  describe('delete', () => {
    it('only owners, with a fresh passkey check and the exact name', async () => {
      expect((await as('admin').del(org(orgA), { confirmName: 'Alpha' })).status).toBe(403);
      expect((await as('member').del(org(orgA), { confirmName: 'Alpha' })).status).toBe(403);
      expect((await as('bob').del(org(orgA), { confirmName: 'Alpha' })).status).toBe(404);
      const wrong = await as('owner').del(org(orgA), { confirmName: 'alpha' });
      expect(wrong.status).toBe(400);
      expect((await as('owner').del(org(orgA))).status).toBe(400);
      tokens.owner = await t.token(
        (
          await t.prisma.membership.findFirstOrThrow({
            where: { organizationId: orgA, role: 'OWNER' },
          })
        ).userId,
      );
      const noStepUp = await as('owner').del(org(orgA), { confirmName: 'Alpha' });
      expect(noStepUp.body.error.code).toBe('step_up_required');
      expect(await t.prisma.organization.count({ where: { id: orgA } })).toBe(1);
    });

    it('deletes everything the organization owns and revokes its grants, not other orgs’', async () => {
      // Rita signs in to both organizations' apps in one browser.
      const device = await enrollPasskey(t, rita);
      const browser = hostedLogin(t, device);
      const a = await browser.signIn(A.id, A.redirectUri);
      const tokensA = (
        await exchangeCode(t, A, a.callback.searchParams.get('code')!, a.verifier).expect(200)
      ).body;
      const b = await browser.signIn(B.id, B.redirectUri);
      const tokensB = (
        await exchangeCode(t, B, b.callback.searchParams.get('code')!, b.verifier).expect(200)
      ).body;

      await as('owner').del(org(orgA), { confirmName: 'Alpha' }).expect(204);

      const where = { organizationId: orgA };
      expect(await t.prisma.organization.count({ where: { id: orgA } })).toBe(0);
      expect(await t.prisma.application.count({ where })).toBe(0);
      expect(await t.prisma.organizationDomain.count({ where })).toBe(0);
      expect(await t.prisma.invitation.count({ where })).toBe(0);
      expect(await t.prisma.membership.count({ where })).toBe(0);
      expect(await t.prisma.organizationUser.count({ where })).toBe(0);
      expect(await t.prisma.userConsent.count({ where: { clientId: A.id } })).toBe(0);
      const grants = await t.prisma.oidcPayload.findMany({ where: { type: 'Grant' } });
      expect(grants.map((g) => (g.payload as { clientId: string }).clientId)).toEqual([B.id]);
      const userinfo = (token: string) =>
        t.http().get('/oidc/me').set('host', AUTH_HOST).auth(token, { type: 'bearer' });
      await userinfo(tokensA.access_token).expect(401);
      await userinfo(tokensB.access_token).expect(200);
      // Identities stay; Beta is untouched.
      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(1);
      expect(await t.prisma.application.count({ where: { organizationId: orgB } })).toBe(1);
      const audit = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'organization.deleted' },
      });
      expect(audit).toMatchObject({ organizationId: orgA, outcome: 'SUCCESS' });
      // The former owner no longer reaches it.
      expect((await as('owner').get(org(orgA))).status).toBe(404);
    });

    it('the platform organization cannot be deleted', async () => {
      await t.prisma.organization.update({ where: { id: orgA }, data: { isPlatform: true } });
      expect((await as('owner').del(org(orgA), { confirmName: 'Alpha' })).status).toBe(403);
      expect(await t.prisma.organization.count({ where: { id: orgA } })).toBe(1);
    });
  });

  describe('export', () => {
    it('admins download apps, members, domains, users and the audit log as JSON', async () => {
      await t.prisma.auditEvent.create({
        data: {
          organizationId: orgA,
          actorUserId: rita,
          action: 'auth.passkey_login',
          outcome: 'SUCCESS',
        },
      });
      await t.prisma.auditEvent.create({
        data: { organizationId: orgB, action: 'beta.secret', outcome: 'SUCCESS' },
      });
      const res = await as('admin').get(org(orgA, '/export')).expect(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="authora-alpha-/);
      const data = JSON.parse(res.text);
      expect(data.organization).toMatchObject({ id: orgA, name: 'Alpha' });
      expect(data.applications.map((a: { clientId: string }) => a.clientId).sort()).toEqual([
        'alpha-api',
        A.id,
      ]);
      expect(data.members).toHaveLength(3);
      expect(data.domains[0].domain).toBe('alpha.example');
      expect(data.invitations).toHaveLength(1);
      // Oldest first; the export itself is recorded before the log is read.
      expect(data.auditEvents.map((e: { action: string }) => e.action)).toEqual([
        'auth.passkey_login',
        'organization.exported',
      ]);
      expect(data.auditEvents[0].actor).toMatch(/\S{20,}/);
      // No secrets, no other tenant's data, no global ids of end users.
      expect(res.text).not.toContain('clientSecretHash');
      expect(res.text).not.toContain(rita);
      expect(res.text).not.toContain('beta');
      expect(await t.prisma.auditEvent.count({ where: { action: 'organization.exported' } })).toBe(
        1,
      );
    });

    it('members and other tenants cannot export', async () => {
      expect((await as('member').get(org(orgA, '/export'))).status).toBe(403);
      expect((await as('bob').get(org(orgA, '/export'))).status).toBe(404);
    });
  });
});
