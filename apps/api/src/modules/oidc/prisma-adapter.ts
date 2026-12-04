import type { Prisma, PrismaClient } from '@authaas/db';
import { errors, type Adapter, type AdapterPayload } from 'oidc-provider';
import type { RedisService } from '../../infra/redis.service.js';

export type ClientLoader = (clientId: string) => Promise<AdapterPayload | undefined>;

/** Short-lived, high-churn OIDC models kept in Redis instead of PostgreSQL. */
const EPHEMERAL_TYPES = new Set([
  'Interaction',
  'AuthorizationCode',
  'DeviceCode',
  'PushedAuthorizationRequest',
]);
const DEFAULT_EPHEMERAL_TTL_SECONDS = 600;
const GRANT_INDEX_TTL_SECONDS = 15 * 24 * 60 * 60;

interface RedisRecord {
  payload: AdapterPayload;
  grantId: string | null;
  userCode: string | null;
  uid: string | null;
  accountId: string | null;
  expiresAtMs: number | null;
  consumedAtMs: number | null;
}

const modelKey = (type: string, id: string) => `oidc:m:${type}:${id}`;
const uidKey = (type: string, uid: string) => `oidc:uid:${type}:${uid}`;
const userCodeKey = (type: string, code: string) => `oidc:uc:${type}:${code}`;
const grantSetKey = (grantId: string) => `oidc:grant:${grantId}`;

const CONSUME_REDIS_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return {0, ''}
end
local doc = cjson.decode(raw)
if doc.consumedAtMs and doc.consumedAtMs ~= cjson.null then
  return {0, doc.grantId or ''}
end
doc.consumedAtMs = tonumber(ARGV[1])
redis.call('SET', KEYS[1], cjson.encode(doc), 'KEEPTTL')
return {1, doc.grantId or ''}
`;

/**
 * Hybrid oidc-provider storage:
 * - Durable state (`Session`, `Grant`, `RefreshToken`, `AccessToken`, ...) in PostgreSQL.
 * - Ephemeral state (`Interaction`, `AuthorizationCode`, `DeviceCode`, `PushedAuthorizationRequest`)
 *   in Redis with TTLs, cutting Postgres write IOPS and autovacuum load.
 */
export function createPrismaAdapter(
  prisma: PrismaClient,
  redis: RedisService,
  loadClient: ClientLoader,
) {
  async function deleteRedisGrant(grantId: string) {
    const setKey = grantSetKey(grantId);
    const refs = await redis.smembers(setKey);
    const keysToDelete = [setKey];
    for (const ref of refs) {
      const sep = ref.indexOf(':');
      if (sep === -1) continue;
      keysToDelete.push(modelKey(ref.slice(0, sep), ref.slice(sep + 1)));
    }
    await redis.del(...keysToDelete);
  }

  return class HybridOidcAdapter implements Adapter {
    private readonly ephemeral: boolean;

    constructor(private readonly type: string) {
      this.ephemeral = EPHEMERAL_TYPES.has(type);
    }

    async upsert(id: string, payload: AdapterPayload, expiresIn: number) {
      if (this.ephemeral) {
        const ttl = expiresIn > 0 ? expiresIn : DEFAULT_EPHEMERAL_TTL_SECONDS;
        const record: RedisRecord = {
          payload,
          grantId: payload.grantId ?? null,
          userCode: payload.userCode ?? null,
          uid: payload.uid ?? null,
          accountId: payload.accountId ?? null,
          expiresAtMs: expiresIn ? Date.now() + expiresIn * 1000 : null,
          consumedAtMs: payload.consumed ? payload.consumed * 1000 : null,
        };
        const tx = redis.multi().set(modelKey(this.type, id), JSON.stringify(record), 'EX', ttl);
        if (payload.uid) tx.set(uidKey(this.type, payload.uid), id, 'EX', ttl);
        if (payload.userCode) tx.set(userCodeKey(this.type, payload.userCode), id, 'EX', ttl);
        if (payload.grantId) {
          const gKey = grantSetKey(payload.grantId);
          tx.sadd(gKey, `${this.type}:${id}`).expire(gKey, Math.max(ttl, GRANT_INDEX_TTL_SECONDS));
        }
        await tx.exec();
        return;
      }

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
      if (this.ephemeral) {
        return this.fromRedisRaw(await redis.get(modelKey(this.type, id)));
      }
      return this.toPayload(
        await prisma.oidcPayload.findUnique({ where: { id_type: { id, type: this.type } } }),
      );
    }

    async findByUid(uid: string) {
      if (this.ephemeral) {
        const id = await redis.get(uidKey(this.type, uid));
        return id ? this.find(id) : undefined;
      }
      return this.toPayload(
        await prisma.oidcPayload.findFirst({ where: { type: this.type, uid } }),
      );
    }

    async findByUserCode(userCode: string) {
      if (this.ephemeral) {
        const id = await redis.get(userCodeKey(this.type, userCode));
        return id ? this.find(id) : undefined;
      }
      return this.toPayload(
        await prisma.oidcPayload.findFirst({ where: { type: this.type, userCode } }),
      );
    }

    /**
     * The provider checks `consumed` on find and then calls consume, so two concurrent uses
     * of one code or refresh token could both pass. Only the first atomic update wins;
     * the loser is handled like detected reuse: the grant is revoked and it gets invalid_grant.
     */
    async consume(id: string) {
      if (this.ephemeral) {
        const [ok, grantId] = (await redis.eval(
          CONSUME_REDIS_LUA,
          1,
          modelKey(this.type, id),
          Date.now(),
        )) as [number, string];
        if (ok === 1) return;
        if (grantId) await this.revokeByGrantId(grantId);
        throw new errors.InvalidGrant('grant already used');
      }

      const { count } = await prisma.oidcPayload.updateMany({
        where: { id, type: this.type, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (count === 1) return;
      const row = await prisma.oidcPayload.findUnique({
        where: { id_type: { id, type: this.type } },
        select: { grantId: true },
      });
      if (row?.grantId) await this.revokeByGrantId(row.grantId);
      throw new errors.InvalidGrant('grant already used');
    }

    async destroy(id: string) {
      if (this.ephemeral) {
        const key = modelKey(this.type, id);
        const raw = await redis.get(key);
        const keys = [key];
        if (raw) {
          const doc = JSON.parse(raw) as RedisRecord;
          if (doc.uid) keys.push(uidKey(this.type, doc.uid));
          if (doc.userCode) keys.push(userCodeKey(this.type, doc.userCode));
        }
        await redis.del(...keys);
        return;
      }
      await prisma.oidcPayload.deleteMany({ where: { id, type: this.type } });
    }

    async revokeByGrantId(grantId: string) {
      await Promise.all([
        deleteRedisGrant(grantId),
        prisma.oidcPayload.deleteMany({
          where: { OR: [{ grantId }, { id: grantId, type: 'Grant' }] },
        }),
      ]);
    }

    private fromRedisRaw(raw: string | null): AdapterPayload | undefined {
      if (!raw) return undefined;
      const doc = JSON.parse(raw) as RedisRecord;
      if (doc.expiresAtMs && doc.expiresAtMs <= Date.now()) return undefined;
      return {
        ...doc.payload,
        ...(doc.consumedAtMs ? { consumed: Math.floor(doc.consumedAtMs / 1000) } : {}),
      };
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
