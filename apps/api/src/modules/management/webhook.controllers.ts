import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  createWebhookSchema,
  updateWebhookSchema,
  webhookDeliveryQuerySchema,
} from '@authaas/shared';
import type { Request } from 'express';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { AuditService } from '../audit/index.js';
import { WebhookService } from '../webhooks/index.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RequireRole, RolesGuard } from './permissions.js';

const orgId = (req: Request) => req.membership!.organizationId;

/** Organization webhook endpoints and delivery logs. */
@Controller('v1/organizations/:orgId/webhooks')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhookService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Req() req: Request) {
    return this.webhooks.list(orgId(req));
  }

  @Post()
  @RequireRole('ADMIN')
  async create(@Req() req: Request, @Body() body: unknown) {
    const endpoint = await this.webhooks.create(orgId(req), parse(createWebhookSchema, body));
    await this.audit.record({
      action: 'webhook.created',
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'webhook',
      targetId: endpoint.id,
      meta: requestMeta(req),
    });
    return endpoint;
  }

  @Get(':id')
  get(@Req() req: Request, @Param('id') id: string) {
    return this.webhooks.get(orgId(req), id);
  }

  @Patch(':id')
  @RequireRole('ADMIN')
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const endpoint = await this.webhooks.update(orgId(req), id, parse(updateWebhookSchema, body));
    await this.audit.record({
      action: 'webhook.updated',
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'webhook',
      targetId: id,
      meta: requestMeta(req),
    });
    return endpoint;
  }

  @Delete(':id')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.webhooks.remove(orgId(req), id);
    await this.audit.record({
      action: 'webhook.deleted',
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'webhook',
      targetId: id,
      meta: requestMeta(req),
    });
  }

  @Post(':id/secret')
  @RequireRole('ADMIN')
  @HttpCode(200)
  async rotateSecret(@Req() req: Request, @Param('id') id: string) {
    const result = await this.webhooks.rotateSecret(orgId(req), id);
    await this.audit.record({
      action: 'webhook.secret_rotated',
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'webhook',
      targetId: id,
      meta: requestMeta(req),
    });
    return result;
  }

  @Get(':id/deliveries')
  deliveries(@Req() req: Request, @Param('id') id: string, @Query() query: unknown) {
    return this.webhooks.listDeliveries(orgId(req), id, parse(webhookDeliveryQuerySchema, query));
  }
}
