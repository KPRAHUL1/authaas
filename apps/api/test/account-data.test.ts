import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  enrollPasskey,
  exchangeCode,
  hostedLogin,
  softAuthenticator,
  type TestApp,
} from './helpers.js';

const RP = { id: 'rp-web', secret: 'rp-secret', redirectUri: 'https://rp.example/cb' };
const PORTAL = {
  id: 'portal-test',
  secret: 'portal-secret',
  redirectUri: 'https://portal.example/cb',
};

/**
 * The account page (ADR 0010): active sessions and devices, signing out everywhere else,
 * downloading your data and deleting your account.
 */
describe('account sessions, export and deletion', () => {
  let t: TestApp;
  let device: ReturnType<typeof softAuthenticator>;
  let rita: string;
  let orgId: string;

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
    orgId = (await t.org(owner.id, 'RP')).id;
    await t.webApp(orgId, RP.id, RP.secret, RP.redirectUri);
    const platform = await t.prisma.organization.create({
      data: { name: 'Platform', slug: 'platform', isPlatform: true },
    });
    const portal = await t.webApp(platform.id, PORTAL.id, PORTAL.secret, PORTAL.redirectUri);
    await t.prisma.application.update({ where: { id: portal.id }, data: { firstParty: true } });
  });

  /** Signs in to the "portal" in a browser and returns its real management access token. */
  async function portalToken(browser = hostedLogin(t, device)) {
    const r = await browser.signIn(PORTAL.id, PORTAL.redirectUri, {
      scope: 'openid profile management',
    });
    const tokens = (
      await exchangeCode(t, PORTAL, r.callback.searchParams.get('code')!, r.verifier).expect(200)
    ).body;
    return tokens.access_token as string;
  }

  const me = (token: string) => ({
    get: (p = '') => t.http().get(`/v1/me${p}`).auth(token, { type: 'bearer' }),
    post: (p: string) => t.http().post(`/v1/me${p}`).auth(token, { type: 'bearer' }).send({}),
    del: (p = '', b: object = {}) =>
      t.http().delete(`/v1/me${p}`).auth(token, { type: 'bearer' }).send(b),
  });

  describe('active sessions and devices', () => {
    it('lists each session with its device, IP and last activity, and marks the current one', async () => {
      const token = await portalToken(hostedLogin(t, device, 'PortalBrowser/1.0'));
      const phone = hostedLogin(t, device, 'PhoneBrowser/2.0');
      await phone.signIn(RP.id, RP.redirectUri);

      const sessions = (await me(token).get('/sessions').expect(200)).body;
      expect(sessions).toHaveLength(2);
      const current = sessions.find((s: { current: boolean }) => s.current);
      const other = sessions.find((s: { current: boolean }) => !s.current);
      expect(current.userAgent).toBe('PortalBrowser/1.0');
      expect(other.userAgent).toBe('PhoneBrowser/2.0');
      expect(other.applications).toEqual([RP.id]);
      expect(other.ip).toBeTruthy();
      expect(other.lastActiveAt).toBeTruthy();
      // Ids are session uids, never the session cookie value (the row id).
      const rows = await t.prisma.oidcPayload.findMany({ where: { type: 'Session' } });
      for (const s of sessions) expect(rows.map((r) => r.id)).not.toContain(s.id);
    });

    it('signs out one session', async () => {
      const token = await portalToken();
      const phone = hostedLogin(t, device, 'PhoneBrowser/2.0');
      await phone.signIn(RP.id, RP.redirectUri);
      const other = (await me(token).get('/sessions')).body.find(
        (s: { current: boolean }) => !s.current,
      );
      await me(token).del(`/sessions/${other.id}`).expect(204);
      expect((await me(token).get('/sessions')).body).toHaveLength(1);
      expect(await t.prisma.sessionActivity.count({ where: { sessionUid: other.id } })).toBe(0);
    });

    it('"sign out everywhere else" needs step-up and keeps only this session and its grant', async () => {
      const token = await portalToken();
      const phone = hostedLogin(t, device, 'PhoneBrowser/2.0');
      const r = await phone.signIn(RP.id, RP.redirectUri);
      const rpTokens = (
        await exchangeCode(t, RP, r.callback.searchParams.get('code')!, r.verifier).expect(200)
      ).body;

      const denied = await me(token).post('/sessions/sign-out-others');
      expect(denied.body.error.code).toBe('step_up_required');
      expect((await me(token).get('/sessions')).body).toHaveLength(2);

      await t.stepUp(token);
      await me(token).post('/sessions/sign-out-others').expect(200);
      const left = (await me(token).get('/sessions').expect(200)).body;
      expect(left).toEqual([expect.objectContaining({ current: true })]);
      const grants = await t.prisma.oidcPayload.findMany({ where: { type: 'Grant' } });
      expect(grants.map((g) => (g.payload as { clientId: string }).clientId)).toEqual([PORTAL.id]);
      await t
        .http()
        .get('/oidc/me')
        .set('host', 'localhost:3001')
        .auth(rpTokens.access_token, { type: 'bearer' })
        .expect(401);
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'session.revoked_all', actorUserId: rita },
        }),
      ).toBe(1);
    });
  });

  describe('download my data', () => {
    it('returns the account’s data as JSON without secrets', async () => {
      const browser = hostedLogin(t, device);
      await browser.signIn(RP.id, RP.redirectUri);
      await t.prisma.recoveryCode.create({ data: { userId: rita, codeHash: 'secret-hash' } });
      const token = await t.token(rita);
      const res = await me(token).get('/export').expect(200);
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="authora-account-/);
      const data = JSON.parse(res.text);
      expect(data.account).toMatchObject({ id: rita, displayName: 'Rita' });
      expect(data.passkeys).toHaveLength(1);
      expect(data.contacts[0].value).toBe('rita@example.com');
      expect(data.recoveryCodes).toMatchObject({ total: 1, remaining: 1 });
      expect(data.organizations[0]).toMatchObject({ organization: 'RP' });
      expect(data.consents[0]).toMatchObject({ clientId: RP.id });
      expect(data.sessions).toHaveLength(1);
      expect(data.activity.map((e: { action: string }) => e.action)).toContain(
        'auth.passkey_login',
      );
      expect(res.text).not.toContain('secret-hash');
      expect(res.text).not.toContain('publicKey');
    });
  });

  describe('delete my account', () => {
    it('needs step-up and the typed confirmation', async () => {
      const token = await t.token(rita);
      expect((await me(token).del('', { confirm: 'DELETE' })).body.error.code).toBe(
        'step_up_required',
      );
      await t.stepUp(token);
      expect((await me(token).del('', { confirm: 'delete' })).status).toBe(400);
      expect((await me(token).del('')).status).toBe(400);
      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(1);
    });

    it('is refused while the user is the last owner of an organization', async () => {
      const mine = await t.org(rita, 'Rita Co');
      const token = await t.token(rita);
      await t.stepUp(token);
      const res = await me(token).del('', { confirm: 'DELETE' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('last_owner');
      expect(res.body.error.message).toContain('Rita Co');
      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(1);
      expect(await t.prisma.membership.count({ where: { organizationId: mine.id } })).toBe(1);
      expect(
        await t.prisma.auditEvent.count({ where: { action: 'user.deleted', outcome: 'DENIED' } }),
      ).toBe(1);
    });

    it('deletes the identity and everything attached to it, and tells verified emails', async () => {
      // Rita co-owns an organization (another owner remains) and uses an app.
      const shared = await t.org(rita, 'Shared');
      const other = await t.user('Otto');
      await t.prisma.membership.create({
        data: { organizationId: shared.id, userId: other.id, role: 'OWNER' },
      });
      const browser = hostedLogin(t, device);
      await browser.signIn(RP.id, RP.redirectUri);
      await t.prisma.recoveryCode.create({ data: { userId: rita, codeHash: 'h' } });
      const token = await t.token(rita);
      await t.stepUp(token);

      await me(token).del('', { confirm: 'DELETE' }).expect(204);

      expect(await t.prisma.user.count({ where: { id: rita } })).toBe(0);
      for (const count of [
        t.prisma.passkeyCredential.count({ where: { userId: rita } }),
        t.prisma.verifiedContact.count({ where: { userId: rita } }),
        t.prisma.recoveryCode.count({ where: { userId: rita } }),
        t.prisma.userConsent.count({ where: { userId: rita } }),
        t.prisma.membership.count({ where: { userId: rita } }),
        t.prisma.organizationUser.count({ where: { userId: rita } }),
        t.prisma.sessionActivity.count({ where: { userId: rita } }),
        t.prisma.oidcPayload.count({ where: { accountId: rita } }),
      ]) {
        expect(await count).toBe(0);
      }
      // The other owner and the organization stay.
      expect(await t.prisma.membership.count({ where: { organizationId: shared.id } })).toBe(1);
      expect(t.sent.some((m) => m.to === 'rita@example.com' && m.text.includes('deleted'))).toBe(
        true,
      );
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'user.deleted', outcome: 'SUCCESS', actorUserId: rita },
        }),
      ).toBe(1);
      expect((await me(token).get()).status).toBe(401);
    });
  });
});
