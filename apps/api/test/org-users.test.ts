import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_HOST,
  createTestApp,
  enrollPasskey,
  exchangeCode,
  hostedLogin,
  softAuthenticator,
  type TestApp,
} from './helpers.js';

const A = { id: 'alpha-web', secret: 'alpha-secret', redirectUri: 'https://alpha.example/cb' };
const B = { id: 'beta-web', secret: 'beta-secret', redirectUri: 'https://beta.example/cb' };

/**
 * Organization user management (ADR 0010): search, detail, revoke, block and remove, always
 * for the caller's organization only. Rita uses apps of Alpha and of Beta with one identity.
 */
describe('organization users', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let rita: string;
  let orgA: string;
  let orgB: string;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    rita = (await t.user('Rita')).id;
    device = await enrollPasskey(t, rita);
    await t.prisma.verifiedContact.create({
      data: { userId: rita, type: 'EMAIL', value: 'rita@example.com', verifiedAt: new Date() },
    });
    const owner = await t.user('Olivia');
    const bob = await t.user('Bob');
    orgA = (await t.org(owner.id, 'Alpha')).id;
    orgB = (await t.org(bob.id, 'Beta')).id;
    await t.webApp(orgA, A.id, A.secret, A.redirectUri);
    await t.webApp(orgB, B.id, B.secret, B.redirectUri);
    const admin = await t.user('Adam');
    const member = await t.user('Mia');
    await t.prisma.membership.createMany({
      data: [
        { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
        { organizationId: orgA, userId: member.id, role: 'MEMBER' },
      ],
    });
    tokens.owner = await t.token(owner.id);
    tokens.admin = await t.token(admin.id);
    tokens.member = await t.token(member.id);
    tokens.bob = await t.token(bob.id);
    for (const k of Object.keys(tokens)) await t.stepUp(tokens[k]!);
  });

  const as = (who: string) => ({
    get: (p: string) => t.http().get(p).auth(tokens[who]!, { type: 'bearer' }),
    post: (p: string) => t.http().post(p).auth(tokens[who]!, { type: 'bearer' }).send({}),
    del: (p: string) => t.http().delete(p).auth(tokens[who]!, { type: 'bearer' }),
  });
  const users = (org: string, p = '') => `/v1/organizations/${org}/users${p}`;
  const subjectIn = async (org: string) =>
    (
      await t.prisma.organizationUser.findFirstOrThrow({
        where: { organizationId: org, userId: rita },
      })
    ).subject;
  const grantsOf = async (clientId: string) =>
    (await t.prisma.oidcPayload.findMany({ where: { type: 'Grant', accountId: rita } })).filter(
      (g) => (g.payload as { clientId?: string }).clientId === clientId,
    ).length;

  /** Rita signs in to both organizations' apps in one browser and gets tokens from both. */
  async function signInToBoth() {
    const browser = hostedLogin(t, device);
    const a = await browser.signIn(A.id, A.redirectUri);
    const tokensA = (
      await exchangeCode(t, A, a.callback.searchParams.get('code')!, a.verifier).expect(200)
    ).body;
    const b = await browser.signIn(B.id, B.redirectUri);
    const tokensB = (
      await exchangeCode(t, B, b.callback.searchParams.get('code')!, b.verifier).expect(200)
    ).body;
    return { browser, tokensA, tokensB };
  }

  const userinfo = (accessToken: string) =>
    t.http().get('/oidc/me').set('host', AUTH_HOST).auth(accessToken, { type: 'bearer' });

  describe('search and detail', () => {
    it('lists only the organization’s own users, with no global id', async () => {
      await signInToBoth();
      const listA = (await as('member').get(users(orgA)).expect(200)).body;
      expect(listA.users).toHaveLength(1);
      expect(listA.users[0].subject).toBe(await subjectIn(orgA));
      expect(JSON.stringify(listA)).not.toContain(rita);
      expect(listA.users[0].subject).not.toBe(await subjectIn(orgB));
    });

    it('finds by subject prefix, by consented email, and by status and dates', async () => {
      await signInToBoth();
      const sub = await subjectIn(orgA);
      const find = async (q: string) =>
        (
          await as('admin')
            .get(`${users(orgA)}?${q}`)
            .expect(200)
        ).body.users.length;
      expect(await find(`q=${encodeURIComponent(sub.slice(0, 6))}`)).toBe(1);
      expect(await find('q=zzzz-not-a-sub')).toBe(0);
      expect(await find('q=RITA@example')).toBe(1);
      expect(await find('status=active')).toBe(1);
      expect(await find('status=blocked')).toBe(0);
      expect(await find(`createdFrom=${new Date(Date.now() + 60_000).toISOString()}`)).toBe(0);
      expect(await find(`lastSeenTo=${new Date(Date.now() + 60_000).toISOString()}`)).toBe(1);
      const bad = await as('admin').get(`${users(orgA)}?status=gone`);
      expect(bad.status).toBe(400);
    });

    it('shows and matches the email only while the user shares it with this organization', async () => {
      await signInToBoth();
      // Rita withdraws Alpha's access, so Alpha no longer sees her email.
      await t.prisma.userConsent.deleteMany({ where: { userId: rita, clientId: A.id } });
      const list = (await as('admin').get(users(orgA)).expect(200)).body;
      expect(list.users[0].email).toBeNull();
      expect((await as('admin').get(`${users(orgA)}?q=rita`)).body.users).toHaveLength(0);
      // Beta still has consent for email.
      const beta = (
        await as('bob')
          .get(`${users(orgB)}?q=rita`)
          .expect(200)
      ).body;
      expect(beta.users[0].email).toBe('rita@example.com');
    });

    it('shows apps, consents and recent sign-ins for this organization only; IPs for admins', async () => {
      await signInToBoth();
      const sub = await subjectIn(orgA);
      const detail = (
        await as('admin')
          .get(users(orgA, `/${sub}`))
          .expect(200)
      ).body;
      expect(detail.subject).toBe(sub);
      expect(detail.email).toBe('rita@example.com');
      expect(detail.applications).toEqual([
        expect.objectContaining({ clientId: A.id, activeGrants: 1 }),
      ]);
      expect(detail.recentSignIns).toEqual([
        expect.objectContaining({ action: 'auth.passkey_login', clientId: A.id }),
      ]);
      expect(detail.recentSignIns[0]).toHaveProperty('ip');
      expect(JSON.stringify(detail)).not.toContain(rita);
      const asMember = (
        await as('member')
          .get(users(orgA, `/${sub}`))
          .expect(200)
      ).body;
      expect(asMember.recentSignIns[0].ip).toBeUndefined();
    });
  });

  describe('tenant isolation', () => {
    it('another organization cannot see, revoke, block or remove the user', async () => {
      await signInToBoth();
      const subA = await subjectIn(orgA);
      // Bob is not a member of Alpha: 404 for every route.
      for (const res of [
        await as('bob').get(users(orgA)),
        await as('bob').get(users(orgA, `/${subA}`)),
        await as('bob').post(users(orgA, `/${subA}/revoke`)),
        await as('bob').post(users(orgA, `/${subA}/block`)),
        await as('bob').post(users(orgA, `/${subA}/unblock`)),
        await as('bob').del(users(orgA, `/${subA}`)),
      ]) {
        expect(res.status).toBe(404);
      }
      // Alpha's subject does not exist in Beta.
      for (const res of [
        await as('bob').get(users(orgB, `/${subA}`)),
        await as('bob').post(users(orgB, `/${subA}/revoke`)),
        await as('bob').post(users(orgB, `/${subA}/block`)),
        await as('bob').del(users(orgB, `/${subA}`)),
      ]) {
        expect(res.status).toBe(404);
      }
      expect(await grantsOf(A.id)).toBe(1);
      expect(
        (await t.prisma.organizationUser.findFirstOrThrow({ where: { subject: subA } })).blockedAt,
      ).toBeNull();
    });

    it('revoking in Alpha ends Alpha’s grants and tokens only', async () => {
      const { tokensA, tokensB } = await signInToBoth();
      const sub = await subjectIn(orgA);
      const res = await as('admin')
        .post(users(orgA, `/${sub}/revoke`))
        .expect(200);
      expect(res.body.revokedGrants).toBe(1);
      expect(await grantsOf(A.id)).toBe(0);
      expect(await grantsOf(B.id)).toBe(1);
      await userinfo(tokensA.access_token).expect(401);
      await userinfo(tokensB.access_token).expect(200);
      // The shared session forgets Alpha's app only; the identity is untouched.
      const session = await t.prisma.oidcPayload.findFirstOrThrow({
        where: { type: 'Session', accountId: rita },
      });
      const clients = Object.keys(
        (session.payload as { authorizations: Record<string, unknown> }).authorizations,
      );
      expect(clients).toEqual([B.id]);
      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(1);
      const audit = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'org_user.revoked' },
      });
      expect(audit).toMatchObject({ organizationId: orgA, targetType: 'user', targetId: sub });
    });
  });

  describe('roles and step-up', () => {
    it('members cannot revoke, block or remove', async () => {
      await signInToBoth();
      const sub = await subjectIn(orgA);
      for (const res of [
        await as('member').post(users(orgA, `/${sub}/revoke`)),
        await as('member').post(users(orgA, `/${sub}/block`)),
        await as('member').post(users(orgA, `/${sub}/unblock`)),
        await as('member').del(users(orgA, `/${sub}`)),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('forbidden');
      }
      expect(await grantsOf(A.id)).toBe(1);
    });

    it('admins need a fresh passkey check', async () => {
      await signInToBoth();
      const sub = await subjectIn(orgA);
      tokens.admin = await t.token(
        (
          await t.prisma.membership.findFirstOrThrow({
            where: { organizationId: orgA, role: 'ADMIN' },
          })
        ).userId,
      );
      for (const res of [
        await as('admin').post(users(orgA, `/${sub}/revoke`)),
        await as('admin').post(users(orgA, `/${sub}/block`)),
        await as('admin').del(users(orgA, `/${sub}`)),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('step_up_required');
      }
      expect(await grantsOf(A.id)).toBe(1);
      // Unknown subjects are 404 before any passkey check.
      expect((await as('admin').post(users(orgA, '/nope/block'))).status).toBe(404);
    });
  });

  describe('blocking', () => {
    it('is enforced at /oidc/auth for that organization’s apps only', async () => {
      const { browser, tokensB } = await signInToBoth();
      const sub = await subjectIn(orgA);
      await as('admin')
        .post(users(orgA, `/${sub}/block`))
        .expect(204);
      expect(await grantsOf(A.id)).toBe(0);

      // Alpha: the existing session is not enough; hosted login explains and refuses.
      const start = await browser.authorize(A.id, A.redirectUri);
      expect(start.location).toContain('/interaction/');
      const uid = browser.uidOf(start.location);
      const details = await browser.details(uid);
      expect(details).toMatchObject({ prompt: 'login', blocked: true });
      const refused = await browser.passkey(uid);
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('access_blocked');
      expect(refused.body.error.message).toContain('Alpha');
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'auth.blocked', outcome: 'DENIED', organizationId: orgA },
        }),
      ).toBe(1);

      // prompt=none gets an error at the app's redirect URI, not a code.
      const silent = await browser.authorize(A.id, A.redirectUri, { prompt: 'none' });
      const cb = new URL(silent.location);
      expect(cb.searchParams.get('error')).toBe('login_required');
      expect(cb.searchParams.get('code')).toBeNull();

      // Beta: unaffected, single sign-on still works and tokens stay valid.
      const beta = await browser.authorize(B.id, B.redirectUri);
      expect(new URL(beta.location).searchParams.get('code')).toBeTruthy();
      await userinfo(tokensB.access_token).expect(200);
    });

    it('refuses tokens and UserInfo for the blocked organization even if a token survived', async () => {
      const { tokensA, tokensB } = await signInToBoth();
      // Block directly in the database: no revocation ran, the access token still exists.
      await t.prisma.organizationUser.updateMany({
        where: { organizationId: orgA, userId: rita },
        data: { blockedAt: new Date() },
      });
      await userinfo(tokensA.access_token).expect(401);
      await userinfo(tokensB.access_token).expect(200);
    });

    it('unblocking lets the user sign in again', async () => {
      await signInToBoth();
      const sub = await subjectIn(orgA);
      await as('admin')
        .post(users(orgA, `/${sub}/block`))
        .expect(204);
      expect((await as('admin').get(`${users(orgA)}?status=blocked`)).body.users).toHaveLength(1);
      await as('admin')
        .post(users(orgA, `/${sub}/unblock`))
        .expect(204);
      const browser = hostedLogin(t, device);
      const again = await browser.signIn(A.id, A.redirectUri);
      expect(again.callback.searchParams.get('code')).toBeTruthy();
      const actions = (
        await t.prisma.auditEvent.findMany({ where: { organizationId: orgA, targetId: sub } })
      ).map((e) => e.action);
      expect(actions).toEqual(expect.arrayContaining(['org_user.blocked', 'org_user.unblocked']));
    });
  });

  describe('remove from organization', () => {
    it('revokes, forgets consents and blocks, without deleting the identity or touching Beta', async () => {
      const { tokensB } = await signInToBoth();
      const sub = await subjectIn(orgA);
      await as('owner')
        .del(users(orgA, `/${sub}`))
        .expect(204);
      expect(await t.prisma.userConsent.count({ where: { userId: rita, clientId: A.id } })).toBe(0);
      expect(await t.prisma.userConsent.count({ where: { userId: rita, clientId: B.id } })).toBe(1);
      const ou = await t.prisma.organizationUser.findFirstOrThrow({ where: { subject: sub } });
      expect(ou.blockedAt).not.toBeNull();
      expect(await grantsOf(A.id)).toBe(0);
      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(1);
      expect(await t.prisma.passkeyCredential.count({ where: { userId: rita } })).toBe(1);
      await userinfo(tokensB.access_token).expect(200);
    });
  });
});
