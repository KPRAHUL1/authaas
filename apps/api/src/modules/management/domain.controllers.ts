import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { addDomainSchema } from '@authaas/shared';
import type { Request } from 'express';
import { AppError } from '../../common/errors.js';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { AuditService } from '../audit/index.js';
import { StepUpService } from '../identity/index.js';
import { DomainService, toDomainView } from './domain.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RequireRole, RolesGuard } from './permissions.js';

const orgId = (req: Request) => req.membership!.organizationId;

/**
 * Domains an organization proves it controls, for its https API identifiers (ADR 0009).
 * Adding and removing one needs a fresh passkey check (step-up); verifying is proven by DNS.
 */
@Controller('v1/organizations/:orgId/domains')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class DomainsController {
  constructor(
    private readonly domains: DomainService,
    private readonly stepUp: StepUpService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    return (await this.domains.list(orgId(req))).map(toDomainView);
  }

  @RequireRole('ADMIN')
  @Post()
  async add(@Req() req: Request, @Body() body: unknown) {
    const { domain } = parse(addDomainSchema, body);
    await this.stepUp.require(req.auth!.userId, req.auth!.tokenId);
    const d = await this.domains.add(orgId(req), domain);
    await this.record(req, 'domain.added', d.id, d.domain);
    return toDomainView(d);
  }

  /** Looks up the TXT record. Rate-limited per organization: each call is a DNS query. */
  @RequireRole('ADMIN')
  @Post(':id/verify')
  @HttpCode(200)
  async verify(@Req() req: Request, @Param('id') id: string) {
    const current = await this.domains.get(orgId(req), id);
    await this.limiter.consume({
      name: 'domain:verify',
      key: orgId(req),
      max: 20,
      windowSeconds: 600,
    });
    let d;
    try {
      d = await this.domains.verify(orgId(req), id);
    } catch (err) {
      // Failed attempts are audited too: repeated failures on a name can mean a takeover attempt.
      const reason = err instanceof AppError ? err.code : 'error';
      await this.record(req, 'domain.verified', current.id, current.domain, 'FAILURE', reason);
      throw err;
    }
    if (!current.verifiedAt) await this.record(req, 'domain.verified', d.id, d.domain);
    return toDomainView(d);
  }

  @RequireRole('ADMIN')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.domains.get(orgId(req), id); // not found before asking for a passkey check
    await this.stepUp.require(req.auth!.userId, req.auth!.tokenId);
    const d = await this.domains.remove(orgId(req), id);
    await this.record(req, 'domain.removed', d.id, d.domain);
  }

  private record(
    req: Request,
    action: string,
    id: string,
    domain: string,
    outcome: 'SUCCESS' | 'FAILURE' = 'SUCCESS',
    reason?: string,
  ) {
    return this.audit.record({
      action,
      outcome,
      organizationId: orgId(req),
      actorUserId: req.auth!.userId,
      targetType: 'domain',
      targetId: id,
      metadata: reason ? { domain, reason } : { domain },
      meta: requestMeta(req),
    });
  }
}
