import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type Application, type Environment } from '@authaas/db';
import {
  ErrorCodes,
  type CreateApplicationInput,
  type UpdateApplicationInput,
} from '@authaas/shared';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { randomToken, sha256 } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { DomainService } from './domain.service.js';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** What the API returns for an application. Never includes the secret hash. */
export const toApplicationView = (app: Application) => ({
  id: app.id,
  name: app.name,
  type: app.type,
  environment: app.environment,
  status: app.status,
  clientId: app.clientId,
  identifier: app.identifier,
  hasSecret: app.clientSecretHash !== null,
  secretRotatedAt: app.secretRotatedAt,
  redirectUris: app.redirectUris,
  postLogoutRedirectUris: app.postLogoutRedirectUris,
  allowedOrigins: app.allowedOrigins,
  scopes: app.scopes,
  createdAt: app.createdAt,
  updatedAt: app.updatedAt,
});

const invalid = (message: string) => new AppError(ErrorCodes.VALIDATION_FAILED, message);

/** The portal's own callback for "Try sign-in" (ADR 0007). */
export const tryCallbackUri = (portalOrigin: string) => `${portalOrigin}/try/callback`;

/**
 * Redirect URI policy:
 * - production web apps require https; http is allowed only on loopback in development
 * - native apps may also use private-use schemes (com.example.app:/callback)
 * - all redirect URIs of one app share a host (pairwise subjects; see ADR 0002)
 */
function validateRedirectUris(
  uris: string[],
  type: Application['type'],
  environment: Environment,
  tryUri: string,
) {
  const hosts = new Set<string>();
  for (const raw of uris) {
    // The platform-owned "Try sign-in" callback (ADR 0007). Subjects do not depend on the
    // redirect host (ADR 0002), so this one extra host is harmless.
    if (raw === tryUri) continue;
    const url = new URL(raw);
    const scheme = url.protocol.slice(0, -1);
    if (scheme === 'https') {
      hosts.add(url.host);
    } else if (scheme === 'http') {
      if (environment === 'PRODUCTION' || !LOOPBACK.has(url.hostname)) {
        throw invalid(`${raw}: http is only allowed for localhost in development applications`);
      }
      hosts.add(url.host);
    } else if (type === 'NATIVE' && scheme.includes('.')) {
      hosts.add(scheme);
    } else {
      throw invalid(`${raw}: unsupported redirect URI scheme`);
    }
  }
  if (hosts.size > 1) throw invalid('All redirect URIs of an application must use the same host');
}

/**
 * API identifiers (ADR 0008): https, or http on loopback for development APIs, or a URN.
 * The platform's own namespace is reserved so no API can take the management audience.
 */
function validateIdentifier(identifier: string, environment: Environment, reserved: string) {
  if (identifier === reserved || /^urn:authaas:/i.test(identifier)) {
    throw invalid(`${identifier}: this identifier is reserved`);
  }
  if (identifier.startsWith('http:')) {
    const url = new URL(identifier);
    if (environment === 'PRODUCTION' || !LOOPBACK.has(url.hostname)) {
      throw invalid(`${identifier}: http is only allowed for localhost in development APIs`);
    }
  }
}

@Injectable()
export class ApplicationService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly domains: DomainService,
  ) {}

  get tryCallbackUri() {
    return tryCallbackUri(this.env.PORTAL_ORIGIN);
  }

  list(organizationId: string) {
    return this.prisma.application.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async get(organizationId: string, id: string) {
    const app = await this.prisma.application.findFirst({ where: { id, organizationId } });
    if (!app) throw AppError.notFound('Application');
    return app;
  }

  /** Returns the plaintext secret exactly once, for confidential (WEB, M2M) clients. */
  async create(organizationId: string, input: CreateApplicationInput) {
    if (input.type === 'API')
      return { app: await this.createApi(organizationId, input), clientSecret: null };
    if (input.type === 'M2M') return this.createM2m(organizationId, input);
    validateRedirectUris(input.redirectUris, input.type, input.environment, this.tryCallbackUri);
    const secret = input.type === 'WEB' ? randomToken(32) : null;
    const app = await this.prisma.application.create({
      data: {
        organizationId,
        name: input.name,
        type: input.type,
        environment: input.environment,
        clientId: `app_${randomToken(16)}`,
        clientSecretHash: secret ? sha256(secret) : null,
        secretRotatedAt: secret ? new Date() : null,
        redirectUris: input.redirectUris,
        postLogoutRedirectUris: input.postLogoutRedirectUris,
        allowedOrigins: input.allowedOrigins,
      },
    });
    return { app, clientSecret: secret };
  }

  private async createM2m(
    organizationId: string,
    input: Extract<CreateApplicationInput, { type: 'M2M' }>,
  ) {
    const secret = randomToken(32);
    const app = await this.prisma.application.create({
      data: {
        organizationId,
        name: input.name,
        type: 'M2M',
        environment: input.environment,
        clientId: `m2m_${randomToken(16)}`,
        clientSecretHash: sha256(secret),
        secretRotatedAt: new Date(),
        redirectUris: [],
        postLogoutRedirectUris: [],
        allowedOrigins: [],
        scopes: [...new Set(input.scopes)],
      },
    });
    return { app, clientSecret: secret };
  }

  /**
   * An API resource is not an OIDC client: no secret, redirect URIs or origins, and the OIDC
   * provider never loads it as one. `clientId` is only its internal handle.
   */
  private async createApi(
    organizationId: string,
    input: Extract<CreateApplicationInput, { type: 'API' }>,
  ) {
    validateIdentifier(input.identifier, input.environment, this.env.MANAGEMENT_API_AUDIENCE);
    await this.assertOwnsIdentifier(organizationId, input.identifier);
    try {
      return await this.prisma.application.create({
        data: {
          organizationId,
          name: input.name,
          type: 'API',
          environment: input.environment,
          clientId: `api_${randomToken(16)}`,
          identifier: input.identifier,
          redirectUris: [],
          postLogoutRedirectUris: [],
          allowedOrigins: [],
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError(
          ErrorCodes.CONFLICT,
          `${input.identifier} is already registered. API identifiers are unique across Authora; choose another one.`,
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }

  /**
   * Ownership (ADR 0009), checked at registration only: APIs registered before it, or under a
   * domain removed since, keep working. A URN must be in the organization's namespace
   * (`urn:<slug>:`; slugs never change); an https host must be a verified domain or under one.
   * http (loopback, development only) was already checked by validateIdentifier.
   */
  private async assertOwnsIdentifier(organizationId: string, identifier: string) {
    if (/^urn:/i.test(identifier)) {
      const { slug } = await this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { slug: true },
      });
      if (!identifier.toLowerCase().startsWith(`urn:${slug}:`))
        throw invalid(
          `${identifier}: a URN identifier must start with urn:${slug}: (your organization's namespace)`,
        );
      return;
    }
    const url = new URL(identifier);
    if (url.protocol !== 'https:') return;
    const host = url.hostname.replace(/\.$/, '');
    if (LOOPBACK.has(host))
      throw invalid(`${identifier}: use http://localhost in a development API`);
    const verified = await this.domains.verifiedNames(organizationId);
    if (!verified.some((d) => host === d || host.endsWith(`.${d}`))) {
      const parent = host.split('.').slice(1).join('.');
      const which = parent.includes('.') ? `${host} or ${parent}` : host;
      throw invalid(`Verify ${which} under Domains before using it in an API identifier.`);
    }
  }

  async update(organizationId: string, id: string, input: UpdateApplicationInput) {
    const app = await this.get(organizationId, id);
    if (app.type === 'API') {
      if (
        [input.redirectUris, input.postLogoutRedirectUris, input.allowedOrigins, input.scopes].some(
          (v) => v !== undefined && v.length > 0,
        )
      )
        throw invalid('An API has no redirect URIs, origins or scopes; only its name can change');
    } else if (app.type === 'M2M') {
      if (
        [input.redirectUris, input.postLogoutRedirectUris, input.allowedOrigins].some(
          (v) => v?.length,
        )
      )
        throw invalid('An M2M client has no redirect URIs or origins');
    } else {
      if (input.scopes !== undefined) throw invalid('Only M2M clients configure grant scopes');
      if (input.redirectUris) {
        validateRedirectUris(input.redirectUris, app.type, app.environment, this.tryCallbackUri);
      }
    }
    const data =
      input.scopes !== undefined ? { ...input, scopes: [...new Set(input.scopes)] } : input;
    return this.prisma.application.update({ where: { id: app.id }, data });
  }

  async rotateSecret(organizationId: string, id: string) {
    const app = await this.get(organizationId, id);
    if (app.type !== 'WEB' && app.type !== 'M2M')
      throw invalid('Only confidential (web and M2M) applications have a client secret');
    const secret = randomToken(32);
    const updated = await this.prisma.application.update({
      where: { id: app.id },
      data: { clientSecretHash: sha256(secret), secretRotatedAt: new Date() },
    });
    return { app: updated, clientSecret: secret };
  }

  async remove(organizationId: string, id: string) {
    const app = await this.get(organizationId, id);
    await this.prisma.$transaction([
      // Invalidate every token and grant issued to this client.
      this.prisma
        .$executeRaw`DELETE FROM oidc_payloads WHERE payload->>'clientId' = ${app.clientId}`,
      this.prisma.application.delete({ where: { id: app.id } }),
    ]);
  }
}
