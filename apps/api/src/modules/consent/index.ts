import { Module } from '@nestjs/common';
import { ConsentService } from './consent.service.js';

/** Remembered user consent per application, and its revocation. */
@Module({ providers: [ConsentService], exports: [ConsentService] })
export class ConsentModule {}

export { ConsentService, SCOPE_DESCRIPTIONS, type ConsentPrompt } from './consent.service.js';
