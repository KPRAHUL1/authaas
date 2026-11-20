import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { ErrorCodes } from '@authaas/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { AuditService } from '../audit/index.js';
import {
  PasskeyService,
  RecoveryService,
  StepUpService,
  UserService,
  type Ceremony,
} from '../identity/index.js';
import { credentialBody } from './credential.js';

const MINUTE = 60;

const expired = () =>
  new AppError(
    ErrorCodes.INTERACTION_EXPIRED,
    'This verification expired. Return to your account and try again.',
  );

/**
 * Account ceremonies on the auth domain, outside any OIDC interaction (served under the
 * already-routed /interaction/<x>/api prefix). The portal cannot run WebAuthn for our RP ID,
 * so it creates a ceremony server-side and sends the browser to /account/verify/<id>:
 *
 * 1. `verify` asserts one of *that user's* passkeys with user verification. The step-up is
 *    not granted here: the browser goes back to the portal with a one-time code that only
 *    the portal session that created the ceremony can redeem. A ceremony link relayed to
 *    the user (who unlocks their passkey for it) therefore unlocks nothing for the relayer.
 * 2. For `add_passkey`, the same response carries the registration challenge, so only the
 *    browser that just verified can enroll the new passkey.
 * The verify page shows when, from where and with which browser the ceremony was requested.
 */
@Controller('interaction/account/api')
export class AccountController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly passkeys: PasskeyService,
    private readonly users: UserService,
    private readonly stepUp: StepUpService,
    private readonly recovery: RecoveryService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  @Get('ceremonies/:id')
  async ceremony(@Param('id') id: string) {
    const { purpose, requestedAt, ip, userAgent } = await this.load(id);
    return { purpose, requestedAt: new Date(requestedAt), ip, userAgent };
  }

  @Post('ceremonies/:id/options')
  @HttpCode(200)
  async options(@Param('id') id: string, @Req() req: Request) {
    await this.limit(req);
    const c = await this.load(id);
    return this.passkeys.authenticationOptions(`ceremony:${id}`, c.userId);
  }

  @Post('ceremonies/:id/verify')
  @HttpCode(200)
  async verify(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    await this.limit(req);
    const c = await this.load(id);
    const { credential } = parse(credentialBody, body);
    try {
      const userId = await this.passkeys.verifyAuthentication(
        `ceremony:${id}`,
        credential as unknown as AuthenticationResponseJSON,
      );
      if (userId !== c.userId) {
        throw new AppError(
          ErrorCodes.PASSKEY_VERIFICATION_FAILED,
          'Use a passkey of the account you are signed in to.',
        );
      }
    } catch (err) {
      await this.audit.record({
        action: 'auth.step_up',
        outcome: 'FAILURE',
        actorUserId: c.userId,
        metadata: { reason: err instanceof AppError ? err.code : 'error' },
        meta: requestMeta(req),
      });
      throw err;
    }
    await this.audit.record({
      action: 'auth.step_up',
      outcome: 'SUCCESS',
      actorUserId: c.userId,
      meta: requestMeta(req),
    });
    // Using a passkey proves the owner is present: any pending recovery is not them.
    await this.recovery.cancelPending(c.userId, 'passkey');

    if (c.purpose === 'verify') {
      if (!(await this.stepUp.endCeremony(id))) throw expired();
      return { redirectTo: await this.returnTo(c) };
    }
    await this.stepUp.markVerified(id, c);
    const user = await this.users.getActive(c.userId);
    return {
      options: await this.passkeys.registrationOptions(`ceremony:${id}`, {
        userHandle: new Uint8Array(user.userHandle),
        name: user.displayName ?? 'Authora account',
        existingUserId: user.id,
      }),
    };
  }

  @Post('ceremonies/:id/passkey')
  @HttpCode(200)
  async addPasskey(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    await this.limit(req);
    const c = await this.load(id);
    if (c.purpose !== 'add_passkey' || !c.verified) throw expired();
    const { credential } = parse(credentialBody, body);
    const newCredential = await this.passkeys.verifyRegistration(
      `ceremony:${id}`,
      credential as unknown as RegistrationResponseJSON,
    );
    if (!(await this.stepUp.endCeremony(id))) throw expired();
    const passkey = await this.users.addPasskey(c.userId, newCredential);
    await this.audit.record({
      action: 'passkey.added',
      outcome: 'SUCCESS',
      actorUserId: c.userId,
      targetType: 'passkey',
      targetId: passkey.id,
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(
      c.userId,
      `A new passkey (“${passkey.label}”) was added to your account.`,
    );
    return { redirectTo: await this.returnTo(c) };
  }

  /** The "this wasn't me" link sent to every contact when email/phone recovery starts. */
  @Post('recovery/cancel')
  @HttpCode(200)
  async cancelRecovery(@Body() body: unknown, @Req() req: Request) {
    await this.limiter.consume({
      name: 'recovery:cancel',
      key: req.ip ?? 'unknown',
      max: 10,
      windowSeconds: 10 * MINUTE,
    });
    const { token } = parse(z.object({ token: z.string().min(20).max(200) }), body);
    const userId = await this.recovery.cancelByToken(token);
    if (!userId) {
      throw new AppError(
        ErrorCodes.NOT_FOUND,
        'This recovery request was already completed, cancelled or does not exist.',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.audit.record({
      action: 'recovery.cancelled',
      outcome: 'SUCCESS',
      actorUserId: userId,
      metadata: { reason: 'user' },
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(
      userId,
      'The pending recovery of your Authora account was cancelled. ' +
        'If someone else started it, consider adding a passkey or recovery codes.',
    );
    return { cancelled: true };
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private async load(id: string): Promise<Ceremony> {
    const c = /^[\w-]{20,100}$/.test(id) ? await this.stepUp.getCeremony(id) : null;
    if (!c) throw expired();
    return c;
  }

  private limit(req: Request) {
    return this.limiter.consume({
      name: 'account:ceremony',
      key: req.ip ?? 'unknown',
      max: 30,
      windowSeconds: MINUTE,
    });
  }

  /** Back to the portal (configured origin only) with the code for the requesting session. */
  private async returnTo(c: Ceremony) {
    const code = await this.stepUp.issueCode(c);
    return `${this.env.PORTAL_ORIGIN}/account/step-up/done?code=${encodeURIComponent(code)}`;
  }
}
