/**
 * Operator incident/compliance administration CLI (see docs/runbooks/operator-admin.md):
 *   user:disable <userId>
 *   user:enable <userId>
 *   org:suspend <orgId|slug>
 *   org:activate <orgId|slug>
 */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { InfraModule } from '../infra/infra.module.js';
import { PrismaService } from '../infra/prisma.service.js';
import { AuditModule, AuditService } from '../modules/audit/index.js';
import { AccessRevocationService, IdentityModule } from '../modules/identity/index.js';
import { NotificationsModule } from '../modules/notifications/index.js';
import { OidcModule, SessionService } from '../modules/oidc/index.js';

@Module({ imports: [InfraModule, AuditModule, NotificationsModule, IdentityModule, OidcModule] })
class OperatorAdminModule {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const [command, target] = process.argv.slice(2);
if (!command || !target) {
  process.stderr.write(
    'Usage: admin.js <user:disable|user:enable|org:suspend|org:activate> <id-or-slug>\n',
  );
  process.exit(1);
}

const app = await NestFactory.createApplicationContext(OperatorAdminModule, {
  logger: ['error', 'warn'],
});

try {
  const prisma = app.get(PrismaService);
  const sessions = app.get(SessionService);
  const revocation = app.get(AccessRevocationService);
  const audit = app.get(AuditService);

  if (command === 'user:disable' || command === 'user:enable') {
    if (!UUID.test(target)) throw new Error(`Invalid user UUID: ${target}`);
    const status = command === 'user:disable' ? 'DISABLED' : 'ACTIVE';
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: target }, data: { status } });
      if (status === 'DISABLED') await sessions.revokeAccount(target, tx);
    });
    if (status === 'DISABLED') await revocation.revokeAll(target);
    await audit.record({
      action: status === 'DISABLED' ? 'operator.user_disabled' : 'operator.user_enabled',
      outcome: 'SUCCESS',
      targetType: 'user',
      targetId: target,
    });
    process.stdout.write(`User ${target} -> ${status}\n`);
  } else if (command === 'org:suspend' || command === 'org:activate') {
    const status = command === 'org:suspend' ? 'SUSPENDED' : 'ACTIVE';
    const org = await prisma.organization.findFirstOrThrow({
      where: UUID.test(target) ? { id: target } : { slug: target },
      include: { applications: { select: { clientId: true } } },
    });
    if (org.isPlatform && status === 'SUSPENDED') {
      throw new Error('Refusing to suspend the platform organization');
    }
    await prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: org.id }, data: { status } });
      if (status === 'SUSPENDED') {
        await sessions.revokeClients(
          org.applications.map((a) => a.clientId),
          undefined,
          tx,
        );
      }
    });
    await audit.record({
      action: status === 'SUSPENDED' ? 'operator.org_suspended' : 'operator.org_activated',
      outcome: 'SUCCESS',
      organizationId: org.id,
      targetType: 'organization',
      targetId: org.id,
    });
    process.stdout.write(`Organization ${org.slug} (${org.id}) -> ${status}\n`);
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
} finally {
  await app.close();
}
