import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { RedisService } from '../../infra/redis.service.js';

const STEP_UP_SECONDS = 300;
const CEREMONY_TTL_SECONDS = 300;

export type StepUpPurpose = 'verify' | 'add_passkey';

/** A WebAuthn ceremony on the auth domain, started by a signed-in portal session. */
export interface Ceremony {
  userId: string;
  /** The portal session (access token `jti`) that receives the step-up. */
  sessionId: string;
  purpose: StepUpPurpose;
  /** Set once this ceremony's own assertion succeeded (gates passkey enrollment). */
  verified?: boolean;
}

/**
 * Step-up: sensitive account changes need a user-verified passkey assertion made in the
 * last 5 minutes. The timestamp lives only in Redis, keyed by user and portal session, so a
 * fresh verification on one device never unlocks another session.
 */
@Injectable()
export class StepUpService {
  constructor(private readonly redis: RedisService) {}

  async record(userId: string, sessionId: string) {
    await this.redis.set(`stepup:${userId}:${sessionId}`, Date.now(), 'EX', STEP_UP_SECONDS);
  }

  async verifiedUntil(userId: string, sessionId: string | undefined): Promise<Date | null> {
    if (!sessionId) return null;
    const at = Number(await this.redis.get(`stepup:${userId}:${sessionId}`));
    const until = at ? new Date(at + STEP_UP_SECONDS * 1000) : null;
    return until && until > new Date() ? until : null;
  }

  async require(userId: string, sessionId: string | undefined) {
    if (!(await this.verifiedUntil(userId, sessionId))) {
      throw new AppError(
        ErrorCodes.STEP_UP_REQUIRED,
        'Please confirm it’s you with your passkey, then try again.',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  async createCeremony(ceremony: Ceremony): Promise<string> {
    const id = randomToken();
    await this.redis.putJson(`ceremony:${id}`, ceremony, CEREMONY_TTL_SECONDS);
    return id;
  }

  getCeremony(id: string) {
    return this.redis.getJson<Ceremony>(`ceremony:${id}`);
  }

  /** Keeps the original expiry: a ceremony never lives longer than 5 minutes. */
  async markVerified(id: string, ceremony: Ceremony) {
    await this.redis.set(
      `ceremony:${id}`,
      JSON.stringify({ ...ceremony, verified: true }),
      'KEEPTTL',
    );
  }

  /** Single use: only the caller that deletes the ceremony may act on it. */
  async endCeremony(id: string) {
    return (await this.redis.del(`ceremony:${id}`)) === 1;
  }
}
