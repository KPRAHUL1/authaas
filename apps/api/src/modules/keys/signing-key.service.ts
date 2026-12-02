import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@authaas/db';
import { exportJWK, generateKeyPair, type JWK } from 'jose';
import { ENV, type Env } from '../../config/env.js';
import { randomToken } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { KmsKeyEncrypter, LocalKeyEncrypter, type KeyEncrypter } from './key-encrypter.js';

const ALG = 'RS256';
/** Postgres advisory lock key for serializing active-key creation and rotation. */
const SIGNING_KEY_LOCK_ID = 8_421_901;

type KeyWriter = Pick<Prisma.TransactionClient, 'signingKey' | '$executeRaw'>;

/**
 * Token-signing keys. ACTIVE signs; RETIRING stays in JWKS so outstanding tokens still
 * validate. Rotation = create a new ACTIVE key, demote the old one, roll the API instances.
 */
@Injectable()
export class SigningKeyService {
  private readonly logger = new Logger(SigningKeyService.name);
  private readonly encrypter: KeyEncrypter;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.encrypter =
      env.KEY_ENCRYPTION_PROVIDER === 'kms'
        ? new KmsKeyEncrypter(env.KMS_KEY_ID!)
        : new LocalKeyEncrypter(env.KEY_ENCRYPTION_KEY!);
  }

  /** Private JWKs for the OIDC provider, ACTIVE first (it signs with the first match). */
  async loadPrivateJwks(): Promise<JWK[]> {
    await this.ensureActiveKey();
    const keys = await this.publishedKeys();
    return Promise.all(
      keys.map(async (k) => ({
        ...(JSON.parse(await this.encrypter.decrypt(k.encryptedPrivateKey)) as JWK),
        kid: k.id,
        alg: k.alg,
        use: 'sig',
      })),
    );
  }

  /** Public JWKs, used by the management API to verify its own access tokens in-process. */
  async loadPublicJwks(): Promise<JWK[]> {
    return (await this.publishedKeys()).map((k) => k.publicJwk as JWK);
  }

  async rotate(): Promise<string> {
    const kid = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGNING_KEY_LOCK_ID})`;
      // Demote existing ACTIVE keys before inserting the new one (partial unique index).
      await tx.signingKey.updateMany({
        where: { status: 'ACTIVE' },
        data: { status: 'RETIRING' },
      });
      return this.createKey(tx);
    });
    this.logger.log({ kid }, 'Signing key rotated; restart API instances to start signing with it');
    return kid;
  }

  /** Removes RETIRING keys from JWKS once every token they signed has expired. */
  async retire(olderThan: Date): Promise<number> {
    const { count } = await this.prisma.signingKey.updateMany({
      where: { status: 'RETIRING', createdAt: { lt: olderThan } },
      data: { status: 'RETIRED', retiredAt: new Date() },
    });
    return count;
  }

  private publishedKeys() {
    return this.prisma.signingKey.findMany({
      where: { status: { in: ['ACTIVE', 'RETIRING'] } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
  }

  private async ensureActiveKey() {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGNING_KEY_LOCK_ID})`;
      const active = await tx.signingKey.count({ where: { status: 'ACTIVE' } });
      if (active === 0) {
        const kid = await this.createKey(tx);
        this.logger.log({ kid }, 'Generated initial signing key');
      }
    });
  }

  private async createKey(db: KeyWriter): Promise<string> {
    const { publicKey, privateKey } = await generateKeyPair(ALG, {
      modulusLength: 2048,
      extractable: true,
    });
    const kid = randomToken(16);
    const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: ALG, use: 'sig' };
    const encryptedPrivateKey = await this.encrypter.encrypt(
      JSON.stringify(await exportJWK(privateKey)),
    );
    await db.signingKey.create({
      data: { id: kid, alg: ALG, status: 'ACTIVE', encryptedPrivateKey, publicJwk },
    });
    return kid;
  }
}
