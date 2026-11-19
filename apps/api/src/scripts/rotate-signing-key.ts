/**
 * Signing-key rotation (see docs/runbooks/key-rotation.md):
 *   rotate             create a new ACTIVE key; the previous one becomes RETIRING
 *   retire --days=N    drop RETIRING keys older than N days (> longest token lifetime) from JWKS
 * Restart API instances after either step so they load the new key set.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { InfraModule } from '../infra/infra.module.js';
import { KeysModule, SigningKeyService } from '../modules/keys/index.js';

@Module({ imports: [InfraModule, KeysModule] })
class KeyAdminModule {}

const app = await NestFactory.createApplicationContext(KeyAdminModule, {
  logger: ['error', 'warn', 'log'],
});
const keys = app.get(SigningKeyService);
const [command, flag] = process.argv.slice(2);

if (command === 'retire') {
  const days = Number(flag?.replace('--days=', '') ?? 15);
  const count = await keys.retire(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
  process.stdout.write(`Retired ${count} key(s)\n`);
} else {
  process.stdout.write(`New active key: ${await keys.rotate()}\n`);
}
await app.close();
