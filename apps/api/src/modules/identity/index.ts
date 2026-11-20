import { Module } from '@nestjs/common';
import { OtpService } from './otp.service.js';
import { PasskeyService } from './passkey.service.js';
import { RecoveryService } from './recovery.service.js';
import { StepUpService } from './step-up.service.js';
import { UserService } from './user.service.js';

/** Global identity: users, passkeys, recovery (contacts, codes, waiting period) and step-up. */
@Module({
  providers: [PasskeyService, OtpService, UserService, RecoveryService, StepUpService],
  exports: [PasskeyService, OtpService, UserService, RecoveryService, StepUpService],
})
export class IdentityModule {}

export { PasskeyService, type NewCredential } from './passkey.service.js';
export { OtpService, type OtpTarget } from './otp.service.js';
export { UserService } from './user.service.js';
export { RecoveryService, type RecoveryState } from './recovery.service.js';
export { StepUpService, type Ceremony, type StepUpPurpose } from './step-up.service.js';
