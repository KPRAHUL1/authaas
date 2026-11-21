import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { MemberRole } from '@authaas/db';
import type { Request } from 'express';
import { createLocalJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { AccessRevocationService } from '../identity/index.js';
import { SigningKeyService } from '../keys/index.js';

const JWKS_REFRESH_MS = 5 * 60 * 1000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /**
       * `tokenId` (the access token `jti`) identifies the portal session for step-up;
       * `sessionUid` is the provider session the token was issued through, if it says.
       */
      auth?: { userId: string; tokenId?: string; sessionUid?: string };
      membership?: { organizationId: string; role: MemberRole };
    }
  }
}

/**
 * Validates management-API access tokens: RS256 JWTs issued by our own OIDC provider to the
 * first-party portal, audience = MANAGEMENT_API_AUDIENCE, scope includes `management`.
 * Tokens issued before the user's revocation watermark (sign-out, recovery) are rejected.
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  private jwks?: { getKey: JWTVerifyGetKey; loadedAt: number };

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly keys: SigningKeyService,
    private readonly prisma: PrismaService,
    private readonly revocation: AccessRevocationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw AppError.unauthenticated();

    const payload = await jwtVerify(token, await this.getKey(), {
      issuer: this.env.OIDC_ISSUER,
      audience: this.env.MANAGEMENT_API_AUDIENCE,
      algorithms: ['RS256'],
      typ: 'at+jwt',
    })
      .then((r) => r.payload)
      .catch(() => null);
    const scopes = typeof payload?.scope === 'string' ? payload.scope.split(' ') : [];
    if (!payload?.sub || !scopes.includes('management')) throw AppError.unauthenticated();
    if (await this.revocation.isRevoked(payload.sub, payload.iat, payload.jti))
      throw AppError.unauthenticated();

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { status: true },
    });
    if (user?.status !== 'ACTIVE') throw AppError.unauthenticated();

    req.auth = {
      userId: payload.sub,
      tokenId: payload.jti,
      sessionUid: typeof payload.session_uid === 'string' ? payload.session_uid : undefined,
    };
    return true;
  }

  private async getKey(): Promise<JWTVerifyGetKey> {
    if (!this.jwks || Date.now() - this.jwks.loadedAt > JWKS_REFRESH_MS) {
      const keys = await this.keys.loadPublicJwks();
      this.jwks = { getKey: createLocalJWKSet({ keys }), loadedAt: Date.now() };
    }
    return this.jwks.getKey;
  }
}

/**
 * Tenant isolation: routes with `:orgId` require a membership in that organization.
 * Non-members get 404, not 403, so organization ids cannot be probed.
 */
@Injectable()
export class OrgMemberGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const organizationId = String(req.params.orgId ?? '');
    const userId = req.auth?.userId;
    if (!userId) throw AppError.unauthenticated();

    const membership = /^[0-9a-f-]{36}$/i.test(organizationId)
      ? await this.prisma.membership.findUnique({
          where: { organizationId_userId: { organizationId, userId } },
          include: { organization: { select: { status: true } } },
        })
      : null;
    if (!membership || membership.organization.status !== 'ACTIVE')
      throw AppError.notFound('Organization');

    req.membership = { organizationId, role: membership.role };
    return true;
  }
}
