import type { Prisma, PrismaClient } from '@authaas/db';
import { errors, type Adapter, type AdapterPayload } from 'oidc-provider';

export type ClientLoader = (clientId: string) => Promise<AdapterPayload | undefined>;

/**
 * Durable oidc-provider storage in Postgres (one row per model instance). Clients are
 * not stored here: they are projected from the `applications` table by `loadClient`.
 */
export function createPrismaAdapter(prisma: PrismaClient, loadClient: ClientLoader) {
  return class PrismaAdapter implements Adapter {
    constructor(private readonly type: string) {}

    async upsert(id: string, payload: AdapterPayload, expiresIn: number) {
      const data = {
        payload: payload as Prisma.InputJsonObject,
        grantId: payload.grantId ?? null,
        userCode: payload.userCode ?? null,
        uid: payload.uid ?? null,
        accountId: payload.accountId ?? null,
        expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
      };
      await prisma.oidcPayload.upsert({
        where: { id_type: { id, type: this.type } },
        create: { id, type: this.type, ...data },
        update: data,
      });
    }

    async find(id: string) {
      if (this.type === 'Client') return loadClient(id);
      return this.toPayload(
        await prisma.oidcPayload.findUnique({ where: { id_type: { id, type: this.type } } }),
      );
    }

    async findByUid(uid: string) {
      return this.toPayload(
        await prisma.oidcPayload.findFirst({ where: { type: this.type, uid } }),
      );
    }

    async findByUserCode(userCode: string) {
      return this.toPayload(
        await prisma.oidcPayload.findFirst({ where: { type: this.type, userCode } }),
      );
    }

    /**
     * The provider checks `consumed` on find and then calls consume, so two concurrent uses
     * of one code or refresh token could both pass. Only the first conditional update wins;
     * the loser is handled like detected reuse: the grant is revoked and it gets invalid_grant.
     */
    async consume(id: string) {
      const { count } = await prisma.oidcPayload.updateMany({
        where: { id, type: this.type, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (count === 1) return;
      const row = await prisma.oidcPayload.findUnique({
        where: { id_type: { id, type: this.type } },
        select: { grantId: true },
      });
      if (row?.grantId) {
        await prisma.oidcPayload.deleteMany({
          where: { OR: [{ grantId: row.grantId }, { id: row.grantId, type: 'Grant' }] },
        });
      }
      throw new errors.InvalidGrant('grant already used');
    }

    async destroy(id: string) {
      await prisma.oidcPayload.deleteMany({ where: { id, type: this.type } });
    }

    async revokeByGrantId(grantId: string) {
      await prisma.oidcPayload.deleteMany({ where: { grantId } });
    }

    private toPayload(
      row: { payload: Prisma.JsonValue; expiresAt: Date | null; consumedAt: Date | null } | null,
    ): AdapterPayload | undefined {
      if (!row || (row.expiresAt && row.expiresAt <= new Date())) return undefined;
      return {
        ...(row.payload as AdapterPayload),
        ...(row.consumedAt ? { consumed: Math.floor(row.consumedAt.getTime() / 1000) } : {}),
      };
    }
  };
}
