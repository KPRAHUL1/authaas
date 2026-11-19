import { Module } from '@nestjs/common';
import { OtpService } from './otp.service.js';
import { PasskeyService } from './passkey.service.js';
import { UserService } from './user.service.js';

/** Global identity: users, passkeys and verified recovery contacts. */
@Module({
  providers: [PasskeyService, OtpService, UserService],
  exports: [PasskeyService, OtpService, UserService],
})
export class IdentityModule {}

export { PasskeyService, type NewCredential } from './passkey.service.js';
export { OtpService, type OtpTarget } from './otp.service.js';
export { UserService } from './user.service.js';
