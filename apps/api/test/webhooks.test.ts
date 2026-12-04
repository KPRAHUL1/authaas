import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  enrollPasskey,
  hostedLogin,
  softAuthenticator,
  type TestApp,
} from './helpers.js';

const APP = { id: 'hook-web', secret: 'hook-secret', redirectUri: 'https://hook.example/cb' };

describe('webhooks', () => {
  let t: TestApp;
  let owner: string;
  let member: string;
  let endUser: string;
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
    endUser = (await t.user('EndUser')).id;
    device = await enrollPasskey(t, endUser);
    orgId = (await t.org(owner, 'HooksOrg')).id;
    await t.prisma.membership.create({
      data: { organizationId: orgId, userId: member, role: 'MEMBER' },
    });
    await t.webApp(orgId, APP.id, APP.secret, APP.redirectUri);
    ownerToken = await t.token(owner);
    memberToken = await t.token(member);
  });

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  it('creates an encrypted endpoint, returns secret once, and enforces roles and SSRF rules', async () => {
    await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(memberToken))
      .send({ url: 'https://hooks.example.com/events', events: ['auth.login'] })
      .expect(403);

    await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({ url: 'http://169.254.169.254/latest/meta-data', events: ['auth.login'] })
      .expect(400);

    await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({ url: 'https://10.0.0.5/internal', events: ['auth.login'] })
      .expect(400);

    const created = await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({
        url: 'https://hooks.example.com/authaas',
        description: 'SIEM receiver',
        events: ['auth.login', 'org_user.blocked'],
      })
      .expect(201);

    expect(created.body.secret).toMatch(/^whsec_/);
    expect(created.body.events).toEqual(['auth.login', 'org_user.blocked']);

    const stored = await t.prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: created.body.id },
    });
    expect(stored.encryptedSecret).not.toBe(created.body.secret);

    const list = await t
      .http()
      .get(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(memberToken))
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].secret).toBeUndefined();
    expect(list.body[0].encryptedSecret).toBeUndefined();
  });

  it('delivers HMAC-signed auth.login, org_user.blocked, and consent.revoked webhooks', async () => {
    const endpointRes = await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({
        url: 'https://hooks.example.com/events',
        events: ['auth.login', 'org_user.blocked', 'org_user.unblocked', 'consent.revoked'],
      })
      .expect(201);

    const secret = endpointRes.body.secret as string;

    // 1. Trigger auth.login via hosted passkey sign-in + consent
    await hostedLogin(t, device).signIn(APP.id, APP.redirectUri);
    await t.webhooks.flush();

    expect(t.webhookCalls).toHaveLength(1);
    const loginCall = t.webhookCalls[0]!;
    const expectedSig = `v1=${createHmac('sha256', secret)
      .update(`${loginCall.headers['x-authora-timestamp']}.${loginCall.body}`)
      .digest('hex')}`;
    expect(loginCall.headers['x-authora-signature']).toBe(expectedSig);
    expect(loginCall.headers['x-authora-id']).toBeTruthy();

    const loginPayload = JSON.parse(loginCall.body);
    expect(loginPayload.event).toBe('auth.login');
    expect(loginPayload.organizationId).toBe(orgId);
    expect(loginPayload.data.subject).toBeTruthy();
    expect(loginPayload.data.subject).not.toBe(endUser);
    expect(loginPayload.data.userId).toBeUndefined();

    const subject = loginPayload.data.subject as string;

    // 2. Trigger org_user.blocked and org_user.unblocked
    await t.stepUp(ownerToken);
    await t
      .http()
      .post(`/v1/organizations/${orgId}/users/${subject}/block`)
      .set(auth(ownerToken))
      .expect(204);
    await t
      .http()
      .post(`/v1/organizations/${orgId}/users/${subject}/unblock`)
      .set(auth(ownerToken))
      .expect(204);
    await t.webhooks.flush();

    expect(t.webhookCalls.map((c) => JSON.parse(c.body).event)).toEqual([
      'auth.login',
      'org_user.blocked',
      'org_user.unblocked',
    ]);

    // 3. Trigger consent.revoked
    const userToken = await t.token(endUser);
    await t.http().delete(`/v1/me/consents/${APP.id}`).set(auth(userToken)).expect(204);
    await t.webhooks.flush();

    const consentPayload = JSON.parse(t.webhookCalls.at(-1)!.body);
    expect(consentPayload.event).toBe('consent.revoked');
    expect(consentPayload.data).toEqual({ subject, clientId: APP.id });
  });

  it('retries failed 5xx deliveries, logs deliveries, and rotates secrets', async () => {
    const endpointRes = await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks`)
      .set(auth(ownerToken))
      .send({
        url: 'https://hooks.example.com/retry',
        events: ['org_user.blocked'],
      })
      .expect(201);

    await t.prisma.organizationUser.create({
      data: { organizationId: orgId, userId: endUser, subject: 'sub_retry_test' },
    });

    let callCount = 0;
    t.setWebhookHandler(() => {
      callCount += 1;
      if (callCount < 3) return new Response('upstream error', { status: 500 });
      return new Response('ok', { status: 200 });
    });

    await t.stepUp(ownerToken);
    await t
      .http()
      .post(`/v1/organizations/${orgId}/users/sub_retry_test/block`)
      .set(auth(ownerToken))
      .expect(204);
    await t.webhooks.flush();

    expect(callCount).toBe(3);

    const deliveries = await t
      .http()
      .get(`/v1/organizations/${orgId}/webhooks/${endpointRes.body.id}/deliveries`)
      .set(auth(ownerToken))
      .expect(200);
    expect(deliveries.body).toHaveLength(1);
    expect(deliveries.body[0].status).toBe('DELIVERED');
    expect(deliveries.body[0].attempts).toBe(3);

    // Rotate secret and verify next event is signed with the rotated secret
    const rotated = await t
      .http()
      .post(`/v1/organizations/${orgId}/webhooks/${endpointRes.body.id}/secret`)
      .set(auth(ownerToken))
      .expect(200);
    expect(rotated.body.secret).toMatch(/^whsec_/);
    expect(rotated.body.secret).not.toBe(endpointRes.body.secret);

    t.webhookCalls.length = 0;
    await t
      .http()
      .patch(`/v1/organizations/${orgId}/webhooks/${endpointRes.body.id}`)
      .set(auth(ownerToken))
      .send({ events: ['org_user.unblocked'] })
      .expect(200);

    await t
      .http()
      .post(`/v1/organizations/${orgId}/users/sub_retry_test/unblock`)
      .set(auth(ownerToken))
      .expect(204);
    await t.webhooks.flush();

    const call = t.webhookCalls[0]!;
    const newSig = `v1=${createHmac('sha256', rotated.body.secret as string)
      .update(`${call.headers['x-authora-timestamp']}.${call.body}`)
      .digest('hex')}`;
    expect(call.headers['x-authora-signature']).toBe(newSig);
  });
});
