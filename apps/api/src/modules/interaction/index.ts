import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/index.js';
import { IdentityModule } from '../identity/index.js';
import { OidcModule } from '../oidc/index.js';
import { RiskModule } from '../risk/index.js';
import { AccountController } from './account.controller.js';
import { InteractionController } from './interaction.controller.js';

/** Hosted login backend: WebAuthn ceremonies for OIDC interactions and account step-up. */
@Module({
  imports: [ConsentModule, IdentityModule, OidcModule, RiskModule],
  controllers: [InteractionController, AccountController],
})
export class InteractionModule {}
