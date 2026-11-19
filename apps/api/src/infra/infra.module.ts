import { Global, Module } from '@nestjs/common';
import { ENV, loadEnv } from '../config/env.js';
import { PrismaService } from './prisma.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RedisService } from './redis.service.js';

/** Process-wide singletons: validated config, database, Redis, rate limiting. */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: () => loadEnv() },
    PrismaService,
    RedisService,
    RateLimiter,
  ],
  exports: [ENV, PrismaService, RedisService, RateLimiter],
})
export class InfraModule {}
