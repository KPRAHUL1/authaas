import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/index.js';
import { IdentityModule } from '../identity/index.js';
import { OidcModule } from '../oidc/index.js';
import { InteractionController } from './interaction.controller.js';

/** Hosted login backend: bridges WebAuthn ceremonies into OIDC interactions. */
@Module({
  imports: [ConsentModule, IdentityModule, OidcModule],
  controllers: [InteractionController],
})
export class InteractionModule {}
