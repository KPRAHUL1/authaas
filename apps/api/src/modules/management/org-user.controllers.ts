import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { orgUserQuerySchema } from '@authaas/shared';
import type { Request } from 'express';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { AuditService } from '../audit/index.js';
import { StepUpService } from '../identity/index.js';
import { WebhookService } from '../webhooks/index.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { OrgUserService } from './org-user.service.js';
import { atLeast, RequireRole, RolesGuard } from './permissions.js';

const orgId = (req: Request) => req.membership!.organizationId;

/**
 * End users of one organization, addressed by pairwise subject (ADR 0010). Everyone in the
 * organization can search and read; revoking, blocking and removing need an admin or owner
 * and a fresh passkey check. None of these touch the user's global identity.
 */
@Controller('v1/organizations/:orgId/users')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class OrgUsersController {
  constructor(
    private readonly users: OrgUserService,
    private readonly stepUp: StepUpService,
    private readonly audit: AuditService,
    private readonly webhooks: WebhookService,
  ) {}

  @Get()
  list(@Req() req: Request, @Query() query: unknown) {
    return this.users.list(orgId(req), parse(orgUserQuerySchema, query));
  }

  /** End-user IP addresses and user agents are personal data: admins and owners only. */
  @Get(':sub')
  get(@Req() req: Request, @Param('sub') sub: string) {
    return this.users.get(orgId(req), sub, atLeast(req.membership!.role, 'ADMIN'));
  }

  /** Signs the user out of this organization's apps (grants, refresh and access tokens). */
  @Post(':sub/revoke')
  @RequireRole('ADMIN')
  @HttpCode(200)
  async revoke(@Req() req: Request, @Param('sub') sub: string) {
    await this.guard(req, sub);
    const grants = await this.users.revoke(orgId(req), sub);
    await this.record(req, 'org_user.revoked', sub, { grants });
    this.webhooks.emit(orgId(req), 'org_user.revoked', { subject: sub, revokedGrants: grants });
    return { revokedGrants: grants };
  }

  @Post(':sub/block')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async block(@Req() req: Request, @Param('sub') sub: string) {
    await this.guard(req, sub);
    await this.users.setBlocked(orgId(req), sub, true);
    await this.record(req, 'org_user.blocked', sub);
    this.webhooks.emit(orgId(req), 'org_user.blocked', { subject: sub });
  }

  @Post(':sub/unblock')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async unblock(@Req() req: Request, @Param('sub') sub: string) {
    await this.guard(req, sub);
    await this.users.setBlocked(orgId(req), sub, false);
    await this.record(req, 'org_user.unblocked', sub);
    this.webhooks.emit(orgId(req), 'org_user.unblocked', { subject: sub });
  }

  /** "Remove from this organization": revoke, delete its consents, block. Not a deletion. */
  @Delete(':sub')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('sub') sub: string) {
    await this.guard(req, sub);
    const consents = await this.users.remove(orgId(req), sub);
    await this.record(req, 'org_user.removed', sub, { consents });
  }

  /** Unknown subjects are 404 before a passkey check is asked for. */
  private async guard(req: Request, sub: string) {
    await this.users.assertExists(orgId(req), sub);
    await this.stepUp.require(req.auth!.userId, req.auth!.tokenId);
  }

  private record(req: Request, action: string, sub: string, metadata = {}) {
    return this.audit.record({
      action,
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'user',
      targetId: sub,
      metadata,
      meta: requestMeta(req),
    });
  }
}
