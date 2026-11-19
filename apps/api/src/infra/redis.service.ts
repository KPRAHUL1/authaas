import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    super(env.REDIS_URL, { maxRetriesPerRequest: 2, enableAutoPipelining: true });
  }
  async onModuleDestroy() {
    await this.quit();
  }

  /** Stores JSON with a TTL. */
  async putJson(key: string, value: unknown, ttlSeconds: number) {
    await this.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  /** Atomically reads and deletes: the basis of every single-use challenge and code. */
  async takeJson<T>(key: string): Promise<T | null> {
    const raw = await this.getdel(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }
}
