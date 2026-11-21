import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { OidcService, SessionService } from '../oidc/index.js';
import { toApplicationView } from './application.service.js';
import { toDomainView } from './domain.service.js';
import { inBatches } from './json-export.js';
import { TeamService } from './team.service.js';

const BATCH = 500;

/** Renaming, deleting and exporting an organization (ADR 0010). */
@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly oidc: OidcService,
    private readonly team: TeamService,
  ) {}

  async rename(organizationId: string, name: string) {
    return this.prisma.organization.update({ where: { id: organizationId }, data: { name } });
  }

  /**
   * Deletes the organization and everything it owns: applications and API resources (with
   * their consents), domains, invitations, memberships and its pairwise user records; and
   * revokes every grant, token and code issued to its clients. Users' global identities and
   * their sessions at the auth domain stay. The audit log has no foreign keys and survives.
   */
  async remove(organizationId: string, confirmName: string) {
    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        include: { applications: { select: { clientId: true } } },
      });
      if (org.isPlatform) throw AppError.forbidden();
      if (confirmName !== org.name) {
        throw new AppError(
          ErrorCodes.VALIDATION_FAILED,
          'Type the organization’s name exactly to confirm.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const clientIds = org.applications.map((a) => a.clientId);
      const grants = await this.sessions.revokeClients(clientIds, undefined, tx);
      await tx.organization.delete({ where: { id: organizationId } });
      return { name: org.name, applications: clientIds.length, grants };
    });
  }

  /** The export's head: everything but the audit log, which is streamed (`auditEvents`). */
  async exportHead(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      include: {
        applications: { orderBy: { createdAt: 'asc' } },
        domains: { orderBy: { createdAt: 'asc' } },
        invitations: {
          where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
        },
      },
    });
    const users = await this.prisma.organizationUser.findMany({
      where: { organizationId },
      orderBy: { firstSeenAt: 'asc' },
      select: { subject: true, firstSeenAt: true, lastSeenAt: true, blockedAt: true },
    });
    return {
      format: 'authora.organization-export.v1',
      exportedAt: new Date(),
      organization: { id: org.id, name: org.name, slug: org.slug, createdAt: org.createdAt },
      applications: org.applications.map(toApplicationView),
      members: await this.team.listMembers(organizationId),
      invitations: org.invitations,
      domains: org.domains.map(toDomainView),
      users,
    };
  }

  /** The audit log, oldest first; actors appear as their pairwise subject for this org. */
  auditEvents(organizationId: string) {
    return inBatches(async (after?: { id: string; occurredAt: Date }) => {
      const rows = await this.prisma.auditEvent.findMany({
        where: {
          organizationId,
          ...(after
            ? {
                OR: [
                  { occurredAt: { gt: after.occurredAt } },
                  { occurredAt: after.occurredAt, id: { gt: after.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: BATCH,
      });
      return rows.map(({ organizationId: _org, actorUserId, ...e }) => ({
        ...e,
        actor: actorUserId ? this.oidc.subjectFor(organizationId, actorUserId) : null,
      }));
    });
  }
}
