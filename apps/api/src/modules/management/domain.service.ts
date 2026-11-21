import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Resolver } from 'node:dns/promises';
import { Prisma, type OrganizationDomain } from '@authaas/db';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';

const UUID = /^[0-9a-f-]{36}$/i;
const MAX_DOMAINS = 20;
const LOOKUP_TIMEOUT_MS = 5000;

/** The TXT records at `name`, each joined from its chunks. Tests replace it (no real DNS). */
export type TxtLookup = (name: string) => Promise<string[]>;
export const TXT_LOOKUP = Symbol('TXT_LOOKUP');

/** System resolver, one try per server, cancelled after 5 seconds in all. */
export const dnsTxtLookup: TxtLookup = async (name) => {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const timer = setTimeout(() => resolver.cancel(), LOOKUP_TIMEOUT_MS);
  try {
    return (await resolver.resolveTxt(name)).map((chunks) => chunks.join(''));
  } finally {
    clearTimeout(timer);
  }
};

const NO_RECORD = new Set(['ENODATA', 'ENOTFOUND']);
const TIMED_OUT = new Set(['ETIMEOUT', 'ECANCELLED']);

export const challengeName = (domain: string) => `_authora-challenge.${domain}`;
export const challengeValue = (token: string) => `authora-domain-verification=${token}`;

export const toDomainView = (d: OrganizationDomain) => ({
  id: d.id,
  domain: d.domain,
  verifiedAt: d.verifiedAt,
  createdAt: d.createdAt,
  record: { type: 'TXT', name: challengeName(d.domain), value: challengeValue(d.token) },
});

const failed = (message: string) => new AppError(ErrorCodes.DOMAIN_VERIFICATION_FAILED, message);

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/**
 * Organization domains (ADR 0009): proof, by a DNS TXT record, that an organization controls a
 * name before its API identifiers may use it. Any number of organizations may claim a name;
 * verification decides, and a partial unique index lets only one hold it verified.
 */
@Injectable()
export class DomainService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(TXT_LOOKUP) private readonly lookup: TxtLookup,
  ) {}

  list(organizationId: string) {
    return this.prisma.organizationDomain.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async get(organizationId: string, id: string) {
    const domain = UUID.test(id)
      ? await this.prisma.organizationDomain.findFirst({ where: { id, organizationId } })
      : null;
    if (!domain) throw AppError.notFound('Domain');
    return domain;
  }

  async add(organizationId: string, domain: string) {
    if ((await this.prisma.organizationDomain.count({ where: { organizationId } })) >= MAX_DOMAINS)
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        `An organization can have at most ${MAX_DOMAINS} domains`,
      );
    try {
      return await this.prisma.organizationDomain.create({
        data: { organizationId, domain, token: randomToken(32) },
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new AppError(
          ErrorCodes.CONFLICT,
          `${domain} is already on this organization's list`,
          HttpStatus.CONFLICT,
        );
      throw err;
    }
  }

  /**
   * DNS first, the unique index second: only someone who controls the zone learns that another
   * organization holds the name verified.
   */
  async verify(organizationId: string, id: string) {
    const d = await this.get(organizationId, id);
    if (d.verifiedAt) return d;
    const name = challengeName(d.domain);
    const expected = challengeValue(d.token);
    let records: string[];
    try {
      records = await this.lookup(name);
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (!NO_RECORD.has(code))
        throw failed(
          TIMED_OUT.has(code)
            ? `The DNS lookup for ${name} timed out. Try again in a minute.`
            : `The DNS lookup for ${name} failed. Try again in a minute.`,
        );
      records = [];
    }
    if (records.length === 0)
      throw failed(
        `No TXT record found at ${name}. Add it at your DNS provider; new records can take a while to appear.`,
      );
    if (!records.some((r) => r.trim() === expected))
      throw failed(`The TXT record at ${name} does not match. Set its value to ${expected}`);
    try {
      return await this.prisma.organizationDomain.update({
        where: { id: d.id },
        data: { verifiedAt: new Date() },
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new AppError(
          ErrorCodes.CONFLICT,
          `${d.domain} is verified by another organization. It must remove the domain before you can verify it.`,
          HttpStatus.CONFLICT,
        );
      throw err;
    }
  }

  /** APIs already registered under the domain keep working; only new registrations stop. */
  async remove(organizationId: string, id: string) {
    const d = await this.get(organizationId, id);
    await this.prisma.organizationDomain.delete({ where: { id: d.id } });
    return d;
  }

  async verifiedNames(organizationId: string) {
    const rows = await this.prisma.organizationDomain.findMany({
      where: { organizationId, verifiedAt: { not: null } },
      select: { domain: true },
    });
    return rows.map((r) => r.domain);
  }
}
