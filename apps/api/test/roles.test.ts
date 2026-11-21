import type { MemberRole } from '@authaas/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';

describe('organization roles and invitations', () => {
  let t: TestApp;
  let orgId: string;
  let appId: string;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const memberships: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    const owner = await t.user('Olivia Owner');
    orgId = (await t.org(owner.id, 'Acme')).id;
    appId = (await t.webApp(orgId, 'acme-web', 'secret', 'https://acme.example/cb')).id;
    ids.owner = owner.id;
    for (const role of ['ADMIN', 'MEMBER'] as MemberRole[]) {
      const u = await t.user(role);
      ids[role] = u.id;
      await t.prisma.membership.create({ data: { organizationId: orgId, userId: u.id, role } });
    }
    for (const [k, id] of Object.entries(ids)) {
      tokens[k] = await t.token(id);
      // Privileged team and application changes need step-up; it has its own tests below.
      await t.stepUp(tokens[k]);
    }
    for (const m of await t.prisma.membership.findMany({ where: { organizationId: orgId } })) {
      memberships[m.userId === ids.owner ? 'owner' : m.role] = m.id;
    }
  });

  const as = (who: string) => ({
    get: (p: string) => t.http().get(p).auth(tokens[who]!, { type: 'bearer' }),
    post: (p: string, b: object = {}) =>
      t.http().post(p).auth(tokens[who]!, { type: 'bearer' }).send(b),
    patch: (p: string, b: object) =>
      t.http().patch(p).auth(tokens[who]!, { type: 'bearer' }).send(b),
    del: (p: string) => t.http().delete(p).auth(tokens[who]!, { type: 'bearer' }),
  });
  const org = (p = '') => `/v1/organizations/${orgId}${p}`;
  const newApp = { name: 'New', type: 'WEB', redirectUris: ['https://acme.example/new'] };

  describe('members are read-only', () => {
    it('can read applications, users, members and the audit log', async () => {
      for (const p of [
        '/applications',
        `/applications/${appId}`,
        '/users',
        '/members',
        '/audit-events',
      ]) {
        expect((await as('MEMBER').get(org(p))).status, p).toBe(200);
      }
    });

    it('cannot change applications or secrets, or manage the team', async () => {
      const attempts = [
        as('MEMBER').post(org('/applications'), newApp),
        as('MEMBER').patch(org(`/applications/${appId}`), { name: 'pwned' }),
        as('MEMBER').post(org(`/applications/${appId}/rotate-secret`)),
        as('MEMBER').del(org(`/applications/${appId}`)),
        as('MEMBER').post(org('/invitations'), { email: 'x@example.com', role: 'MEMBER' }),
        as('MEMBER').get(org('/invitations')),
        as('MEMBER').patch(org(`/members/${memberships.ADMIN}`), { role: 'MEMBER' }),
        as('MEMBER').del(org(`/members/${memberships.ADMIN}`)),
      ];
      for (const [i, res] of (await Promise.all(attempts)).entries()) {
        expect(res.status, `attempt #${i}`).toBe(403);
        expect(res.body.error.code).toBe('forbidden');
      }
      const app = await t.prisma.application.findUniqueOrThrow({ where: { id: appId } });
      expect(app.name).toBe('acme-web');
      expect(await t.prisma.membership.count({ where: { organizationId: orgId } })).toBe(3);
    });
  });

  describe('members', () => {
    it('see the audit log without end-user IP addresses; admins and owners see them', async () => {
      await as('ADMIN').post(org('/applications'), newApp).expect(201);
      const member = (await as('MEMBER').get(org('/audit-events')).expect(200)).body;
      expect(member.length).toBeGreaterThan(0);
      for (const e of member) expect(e).not.toHaveProperty('ip');
      for (const who of ['ADMIN', 'owner']) {
        const events = (await as(who).get(org('/audit-events')).expect(200)).body;
        expect(events[0].ip, who).toMatch(/127\.0\.0\.1/);
      }
    });
  });

  describe('step-up', () => {
    it('is required to grant admin or owner rights, rotate secrets or change redirect URIs', async () => {
      const fresh = await t.token(ids.owner!);
      const send = (method: 'post' | 'patch', p: string, b: object = {}) =>
        t.http()[method](org(p)).auth(fresh, { type: 'bearer' }).send(b);
      for (const res of [
        await send('post', '/invitations', { email: 'a@example.com', role: 'ADMIN' }),
        await send('post', '/invitations', { email: 'o@example.com', role: 'OWNER' }),
        await send('patch', `/members/${memberships.MEMBER}`, { role: 'ADMIN' }),
        await send('patch', `/members/${memberships.ADMIN}`, { role: 'MEMBER' }),
        await send('post', `/applications/${appId}/rotate-secret`),
        await send('patch', `/applications/${appId}`, {
          redirectUris: ['https://evil.example/cb'],
        }),
        await send('patch', `/applications/${appId}`, {
          postLogoutRedirectUris: ['https://evil.example/out'],
        }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('step_up_required');
      }
      const app = await t.prisma.application.findUniqueOrThrow({ where: { id: appId } });
      expect(app.redirectUris).toEqual(['https://acme.example/cb']);
      expect(app.postLogoutRedirectUris).toEqual([]);
      expect(await t.prisma.invitation.count()).toBe(0);

      // Everything else works without it.
      await send('post', '/invitations', { email: 'm@example.com', role: 'MEMBER' }).expect(201);
      await send('patch', `/applications/${appId}`, {
        name: 'Renamed',
        redirectUris: ['https://acme.example/cb'],
        postLogoutRedirectUris: [],
      }).expect(200);
    });
  });

  describe('admins', () => {
    it('rename an application without clearing the settings they did not send', async () => {
      const lists = {
        postLogoutRedirectUris: ['https://acme.example/bye'],
        allowedOrigins: ['https://acme.example'],
      };
      await as('ADMIN')
        .patch(org(`/applications/${appId}`), lists)
        .expect(200);
      await as('ADMIN')
        .patch(org(`/applications/${appId}`), { name: 'Acme Web 2' })
        .expect(200);
      const app = (await as('ADMIN').get(org(`/applications/${appId}`))).body;
      expect(app).toMatchObject({ name: 'Acme Web 2', ...lists });
      expect(app.redirectUris).toEqual(['https://acme.example/cb']);
    });

    it('manage applications and secrets', async () => {
      expect((await as('ADMIN').post(org('/applications'), newApp)).status).toBe(201);
      expect((await as('ADMIN').post(org(`/applications/${appId}/rotate-secret`))).status).toBe(
        200,
      );
    });

    it('can promote a member to admin, but never grant or touch the owner role', async () => {
      await as('ADMIN')
        .patch(org(`/members/${memberships.MEMBER}`), { role: 'ADMIN' })
        .expect(200);
      await as('ADMIN')
        .patch(org(`/members/${memberships.MEMBER}`), { role: 'OWNER' })
        .expect(403);
      await as('ADMIN')
        .patch(org(`/members/${memberships.owner}`), { role: 'MEMBER' })
        .expect(403);
      await as('ADMIN')
        .del(org(`/members/${memberships.owner}`))
        .expect(403);
      await as('ADMIN')
        .post(org('/invitations'), { email: 'o@example.com', role: 'OWNER' })
        .expect(403);
    });
  });

  describe('owners', () => {
    it('cannot remove or demote the last owner', async () => {
      const leave = await as('owner').del(org(`/members/${memberships.owner}`));
      expect(leave.status).toBe(409);
      await as('owner')
        .patch(org(`/members/${memberships.owner}`), { role: 'ADMIN' })
        .expect(409);
    });

    it('can hand over ownership, then step down', async () => {
      await as('owner')
        .patch(org(`/members/${memberships.ADMIN}`), { role: 'OWNER' })
        .expect(200);
      await as('owner')
        .patch(org(`/members/${memberships.owner}`), { role: 'MEMBER' })
        .expect(200);
      expect(
        await t.prisma.membership.count({ where: { organizationId: orgId, role: 'OWNER' } }),
      ).toBe(1);
    });
  });

  it('anyone can leave an organization', async () => {
    await as('MEMBER')
      .del(org(`/members/${memberships.MEMBER}`))
      .expect(204);
    await as('MEMBER').get(org('/applications')).expect(404);
  });

  describe('invitations', () => {
    let invitee: { id: string; token: string };

    beforeEach(async () => {
      const u = await t.user('Ivy');
      await t.prisma.verifiedContact.create({
        data: { userId: u.id, type: 'EMAIL', value: 'ivy@example.com', verifiedAt: new Date() },
      });
      invitee = { id: u.id, token: await t.token(u.id) };
    });

    /** Creates an invitation and returns the token from the delivered email. */
    async function invite(email = 'ivy@example.com', role = 'ADMIN') {
      await as('owner').post(org('/invitations'), { email, role }).expect(201);
      return t.sent.at(-1)!.text.match(/token=([\w-]+)/)![1]!;
    }
    const accept = (token: string, bearer = invitee.token) =>
      t.http().post('/v1/invitations/accept').auth(bearer, { type: 'bearer' }).send({ token });

    it('stores only a hash of the token', async () => {
      const token = await invite();
      const row = await t.prisma.invitation.findFirstOrThrow();
      expect(row.tokenHash).not.toContain(token);
      expect(JSON.stringify(row)).not.toContain(token);
    });

    it('joins with the invited role, exactly once', async () => {
      const token = await invite('IVY@example.com', 'ADMIN');
      const res = await accept(token).expect(200);
      expect(res.body.role).toBe('ADMIN');
      const m = await t.prisma.membership.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: orgId, userId: invitee.id } },
      });
      expect(m.role).toBe('ADMIN');
      expect((await accept(token)).status).toBe(404);
    });

    it('cannot be accepted by someone without the invited email verified', async () => {
      const token = await invite();
      const res = await accept(token, tokens.MEMBER);
      expect(res.status).toBe(403);
      // The rightful invitee can still use it afterwards.
      await accept(token).expect(200);
    });

    it('rejects expired, revoked and unknown tokens', async () => {
      const expired = await invite();
      await t.prisma.invitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await accept(expired)).status).toBe(404);

      const revoked = await invite('ivy@example.com', 'MEMBER');
      const pending = await as('owner').get(org('/invitations')).expect(200);
      await as('owner')
        .del(org(`/invitations/${pending.body[0].id}`))
        .expect(204);
      expect((await accept(revoked)).status).toBe(404);

      expect((await accept('x'.repeat(43))).status).toBe(404);
      expect(await t.prisma.membership.count({ where: { userId: invitee.id } })).toBe(0);
    });

    it('two simultaneous accepts create one membership', async () => {
      const token = await invite();
      const results = await Promise.all([accept(token), accept(token), accept(token)]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await t.prisma.membership.count({ where: { userId: invitee.id } })).toBe(1);
    });

    it('cannot be created or revoked from another organization', async () => {
      const other = await t.user('Mallory');
      const otherOrg = await t.org(other.id, 'Evil');
      await invite();
      const inv = await t.prisma.invitation.findFirstOrThrow();
      const mallory = await t.token(other.id);
      await t
        .http()
        .delete(`/v1/organizations/${otherOrg.id}/invitations/${inv.id}`)
        .auth(mallory, { type: 'bearer' })
        .expect(404);
      await t
        .http()
        .post(org('/invitations'))
        .auth(mallory, { type: 'bearer' })
        .send({ email: 'm@example.com', role: 'OWNER' })
        .expect(404);
    });
  });
});
