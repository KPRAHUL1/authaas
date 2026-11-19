import { Controller, Get, HttpException, Module } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma.service.js';
import { RedisService } from '../../infra/redis.service.js';

@Controller('health')
class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Liveness: the process is up. Used by container restarts. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies reachable. Used by the load balancer. */
  @Get('ready')
  async ready() {
    const checks = await Promise.allSettled([this.prisma.$queryRaw`SELECT 1`, this.redis.ping()]);
    const [db, redis] = checks.map((c) => (c.status === 'fulfilled' ? 'ok' : 'down'));
    if (db !== 'ok' || redis !== 'ok') throw new HttpException({ status: 'down', db, redis }, 503);
    return { status: 'ok', db, redis };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
