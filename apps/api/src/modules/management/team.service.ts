import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MemberRole } from '@authaas/db';
import { ErrorCodes } from '@authaas/shared';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { randomToken, sha256 } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { NotificationService } from '../notifications/index.js';
import { atLeast } from './permissions.js';

const INVITE_TTL_DAYS = 7;
/** Owner-count checks must not race: two concurrent demotions cannot both pass. */
const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;

const denied = (message: string) =>
  new AppError(ErrorCodes.FORBIDDEN, message, HttpStatus.FORBIDDEN);
const invalidInvite = () =>
  new AppError(
    ErrorCodes.NOT_FOUND,
    'This invitation is invalid, expired or already used.',
    HttpStatus.NOT_FOUND,
  );

export interface Actor {
  userId: string;
  role: MemberRole;
}

/**
 * Organization members and invitations. Rules beyond the route's minimum role:
 * - only owners grant, change or remove the OWNER role
 * - an organization always keeps at least one owner
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async listMembers(organizationId: string) {
    const rows = await this.prisma.membership.findMany({
      where: { organizationId },
      include: {
        user: {
          select: {
            displayName: true,
            contacts: { where: { type: 'EMAIL' }, take: 1, select: { value: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({
      id: m.id,
      userId: m.userId,
      displayName: m.user.displayName,
      email: m.user.contacts[0]?.value ?? null,
      role: m.role,
      joinedAt: m.createdAt,
    }));
  }

  async changeRole(organizationId: string, actor: Actor, membershipId: string, role: MemberRole) {
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.membership.findFirst({ where: { id: membershipId, organizationId } });
      if (!target) throw AppError.notFound('Member');
      if ((target.role === 'OWNER' || role === 'OWNER') && actor.role !== 'OWNER') {
        throw denied('Only an owner can grant or change the owner role.');
      }
      if (target.role === 'OWNER' && role !== 'OWNER')
        await this.assertAnotherOwner(tx, organizationId);
      return tx.membership.update({ where: { id: target.id }, data: { role } });
    }, SERIALIZABLE);
  }

  /** Removing yourself (leaving) is always allowed except for the last owner. */
  async removeMember(organizationId: string, actor: Actor, membershipId: string) {
    await this.prisma.$transaction(async (tx) => {
      const target = await tx.membership.findFirst({ where: { id: membershipId, organizationId } });
      if (!target) throw AppError.notFound('Member');
      const self = target.userId === actor.userId;
      if (!self && !atLeast(actor.role, 'ADMIN')) throw AppError.forbidden();
      if (!self && target.role === 'OWNER' && actor.role !== 'OWNER') {
        throw denied('Only an owner can remove another owner.');
      }
      if (target.role === 'OWNER') await this.assertAnotherOwner(tx, organizationId);
      await tx.membership.delete({ where: { id: target.id } });
    }, SERIALIZABLE);
  }

  async invite(organizationId: string, actor: Actor, email: string, role: MemberRole) {
    if (role === 'OWNER' && actor.role !== 'OWNER') {
      throw denied('Only an owner can invite another owner.');
    }
    const alreadyMember = await this.prisma.membership.findFirst({
      where: {
        organizationId,
        user: { contacts: { some: { type: 'EMAIL', value: email } } },
      },
    });
    if (alreadyMember) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'This person is already a member.',
        HttpStatus.CONFLICT,
      );
    }
    const token = randomToken(32);
    const invitation = await this.prisma.invitation.create({
      data: {
        organizationId,
        email,
        role,
        tokenHash: sha256(token),
        invitedById: actor.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
      },
      include: { organization: { select: { name: true } } },
    });
    const link = `${this.env.PORTAL_ORIGIN}/invitations/accept?token=${token}`;
    await this.notifications.send(
      'EMAIL',
      email,
      `You're invited to ${invitation.organization.name} on AuthaaS`,
      `You have been invited to join ${invitation.organization.name} as ${role.toLowerCase()}.\n\n` +
        `Accept within ${INVITE_TTL_DAYS} days: ${link}\n\n` +
        `To accept, sign in to AuthaaS with an account that has ${email} as a verified email.`,
    );
    return invitation;
  }

  listInvitations(organizationId: string) {
    return this.prisma.invitation.findMany({
      where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeInvitation(organizationId: string, invitationId: string) {
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, organizationId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw AppError.notFound('Invitation');
  }

  /** Accepts once, only for a user whose verified emails include the invited address. */
  async accept(userId: string, token: string) {
    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.invitation.findUnique({
        where: { tokenHash: sha256(token) },
        include: { organization: { select: { id: true, name: true, status: true } } },
      });
      if (
        !invitation ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= new Date() ||
        invitation.organization.status !== 'ACTIVE'
      ) {
        throw invalidInvite();
      }
      const owns = await tx.verifiedContact.findFirst({
        where: { userId, type: 'EMAIL', value: invitation.email },
      });
      if (!owns) {
        throw denied(
          'This invitation was sent to a different email. Add and verify that email in your account, then try again.',
        );
      }
      // Atomic single use: only one concurrent request can flip acceptedAt.
      const { count } = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null },
        data: { acceptedAt: new Date(), acceptedById: userId },
      });
      if (count !== 1) throw invalidInvite();
      const existing = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId } },
      });
      if (existing) {
        throw new AppError(ErrorCodes.CONFLICT, 'You are already a member.', HttpStatus.CONFLICT);
      }
      await tx.membership.create({
        data: { organizationId: invitation.organizationId, userId, role: invitation.role },
      });
      return {
        organization: { id: invitation.organization.id, name: invitation.organization.name },
        role: invitation.role,
        invitationId: invitation.id,
      };
    });
  }

  private async assertAnotherOwner(tx: Pick<PrismaService, 'membership'>, organizationId: string) {
    const owners = await tx.membership.count({ where: { organizationId, role: 'OWNER' } });
    if (owners <= 1) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'An organization needs at least one owner. Make someone else an owner first.',
        HttpStatus.CONFLICT,
      );
    }
  }
}
