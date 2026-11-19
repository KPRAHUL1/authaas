import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MemberRole } from '@authaas/db';
import type { Request } from 'express';
import { AppError } from '../../common/errors.js';

/** Higher rank includes every permission of the lower ones. */
export const ROLE_RANK: Record<MemberRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

export const atLeast = (role: MemberRole, required: MemberRole) =>
  ROLE_RANK[role] >= ROLE_RANK[required];

const REQUIRED_ROLE = 'authaas:requiredRole';

/**
 * Minimum organization role for a route. Routes without it are readable by every member.
 * Must run after OrgMemberGuard, which resolves `req.membership`.
 */
export const RequireRole = (role: MemberRole) => SetMetadata(REQUIRED_ROLE, role);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<MemberRole | undefined>(REQUIRED_ROLE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;
    const membership = context.switchToHttp().getRequest<Request>().membership;
    if (!membership) throw AppError.forbidden();
    if (!atLeast(membership.role, required)) throw AppError.forbidden();
    return true;
  }
}
