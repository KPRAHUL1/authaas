import { Module } from '@nestjs/common';
import { ENV } from '../../config/env.js';
import { createKeyEncrypter, KEY_ENCRYPTER } from './key-encrypter.js';
import { SigningKeyService } from './signing-key.service.js';

@Module({
  providers: [
    SigningKeyService,
    { provide: KEY_ENCRYPTER, inject: [ENV], useFactory: createKeyEncrypter },
  ],
  exports: [SigningKeyService, KEY_ENCRYPTER],
})
export class KeysModule {}

export { SigningKeyService } from './signing-key.service.js';
export { KEY_ENCRYPTER, type KeyEncrypter } from './key-encrypter.js';
