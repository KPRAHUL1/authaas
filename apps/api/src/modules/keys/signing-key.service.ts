import { Inject, Injectable, Logger } from '@nestjs/common';
import { exportJWK, generateKeyPair, type JWK } from 'jose';
import { ENV, type Env } from '../../config/env.js';
import { randomToken } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { KmsKeyEncrypter, LocalKeyEncrypter, type KeyEncrypter } from './key-encrypter.js';

const ALG = 'RS256';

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
    const kid = await this.createKey();
    await this.prisma.signingKey.updateMany({
      where: { status: 'ACTIVE', NOT: { id: kid } },
      data: { status: 'RETIRING' },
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
    const active = await this.prisma.signingKey.count({ where: { status: 'ACTIVE' } });
    if (active === 0) {
      const kid = await this.createKey();
      this.logger.log({ kid }, 'Generated initial signing key');
    }
  }

  private async createKey(): Promise<string> {
    const { publicKey, privateKey } = await generateKeyPair(ALG, {
      modulusLength: 2048,
      extractable: true,
    });
    const kid = randomToken(16);
    const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: ALG, use: 'sig' };
    const encryptedPrivateKey = await this.encrypter.encrypt(
      JSON.stringify(await exportJWK(privateKey)),
    );
    await this.prisma.signingKey.create({
      data: { id: kid, alg: ALG, status: 'ACTIVE', encryptedPrivateKey, publicJwk },
    });
    return kid;
  }
}
