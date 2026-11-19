import { Injectable } from '@nestjs/common';
import type { ContactType } from '@authaas/db';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { otpCode, safeEqual, sha256 } from '../../common/crypto.js';
import { RedisService } from '../../infra/redis.service.js';
import { NotificationService } from '../notifications/index.js';

const OTP_TTL_SECONDS = 600;
const MAX_ATTEMPTS = 5;

export interface OtpTarget {
  type: ContactType;
  value: string;
  /** Optional payload returned on successful verification (e.g. the user id in recovery). */
  userId?: string;
}

const invalid = () =>
  new AppError(ErrorCodes.OTP_INVALID, 'That code is incorrect or has expired.');

/** Six-digit one-time codes, stored hashed, max 5 attempts, 10-minute lifetime, single use. */
@Injectable()
export class OtpService {
  constructor(
    private readonly redis: RedisService,
    private readonly notifications: NotificationService,
  ) {}

  /** Fails fast for channels this deployment cannot deliver to (e.g. SMS disabled). */
  assertDeliverable(type: ContactType) {
    this.notifications.assertDeliverable(type);
  }

  async send(key: string, target: OtpTarget, purpose: string): Promise<void> {
    const code = otpCode();
    const redisKey = `otp:${key}`;
    await this.redis
      .multi()
      .del(redisKey)
      .hset(redisKey, { hash: sha256(code), target: JSON.stringify(target), attempts: 0 })
      .expire(redisKey, OTP_TTL_SECONDS)
      .exec();
    await this.notifications.send(
      target.type,
      target.value,
      `Your AuthaaS code`,
      `Your AuthaaS ${purpose} code is ${code}. It expires in 10 minutes. ` +
        `If you did not request this, you can ignore this message.`,
    );
  }

  async verify(key: string, code: string): Promise<OtpTarget> {
    const redisKey = `otp:${key}`;
    const attempts = await this.redis.hincrby(redisKey, 'attempts', 1);
    const [hash, target] = await this.redis.hmget(redisKey, 'hash', 'target');
    if (!hash || !target || attempts > MAX_ATTEMPTS) {
      await this.redis.del(redisKey);
      throw invalid();
    }
    if (!safeEqual(hash, sha256(code))) throw invalid();
    // Single use: only the caller that deletes the key wins a concurrent race.
    if ((await this.redis.del(redisKey)) !== 1) throw invalid();
    return JSON.parse(target) as OtpTarget;
  }
}
