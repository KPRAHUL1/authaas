import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { acceptInvitationSchema, changeRoleSchema, inviteMemberSchema } from '@authaas/shared';
import type { Request } from 'express';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { AuditService } from '../audit/index.js';
import { StepUpService } from '../identity/index.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RequireRole, RolesGuard } from './permissions.js';
import { TeamService, type Actor } from './team.service.js';

const actor = (req: Request): Actor => ({ userId: req.auth!.userId, role: req.membership!.role });
const orgId = (req: Request) => req.membership!.organizationId;

/**
 * Members and invitations of one organization. Granting admin or owner rights (inviting with
 * those roles, changing any role) needs a fresh passkey check (step-up).
 */
@Controller('v1/organizations/:orgId')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class TeamController {
  constructor(
    private readonly team: TeamService,
    private readonly stepUp: StepUpService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get('members')
  members(@Req() req: Request) {
    return this.team.listMembers(orgId(req));
  }

  @Patch('members/:id')
  @RequireRole('ADMIN')
  async changeRole(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { role } = parse(changeRoleSchema, body);
    await this.stepUp.require(req.auth!.userId, req.auth!.tokenId);
    const m = await this.team.changeRole(orgId(req), actor(req), id, role);
    await this.record(req, 'member.role_changed', 'membership', id, { role });
    return { id: m.id, role: m.role };
  }

  /** Admins remove others; anyone may leave (except the last owner). */
  @Delete('members/:id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.team.removeMember(orgId(req), actor(req), id);
    await this.record(req, 'member.removed', 'membership', id);
  }

  @Get('invitations')
  @RequireRole('ADMIN')
  invitations(@Req() req: Request) {
    return this.team.listInvitations(orgId(req));
  }

  @Post('invitations')
  @RequireRole('ADMIN')
  async invite(@Req() req: Request, @Body() body: unknown) {
    const { email, role } = parse(inviteMemberSchema, body);
    if (role !== 'MEMBER') await this.stepUp.require(req.auth!.userId, req.auth!.tokenId);
    await this.limiter.consume({ name: 'invite', key: orgId(req), max: 50, windowSeconds: 3600 });
    const inv = await this.team.invite(orgId(req), actor(req), email, role);
    await this.record(req, 'invitation.created', 'invitation', inv.id, { role });
    return { id: inv.id, email: inv.email, role: inv.role, expiresAt: inv.expiresAt };
  }

  @Delete('invitations/:id')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async revoke(@Req() req: Request, @Param('id') id: string) {
    await this.team.revokeInvitation(orgId(req), id);
    await this.record(req, 'invitation.revoked', 'invitation', id);
  }

  private record(
    req: Request,
    action: string,
    targetType: string,
    targetId: string,
    metadata = {},
  ) {
    return this.audit.record({
      action,
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType,
      targetId,
      metadata,
      meta: requestMeta(req),
    });
  }
}

/** Accepting is not org-scoped: the invitee is not a member yet. */
@Controller('v1/invitations')
@UseGuards(AccessTokenGuard)
export class InvitationsController {
  constructor(
    private readonly team: TeamService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('accept')
  @HttpCode(200)
  async accept(@Req() req: Request, @Body() body: unknown) {
    const { token } = parse(acceptInvitationSchema, body);
    const userId = req.auth!.userId;
    await this.limiter.consume({ name: 'invite:accept', key: userId, max: 10, windowSeconds: 600 });
    const result = await this.team.accept(userId, token);
    await this.audit.record({
      action: 'invitation.accepted',
      outcome: 'SUCCESS',
      organizationId: result.organization.id,
      actorUserId: userId,
      targetType: 'invitation',
      targetId: result.invitationId,
      metadata: { role: result.role },
      meta: requestMeta(req),
    });
    return { organization: result.organization, role: result.role };
  }
}
