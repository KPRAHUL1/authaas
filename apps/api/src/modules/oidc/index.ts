import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { OidcService } from './oidc.service.js';
import { SessionService } from './session.service.js';

@Module({
  imports: [IdentityModule, KeysModule],
  providers: [OidcService, SessionService],
  exports: [OidcService, SessionService],
})
export class OidcModule {}

export { BLOCKED_REASON, OidcService } from './oidc.service.js';
export { SessionService } from './session.service.js';
