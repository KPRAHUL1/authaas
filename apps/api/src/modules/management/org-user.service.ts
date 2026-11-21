import { Injectable } from '@nestjs/common';
import { Prisma } from '@authaas/db';
import type { OrgUserQuery } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { SessionService } from '../oidc/index.js';

/** Audit actions that record a sign-in to one of the organization's apps (or its refusal). */
const SIGN_IN_ACTIONS = [
  'auth.passkey_login',
  'auth.signup_login',
  'auth.recovery_login',
  'auth.blocked',
];

interface UserRow {
  subject: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  blockedAt: Date | null;
  email: string | null;
}

/**
 * An organization's end users (ADR 0002, 0010). Identities are global; an organization sees
 * only its pairwise subjects and what the user allowed its apps to see. Nothing here reveals
 * the global user id, and every query is scoped by organization id. An organization can
 * revoke and block a user for its own apps, never delete or affect the identity itself.
 */
@Injectable()
export class OrgUserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * The email an organization may see: the one the provider releases (the user's first
   * verified email), only while the user consents to `email` for one of its apps.
   */
  private sharedEmail = Prisma.sql`
    CASE WHEN EXISTS (
      SELECT 1 FROM user_consents uc
      JOIN applications a ON a."clientId" = uc."clientId"
      WHERE uc."userId" = ou."userId" AND a."organizationId" = ou."organizationId"
        AND 'email' = ANY(uc.scopes)
    ) THEN (
      SELECT vc.value FROM verified_contacts vc
      WHERE vc."userId" = ou."userId" AND vc.type = 'EMAIL'
      ORDER BY vc."createdAt" ASC LIMIT 1
    ) END`;

  async list(organizationId: string, f: OrgUserQuery) {
    const where: Prisma.Sql[] = [];
    if (f.q) {
      const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const prefix = `${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(Prisma.sql`(u.subject LIKE ${prefix} OR u.email ILIKE ${like})`);
    }
    if (f.status === 'blocked') where.push(Prisma.sql`u."blockedAt" IS NOT NULL`);
    if (f.status === 'active') where.push(Prisma.sql`u."blockedAt" IS NULL`);
    if (f.createdFrom) where.push(Prisma.sql`u."firstSeenAt" >= ${f.createdFrom}`);
    if (f.createdTo) where.push(Prisma.sql`u."firstSeenAt" <= ${f.createdTo}`);
    if (f.lastSeenFrom) where.push(Prisma.sql`u."lastSeenAt" >= ${f.lastSeenFrom}`);
    if (f.lastSeenTo) where.push(Prisma.sql`u."lastSeenAt" <= ${f.lastSeenTo}`);
    const filter = where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<UserRow[]>`
      SELECT * FROM (
        SELECT ou.subject, ou."firstSeenAt", ou."lastSeenAt", ou."blockedAt",
               ${this.sharedEmail} AS email
        FROM organization_users ou
        WHERE ou."organizationId" = ${organizationId}::uuid
      ) u
      ${filter}
      ORDER BY u."lastSeenAt" DESC, u.subject
      LIMIT ${f.limit + 1} OFFSET ${f.offset}`;
    return {
      users: rows.slice(0, f.limit),
      nextOffset: rows.length > f.limit ? f.offset + f.limit : null,
    };
  }

  /** Detail for one user, by pairwise subject. `showIp`: admins and owners only. */
  async get(organizationId: string, subject: string, showIp: boolean) {
    const ou = await this.find(organizationId, subject);
    const [[row], consents, grants, signIns] = await Promise.all([
      this.prisma.$queryRaw<{ email: string | null }[]>`
        SELECT ${this.sharedEmail} AS email FROM organization_users ou
        WHERE ou."organizationId" = ${organizationId}::uuid AND ou."userId" = ${ou.userId}::uuid`,
      this.prisma.userConsent.findMany({
        where: { userId: ou.userId, application: { organizationId } },
        include: { application: { select: { name: true } } },
      }),
      this.prisma.$queryRaw<{ clientId: string; count: bigint }[]>`
        SELECT payload->>'clientId' AS "clientId", count(*) AS count FROM oidc_payloads
        WHERE type = 'Grant' AND "accountId" = ${ou.userId}
          AND payload->>'clientId' IN (
            SELECT "clientId" FROM applications WHERE "organizationId" = ${organizationId}::uuid)
          AND ("expiresAt" IS NULL OR "expiresAt" > now())
        GROUP BY 1`,
      this.prisma.auditEvent.findMany({
        where: { organizationId, actorUserId: ou.userId, action: { in: SIGN_IN_ACTIONS } },
        orderBy: { occurredAt: 'desc' },
        take: 20,
        select: {
          id: true,
          occurredAt: true,
          action: true,
          outcome: true,
          metadata: true,
          ip: showIp,
          userAgent: showIp,
        },
      }),
    ]);
    const clientIds = [
      ...new Set([...consents.map((c) => c.clientId), ...grants.map((g) => g.clientId)]),
    ];
    const names = new Map(
      (
        await this.prisma.application.findMany({
          where: { organizationId, clientId: { in: clientIds } },
          select: { clientId: true, name: true },
        })
      ).map((a) => [a.clientId, a.name]),
    );
    return {
      subject: ou.subject,
      firstSeenAt: ou.firstSeenAt,
      lastSeenAt: ou.lastSeenAt,
      blockedAt: ou.blockedAt,
      email: row?.email ?? null,
      applications: clientIds.map((clientId) => {
        const consent = consents.find((c) => c.clientId === clientId);
        return {
          clientId,
          name: names.get(clientId) ?? clientId,
          scopes: consent?.scopes ?? [],
          consentedAt: consent?.updatedAt ?? null,
          activeGrants: Number(grants.find((g) => g.clientId === clientId)?.count ?? 0),
        };
      }),
      recentSignIns: signIns.map(({ metadata, ...e }) => ({
        ...e,
        clientId: (metadata as { clientId?: string } | null)?.clientId ?? null,
      })),
    };
  }

  /**
   * Signs the user out of this organization's apps: their grants, tokens and codes, and those
   * apps' entries in the user's sessions. Other organizations' apps keep working.
   */
  async revoke(organizationId: string, subject: string) {
    const ou = await this.find(organizationId, subject);
    return this.sessions.revokeClients(await this.clientIds(organizationId), ou.userId);
  }

  /** Blocking also revokes: a blocked user keeps no access to the organization's apps. */
  async setBlocked(organizationId: string, subject: string, blocked: boolean) {
    const ou = await this.find(organizationId, subject);
    await this.prisma.organizationUser.update({
      where: { organizationId_userId: { organizationId, userId: ou.userId } },
      data: { blockedAt: blocked ? (ou.blockedAt ?? new Date()) : null },
    });
    if (blocked) {
      await this.sessions.revokeClients(await this.clientIds(organizationId), ou.userId);
    }
  }

  /**
   * "Remove from this organization": revoke, forget the user's consents to its apps, and
   * block. The global identity, and the user's access to other organizations, are untouched.
   * The row stays (blocked) so the user cannot sign in again unnoticed.
   */
  async remove(organizationId: string, subject: string) {
    const ou = await this.find(organizationId, subject);
    await this.setBlocked(organizationId, subject, true);
    const { count } = await this.prisma.userConsent.deleteMany({
      where: { userId: ou.userId, application: { organizationId } },
    });
    return count;
  }

  async assertExists(organizationId: string, subject: string) {
    await this.find(organizationId, subject);
  }

  private async find(organizationId: string, subject: string) {
    const ou = await this.prisma.organizationUser.findFirst({ where: { organizationId, subject } });
    if (!ou) throw AppError.notFound('User');
    return ou;
  }

  private async clientIds(organizationId: string) {
    const apps = await this.prisma.application.findMany({
      where: { organizationId },
      select: { clientId: true },
    });
    return apps.map((a) => a.clientId);
  }
}
