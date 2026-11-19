import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { importJWK, SignJWT, type JWK } from 'jose';
import request from 'supertest';
import { configureApp } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { sha256 } from '../src/common/crypto.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RedisService } from '../src/infra/redis.service.js';
import { SigningKeyService } from '../src/modules/keys/index.js';
import { NotificationService } from '../src/modules/notifications/index.js';

export interface SentMessage {
  channel: string;
  to: string;
  text: string;
}

/** Full application with the production middleware stack; notifications are captured. */
export async function createTestApp() {
  const sent: SentMessage[] = [];
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NotificationService)
    .useValue({
      assertDeliverable: () => undefined,
      send: async (channel: string, to: string, _subject: string, text: string) => {
        sent.push({ channel, to, text });
      },
    })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const keys = app.get(SigningKeyService);

  return {
    app,
    prisma,
    redis,
    sent,
    http: () => request(app.getHttpServer()),
    /** Truncates every table (TRUNCATE bypasses the append-only audit trigger by design). */
    async reset() {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE users, organizations, applications, oidc_payloads,
        audit_events, memberships, organization_users, passkey_credentials, verified_contacts,
        user_consents, invitations CASCADE`);
      await redis.flushdb();
      sent.length = 0;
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
      claims: { aud?: string; scope?: string; exp?: string; key?: JWK } = {},
    ) {
      const jwk = claims.key ?? (await keys.loadPrivateJwks())[0]!;
      return new SignJWT({ scope: claims.scope ?? 'management' })
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid, typ: 'at+jwt' })
        .setIssuer(process.env.OIDC_ISSUER!)
        .setAudience(claims.aud ?? process.env.MANAGEMENT_API_AUDIENCE!)
        .setSubject(sub)
        .setIssuedAt()
        .setExpirationTime(claims.exp ?? '5m')
        .sign(await importJWK(jwk, 'RS256'));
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

  return {
    credentialId,
    cosePublicKey: coseKey(publicKey),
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
