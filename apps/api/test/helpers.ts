import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from 'node:crypto';
import { importJWK, SignJWT, type JWK } from 'jose';
import request from 'supertest';
import { configureApp } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { sha256 } from '../src/common/crypto.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RedisService } from '../src/infra/redis.service.js';
import { StepUpService } from '../src/modules/identity/index.js';
import { TXT_LOOKUP, type TxtLookup } from '../src/modules/management/index.js';
import { SigningKeyService } from '../src/modules/keys/index.js';
import { NotificationService } from '../src/modules/notifications/index.js';
import { WEBHOOK_FETCH, WebhookService, type WebhookFetch } from '../src/modules/webhooks/index.js';

export interface SentMessage {
  channel: string;
  to: string;
  text: string;
}

export interface WebhookCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * Full application with the production middleware stack; notifications are captured and DNS
 * is never queried: TXT lookups answer from `dns` (records, or an error such as ETIMEOUT).
 */
export async function createTestApp() {
  const sent: SentMessage[] = [];
  const dns = new Map<string, string[] | NodeJS.ErrnoException>();
  const webhookCalls: WebhookCall[] = [];
  let webhookHandler: ((url: string, init?: RequestInit) => Promise<Response> | Response) | null =
    null;
  const webhookFetch: WebhookFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawHeaders = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    rawHeaders.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const body = typeof init?.body === 'string' ? init.body : '';
    webhookCalls.push({ url, headers, body });
    if (webhookHandler) return webhookHandler(url, init);
    return new Response(JSON.stringify({ received: true }), { status: 200 });
  };
  const lookup: TxtLookup = async (name) => {
    const answer = dns.get(name) ?? Object.assign(new Error('no data'), { code: 'ENODATA' });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NotificationService)
    .useValue({
      assertDeliverable: () => undefined,
      send: async (channel: string, to: string, _subject: string, text: string) => {
        sent.push({ channel, to, text });
      },
    })
    .overrideProvider(TXT_LOOKUP)
    .useValue(lookup)
    .overrideProvider(WEBHOOK_FETCH)
    .useValue(webhookFetch)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const keys = app.get(SigningKeyService);
  const webhooks = app.get(WebhookService);

  return {
    app,
    prisma,
    redis,
    sent,
    dns,
    webhooks,
    webhookCalls,
    setWebhookHandler(fn: typeof webhookHandler) {
      webhookHandler = fn;
    },
    http: () => request(app.getHttpServer()),
    /** Truncates every table (TRUNCATE bypasses the append-only audit trigger by design). */
    async reset() {
      await webhooks.flush();
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE users, organizations, applications, oidc_payloads,
        audit_events, memberships, organization_users, passkey_credentials, verified_contacts,
        user_consents, invitations, organization_domains, session_activity,
        webhook_endpoints, webhook_deliveries, risk_assessments CASCADE`);
      await redis.flushdb();
      sent.length = 0;
      dns.clear();
      webhookCalls.length = 0;
      webhookHandler = null;
    },
    async user(displayName = 'Test User') {
      return prisma.user.create({ data: { userHandle: randomBytes(32), displayName } });
    },
    async org(ownerId: string, name: string) {
      return prisma.organization.create({
        data: {
          name,
          slug: `${name.toLowerCase()}-${randomBytes(3).toString('hex')}`,
          memberships: { create: { userId: ownerId, role: 'OWNER' } },
        },
      });
    },
    /** A domain the organization has already verified (ADR 0009). */
    async verifiedDomain(organizationId: string, domain: string) {
      return prisma.organizationDomain.create({
        data: {
          organizationId,
          domain,
          token: randomBytes(32).toString('base64url'),
          verifiedAt: new Date(),
        },
      });
    },
    async webApp(organizationId: string, clientId: string, secret: string, redirectUri: string) {
      return prisma.application.create({
        data: {
          organizationId,
          name: clientId,
          type: 'WEB',
          clientId,
          clientSecretHash: sha256(secret),
          redirectUris: [redirectUri],
          postLogoutRedirectUris: [],
          allowedOrigins: [],
        },
      });
    },
    /** A management-API access token exactly like the provider issues to the portal. */
    async token(
      sub: string,
      claims: { aud?: string; scope?: string; exp?: string; key?: JWK; sessionUid?: string } = {},
    ) {
      const jwk = claims.key ?? (await keys.loadPrivateJwks())[0]!;
      return new SignJWT({
        scope: claims.scope ?? 'management',
        ...(claims.sessionUid ? { session_uid: claims.sessionUid } : {}),
      })
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid, typ: 'at+jwt' })
        .setIssuer(process.env.OIDC_ISSUER!)
        .setAudience(claims.aud ?? process.env.MANAGEMENT_API_AUDIENCE!)
        .setSubject(sub)
        .setJti(randomUUID())
        .setIssuedAt()
        .setExpirationTime(claims.exp ?? '5m')
        .sign(await importJWK(jwk, 'RS256'));
    },
    /** Records a step-up for the portal session behind `token`, as a passkey ceremony would. */
    async stepUp(token: string) {
      const { sub, jti } = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
      await app.get(StepUpService).record(sub, jti);
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

// ─── Software WebAuthn authenticator (ES256) ────────────────────────────────

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');

/** COSE_Key for an EC2 P-256 public key, CBOR-encoded by hand (5-entry map). */
function coseKey(publicKey: KeyObject): Buffer {
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url');
  const y = Buffer.from(jwk.y!, 'base64url');
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
}

export function softAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = b64u(randomBytes(16));
  let counter = 0;

  const clientData = (type: string, challenge: string, origin = 'http://localhost:3001') =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    credentialId,
    cosePublicKey: coseKey(publicKey),
    /** Builds a registration response with `none` attestation (CBOR encoded by hand). */
    register(challenge: string) {
      const id = Buffer.from(credentialId, 'base64url');
      const authData = Buffer.concat([
        createHash('sha256').update('localhost').digest(),
        Buffer.from([0x45]), // UP | UV | AT
        Buffer.alloc(4),
        Buffer.alloc(16), // AAGUID
        Buffer.from([0, id.length]),
        id,
        coseKey(publicKey),
      ]);
      const text = (v: string) => Buffer.concat([Buffer.from([0x60 | v.length]), Buffer.from(v)]);
      const attestationObject = Buffer.concat([
        Buffer.from([0xa3]),
        text('fmt'),
        text('none'),
        text('attStmt'),
        Buffer.from([0xa0]),
        text('authData'),
        Buffer.from([0x58, authData.length]),
        authData,
      ]);
      return {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64u(clientData('webauthn.create', challenge)),
          attestationObject: b64u(attestationObject),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },
    /** Builds an assertion; overrides let tests forge specific failures. */
    assert(
      challenge: string,
      opts: { origin?: string; rpId?: string; userVerified?: boolean; type?: string } = {},
    ) {
      counter += 1;
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: opts.type ?? 'webauthn.get',
          challenge,
          origin: opts.origin ?? 'http://localhost:3001',
          crossOrigin: false,
        }),
      );
      const flags = 0x01 | (opts.userVerified === false ? 0 : 0x04);
      const count = Buffer.alloc(4);
      count.writeUInt32BE(counter);
      const authenticatorData = Buffer.concat([
        createHash('sha256')
          .update(opts.rpId ?? 'localhost')
          .digest(),
        Buffer.from([flags]),
        count,
      ]);
      const signature = sign(
        'sha256',
        Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]),
        privateKey,
      );
      return {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64u(clientDataJSON),
          authenticatorData: b64u(authenticatorData),
          signature: b64u(signature),
        },
        clientExtensionResults: {},
      };
    },
  };
}

// ─── Hosted login, driven in-process ────────────────────────────────────────

export const AUTH_HOST = 'localhost:3001';

/**
 * A browser (cookie-keeping agent) that signs in to clients through the real hosted-login
 * flow with `device`, approving consent. Each request carries `userAgent`.
 */
export function hostedLogin(
  t: TestApp,
  device: ReturnType<typeof softAuthenticator>,
  userAgent = 'TestBrowser/1.0',
) {
  const b = request.agent(t.app.getHttpServer());
  const path = (url: string) => {
    const u = new URL(url, `http://${AUTH_HOST}`);
    return u.pathname + u.search;
  };
  const get = (url: string) => b.get(path(url)).set('host', AUTH_HOST).set('user-agent', userAgent);
  const post = (url: string, body: object = {}) =>
    b.post(url).set('host', AUTH_HOST).set('user-agent', userAgent).send(body);

  /** Starts an authorization request; returns where the provider sent the browser. */
  async function authorize(
    clientId: string,
    redirectUri: string,
    extra: Record<string, string> = {},
  ) {
    const verifier = randomBytes(32).toString('base64url');
    const res = await get(
      `/oidc/auth?${new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        scope: 'openid email',
        redirect_uri: redirectUri,
        state: 'st',
        nonce: 'n',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ...extra,
      })}`,
    );
    return { location: res.headers.location as string, verifier };
  }

  const uidOf = (location: string) =>
    new URL(location, `http://${AUTH_HOST}`).pathname.split('/').pop()!;
  const details = (uid: string) =>
    get(`/interaction/${uid}/api`)
      .expect(200)
      .then((r) => r.body);

  /** Signs in with the passkey in an interaction; returns the raw response. */
  async function passkey(uid: string) {
    const options = await post(`/interaction/${uid}/api/login/options`);
    return post(`/interaction/${uid}/api/login/verify`, {
      credential: device.assert(options.body.challenge),
    });
  }

  /** Completes the whole flow (login and consent as needed); returns the client callback. */
  async function signIn(clientId: string, redirectUri: string, extra: Record<string, string> = {}) {
    const start = await authorize(clientId, redirectUri, extra);
    let location = start.location;
    for (let i = 0; i < 4 && location.includes('/interaction/'); i++) {
      const uid = uidOf(location);
      const d = await details(uid);
      const done =
        d.prompt === 'login'
          ? await passkey(uid)
          : await post(`/interaction/${uid}/api/consent`, { approve: true });
      if (done.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(done.body)}`);
      location = (await get(done.body.redirectTo)).headers.location as string;
    }
    return { callback: new URL(location), verifier: start.verifier };
  }

  return { agent: b, get, authorize, details, passkey, signIn, uidOf };
}

/** Exchanges a code at the token endpoint for a confidential client. */
export function exchangeCode(
  t: TestApp,
  client: { id: string; secret: string; redirectUri: string },
  code: string,
  verifier: string,
) {
  return t
    .http()
    .post('/oidc/token')
    .set('host', AUTH_HOST)
    .auth(client.id, client.secret)
    .type('form')
    .send({
      grant_type: 'authorization_code',
      code,
      redirect_uri: client.redirectUri,
      code_verifier: verifier,
    });
}

/** Registers a passkey for `userId` that `device` signs in with. */
export async function enrollPasskey(t: TestApp, userId: string, device = softAuthenticator()) {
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
  return device;
}
