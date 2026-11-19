import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/index.js';
import { OidcService } from './oidc.service.js';

@Module({ imports: [KeysModule], providers: [OidcService], exports: [OidcService] })
export class OidcModule {}

export { OidcService } from './oidc.service.js';
