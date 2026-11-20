import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@authaas/shared';
import { AppError } from '../common/errors.js';
import { RedisService } from './redis.service.js';

export interface Limit {
  /** Stable bucket name, e.g. "otp:send". */
  name: string;
  /** Who is being limited, e.g. an IP or a normalized email. */
  key: string;
  max: number;
  windowSeconds: number;
}

const limited = () =>
  new AppError(
    ErrorCodes.RATE_LIMITED,
    'Too many attempts. Please wait and try again.',
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Fixed-window limiter shared by every API instance through Redis. */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: RedisService) {}

  /** Rejects once `limit` was consumed `max` times, without counting this call. */
  async assertBelow(limit: Limit): Promise<void> {
    if (Number(await this.redis.get(`rl:${limit.name}:${limit.key}`)) >= limit.max) throw limited();
  }

  async consume(...limits: Limit[]): Promise<void> {
    for (const limit of limits) {
      const key = `rl:${limit.name}:${limit.key}`;
      const [[, count]] = (await this.redis
        .multi()
        .incr(key)
        .expire(key, limit.windowSeconds, 'NX')
        .exec()) as [[null, number], [null, number]];
      if (count > limit.max) throw limited();
    }
  }
}
