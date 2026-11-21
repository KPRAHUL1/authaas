import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { ConsentService } from '../consent/index.js';
import { AccessRevocationService } from '../identity/index.js';
import { NotificationService } from '../notifications/index.js';
import { SessionService } from '../oidc/index.js';
import { inBatches } from './json-export.js';

/** The last-owner check must not race a concurrent demotion or another deletion. */
const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;
const BATCH = 500;

/** An end user's own account: deleting it and downloading their data (ADR 0010). */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly consents: ConsentService,
    private readonly revocation: AccessRevocationService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * Deletes the global identity: passkeys, contacts, recovery codes and requests, consents,
   * memberships, pairwise organization records (cascades from the user row), and every
   * provider session, grant, token and code. Refused while the user is the last owner of an
   * organization. Verified email addresses are told afterwards.
   */
  async deleteAccount(userId: string) {
    const emails = (
      await this.prisma.verifiedContact.findMany({
        where: { userId, type: 'EMAIL' },
        select: { value: true },
      })
    ).map((c) => c.value);
    const summary = await this.prisma.$transaction(async (tx) => {
      const owned = await tx.membership.findMany({
        where: { userId, role: 'OWNER' },
        select: { organization: { select: { id: true, name: true } } },
      });
      const sole: string[] = [];
      for (const { organization } of owned) {
        const owners = await tx.membership.count({
          where: { organizationId: organization.id, role: 'OWNER' },
        });
        if (owners <= 1) sole.push(organization.name);
      }
      if (sole.length) {
        throw new AppError(
          ErrorCodes.LAST_OWNER,
          `You are the only owner of ${sole.join(', ')}. Make someone else an owner, or ` +
            'delete the organization, before deleting your account.',
          HttpStatus.CONFLICT,
          { organizations: sole },
        );
      }
      const counts = {
        organizations: await tx.organizationUser.count({ where: { userId } }),
        memberships: await tx.membership.count({ where: { userId } }),
      };
      await this.sessions.revokeAccount(userId, tx);
      await tx.user.delete({ where: { id: userId } });
      return counts;
    }, SERIALIZABLE);
    // Already-issued portal tokens fail the user lookup; this also ends step-ups.
    await this.revocation.revokeAll(userId);
    await Promise.all(
      emails.map((to) =>
        this.notifications
          .send(
            'EMAIL',
            to,
            'Your Authora account was deleted',
            'Your Authora account and its passkeys, recovery methods, connected apps and ' +
              'sessions were deleted. Apps you signed in to with Authora can no longer sign you ' +
              'in with that account. If you did not do this, contact support immediately.',
          )
          .catch((err: unknown) => this.logger.error({ err }, 'Deletion notice failed')),
      ),
    );
    return summary;
  }

  /** The export's head: everything but the user's own audit trail (`activity`, streamed). */
  async exportHead(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        passkeys: {
          select: {
            id: true,
            label: true,
            deviceType: true,
            backedUp: true,
            createdAt: true,
            lastUsedAt: true,
            revokedAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        contacts: {
          select: { type: true, value: true, verifiedAt: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
        recoveryCodes: { select: { usedAt: true, createdAt: true } },
        recoveries: {
          select: {
            channel: true,
            createdAt: true,
            availableAt: true,
            expiresAt: true,
            completedAt: true,
            cancelledAt: true,
            cancelReason: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        memberships: {
          select: { role: true, createdAt: true, organization: { select: { name: true } } },
        },
        organizations: {
          select: {
            subject: true,
            firstSeenAt: true,
            lastSeenAt: true,
            blockedAt: true,
            organization: { select: { name: true } },
          },
        },
      },
    });
    return {
      format: 'authora.account-export.v1',
      exportedAt: new Date(),
      account: { id: user.id, displayName: user.displayName, createdAt: user.createdAt },
      passkeys: user.passkeys,
      contacts: user.contacts,
      recoveryCodes: {
        total: user.recoveryCodes.length,
        remaining: user.recoveryCodes.filter((c) => !c.usedAt).length,
        generatedAt: user.recoveryCodes[0]?.createdAt ?? null,
      },
      recoveryRequests: user.recoveries,
      memberships: user.memberships.map((m) => ({
        organization: m.organization.name,
        role: m.role,
        joinedAt: m.createdAt,
      })),
      /** The identifier (`sub`) each organization's apps know you by. */
      organizations: user.organizations.map((o) => ({
        organization: o.organization.name,
        subject: o.subject,
        firstSeenAt: o.firstSeenAt,
        lastSeenAt: o.lastSeenAt,
        blockedAt: o.blockedAt,
      })),
      consents: await this.consents.list(userId),
      sessions: await this.sessions.list(userId),
    };
  }

  /** Security and account events the user performed, oldest first. */
  activity(userId: string) {
    return inBatches(async (after?: { id: string; occurredAt: Date }) =>
      this.prisma.auditEvent.findMany({
        where: {
          actorUserId: userId,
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
        select: {
          id: true,
          occurredAt: true,
          action: true,
          outcome: true,
          ip: true,
          userAgent: true,
        },
      }),
    );
  }
}
