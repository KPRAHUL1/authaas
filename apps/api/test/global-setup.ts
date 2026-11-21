import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@authaas/db';
import { testEnv } from './test-env.js';

const adminDbName = (url: string) => new URL(url).pathname.slice(1);

/** Creates the isolated test database (once) and applies migrations. */
export default async function globalSetup() {
  const env = testEnv(process.env);
  const adminUrl = new URL(env.DATABASE_URL!);
  adminUrl.pathname = '/postgres';
  const admin = new PrismaClient({ datasourceUrl: adminUrl.href });
  try {
    // The name is validated in testEnv (lowercase identifier), so quoting it is safe.
    await admin.$executeRawUnsafe(`CREATE DATABASE "${adminDbName(env.DATABASE_URL!)}"`);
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
