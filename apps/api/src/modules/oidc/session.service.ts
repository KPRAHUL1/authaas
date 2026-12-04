import { Injectable } from '@nestjs/common';
import type { Prisma } from '@authaas/db';
import { PrismaService } from '../../infra/prisma.service.js';

/** Models that name the client they were issued to (`payload.clientId`). */
const CLIENT_MODELS = [
  'Grant',
  'RefreshToken',
  'AccessToken',
  'AuthorizationCode',
  'ClientCredentials',
];

interface SessionPayload {
  uid?: string;
  loginTs?: number;
  authorizations?: Record<string, { grantId?: string }>;
}

type Tx = Pick<PrismaService, 'oidcPayload' | '$executeRaw' | '$queryRaw' | 'sessionActivity'>;

/**
 * The user's provider sessions (single sign-on at the auth domain) and everything issued
 * under them. A session is identified to the portal by its `uid`, never by its id, which is
 * the session cookie's value.
 */
@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active sessions, newest activity first, with where and when each was last used. */
  async list(userId: string, currentUid?: string) {
    const rows = await this.prisma.oidcPayload.findMany({
      where: { type: 'Session', accountId: userId, expiresAt: { gt: new Date() } },
    });
    const uids = rows.map((r) => (r.payload as SessionPayload).uid ?? r.uid ?? r.id);
    const [activity, apps] = await Promise.all([
      this.prisma.sessionActivity.findMany({ where: { sessionUid: { in: uids }, userId } }),
      this.prisma.application.findMany({
        where: {
          clientId: {
            in: [
              ...new Set(
                rows.flatMap((r) =>
                  Object.keys((r.payload as SessionPayload).authorizations ?? {}),
                ),
              ),
            ],
          },
        },
        select: { clientId: true, name: true },
      }),
    ]);
    const seen = new Map(activity.map((a) => [a.sessionUid, a]));
    const names = new Map(apps.map((a) => [a.clientId, a.name]));
    return rows
      .map((r, i) => {
        const payload = r.payload as SessionPayload;
        const uid = uids[i]!;
        const a = seen.get(uid);
        const signedInAt = payload.loginTs ? new Date(payload.loginTs * 1000) : null;
        return {
          id: uid,
          current: uid === currentUid,
          signedInAt,
          lastActiveAt: a?.lastActiveAt ?? signedInAt,
          expiresAt: r.expiresAt,
          userAgent: a?.userAgent ?? null,
          ip: a?.ip ?? null,
          applications: Object.keys(payload.authorizations ?? {}).map(
            (c) => names.get(c) ?? 'Deleted application',
          ),
        };
      })
      .sort((x, y) => (y.lastActiveAt?.getTime() ?? 0) - (x.lastActiveAt?.getTime() ?? 0));
  }

  /** Ends one session and every grant and token issued through it. False if not the user's. */
  async revoke(userId: string, uid: string): Promise<boolean> {
    const row = await this.prisma.oidcPayload.findFirst({
      where: { type: 'Session', accountId: userId, uid },
    });
    if (!row) return false;
    const grantIds = this.grantIds([row]);
    await this.prisma.$transaction([
      this.prisma.oidcPayload.deleteMany({
        where: { OR: [{ grantId: { in: grantIds } }, { type: 'Grant', id: { in: grantIds } }] },
      }),
      this.prisma.oidcPayload.deleteMany({ where: { type: 'Session', id: row.id } }),
      this.prisma.sessionActivity.deleteMany({ where: { sessionUid: uid } }),
    ]);
    return true;
  }

  /**
   * "Sign out everywhere else": deletes every other session of the user, with all grants and
   * tokens not issued through the kept session. Without a known current session, all go.
   */
  async revokeOthers(userId: string, keepUid?: string): Promise<number> {
    const keep = keepUid
      ? await this.prisma.oidcPayload.findFirst({
          where: { type: 'Session', accountId: userId, uid: keepUid },
        })
      : null;
    const keepGrants = keep ? this.grantIds([keep]) : [];
    const others = (
      await this.prisma.oidcPayload.findMany({
        where: { type: 'Grant', accountId: userId },
        select: { id: true },
      })
    )
      .map((g) => g.id)
      .filter((id) => !keepGrants.includes(id));
    const [deleted] = await this.prisma.$transaction([
      this.prisma.oidcPayload.deleteMany({
        where: {
          OR: [
            { grantId: { in: others } },
            { type: 'Grant', id: { in: others } },
            { type: 'Session', accountId: userId, ...(keep ? { id: { not: keep.id } } : {}) },
          ],
        },
      }),
      this.prisma.sessionActivity.deleteMany({
        where: { userId, ...(keepUid ? { sessionUid: { not: keepUid } } : {}) },
      }),
    ]);
    return deleted.count;
  }

  /**
   * Revokes what the given clients hold: their grants and every token and code issued under
   * them, and their entries in provider sessions (which are shared with other organizations'
   * apps, so the sessions themselves stay). Limited to one user when `userId` is given.
   * Returns the number of grants revoked.
   */
  async revokeClients(clientIds: string[], userId?: string, tx: Tx = this.prisma) {
    if (clientIds.length === 0) return 0;
    const grants = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM oidc_payloads
      WHERE type = 'Grant'
        AND payload->>'clientId' = ANY(${clientIds}::text[])
        AND (${userId ?? null}::text IS NULL OR "accountId" = ${userId ?? null}::text)`;
    const grantIds = grants.map((g) => g.id);
    await tx.oidcPayload.deleteMany({
      where: { OR: [{ grantId: { in: grantIds } }, { type: 'Grant', id: { in: grantIds } }] },
    });
    // Tokens and codes always carry their grant; this also catches any without one.
    await tx.$executeRaw`
      DELETE FROM oidc_payloads
      WHERE type = ANY(${CLIENT_MODELS}::text[])
        AND payload->>'clientId' = ANY(${clientIds}::text[])
        AND (${userId ?? null}::text IS NULL OR "accountId" = ${userId ?? null}::text)`;
    await tx.$executeRaw`
      UPDATE oidc_payloads
      SET payload = jsonb_set(payload, '{authorizations}', (payload->'authorizations') - ${clientIds}::text[])
      WHERE type = 'Session'
        AND payload->'authorizations' ?| ${clientIds}::text[]
        AND (${userId ?? null}::text IS NULL OR "accountId" = ${userId ?? null}::text)`;
    return grantIds.length;
  }

  /** Account deletion: every session, grant, token and code of the user. */
  async revokeAccount(userId: string, tx: Tx = this.prisma) {
    const grants = await tx.oidcPayload.findMany({
      where: { type: 'Grant', accountId: userId },
      select: { id: true },
    });
    await tx.oidcPayload.deleteMany({
      where: {
        OR: [{ accountId: userId }, { grantId: { in: grants.map((g) => g.id) } }],
        type: { not: 'Interaction' },
      },
    });
    await tx.sessionActivity.deleteMany({ where: { userId } });
  }

  /** Remembers where a session was used (sign-in or authorization through it). */
  async touch(sessionUid: string, userId: string, ip?: string, userAgent?: string) {
    const data = { userId, ip: ip?.slice(0, 64), userAgent: userAgent?.slice(0, 512) };
    await this.prisma.sessionActivity.upsert({
      where: { sessionUid },
      create: { sessionUid, ...data },
      update: { ...data, lastActiveAt: new Date() },
    });
  }

  /** A token was issued from the session (code exchange, refresh): only the time changes. */
  async touchTime(sessionUid: string) {
    await this.prisma.sessionActivity.updateMany({
      where: { sessionUid },
      data: { lastActiveAt: new Date() },
    });
  }

  /** Cleanup: activity rows whose session has ended. Idempotent. */
  deleteOrphanedActivity() {
    return this.prisma.$executeRaw`
      DELETE FROM session_activity sa
      WHERE NOT EXISTS (
        SELECT 1 FROM oidc_payloads p WHERE p.type = 'Session' AND p.uid = sa."sessionUid"
      )`;
  }

  private grantIds(rows: { payload: Prisma.JsonValue }[]) {
    return rows
      .flatMap((r) => Object.values((r.payload as SessionPayload).authorizations ?? {}))
      .map((a) => a.grantId)
      .filter((g): g is string => Boolean(g));
  }
}
