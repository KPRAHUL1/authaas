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
  createApplicationSchema,
  createOrganizationSchema,
  otpCodeSchema,
  startContactVerificationSchema,
  updateApplicationSchema,
} from '@authaas/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { AuditService } from '../audit/index.js';
import { ConsentService } from '../consent/index.js';
import { OtpService, UserService } from '../identity/index.js';
import { ApplicationService, toApplicationView } from './application.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RequireRole, RolesGuard } from './permissions.js';

const userId = (req: Request) => req.auth!.userId;
const orgId = (req: Request) => req.membership!.organizationId;

const slugify = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'org'
  }-${randomToken(4)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`;

interface SessionPayload {
  loginTs?: number;
  authorizations?: Record<string, { grantId?: string }>;
}

// ─── Current user ────────────────────────────────────────────────────────────

@Controller('v1/me')
@UseGuards(AccessTokenGuard)
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserService,
    private readonly otp: OtpService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly consents: ConsentService,
  ) {}

  @Get()
  async me(@Req() req: Request) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId(req) },
      include: { memberships: { include: { organization: true }, orderBy: { createdAt: 'asc' } } },
    });
    return {
      id: user.id,
      displayName: user.displayName,
      createdAt: user.createdAt,
      memberships: user.memberships
        .filter((m) => !m.organization.isPlatform)
        .map((m) => ({
          role: m.role,
          organization: {
            id: m.organization.id,
            name: m.organization.name,
            slug: m.organization.slug,
          },
        })),
    };
  }

  @Get('passkeys')
  passkeys(@Req() req: Request) {
    return this.users.listPasskeys(userId(req));
  }

  @Delete('passkeys/:id')
  @HttpCode(204)
  async revokePasskey(@Req() req: Request, @Param('id') id: string) {
    await this.users.revokePasskey(userId(req), id);
    await this.audit.record({
      action: 'passkey.revoked',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'passkey',
      targetId: id,
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(userId(req), 'A passkey was removed from your account.');
  }

  @Get('contacts')
  contacts(@Req() req: Request) {
    return this.users.listContacts(userId(req));
  }

  @Post('contacts/start')
  @HttpCode(202)
  async startContact(@Req() req: Request, @Body() body: unknown) {
    const target = parse(startContactVerificationSchema, body);
    this.otp.assertDeliverable(target.type);
    await this.limiter.consume(
      { name: 'otp:send:user', key: userId(req), max: 5, windowSeconds: 600 },
      { name: 'otp:send:target', key: target.value, max: 3, windowSeconds: 600 },
    );
    await this.otp.send(
      `me-contact:${userId(req)}`,
      { ...target, userId: userId(req) },
      'verification',
    );
    return { sent: true };
  }

  @Post('contacts/verify')
  @HttpCode(200)
  async verifyContact(@Req() req: Request, @Body() body: unknown) {
    const { code } = parse(otpCodeSchema, body);
    const target = await this.otp.verify(`me-contact:${userId(req)}`, code);
    const contact = await this.users.addVerifiedContact(userId(req), target.type, target.value);
    await this.audit.record({
      action: 'user.contact_verified',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'contact',
      targetId: contact.id,
      meta: requestMeta(req),
    });
    return {
      id: contact.id,
      type: contact.type,
      value: contact.value,
      verifiedAt: contact.verifiedAt,
    };
  }

  @Delete('contacts/:id')
  @HttpCode(204)
  async removeContact(@Req() req: Request, @Param('id') id: string) {
    await this.users.removeContact(userId(req), id);
    await this.audit.record({
      action: 'user.contact_removed',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'contact',
      targetId: id,
      meta: requestMeta(req),
    });
  }

  /** Sign-in sessions at the auth domain, with the applications each one is signed in to. */
  /** Applications the user has allowed to access their account. */
  @Get('consents')
  consentList(@Req() req: Request) {
    return this.consents.list(userId(req));
  }

  /** Withdraws access: deletes the consent and every grant and token issued to that app. */
  @Delete('consents/:clientId')
  @HttpCode(204)
  async revokeConsent(@Req() req: Request, @Param('clientId') clientId: string) {
    if (!(await this.consents.revoke(userId(req), clientId))) throw AppError.notFound('Consent');
    await this.audit.record({
      action: 'consent.revoked',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'application',
      targetId: clientId,
      meta: requestMeta(req),
    });
  }

  @Get('sessions')
  async sessions(@Req() req: Request) {
    const rows = await this.prisma.oidcPayload.findMany({
      where: { type: 'Session', accountId: userId(req), expiresAt: { gt: new Date() } },
    });
    const clientIds = [
      ...new Set(
        rows.flatMap((r) => Object.keys((r.payload as SessionPayload).authorizations ?? {})),
      ),
    ];
    const apps = await this.prisma.application.findMany({
      where: { clientId: { in: clientIds } },
      select: { clientId: true, name: true },
    });
    const names = new Map(apps.map((a) => [a.clientId, a.name]));
    return rows.map((r) => {
      const payload = r.payload as SessionPayload;
      return {
        id: r.id,
        signedInAt: payload.loginTs ? new Date(payload.loginTs * 1000) : null,
        expiresAt: r.expiresAt,
        applications: Object.keys(payload.authorizations ?? {}).map(
          (c) => names.get(c) ?? 'Deleted application',
        ),
      };
    });
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(@Req() req: Request, @Param('id') id: string) {
    const row = await this.prisma.oidcPayload.findUnique({
      where: { id_type: { id, type: 'Session' } },
    });
    if (!row || row.accountId !== userId(req)) throw AppError.notFound('Session');
    const grantIds = Object.values((row.payload as SessionPayload).authorizations ?? {})
      .map((a) => a.grantId)
      .filter((g): g is string => Boolean(g));
    await this.prisma.$transaction([
      this.prisma.oidcPayload.deleteMany({ where: { grantId: { in: grantIds } } }),
      this.prisma.oidcPayload.delete({ where: { id_type: { id, type: 'Session' } } }),
    ]);
    await this.audit.record({
      action: 'session.revoked',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'session',
      targetId: id,
      meta: requestMeta(req),
    });
  }
}

// ─── Organizations ───────────────────────────────────────────────────────────

@Controller('v1/organizations')
@UseGuards(AccessTokenGuard)
export class OrganizationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  async create(@Req() req: Request, @Body() body: unknown) {
    const { name } = parse(createOrganizationSchema, body);
    const org = await this.prisma.organization.create({
      data: {
        name,
        slug: slugify(name),
        memberships: { create: { userId: userId(req), role: 'OWNER' } },
      },
    });
    await this.audit.record({
      action: 'organization.created',
      outcome: 'SUCCESS',
      organizationId: org.id,
      actorUserId: userId(req),
      meta: requestMeta(req),
    });
    return { id: org.id, name: org.name, slug: org.slug, createdAt: org.createdAt };
  }

  @Get(':orgId')
  @UseGuards(OrgMemberGuard)
  async get(@Req() req: Request) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId(req) } });
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      role: req.membership!.role,
      createdAt: org.createdAt,
    };
  }

  @Get(':orgId/users')
  @UseGuards(OrgMemberGuard)
  async users(@Req() req: Request) {
    const rows = await this.prisma.organizationUser.findMany({
      where: { organizationId: orgId(req) },
      orderBy: { lastSeenAt: 'desc' },
      take: 200,
      select: { subject: true, firstSeenAt: true, lastSeenAt: true },
    });
    return rows;
  }

  @Get(':orgId/audit-events')
  @UseGuards(OrgMemberGuard)
  async auditEvents(@Req() req: Request, @Query('before') before?: string) {
    const cursor = before ? z.coerce.date().safeParse(before) : undefined;
    return this.prisma.auditEvent.findMany({
      where: {
        organizationId: orgId(req),
        ...(cursor?.success ? { occurredAt: { lt: cursor.data } } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: 50,
      select: {
        id: true,
        occurredAt: true,
        action: true,
        outcome: true,
        targetType: true,
        targetId: true,
        ip: true,
      },
    });
  }
}

// ─── Applications ────────────────────────────────────────────────────────────

@Controller('v1/organizations/:orgId/applications')
@UseGuards(AccessTokenGuard, OrgMemberGuard, RolesGuard)
export class ApplicationsController {
  constructor(
    private readonly apps: ApplicationService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    return (await this.apps.list(orgId(req))).map(toApplicationView);
  }

  @RequireRole('ADMIN')
  @Post()
  async create(@Req() req: Request, @Body() body: unknown) {
    const { app, clientSecret } = await this.apps.create(
      orgId(req),
      parse(createApplicationSchema, body),
    );
    await this.record(req, 'application.created', app.id);
    return { ...toApplicationView(app), clientSecret };
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id') id: string) {
    return toApplicationView(await this.apps.get(orgId(req), id));
  }

  @RequireRole('ADMIN')
  @Patch(':id')
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const app = await this.apps.update(orgId(req), id, parse(updateApplicationSchema, body));
    await this.record(req, 'application.updated', app.id);
    return toApplicationView(app);
  }

  @RequireRole('ADMIN')
  @Post(':id/rotate-secret')
  @HttpCode(200)
  async rotateSecret(@Req() req: Request, @Param('id') id: string) {
    const { app, clientSecret } = await this.apps.rotateSecret(orgId(req), id);
    await this.record(req, 'application.secret_rotated', app.id);
    return { ...toApplicationView(app), clientSecret };
  }

  @RequireRole('ADMIN')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.apps.remove(orgId(req), id);
    await this.record(req, 'application.deleted', id);
  }

  private record(req: Request, action: string, id: string) {
    return this.audit.record({
      action,
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: userId(req),
      targetType: 'application',
      targetId: id,
      meta: requestMeta(req),
    });
  }
}
