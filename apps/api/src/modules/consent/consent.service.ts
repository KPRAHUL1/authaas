import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma.service.js';

/** Scopes a user can be asked about, with the wording shown on the consent screen. */
export const SCOPE_DESCRIPTIONS: Record<string, string> = {
  openid: 'Know who you are',
  profile: 'See your name',
  email: 'See your verified email address',
  offline_access: 'Stay signed in when you are not using the app',
};

/** What the provider says is still missing for this authorization request. */
export interface ConsentPrompt {
  reasons: string[];
  details: {
    missingOIDCScope?: string[];
    missingOIDCClaims?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
}

@Injectable()
export class ConsentService {
  constructor(private readonly prisma: PrismaService) {}

  /** Includes scopes requested for an API (resource indicator), which are OpenID scopes too. */
  requestedScopes(prompt: ConsentPrompt): string[] {
    const { missingOIDCScope = [], missingResourceScopes = {} } = prompt.details;
    return [...new Set([...missingOIDCScope, ...Object.values(missingResourceScopes).flat()])];
  }

  /**
   * Whether consent can be completed without showing the screen:
   * first-party apps always; others only when earlier consent covers every requested scope
   * and the client did not explicitly ask to prompt (and is not a native app, which the
   * spec requires to involve the user).
   */
  async canSkipScreen(userId: string, clientId: string, prompt: ConsentPrompt): Promise<boolean> {
    const app = await this.prisma.application.findUnique({
      where: { clientId },
      select: { firstParty: true },
    });
    if (app?.firstParty) return true;
    if (prompt.reasons.some((r) => r === 'consent_prompt' || r === 'native_client_prompt')) {
      return false;
    }
    const remembered = await this.prisma.userConsent.findUnique({
      where: { userId_clientId: { userId, clientId } },
    });
    if (!remembered) return false;
    return this.requestedScopes(prompt).every((s) => remembered.scopes.includes(s));
  }

  async record(userId: string, clientId: string, scopes: string[]) {
    const existing = await this.prisma.userConsent.findUnique({
      where: { userId_clientId: { userId, clientId } },
    });
    const merged = [...new Set([...(existing?.scopes ?? []), ...scopes])];
    await this.prisma.userConsent.upsert({
      where: { userId_clientId: { userId, clientId } },
      create: { userId, clientId, scopes: merged },
      update: { scopes: merged },
    });
  }

  async list(userId: string) {
    const rows = await this.prisma.userConsent.findMany({
      where: { userId, application: { firstParty: false } },
      include: {
        application: { select: { name: true, organization: { select: { name: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r) => ({
      clientId: r.clientId,
      application: r.application.name,
      organization: r.application.organization.name,
      scopes: r.scopes,
      grantedAt: r.grantedAt,
      updatedAt: r.updatedAt,
    }));
  }

  /**
   * Withdraws consent and every grant, token and refresh token issued to that app for this
   * user. Returns false when there was nothing to revoke.
   */
  async revoke(userId: string, clientId: string): Promise<boolean> {
    const grants = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM oidc_payloads
      WHERE type = 'Grant' AND "accountId" = ${userId} AND payload->>'clientId' = ${clientId}`;
    const grantIds = grants.map((g) => g.id);
    const [deleted] = await this.prisma.$transaction([
      this.prisma.userConsent.deleteMany({ where: { userId, clientId } }),
      this.prisma.oidcPayload.deleteMany({ where: { grantId: { in: grantIds } } }),
      this.prisma.oidcPayload.deleteMany({ where: { type: 'Grant', id: { in: grantIds } } }),
    ]);
    return deleted.count > 0 || grantIds.length > 0;
  }
}
