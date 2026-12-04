import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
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

/** `retryAfterSeconds` (also sent as `Retry-After`) is when a slot opens in the window. */
const limited = (limit: Limit, retryAfterSeconds: number) =>
  new AppError(
    ErrorCodes.RATE_LIMITED,
    'Too many attempts. Please wait and try again.',
    HttpStatus.TOO_MANY_REQUESTS,
    { retryAfterSeconds: Math.max(1, Math.min(limit.windowSeconds, retryAfterSeconds)) },
  );

const SLIDING_CHECK_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local cutoff = now - window

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry = math.ceil(window / 1000)
  if oldest[2] then
    retry = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
  end
  return {0, retry}
end
return {1, 0}
`;

const SLIDING_CONSUME_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - window

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry = math.ceil(window / 1000)
  if oldest[2] then
    retry = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
  end
  return {0, retry}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

/** Sliding-window limiter shared by every API instance through Redis. */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: RedisService) {}

  /** Rejects once `limit` was consumed `max` times in the trailing window, without counting this call. */
  async assertBelow(limit: Limit): Promise<void> {
    const key = `rl:${limit.name}:${limit.key}`;
    const [allowed, retry] = (await this.redis.eval(
      SLIDING_CHECK_LUA,
      1,
      key,
      Date.now(),
      limit.windowSeconds * 1000,
      limit.max,
    )) as [number, number];
    if (allowed !== 1) throw limited(limit, retry);
  }

  async consume(...limits: Limit[]): Promise<void> {
    for (const limit of limits) {
      await this.assertBelow(limit);
    }
    for (const limit of limits) {
      const key = `rl:${limit.name}:${limit.key}`;
      const now = Date.now();
      const member = `${now}:${randomBytes(6).toString('hex')}`;
      const [allowed, retry] = (await this.redis.eval(
        SLIDING_CONSUME_LUA,
        1,
        key,
        now,
        limit.windowSeconds * 1000,
        limit.max,
        member,
      )) as [number, number];
      if (allowed !== 1) throw limited(limit, retry);
    }
  }
}
