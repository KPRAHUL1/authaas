/**
 * Idempotent bootstrap data:
 *  - the platform organization and the first-party developer-portal client (every environment)
 *  - a demo organization with the sample app client (development only)
 * Client secrets come from the environment (Secrets Manager in AWS) and are stored hashed.
 */
import { PrismaClient, type Prisma } from '@authaas/db';
import { sha256 } from '../common/crypto.js';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const prisma = new PrismaClient();

async function upsertOrg(slug: string, name: string, isPlatform: boolean) {
  return prisma.organization.upsert({
    where: { slug },
    create: { slug, name, isPlatform },
    update: {},
  });
}

async function upsertClient(data: Omit<Prisma.ApplicationUncheckedCreateInput, 'id'>) {
  // Secrets and URLs follow the environment on every run; ids stay stable.
  const { organizationId: _org, clientId, ...mutable } = data;
  await prisma.application.upsert({ where: { clientId }, create: data, update: mutable });
}

async function main() {
  const platform = await upsertOrg('authaas-platform', 'AuthaaS Platform', true);
  const portalOrigin = required('PORTAL_ORIGIN');
  await upsertClient({
    organizationId: platform.id,
    name: 'AuthaaS Developer Portal',
    type: 'WEB',
    environment: 'PRODUCTION',
    firstParty: true,
    clientId: required('PORTAL_CLIENT_ID'),
    clientSecretHash: sha256(required('PORTAL_CLIENT_SECRET')),
    redirectUris: [`${portalOrigin}/auth/callback`],
    postLogoutRedirectUris: [`${portalOrigin}/`],
    allowedOrigins: [],
  });

  if (process.env.NODE_ENV === 'development') {
    const demo = await upsertOrg('demo-company', 'Demo Company', false);
    const sampleOrigin = required('SAMPLE_APP_ORIGIN');
    await upsertClient({
      organizationId: demo.id,
      name: 'Sample App',
      type: 'WEB',
      environment: 'DEVELOPMENT',
      clientId: required('SAMPLE_APP_CLIENT_ID'),
      clientSecretHash: sha256(required('SAMPLE_APP_CLIENT_SECRET')),
      redirectUris: [`${sampleOrigin}/callback`],
      postLogoutRedirectUris: [`${sampleOrigin}/`],
      allowedOrigins: [],
    });
  }
  process.stdout.write('Seed complete\n');
}

await main().finally(() => prisma.$disconnect());
