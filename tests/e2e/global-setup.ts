import { Redis } from 'ioredis';

/**
 * Repeated local runs exceed the (intentionally strict) sign-up and recovery rate limits.
 * Clear only the rate-limit counters of the local stack before each run.
 */
export default async function globalSetup() {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);
  await redis.quit();
}
