import { Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Prisma, type ContactType, type RecoveryRequest } from '@authaas/db';
import { ErrorCodes } from '@authaas/shared';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { randomToken, safeEqual, sha256 } from '../../common/crypto.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { AccessRevocationService } from './access-revocation.service.js';
import { UserService } from './user.service.js';

const CODE_COUNT = 10;
/** Crockford base32: no I, L, O or U, so codes survive being read aloud or handwritten. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const WAIT_MS = 24 * 60 * 60 * 1000;
/** How long a request stays usable once its wait is over. */
const READY_MS = 24 * 60 * 60 * 1000;
/** oidc-provider models that represent a signed-in user. Interactions are left alone. */
const SESSION_MODELS = ['Session', 'Grant', 'RefreshToken', 'AccessToken', 'AuthorizationCode'];

/** 16 characters x 5 bits = 80 bits of entropy, shown as XXXX-XXXX-XXXX-XXXX. */
const newCode = () => Array.from({ length: 16 }, () => ALPHABET[randomInt(32)]).join('');
const display = (code: string) => code.match(/.{4}/g)!.join('-');

const pending = { completedAt: null, cancelledAt: null };

/** A second open request for the user hit the one-open-request-per-user index. */
const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export type RecoveryState =
  | { status: 'ready'; requestId: string }
  | { status: 'pending'; availableAt: Date; created: boolean };

/**
 * Account recovery without a passkey.
 * - Recovery codes are a saved possession factor: they work immediately, once each.
 * - Email/phone recovery only *requests* access: it opens a 24-hour waiting period during
 *   which every verified contact is told and can cancel, and any passkey or recovery-code
 *   sign-in cancels it automatically. A request not completed within 24 hours after the wait
 *   expires; a user has at most one open request (partial unique index on user id).
 */
@Injectable()
export class RecoveryService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly users: UserService,
    private readonly revocation: AccessRevocationService,
  ) {}

  // ─── Recovery codes ─────────────────────────────────────────────────────────

  /** Replaces the user's codes. The plaintext codes are returned once and never stored. */
  async generateCodes(userId: string): Promise<string[]> {
    const codes = Array.from({ length: CODE_COUNT }, newCode);
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: sha256(c) })),
      }),
    ]);
    return codes.map(display);
  }

  async codeStatus(userId: string) {
    const codes = await this.prisma.recoveryCode.findMany({
      where: { userId },
      select: { usedAt: true, createdAt: true },
    });
    return {
      remaining: codes.filter((c) => !c.usedAt).length,
      generatedAt: codes[0]?.createdAt ?? null,
    };
  }

  /** Consumes a normalized code (see recoveryCodeSchema) and returns its owner. */
  async redeemCode(code: string): Promise<string> {
    const hash = sha256(code);
    const row = await this.prisma.recoveryCode.findUnique({ where: { codeHash: hash } });
    if (!row || row.usedAt || !safeEqual(row.codeHash, hash)) throw invalidCode();
    // Single use: only one concurrent request can flip usedAt.
    const { count } = await this.prisma.recoveryCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count !== 1) throw invalidCode();
    return row.userId;
  }

  // ─── Email / phone recovery with a waiting period ──────────────────────────

  /** Called after the user proved control of a verified contact with a one-time code. */
  async request(userId: string, channel: ContactType): Promise<RecoveryState> {
    const now = new Date();
    await this.prisma.recoveryRequest.updateMany({
      where: { userId, ...pending, expiresAt: { lte: now } },
      data: { cancelledAt: now, cancelReason: 'expired' },
    });
    const open = await this.openRequest(userId);
    if (open) return this.state(open);

    const token = randomToken();
    const availableAt = new Date(now.getTime() + WAIT_MS);
    try {
      await this.prisma.recoveryRequest.create({
        data: {
          userId,
          channel,
          cancelTokenHash: sha256(token),
          availableAt,
          expiresAt: new Date(availableAt.getTime() + READY_MS),
        },
      });
    } catch (err) {
      // A concurrent verification opened the request first: report that one.
      const winner = isUniqueViolation(err) ? await this.openRequest(userId) : null;
      if (!winner) throw err;
      return this.state(winner);
    }
    await this.users.notifySecurityEvent(
      userId,
      `Someone asked to recover your Authora account using your ${
        channel === 'EMAIL' ? 'email address' : 'phone number'
      }. For your security they cannot finish before ${availableAt.toUTCString()}. ` +
        `If this wasn't you, cancel it now: ${this.env.AUTH_ORIGIN}/account/recovery/cancel#${token} ` +
        `Signing in with one of your passkeys or a recovery code also cancels it.`,
    );
    return { status: 'pending', availableAt, created: true };
  }

  /** Atomically closes a ready request; false if it was cancelled or completed meanwhile. */
  async complete(requestId: string): Promise<boolean> {
    const { count } = await this.prisma.recoveryRequest.updateMany({
      where: {
        id: requestId,
        ...pending,
        availableAt: { lte: new Date() },
        expiresAt: { gt: new Date() },
      },
      data: { completedAt: new Date() },
    });
    return count === 1;
  }

  /** Cancels any pending request because the user just proved a stronger factor. */
  async cancelPending(userId: string, reason: 'passkey' | 'recovery_code'): Promise<number> {
    const { count } = await this.prisma.recoveryRequest.updateMany({
      where: { userId, ...pending },
      data: { cancelledAt: new Date(), cancelReason: reason },
    });
    if (count) {
      await this.users.notifySecurityEvent(
        userId,
        'A pending recovery of your Authora account was cancelled because you signed in.',
      );
    }
    return count;
  }

  /** "This wasn't me": returns the affected user, or null for an unknown or closed request. */
  async cancelByToken(token: string): Promise<string | null> {
    const row = await this.prisma.recoveryRequest.findUnique({
      where: { cancelTokenHash: sha256(token) },
    });
    if (!row) return null;
    const { count } = await this.prisma.recoveryRequest.updateMany({
      where: { id: row.id, ...pending },
      data: { cancelledAt: new Date(), cancelReason: 'user' },
    });
    return count === 1 ? row.userId : null;
  }

  // ─── After recovery ─────────────────────────────────────────────────────────

  /**
   * Signs the user out everywhere else: deletes their provider sessions, grants and every
   * token issued under those grants, and revokes portal access tokens issued until now.
   * `keepSessionId` is the browser completing recovery; its next portal token is newer.
   */
  async revokeOtherSessions(userId: string, keepSessionId?: string): Promise<number> {
    await this.revocation.revokeAll(userId);
    const grants = await this.prisma.oidcPayload.findMany({
      where: { type: 'Grant', accountId: userId },
      select: { id: true },
    });
    const { count } = await this.prisma.oidcPayload.deleteMany({
      where: {
        OR: [
          { accountId: userId, type: { in: SESSION_MODELS } },
          { grantId: { in: grants.map((g) => g.id) } },
        ],
        NOT: keepSessionId ? { id: keepSessionId, type: 'Session' } : undefined,
      },
    });
    return count;
  }

  private openRequest(userId: string) {
    return this.prisma.recoveryRequest.findFirst({ where: { userId, ...pending } });
  }

  private state(open: RecoveryRequest): RecoveryState {
    return open.availableAt <= new Date()
      ? { status: 'ready', requestId: open.id }
      : { status: 'pending', availableAt: open.availableAt, created: false };
  }
}

const invalidCode = () =>
  new AppError(ErrorCodes.RECOVERY_CODE_INVALID, 'That recovery code is incorrect or was used.');
