import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@authaas/db';
import { testEnv } from './test-env.js';

/** Creates the isolated test database (once) and applies migrations. */
export default async function globalSetup() {
  const env = testEnv(process.env);
  const adminUrl = new URL(env.DATABASE_URL!);
  adminUrl.pathname = '/postgres';
  const admin = new PrismaClient({ datasourceUrl: adminUrl.href });
  try {
    await admin.$executeRawUnsafe('CREATE DATABASE authaas_test');
  } catch (err) {
    if (!String(err).includes('already exists')) throw err;
  } finally {
    await admin.$disconnect();
  }
  execSync('pnpm exec prisma migrate deploy', {
    cwd: fileURLToPath(new URL('../../../packages/db', import.meta.url)),
    env: { ...process.env, DATABASE_URL: env.DATABASE_URL },
    stdio: 'pipe',
  });
}
