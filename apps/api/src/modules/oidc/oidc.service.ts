import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Provider, {
  errors,
  interactionPolicy,
  type Configuration,
  type KoaContextWithOIDC,
} from 'oidc-provider';
import { ENV, type Env } from '../../config/env.js';
import { hmac, randomToken, safeEqual, sha256 } from '../../common/crypto.js';
import { requestId } from '../../common/request-meta.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RedisService } from '../../infra/redis.service.js';
import { AccessRevocationService, UserService } from '../identity/index.js';
import { SigningKeyService } from '../keys/index.js';
import { EXTRA_CLIENT_METADATA, toClientMetadata } from './client-metadata.js';
import { createPrismaAdapter } from './prisma-adapter.js';
import { SessionService } from './session.service.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const CLEANUP_LOCK_KEY = 'lock:oidc:cleanup';
const CLEANUP_LOCK_TTL_SECONDS = 300;
const CLEANUP_BATCH_SIZE = 1000;
const CLEANUP_MAX_BATCHES = 20;

/** Claims released per consented scope. Phone numbers stay recovery-only. */
const SCOPE_CLAIMS = { openid: ['sub'], profile: ['name'], email: ['email', 'email_verified'] };
/** Access tokens for a customer's API carry the OpenID scopes the user consented to. */
const API_SCOPES = 'openid profile email';
/**
 * Login-prompt reason when the signed-in user is blocked by the client's organization
 * (ADR 0010). Hosted login shows why; prompt=none gets login_required.
 */
export const BLOCKED_REASON = 'organization_access_blocked';

interface TrySignInRequest {
  code: string;
  codeVerifier: string;
  clientId: string;
  organizationId: string;
  redirectUri: string;
  /** The portal user running the test; only their own sign-in can be redeemed. */
  accountId: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Authora</title>
<style>
  *{box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f7f8fb;color:#0b0d12}
  main{background:#fff;padding:32px;border-radius:16px;border:1px solid #e4e7ef;box-shadow:0 12px 32px -12px #0b0d1214;max-width:400px;width:calc(100% - 32px)}
  .brand{font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#1f4bff;margin:0 0 10px}
  h1{font-size:20px;line-height:1.25;margin:0 0 12px}
  p{font-size:14px;line-height:1.55;color:#4a5160;margin:0 0 20px}
  button{font:inherit;font-weight:600;padding:11px 16px;border-radius:10px;border:0;background:#1f4bff;color:#fff;cursor:pointer;width:100%}
  button:hover{background:#173bd6}
</style>
</head><body><main><p class="brand">Authora</p><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;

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
    private readonly redis: RedisService,
    private readonly keys: SigningKeyService,
    private readonly revocation: AccessRevocationService,
    private readonly sessions: SessionService,
    private readonly users: UserService,
  ) {}

  /** Whether an organization blocked this user from its applications (ADR 0010). */
  async isBlocked(organizationId: string, userId: string): Promise<boolean> {
    const row = await this.prisma.organizationUser.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { blockedAt: true },
    });
    return Boolean(row?.blockedAt);
  }

  /** Pairwise `sub` for an organization: stable per (org, user), unlinkable across orgs. */
  subjectFor(organizationId: string, userId: string): string {
    return hmac(this.env.PAIRWISE_SECRET, `${organizationId}:${userId}`);
  }

  async onModuleInit() {
    const env = this.env;
    const audience = env.MANAGEMENT_API_AUDIENCE;
    const isFirstParty = (client: { [key: string]: unknown }) => client['first_party'] === true;

    // A user an organization blocked is sent to hosted login, even with a session, for that
    // organization's apps only; hosted login refuses to complete the sign-in.
    const policy = interactionPolicy.base();
    policy.get('login')!.checks.add(
      new interactionPolicy.Check(
        BLOCKED_REASON,
        'Access to this application was blocked by its organization',
        'login_required',
        async (ctx) => {
          const accountId = ctx.oidc.session?.accountId;
          const client = ctx.oidc.client as unknown as Record<string, unknown> | undefined;
          if (!accountId || !client || isFirstParty(client)) return false;
          return this.isBlocked(String(client['organization_id']), accountId);
        },
      ),
    );

    const configuration: Configuration = {
      adapter: createPrismaAdapter(this.prisma, this.redis, async (clientId) => {
        const app = await this.prisma.application.findUnique({
          where: { clientId },
          include: { organization: { select: { status: true } } },
        });
        // An API resource is never a client (ADR 0008).
        if (
          !app ||
          app.type === 'API' ||
          app.status !== 'ACTIVE' ||
          app.organization.status !== 'ACTIVE'
        )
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
      interactions: { policy, url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
      // With a token or code (token endpoint, UserInfo) a block of the client's organization
      // makes the account unknown, so refresh, code exchange and UserInfo fail for it.
      findAccount: async (_ctx, sub, token) => {
        if (token?.clientId && (await this.blockedForClient(token.clientId, sub))) return undefined;
        const claims = await this.accountClaims(sub);
        // The provider releases each claim only for scopes the user consented to.
        return claims && { accountId: sub, claims: async () => ({ ...claims, sub }) };
      },
      claims: SCOPE_CLAIMS,
      scopes: ['openid', 'offline_access', 'profile', 'email'],
      subjectTypes: ['public', 'pairwise'],
      // Sector identifiers are set only by toClientMetadata and name the organization; they
      // are not documents to fetch (no dynamic registration).
      sectorIdentifierUriValidate: () => false,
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
      formats: {
        customizers: {
          // Portal tokens name their provider session, so the account page can mark the
          // current one and "sign out everywhere else" can keep it.
          jwt: (_ctx, token, jwt) => {
            if ('sessionUid' in token && token.sessionUid && jwt.payload.aud === audience) {
              jwt.payload['session_uid'] = token.sessionUid;
            }
          },
        },
      },
      rotateRefreshToken: true,
      ttl: {
        // A resource server's own lifetime wins (a plain number here would override it).
        AccessToken: (_ctx, token) => token.resourceServer?.accessTokenTTL ?? 10 * MINUTE,
        ClientCredentials: (_ctx, token) => token.resourceServer?.accessTokenTTL ?? 15 * MINUTE,
        AuthorizationCode: MINUTE,
        IdToken: 60 * MINUTE,
        Interaction: 10 * MINUTE,
        Session: 14 * DAY,
        Grant: 14 * DAY,
        RefreshToken: 14 * DAY,
      },
      features: {
        devInteractions: { enabled: false },
        clientCredentials: { enabled: true },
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
          getResourceServerInfo: async (ctx, resourceIndicator, client) => {
            const metadata = client as unknown as Record<string, unknown>;
            if (resourceIndicator === audience) {
              if (!isFirstParty(metadata)) throw new errors.InvalidTarget();
              return {
                scope: 'management',
                audience,
                // What portal tokens have always lived (the global AccessToken TTL applied).
                accessTokenTTL: 10 * MINUTE,
                accessTokenFormat: 'jwt',
                jwt: { sign: { alg: 'RS256' } },
              };
            }
            // A customer's API (ADR 0008): only apps of the organization that registered it.
            const api = isFirstParty(metadata)
              ? null
              : await this.prisma.application.findFirst({
                  where: {
                    type: 'API',
                    status: 'ACTIVE',
                    identifier: resourceIndicator,
                    organizationId: String(metadata['organization_id']),
                  },
                  select: { identifier: true },
                });
            if (!api?.identifier) throw new errors.InvalidTarget();
            const isM2m = metadata['client_type'] === 'M2M';
            const allowedList = Array.isArray(metadata['allowed_scopes'])
              ? (metadata['allowed_scopes'] as string[])
              : [];
            if (isM2m) {
              const allowedSet = new Set(allowedList);
              for (const requested of ctx.oidc.requestParamScopes) {
                if (!allowedSet.has(requested)) {
                  throw new errors.InvalidScope('requested scope is not allowed', requested);
                }
              }
            }
            return {
              scope: isM2m ? allowedList.join(' ') : API_SCOPES,
              audience: api.identifier,
              accessTokenTTL: 15 * MINUTE,
              accessTokenFormat: 'jwt',
              jwt: { sign: { alg: 'RS256' } },
            };
          },
        },
      },
      // Errors that cannot go back to the client (unknown client, unregistered redirect_uri,
      // expired interaction...) are shown by the hosted login's error page, in the sign-in
      // layout. Only the error code and our request id travel: nothing from the failed request
      // (descriptions, URIs, parameters) is reflected to the user.
      // Clients that do not ask for HTML get the error as JSON, with the original status.
      renderError: async (ctx, out, error) => {
        if (ctx.accepts('json', 'html') !== 'html') {
          ctx.body = out;
          return;
        }
        const code =
          error instanceof errors.SessionNotFound ? 'interaction_expired' : String(out.error);
        const ref = requestId(ctx.req);
        // The reference the user quotes to support; the error page links it to this line.
        this.logger.warn(
          { requestId: ref, error: out.error, route: ctx.oidc?.route },
          'OIDC error',
        );
        const query = new URLSearchParams({
          code: /^[a-z_]{1,64}$/.test(code) ? code : 'server_error',
          ref,
        });
        ctx.status = 303;
        ctx.redirect(`/error?${query}`);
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

    // Every successful authorization, including single sign-on without hosted login, records
    // where the session was used and that the user uses the client's organization. The
    // response waits for it (the middleware below), so the records exist once the app has a code.
    this.provider.on('authorization.success', (ctx: KoaContextWithOIDC) => {
      ctx.state['afterAuthorization'] = this.afterAuthorization(ctx).catch((err: unknown) =>
        this.logger.error({ err }, 'Recording an authorization failed'),
      );
    });
    this.provider.use(async (ctx, next) => {
      await next();
      await ctx.state['afterAuthorization'];
    });
    this.provider.on('grant.success', (ctx: KoaContextWithOIDC) => {
      const source = ctx.oidc.entities.RefreshToken ?? ctx.oidc.entities.AuthorizationCode;
      if (!source?.sessionUid) return;
      this.sessions
        .touchTime(source.sessionUid)
        .catch((err: unknown) => this.logger.error({ err }, 'Recording session activity failed'));
    });

    this.cleanupTimer = setInterval(
      () =>
        void this.scheduledCleanup().catch((err: unknown) =>
          this.logger.error({ err }, 'Scheduled OIDC cleanup failed'),
        ),
      CLEANUP_INTERVAL_MS,
    ).unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
  }

  private async afterAuthorization(ctx: KoaContextWithOIDC) {
    const session = ctx.oidc.session;
    const client = ctx.oidc.client as unknown as Record<string, unknown> | undefined;
    if (!session?.uid || !session.accountId) return;
    await this.sessions.touch(session.uid, session.accountId, ctx.ip, ctx.get('user-agent'));
    if (client && client['first_party'] !== true) {
      const organizationId = String(client['organization_id']);
      await this.users.linkOrganization(
        organizationId,
        session.accountId,
        this.subjectFor(organizationId, session.accountId),
      );
    }
  }

  private async blockedForClient(clientId: string, userId: string) {
    const app = await this.prisma.application.findUnique({
      where: { clientId },
      select: { organizationId: true, firstParty: true },
    });
    return Boolean(app && !app.firstParty && (await this.isBlocked(app.organizationId, userId)));
  }

  /** Every claim this account could release; the provider filters them by consented scope. */
  private async accountClaims(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        contacts: { where: { type: 'EMAIL' }, orderBy: { createdAt: 'asc' }, take: 1 },
      },
    });
    if (!user || user.status !== 'ACTIVE') return undefined;
    const email = user.contacts[0]?.value;
    return {
      ...(user.displayName ? { name: user.displayName } : {}),
      ...(email ? { email, email_verified: true } : {}),
    } as Record<string, unknown>;
  }

  /**
   * "Try sign-in" (ADR 0007): redeems an authorization code issued to the platform's test
   * callback without the client's secret and without issuing any token. It returns the
   * claims the app would receive (ID token and UserInfo). The code must belong to `clientId`, have been sent
   * to `redirectUri`, match the PKCE verifier and belong to the caller. Any failure after the
   * code is found burns it. Returns null when the code cannot be redeemed.
   */
  async redeemTrySignIn(req: TrySignInRequest) {
    const code = await this.provider.AuthorizationCode.find(req.code).catch(() => undefined);
    if (!code) return null;
    const expected = sha256(req.codeVerifier);
    // A consumed code fails `consume` below (conditional update in the adapter).
    const valid =
      code.clientId === req.clientId &&
      code.redirectUri === req.redirectUri &&
      code.accountId === req.accountId &&
      code.codeChallengeMethod === 'S256' &&
      typeof code.codeChallenge === 'string' &&
      safeEqual(code.codeChallenge, expected);
    try {
      await code.consume();
    } catch {
      return null; // already used: the adapter revoked the grant
    }
    // Nothing may be issued from this grant later: the test ends here.
    if (code.grantId) await (await this.provider.Grant.find(code.grantId))?.destroy();
    if (!valid) return null;

    const scopes = (code.scope ?? '').split(' ').filter((s) => s in SCOPE_CLAIMS);
    const all = (await this.accountClaims(req.accountId)) ?? {};
    const released: Record<string, unknown> = {
      sub: this.subjectFor(req.organizationId, req.accountId),
    };
    for (const scope of scopes) {
      for (const claim of SCOPE_CLAIMS[scope as keyof typeof SCOPE_CLAIMS]) {
        if (claim in all) released[claim] = all[claim];
      }
    }
    return { claims: released, scopes };
  }

  /** Leader-elected periodic cleanup so multiple API instances do not contend on Postgres. */
  private async scheduledCleanup() {
    const token = randomToken(16);
    const acquired = await this.redis.set(
      CLEANUP_LOCK_KEY,
      token,
      'EX',
      CLEANUP_LOCK_TTL_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') return;
    try {
      await this.deleteExpired();
    } finally {
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        CLEANUP_LOCK_KEY,
        token,
      );
    }
  }

  /** Batched, idempotent cleanup of expired OIDC artifacts and orphaned session activity. */
  async deleteExpired() {
    let total = 0;
    for (let i = 0; i < CLEANUP_MAX_BATCHES; i++) {
      const deleted = await this.prisma.$executeRaw`
        DELETE FROM oidc_payloads
        WHERE ctid IN (
          SELECT ctid FROM oidc_payloads
          WHERE "expiresAt" IS NOT NULL AND "expiresAt" < now()
          LIMIT ${CLEANUP_BATCH_SIZE}
        )`;
      total += deleted;
      if (deleted < CLEANUP_BATCH_SIZE) break;
    }
    if (total) this.logger.debug({ count: total }, 'Deleted expired OIDC artifacts');
    await this.sessions.deleteOrphanedActivity();
  }
}
