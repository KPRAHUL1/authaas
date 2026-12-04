import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { ContactType } from '@authaas/db';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { NotificationService } from '../notifications/index.js';
import { passkeyLabel } from './passkey-aaguids.js';
import type { NewCredential } from './passkey.service.js';

const credentialData = (c: NewCredential, label: string) => ({
  credentialId: c.credentialId,
  publicKey: Buffer.from(c.publicKey),
  counter: c.counter,
  transports: c.transports,
  deviceType: c.deviceType,
  backedUp: c.backedUp,
  aaguid: c.aaguid,
  label,
});

const defaultLabel = (c: NewCredential) => passkeyLabel(c.aaguid, c.deviceType);

@Injectable()
export class UserService {
  private readonly logger = new Logger(UserService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  newUserHandle(): Uint8Array {
    return new Uint8Array(randomBytes(32));
  }

  /** Creates a user and their first passkey atomically. */
  async createWithPasskey(
    userHandle: Uint8Array,
    displayName: string | undefined,
    credential: NewCredential,
  ) {
    return this.prisma.user.create({
      data: {
        userHandle: Buffer.from(userHandle),
        displayName,
        passkeys: { create: credentialData(credential, defaultLabel(credential)) },
      },
    });
  }

  async addPasskey(userId: string, credential: NewCredential) {
    return this.prisma.passkeyCredential.create({
      data: { userId, ...credentialData(credential, defaultLabel(credential)) },
    });
  }

  async getActive(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(
        ErrorCodes.ACCOUNT_DISABLED,
        'This account is unavailable.',
        HttpStatus.FORBIDDEN,
      );
    }
    return user;
  }

  listPasskeys(userId: string) {
    return this.prisma.passkeyCredential.findMany({
      where: { userId, revokedAt: null },
      select: {
        id: true,
        label: true,
        deviceType: true,
        backedUp: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Revokes a passkey. Refuses to remove the last one, which would lock the user out. */
  async revokePasskey(userId: string, passkeyId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        // Locks the user row so concurrent removals count passkeys one after another.
        await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
        const active = await tx.passkeyCredential.findMany({
          where: { userId, revokedAt: null },
          select: { id: true },
        });
        if (!active.some((p) => p.id === passkeyId)) throw AppError.notFound('Passkey');
        if (active.length === 1) {
          throw new AppError(
            ErrorCodes.LAST_PASSKEY,
            'Add another passkey before removing your last one.',
            HttpStatus.CONFLICT,
          );
        }
        await tx.passkeyCredential.update({
          where: { id: passkeyId },
          data: { revokedAt: new Date() },
        });
      },
      { maxWait: 10_000, timeout: 10_000 },
    );
  }

  async renamePasskey(userId: string, passkeyId: string, label: string) {
    const { count } = await this.prisma.passkeyCredential.updateMany({
      where: { id: passkeyId, userId, revokedAt: null },
      data: { label },
    });
    if (count === 0) throw AppError.notFound('Passkey');
  }

  listContacts(userId: string) {
    return this.prisma.verifiedContact.findMany({
      where: { userId },
      select: { id: true, type: true, value: true, verifiedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Called only after the user proved control of the address with a one-time code. */
  async addVerifiedContact(userId: string, type: ContactType, value: string) {
    const existing = await this.prisma.verifiedContact.findUnique({
      where: { type_value: { type, value } },
    });
    if (existing && existing.userId !== userId) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'This address is already linked to another account.',
        HttpStatus.CONFLICT,
      );
    }
    if (existing) return existing;
    return this.prisma.verifiedContact.create({
      data: { userId, type, value, verifiedAt: new Date() },
    });
  }

  /** Alerts every contact, including the one being removed, before deleting it. */
  async removeContact(userId: string, contactId: string) {
    const contact = await this.prisma.verifiedContact.findFirst({
      where: { id: contactId, userId },
    });
    if (!contact) throw AppError.notFound('Recovery method');
    await this.notifySecurityEvent(
      userId,
      `${contact.value} was removed as a recovery method from your account.`,
    );
    await this.prisma.verifiedContact.deleteMany({ where: { id: contactId, userId } });
  }

  findUserIdByContact(type: ContactType, value: string) {
    return this.prisma.verifiedContact
      .findUnique({ where: { type_value: { type, value } }, select: { userId: true } })
      .then((c) => c?.userId ?? null);
  }

  /** Records that a user signed in to one of an organization's applications. */
  async linkOrganization(organizationId: string, userId: string, subject: string) {
    await this.prisma.organizationUser.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: { organizationId, userId, subject },
      update: { lastSeenAt: new Date() },
    });
  }

  /** Tells the user about a security-relevant change on every verified channel. */
  async notifySecurityEvent(userId: string, message: string) {
    const contacts = await this.listContacts(userId);
    await Promise.all(
      contacts.map((c) =>
        this.notifications
          .send(c.type, c.value, 'Security alert for your Authora account', message)
          .catch((err: unknown) =>
            this.logger.error({ err, userId }, 'Security notification failed'),
          ),
      ),
    );
  }
}
