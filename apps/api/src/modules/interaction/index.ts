import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/index.js';
import { OidcModule } from '../oidc/index.js';
import { InteractionController } from './interaction.controller.js';

/** Hosted login backend: bridges WebAuthn ceremonies into OIDC interactions. */
@Module({ imports: [IdentityModule, OidcModule], controllers: [InteractionController] })
export class InteractionModule {}
