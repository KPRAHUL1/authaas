import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Provider, { errors, type Configuration, type KoaContextWithOIDC } from 'oidc-provider';
import { ENV, type Env } from '../../config/env.js';
import { hmac, safeEqual, sha256 } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { AccessRevocationService } from '../identity/index.js';
import { SigningKeyService } from '../keys/index.js';
import { EXTRA_CLIENT_METADATA, toClientMetadata } from './client-metadata.js';
import { createPrismaAdapter } from './prisma-adapter.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#fff;color:#111}
main{background:#fff;padding:32px;border-radius:12px;box-shadow:0 1px 3px #0002;max-width:380px;width:calc(100% - 32px)}
button{font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#2b59ff;color:#fff;cursor:pointer;width:100%}</style>
</head><body><main><h1 style="font-size:20px">${escapeHtml(title)}</h1>${body}</main></body></html>`;

/**
 * OpenID Connect provider (node-oidc-provider, OpenID-certified). Authorization Code + PKCE
 * S256 only; no implicit flow. Hosted login is the interaction UI at /interaction/:uid.
 */
@Injectable()
export class OidcService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OidcService.name);
  private cleanupTimer?: NodeJS.Timeout;
  provider!: Provider;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly keys: SigningKeyService,
    private readonly revocation: AccessRevocationService,
  ) {}

  /** Pairwise `sub` for an organization: stable per (org, user), unlinkable across orgs. */
  subjectFor(organizationId: string, userId: string): string {
    return hmac(this.env.PAIRWISE_SECRET, `${organizationId}:${userId}`);
  }

  async onModuleInit() {
    const env = this.env;
    const audience = env.MANAGEMENT_API_AUDIENCE;
    const isFirstParty = (client: { [key: string]: unknown }) => client['first_party'] === true;

    const configuration: Configuration = {
      adapter: createPrismaAdapter(this.prisma, async (clientId) => {
        const app = await this.prisma.application.findUnique({
          where: { clientId },
          include: { organization: { select: { status: true } } },
        });
        if (!app || app.status !== 'ACTIVE' || app.organization.status !== 'ACTIVE')
          return undefined;
        return toClientMetadata(app);
      }),
      extraClientMetadata: { properties: [...EXTRA_CLIENT_METADATA] },
      jwks: {
        keys: (await this.keys.loadPrivateJwks()) as NonNullable<Configuration['jwks']>['keys'],
      },
      cookies: {
        keys: env.COOKIE_KEYS,
        long: { signed: true, httpOnly: true, sameSite: 'lax' },
        short: { signed: true, httpOnly: true, sameSite: 'lax' },
      },
      interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
      findAccount: async (_ctx, sub) => {
        const user = await this.prisma.user.findUnique({
          where: { id: sub },
          include: {
            contacts: { where: { type: 'EMAIL' }, orderBy: { createdAt: 'asc' }, take: 1 },
          },
        });
        if (!user || user.status !== 'ACTIVE') return undefined;
        const email = user.contacts[0]?.value;
        // The provider releases each claim only for scopes the user consented to.
        return {
          accountId: sub,
          claims: async () => ({
            sub,
            ...(user.displayName ? { name: user.displayName } : {}),
            ...(email ? { email, email_verified: true } : {}),
          }),
        };
      },
      // Phone numbers stay recovery-only.
      claims: { openid: ['sub'], profile: ['name'], email: ['email', 'email_verified'] },
      scopes: ['openid', 'offline_access', 'profile', 'email'],
      subjectTypes: ['public', 'pairwise'],
      pairwiseIdentifier: async (_ctx, accountId, client) =>
        this.subjectFor(
          String((client as unknown as Record<string, unknown>)['organization_id']),
          accountId,
        ),
      responseTypes: ['code'],
      pkce: { required: () => true },
      clientAuthMethods: ['client_secret_basic', 'client_secret_post', 'none'],
      enabledJWA: {
        idTokenSigningAlgValues: ['RS256'],
        userinfoSigningAlgValues: ['RS256'],
        authorizationSigningAlgValues: ['RS256'],
      },
      clientBasedCORS: (_ctx, origin, client) => {
        const allowed = (client as unknown as Record<string, unknown>)['allowed_origins'];
        return Array.isArray(allowed) && allowed.includes(origin);
      },
      rotateRefreshToken: true,
      ttl: {
        AccessToken: 10 * MINUTE,
        AuthorizationCode: MINUTE,
        IdToken: 60 * MINUTE,
        Interaction: 10 * MINUTE,
        Session: 14 * DAY,
        Grant: 14 * DAY,
        RefreshToken: 14 * DAY,
      },
      features: {
        devInteractions: { enabled: false },
        revocation: { enabled: true },
        rpInitiatedLogout: {
          enabled: true,
          logoutSource: async (ctx, form) => {
            ctx.body = page(
              'Sign out',
              `<p>Do you want to sign out?</p>${form}
<button form="op.logoutForm" name="logout" value="yes" autofocus>Sign out</button>`,
            );
          },
          postLogoutSuccessSource: async (ctx) => {
            ctx.body = page(
              'Signed out',
              '<p>You have been signed out. You can close this window.</p>',
            );
          },
        },
        resourceIndicators: {
          enabled: true,
          // Only the first-party portal gets JWT access tokens for the management API.
          defaultResource: (_ctx, client) =>
            (isFirstParty(client as never) ? audience : undefined) as string,
          useGrantedResource: () => true,
          getResourceServerInfo: (_ctx, resourceIndicator, client) => {
            if (resourceIndicator === audience && isFirstParty(client as never)) {
              return {
                scope: 'management',
                audience,
                accessTokenTTL: 15 * MINUTE,
                accessTokenFormat: 'jwt',
                jwt: { sign: { alg: 'RS256' } },
              };
            }
            throw new errors.InvalidTarget();
          },
        },
      },
      renderError: async (ctx, out) => {
        ctx.type = 'html';
        ctx.body = page(
          'Something went wrong',
          `<p>${escapeHtml(String(out.error_description ?? out.error))}</p>`,
        );
      },
    };

    this.provider = new Provider(env.OIDC_ISSUER, configuration);
    this.provider.proxy = env.TRUST_PROXY > 0;

    // Client secrets are stored as SHA-256 hashes; compare against the hash of what was sent.
    // Safe because symmetric (HS*) algorithms that would key off the secret are disabled above.
    this.provider.Client.prototype.compareClientSecret = function (
      this: { clientSecret?: string },
      actual: string,
    ) {
      return Boolean(this.clientSecret) && safeEqual(this.clientSecret!, sha256(actual));
    };

    this.provider.on('server_error', (_ctx: KoaContextWithOIDC, err: Error) =>
      this.logger.error({ err }, 'OIDC server error'),
    );
    // Signing out (RP-initiated logout, e.g. the portal's "Sign out") also ends the user's
    // portal access tokens and step-ups, which are otherwise valid until they expire.
    this.provider.on('end_session.success', (ctx: KoaContextWithOIDC) => {
      const accountId = ctx.oidc.session?.accountId;
      if (!accountId) return;
      this.revocation
        .revokeAll(accountId)
        .catch((err: unknown) => this.logger.error({ err }, 'Token revocation on logout failed'));
    });

    this.cleanupTimer = setInterval(() => void this.deleteExpired(), CLEANUP_INTERVAL_MS).unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
  }

  /** Idempotent, safe to run on every instance concurrently. */
  async deleteExpired() {
    const { count } = await this.prisma.oidcPayload.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    if (count) this.logger.debug({ count }, 'Deleted expired OIDC artifacts');
  }
}
