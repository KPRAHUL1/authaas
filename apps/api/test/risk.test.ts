import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_HOST,
  createTestApp,
  enrollPasskey,
  softAuthenticator,
  type TestApp,
} from './helpers.js';

const APP = { id: 'risk-web', secret: 'risk-secret', redirectUri: 'https://risk.example/cb' };

function createSession(
  t: TestApp,
  device: ReturnType<typeof softAuthenticator>,
  headers: Record<string, string>,
) {
  const agent = request.agent(t.app.getHttpServer());
  const path = (url: string) => {
    const u = new URL(url, `http://${AUTH_HOST}`);
    return u.pathname + u.search;
  };
  const withHeaders = <T extends request.Test>(req: T): T => {
    req.set('host', AUTH_HOST);
    for (const [k, v] of Object.entries(headers)) req.set(k, v);
    return req;
  };
  const get = (url: string) => withHeaders(agent.get(path(url)));
  const post = (url: string, body: object = {}) => withHeaders(agent.post(url)).send(body);

  return {
    get,
    post,
    async authorize() {
      const verifier = randomBytes(32).toString('base64url');
      const res = await get(
        `/oidc/auth?${new URLSearchParams({
          client_id: APP.id,
          response_type: 'code',
          scope: 'openid email',
          redirect_uri: APP.redirectUri,
          state: 'st',
          nonce: 'n',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
          code_challenge_method: 'S256',
        })}`,
      );
      const location = res.headers.location as string;
      const uid = new URL(location, `http://${AUTH_HOST}`).pathname.split('/').pop()!;
      return { uid, verifier };
    },
    async verifyPasskey(uid: string) {
      const opts = await post(`/interaction/${uid}/api/login/options`).expect(200);
      return post(`/interaction/${uid}/api/login/verify`, {
        credential: device.assert(opts.body.challenge),
      });
    },
    async finishConsent(uid: string, redirectTo: string) {
      let location = (await get(redirectTo)).headers.location as string;
      if (location.includes('/interaction/')) {
        const consentUid = new URL(location, `http://${AUTH_HOST}`).pathname.split('/').pop()!;
        const consented = await post(`/interaction/${consentUid}/api/consent`, {
          approve: true,
        }).expect(200);
        location = (await get(consented.body.redirectTo)).headers.location as string;
      }
      return location;
    },
  };
}

describe('risk engine', () => {
  let t: TestApp;
  let owner: string;
  let member: string;
  let user: string;
  let orgId: string;
  let ownerToken: string;
  let memberToken: string;
  let device: ReturnType<typeof softAuthenticator>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  beforeEach(async () => {
    await t.reset();
    owner = (await t.user('Owner')).id;
    member = (await t.user('Member')).id;
    user = (await t.user('Traveler')).id;
    device = await enrollPasskey(t, user);
    await t.prisma.verifiedContact.create({
      data: { userId: user, type: 'EMAIL', value: 'traveler@example.com', verifiedAt: new Date() },
    });
    orgId = (await t.org(owner, 'RiskOrg')).id;
    await t.prisma.membership.create({
      data: { organizationId: orgId, userId: member, role: 'MEMBER' },
    });
    await t.webApp(orgId, APP.id, APP.secret, APP.redirectUri);
    ownerToken = await t.token(owner);
    memberToken = await t.token(member);
  });

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  it('establishes a low-risk baseline, flags medium anomalies, and forces OTP step-up on impossible travel', async () => {
    await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({ url: 'https://siem.example.com/risk', events: ['auth.risk_flagged'] })
      .expect(201);

    // 1. Baseline login from San Francisco (LOW -> ALLOW)
    const sf = createSession(t, device, {
      'user-agent': 'Chrome/130 Mac',
      'x-forwarded-for': '203.0.113.10',
      'x-country': 'US',
      'x-geo-lat': '37.7749',
      'x-geo-lon': '-122.4194',
    });
    const first = await sf.authorize();
    const firstVerify = await sf.verifyPasskey(first.uid);
    expect(firstVerify.status).toBe(200);
    expect(firstVerify.body.redirectTo).toBeTruthy();
    expect(firstVerify.body.stepUpRequired).toBeUndefined();
    await sf.finishConsent(first.uid, firstVerify.body.redirectTo);

    // 2. Simulate 3 recent failed passkey attempts, then login from a new device in SF
    //    -> new_device (+25) + recent_failures (+30) = 55 (MEDIUM -> REVIEW + webhook)
    const bogusDevice = softAuthenticator();
    const attacker = createSession(t, bogusDevice, {
      'user-agent': 'Firefox/132 Mac',
      'x-country': 'US',
      'x-geo-lat': '37.78',
      'x-geo-lon': '-122.42',
    });
    const failedAuth = await attacker.authorize();
    for (let i = 0; i < 3; i++) {
      await attacker.verifyPasskey(failedAuth.uid);
    }

    const newBrowser = createSession(t, device, {
      'user-agent': 'Firefox/132 Mac',
      'x-country': 'US',
      'x-geo-lat': '37.78',
      'x-geo-lon': '-122.42',
    });
    const second = await newBrowser.authorize();
    const secondVerify = await newBrowser.verifyPasskey(second.uid);
    expect(secondVerify.status).toBe(200);
    expect(secondVerify.body.redirectTo).toBeTruthy();
    await t.webhooks.flush();
    expect(t.webhookCalls).toHaveLength(1);
    const medWebhook = JSON.parse(t.webhookCalls[0]!.body);
    expect(medWebhook.event).toBe('auth.risk_flagged');
    expect(medWebhook.data.level).toBe('MEDIUM');
    expect(medWebhook.data.action).toBe('REVIEW');
    expect(medWebhook.data.subject).toBeTruthy();
    expect(medWebhook.data.userId).toBeUndefined();

    // 3. Impossible travel minutes later: London on new device & IP -> HIGH -> STEP_UP
    t.sent.length = 0;
    const london = createSession(t, device, {
      'user-agent': 'CurlBot/1.0 Linux',
      'x-forwarded-for': '198.51.100.77',
      'x-country': 'GB',
      'x-geo-lat': '51.5074',
      'x-geo-lon': '-0.1278',
    });
    const third = await london.authorize();
    const thirdVerify = await london.verifyPasskey(third.uid);
    expect(thirdVerify.status).toBe(200);
    expect(thirdVerify.body.stepUpRequired).toBe(true);
    expect(thirdVerify.body.channel).toBe('EMAIL');
    expect(thirdVerify.body.maskedTarget).toBe('t***@example.com');
    expect(thirdVerify.body.redirectTo).toBeUndefined();

    expect(t.sent).toHaveLength(1);
    const code = t.sent[0]!.text.match(/\b(\d{6})\b/)![1]!;

    // Wrong OTP fails and keeps interaction pending
    await london
      .post(`/interaction/${third.uid}/api/login/risk-verify`, { code: '000000' })
      .expect(400);

    // Correct OTP completes step-up and issues the OIDC redirect
    const verified = await london
      .post(`/interaction/${third.uid}/api/login/risk-verify`, { code })
      .expect(200);
    expect(verified.body.redirectTo).toBeTruthy();
    const callbackUrl = await london.finishConsent(third.uid, verified.body.redirectTo);
    expect(new URL(callbackUrl).searchParams.get('code')).toBeTruthy();

    // 4. Org risk review queue exposes pairwise subject (never global userId) and supports resolve
    const eventsRes = await t
      .http()
      .get(`/v1/organizations/${orgId}/risk-events`)
      .set(auth(memberToken))
      .expect(200);
    expect(eventsRes.body.total).toBe(3);
    expect(eventsRes.body.items[0].userId).toBeUndefined();
    expect(eventsRes.body.items[0].subject).toBe(medWebhook.data.subject);

    const openEvent = eventsRes.body.items.find((e: { status: string }) => e.status === 'OPEN');
    expect(openEvent).toBeTruthy();

    await t
      .http()
      .post(`/v1/organizations/${orgId}/risk-events/${openEvent.id}/resolve`)
      .set(auth(memberToken))
      .send({ note: 'ignored' })
      .expect(403);

    const resolved = await t
      .http()
      .post(`/v1/organizations/${orgId}/risk-events/${openEvent.id}/resolve`)
      .set(auth(ownerToken))
      .send({ note: 'Confirmed developer VPN session' })
      .expect(200);
    expect(resolved.body.status).toBe('RESOLVED');
    expect(resolved.body.resolvedNote).toBe('Confirmed developer VPN session');
  });
});
