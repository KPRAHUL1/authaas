import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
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
  ErrorCodes,
  otpCodeSchema,
  renamePasskeySchema,
  startContactVerificationSchema,
  stepUpRedeemSchema,
  stepUpStartSchema,
  trySignInExchangeSchema,
  updateApplicationSchema,
} from '@authaas/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { AuditService } from '../audit/index.js';
import { ConsentService } from '../consent/index.js';
import {
  AccessRevocationService,
  OtpService,
  RecoveryService,
  StepUpService,
  UserService,
} from '../identity/index.js';
import { OidcService } from '../oidc/index.js';
import { ApplicationService, toApplicationView } from './application.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { atLeast, RequireRole, RolesGuard } from './permissions.js';

const userId = (req: Request) => req.auth!.userId;
const tokenId = (req: Request) => req.auth!.tokenId;
const UUID = /^[0-9a-f-]{36}$/i;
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
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly users: UserService,
    private readonly otp: OtpService,
    private readonly stepUp: StepUpService,
    private readonly recovery: RecoveryService,
    private readonly revocation: AccessRevocationService,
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

  // Passkeys and recovery methods change only after a fresh passkey verification (step-up).
  // WebAuthn runs on the auth domain (see ADR 0004), so the portal sends the browser there.

  @Get('step-up')
  async stepUpStatus(@Req() req: Request) {
    return { verifiedUntil: await this.stepUp.verifiedUntil(userId(req), tokenId(req)) };
  }

  /**
   * Starts a step-up (or add-a-passkey) ceremony; the portal redirects the browser to `url`.
   * `context` is the portal's view of the browser (this request comes from the portal server).
   */
  @Post('step-up')
  @HttpCode(201)
  async startStepUp(@Req() req: Request, @Body() body: unknown) {
    const { purpose, context } = parse(stepUpStartSchema, body);
    if (!tokenId(req)) throw AppError.unauthenticated();
    await this.limiter.consume({
      name: 'stepup:start',
      key: userId(req),
      max: 10,
      windowSeconds: 600,
    });
    const id = await this.stepUp.createCeremony({
      userId: userId(req),
      sessionId: tokenId(req)!,
      purpose,
      requestedAt: Date.now(),
      ip: context?.ip,
      userAgent: context?.userAgent,
    });
    return { url: `${this.env.AUTH_ORIGIN}/account/verify/${id}` };
  }

  /** The portal redeems the code a successful ceremony sent its browser back with. */
  @Post('step-up/redeem')
  @HttpCode(200)
  async redeemStepUp(@Req() req: Request, @Body() body: unknown) {
    const { code } = parse(stepUpRedeemSchema, body);
    if (!(await this.stepUp.redeemCode(code, userId(req), tokenId(req) ?? ''))) {
      await this.audit.record({
        action: 'auth.step_up',
        outcome: 'FAILURE',
        actorUserId: userId(req),
        metadata: { reason: 'redeem_mismatch' },
        meta: requestMeta(req),
      });
      throw new AppError(
        ErrorCodes.INTERACTION_EXPIRED,
        'This verification expired or was started from another browser. Please try again.',
      );
    }
    return { verifiedUntil: await this.stepUp.verifiedUntil(userId(req), tokenId(req)) };
  }

  @Get('passkeys')
  passkeys(@Req() req: Request) {
    return this.users.listPasskeys(userId(req));
  }

  @Patch('passkeys/:id')
  @HttpCode(204)
  async renamePasskey(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { label } = parse(renamePasskeySchema, body);
    if (!UUID.test(id)) throw AppError.notFound('Passkey');
    await this.users.renamePasskey(userId(req), id, label);
    await this.audit.record({
      action: 'passkey.renamed',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      targetType: 'passkey',
      targetId: id,
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(userId(req), `A passkey was renamed to “${label}”.`);
  }

  @Delete('passkeys/:id')
  @HttpCode(204)
  async revokePasskey(@Req() req: Request, @Param('id') id: string) {
    await this.stepUp.require(userId(req), tokenId(req));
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
    await this.stepUp.require(userId(req), tokenId(req));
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
    await this.stepUp.require(userId(req), tokenId(req));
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
    await this.users.notifySecurityEvent(
      userId(req),
      `${contact.value} was added as a recovery method for your account.`,
    );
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
    await this.stepUp.require(userId(req), tokenId(req));
    if (!UUID.test(id)) throw AppError.notFound('Recovery method');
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

  @Get('recovery-codes')
  recoveryCodes(@Req() req: Request) {
    return this.recovery.codeStatus(userId(req));
  }

  /** Returns a new set of 10 codes exactly once; the previous set stops working. */
  @Post('recovery-codes')
  @HttpCode(201)
  async generateRecoveryCodes(@Req() req: Request) {
    await this.stepUp.require(userId(req), tokenId(req));
    const codes = await this.recovery.generateCodes(userId(req));
    await this.audit.record({
      action: 'recovery_codes.generated',
      outcome: 'SUCCESS',
      actorUserId: userId(req),
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(
      userId(req),
      'New recovery codes were generated for your account. Previous codes no longer work.',
    );
    return { codes };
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
    // Portal tokens do not name their session: end all but the one making this change.
    await this.revocation.revokeAll(userId(req), tokenId(req));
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

  /** End-user IP addresses are personal data: only admins and owners see them. */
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
        ip: atLeast(req.membership!.role, 'ADMIN'),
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
    private readonly stepUp: StepUpService,
    private readonly audit: AuditService,
    private readonly oidc: OidcService,
    private readonly limiter: RateLimiter,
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
    await this.record(req, 'application.created', app.id, {
      type: app.type,
      ...(app.identifier ? { identifier: app.identifier } : {}),
    });
    return { ...toApplicationView(app), clientSecret };
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id') id: string) {
    return toApplicationView(await this.apps.get(orgId(req), id));
  }

  /** Changing where codes and logouts are sent needs a fresh passkey check (step-up). */
  @RequireRole('ADMIN')
  @Patch(':id')
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(updateApplicationSchema, body);
    const current = await this.apps.get(orgId(req), id);
    const changes = (next: string[] | undefined, prev: string[]) =>
      next !== undefined && JSON.stringify(next) !== JSON.stringify(prev);
    if (
      changes(input.redirectUris, current.redirectUris) ||
      changes(input.postLogoutRedirectUris, current.postLogoutRedirectUris)
    ) {
      await this.stepUp.require(userId(req), tokenId(req));
    }
    const app = await this.apps.update(orgId(req), id, input);
    await this.record(req, 'application.updated', app.id);
    return toApplicationView(app);
  }

  @RequireRole('ADMIN')
  @Post(':id/rotate-secret')
  @HttpCode(200)
  async rotateSecret(@Req() req: Request, @Param('id') id: string) {
    await this.apps.get(orgId(req), id); // not found before asking for a passkey check
    await this.stepUp.require(userId(req), tokenId(req));
    const { app, clientSecret } = await this.apps.rotateSecret(orgId(req), id);
    await this.record(req, 'application.secret_rotated', app.id);
    return { ...toApplicationView(app), clientSecret };
  }

  /**
   * "Try sign-in" (ADR 0007): the portal sends the code its test callback received, with the
   * PKCE verifier only the starting browser's portal session holds. Returns the claims the
   * app would receive; no token is issued. Admins only, for apps of their organization.
   */
  @RequireRole('ADMIN')
  @Post(':id/try-sign-in')
  @HttpCode(200)
  async trySignIn(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { code, codeVerifier } = parse(trySignInExchangeSchema, body);
    const app = await this.apps.get(orgId(req), id);
    await this.limiter.consume({
      name: 'try-sign-in',
      key: userId(req),
      max: 20,
      windowSeconds: 600,
    });
    const result =
      app.type === 'API' || app.firstParty
        ? null
        : await this.oidc.redeemTrySignIn({
            code,
            codeVerifier,
            clientId: app.clientId,
            organizationId: app.organizationId,
            redirectUri: this.apps.tryCallbackUri,
            accountId: userId(req),
          });
    await this.audit.record({
      action: 'application.try_sign_in',
      outcome: result ? 'SUCCESS' : 'FAILURE',
      organizationId: orgId(req),
      actorUserId: userId(req),
      targetType: 'application',
      targetId: app.id,
      meta: requestMeta(req),
    });
    if (!result) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'This sign-in could not be verified. It may have expired or been started elsewhere; try again.',
      );
    }
    return result;
  }

  @RequireRole('ADMIN')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.apps.remove(orgId(req), id);
    await this.record(req, 'application.deleted', id);
  }

  private record(req: Request, action: string, id: string, metadata?: Record<string, string>) {
    return this.audit.record({
      action,
      outcome: 'SUCCESS',
      organizationId: orgId(req),
      actorUserId: userId(req),
      targetType: 'application',
      targetId: id,
      metadata,
      meta: requestMeta(req),
    });
  }
}
