import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { resolveRiskEventSchema, riskEventQuerySchema } from '@authaas/shared';
import type { Request } from 'express';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { AuditService } from '../audit/index.js';
import { RiskService } from '../risk/index.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RequireRole, RolesGuard } from './permissions.js';

const orgId = (req: Request) => req.membership!.organizationId;

/** Organization risk review queue, addressed without leaking global user IDs. */
@Controller('v1/organizations/:orgId/risk-events')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class RiskController {
  constructor(
    private readonly risk: RiskService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Req() req: Request, @Query() query: unknown) {
    return this.risk.listOrgEvents(orgId(req), parse(riskEventQuerySchema, query));
  }

  @Post(':id/resolve')
  @RequireRole('ADMIN')
  @HttpCode(200)
  async resolve(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { note } = parse(resolveRiskEventSchema, body);
    const updated = await this.risk.resolveOrgEvent(orgId(req), id, req.auth!.userId, note);
    await this.audit.record({
      action: 'risk_event.resolved',
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'risk_event',
      targetId: id,
      meta: requestMeta(req),
    });
    return updated;
  }
}
