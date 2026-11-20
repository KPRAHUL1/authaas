import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { OidcService } from './oidc.service.js';

@Module({ imports: [IdentityModule, KeysModule], providers: [OidcService], exports: [OidcService] })
export class OidcModule {}

export { OidcService } from './oidc.service.js';
