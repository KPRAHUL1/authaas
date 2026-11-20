import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import {
  ErrorCodes,
  otpCodeSchema,
  signupStartSchema,
  startContactVerificationSchema,
} from '@authaas/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { requestMeta } from '../../common/request-meta.js';
import { parse } from '../../common/validation.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RateLimiter } from '../../infra/rate-limiter.js';
import { RedisService } from '../../infra/redis.service.js';
import { AuditService } from '../audit/index.js';
import { ConsentService, SCOPE_DESCRIPTIONS, type ConsentPrompt } from '../consent/index.js';
import { OtpService, PasskeyService, UserService } from '../identity/index.js';
import { OidcService } from '../oidc/index.js';

const STATE_TTL_SECONDS = 600;
const MINUTE = 60;

/** Shape check only; the WebAuthn library performs full verification. */
const credentialSchema = z
  .object({
    id: z.string().min(1).max(1024),
    rawId: z.string().min(1).max(1024),
    type: z.literal('public-key'),
    response: z.object({}).passthrough(),
    clientExtensionResults: z.object({}).passthrough(),
  })
  .passthrough();
const credentialBody = z.object({ credential: credentialSchema });

interface SignupState {
  userHandle: string;
  displayName?: string;
}
/** A user who proved control of this interaction (new sign-up or completed recovery). */
interface InteractionUser {
  userId: string;
}

const expired = () =>
  new AppError(ErrorCodes.INTERACTION_EXPIRED, 'This sign-in session expired. Please start again.');

/**
 * Backend for the hosted login UI. Every route lives under /interaction/:uid so the
 * provider's interaction cookie (path-scoped to that prefix) binds requests to the browser
 * that started the flow; a leaked uid alone is useless.
 */
@Controller('interaction/:uid/api')
export class InteractionController {
  constructor(
    private readonly oidc: OidcService,
    private readonly passkeys: PasskeyService,
    private readonly otp: OtpService,
    private readonly users: UserService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly consents: ConsentService,
  ) {}

  @Get()
  async details(
    @Param('uid') uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    const clientId = String(details.params.client_id);
    const app = await this.prisma.application.findUnique({
      where: { clientId },
      select: { name: true, organization: { select: { name: true } } },
    });
    const prompt = details.prompt as ConsentPrompt & { name: string };
    const accountId = details.session?.accountId;
    const consent =
      prompt.name === 'consent' && accountId
        ? {
            required: !(await this.consents.canSkipScreen(accountId, clientId, prompt)),
            scopes: this.consents
              .requestedScopes(prompt)
              .filter((s) => s in SCOPE_DESCRIPTIONS)
              .map((scope) => ({ scope, description: SCOPE_DESCRIPTIONS[scope] })),
          }
        : undefined;
    return {
      prompt: prompt.name,
      client: { name: app?.name ?? 'Application', organization: app?.organization.name },
      signedUp: Boolean(await this.redis.exists(`ix:user:${uid}`)),
      consent,
    };
  }

  // ─── Sign in with an existing passkey ─────────────────────────────────────

  @Post('login/options')
  @HttpCode(200)
  async loginOptions(
    @Param('uid') uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    await this.limiter.consume({
      name: 'login:options',
      key: this.ip(req),
      max: 30,
      windowSeconds: MINUTE,
    });
    return this.passkeys.authenticationOptions(uid);
  }

  @Post('login/verify')
  @HttpCode(200)
  async loginVerify(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    await this.limiter.consume({
      name: 'login:verify',
      key: this.ip(req),
      max: 30,
      windowSeconds: MINUTE,
    });
    const { credential } = parse(credentialBody, body);
    let userId: string;
    try {
      userId = await this.passkeys.verifyAuthentication(
        uid,
        credential as unknown as AuthenticationResponseJSON,
      );
    } catch (err) {
      await this.audit.record({
        action: 'auth.passkey_login',
        outcome: 'FAILURE',
        metadata: {
          reason: err instanceof AppError ? err.code : 'error',
          clientId: String(details.params.client_id),
        },
        meta: requestMeta(req),
      });
      throw err;
    }
    return this.finishLogin(req, res, details, userId, 'auth.passkey_login');
  }

  // ─── Passkey-first sign-up ────────────────────────────────────────────────

  @Post('signup/options')
  @HttpCode(200)
  async signupOptions(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    await this.limiter.consume({
      name: 'signup',
      key: this.ip(req),
      max: 10,
      windowSeconds: 10 * MINUTE,
    });
    const { displayName } = parse(signupStartSchema, body ?? {});
    const userHandle = this.users.newUserHandle();
    await this.redis.putJson(
      `ix:signup:${uid}`,
      {
        userHandle: Buffer.from(userHandle).toString('base64url'),
        displayName,
      } satisfies SignupState,
      STATE_TTL_SECONDS,
    );
    return this.passkeys.registrationOptions(uid, {
      userHandle,
      name: displayName ?? 'Authora account',
    });
  }

  @Post('signup/verify')
  @HttpCode(200)
  async signupVerify(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const { credential } = parse(credentialBody, body);
    const state = await this.redis.takeJson<SignupState>(`ix:signup:${uid}`);
    if (!state) throw expired();
    const newCredential = await this.passkeys.verifyRegistration(
      uid,
      credential as unknown as RegistrationResponseJSON,
    );
    const user = await this.users.createWithPasskey(
      Buffer.from(state.userHandle, 'base64url'),
      state.displayName,
      newCredential,
    );
    await this.redis.putJson(
      `ix:user:${uid}`,
      { userId: user.id } satisfies InteractionUser,
      STATE_TTL_SECONDS,
    );
    await this.audit.record({
      action: 'user.signup',
      outcome: 'SUCCESS',
      actorUserId: user.id,
      meta: requestMeta(req),
    });
    return { next: 'recovery' };
  }

  /** Optional recovery contact for the user who just signed up in this interaction. */
  @Post('contacts/start')
  @HttpCode(202)
  async contactStart(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const { userId } = await this.interactionUser(uid);
    const target = parse(startContactVerificationSchema, body);
    this.otp.assertDeliverable(target.type);
    await this.limiter.consume(
      { name: 'otp:send:ip', key: this.ip(req), max: 10, windowSeconds: 10 * MINUTE },
      { name: 'otp:send:target', key: target.value, max: 3, windowSeconds: 10 * MINUTE },
    );
    await this.otp.send(`contact:${uid}`, { ...target, userId }, 'verification');
    return { sent: true };
  }

  @Post('contacts/verify')
  @HttpCode(200)
  async contactVerify(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const { userId } = await this.interactionUser(uid);
    const { code } = parse(otpCodeSchema, body);
    await this.limiter.consume({
      name: 'otp:verify',
      key: this.ip(req),
      max: 20,
      windowSeconds: 10 * MINUTE,
    });
    const target = await this.otp.verify(`contact:${uid}`, code);
    const contact = await this.users.addVerifiedContact(userId, target.type, target.value);
    await this.audit.record({
      action: 'user.contact_verified',
      outcome: 'SUCCESS',
      actorUserId: userId,
      targetType: 'contact',
      targetId: contact.id,
      meta: requestMeta(req),
    });
    return { type: contact.type, value: contact.value };
  }

  @Post('signup/finish')
  @HttpCode(200)
  async signupFinish(
    @Param('uid') uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    const { userId } = await this.interactionUser(uid);
    await this.redis.del(`ix:user:${uid}`);
    return this.finishLogin(req, res, details, userId, 'auth.signup_login');
  }

  // ─── Account recovery ─────────────────────────────────────────────────────

  /** Always answers 202 so the response never reveals whether an address is registered. */
  @Post('recovery/start')
  @HttpCode(202)
  async recoveryStart(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const target = parse(startContactVerificationSchema, body);
    this.otp.assertDeliverable(target.type);
    await this.limiter.consume(
      { name: 'recovery:ip', key: this.ip(req), max: 5, windowSeconds: 10 * MINUTE },
      { name: 'recovery:target', key: target.value, max: 3, windowSeconds: 60 * MINUTE },
    );
    const userId = await this.users.findUserIdByContact(target.type, target.value);
    await this.audit.record({
      action: 'recovery.started',
      outcome: userId ? 'SUCCESS' : 'FAILURE',
      actorUserId: userId,
      meta: requestMeta(req),
    });
    if (userId) await this.otp.send(`recovery:${uid}`, { ...target, userId }, 'account recovery');
    return { sent: true };
  }

  @Post('recovery/verify')
  @HttpCode(200)
  async recoveryVerify(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const { code } = parse(otpCodeSchema, body);
    await this.limiter.consume({
      name: 'otp:verify',
      key: this.ip(req),
      max: 20,
      windowSeconds: 10 * MINUTE,
    });
    const { userId } = await this.otp.verify(`recovery:${uid}`, code);
    const user = await this.users.getActive(userId!);
    await this.redis.putJson(
      `ix:recovery:${uid}`,
      { userId: user.id } satisfies InteractionUser,
      STATE_TTL_SECONDS,
    );
    // Recovery grants exactly one thing: enrolling a new passkey.
    return this.passkeys.registrationOptions(uid, {
      userHandle: new Uint8Array(user.userHandle),
      name: user.displayName ?? 'Authora account',
      existingUserId: user.id,
    });
  }

  @Post('recovery/passkey')
  @HttpCode(200)
  async recoveryPasskey(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    const { credential } = parse(credentialBody, body);
    const state = await this.redis.takeJson<InteractionUser>(`ix:recovery:${uid}`);
    if (!state) throw expired();
    const newCredential = await this.passkeys.verifyRegistration(
      uid,
      credential as unknown as RegistrationResponseJSON,
    );
    const passkey = await this.users.addPasskey(state.userId, newCredential);
    await this.audit.record({
      action: 'recovery.completed',
      outcome: 'SUCCESS',
      actorUserId: state.userId,
      targetType: 'passkey',
      targetId: passkey.id,
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(
      state.userId,
      'A new passkey was added to your account through account recovery. ' +
        'If this was not you, contact support immediately.',
    );
    return this.finishLogin(req, res, details, state.userId, 'auth.recovery_login');
  }

  // ─── Consent and abort ────────────────────────────────────────────────────

  /**
   * Grants what the client requested. Requires `{ approve: true }` from the consent screen,
   * unless the server decides the screen may be skipped (first-party app, or remembered
   * consent that covers every requested scope).
   */
  @Post('consent')
  @HttpCode(200)
  async consent(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    if (details.prompt.name !== 'consent' || !details.session?.accountId) throw expired();
    const accountId = details.session.accountId;
    const clientId = String(details.params.client_id);
    const prompt = details.prompt as unknown as ConsentPrompt;
    const { approve } = parse(z.object({ approve: z.boolean().optional() }), body ?? {});
    if (!approve && !(await this.consents.canSkipScreen(accountId, clientId, prompt))) {
      throw new AppError(ErrorCodes.CONSENT_REQUIRED, 'Please review and approve access first.');
    }
    const { Grant } = this.oidc.provider;
    const grant = details.grantId
      ? await Grant.find(details.grantId)
      : new Grant({
          accountId: details.session.accountId,
          clientId: String(details.params.client_id),
        });
    if (!grant) throw expired();

    const missing = details.prompt.details as {
      missingOIDCScope?: string[];
      missingOIDCClaims?: string[];
      missingResourceScopes?: Record<string, string[]>;
    };
    if (missing.missingOIDCScope) grant.addOIDCScope(missing.missingOIDCScope.join(' '));
    if (missing.missingOIDCClaims) grant.addOIDCClaims(missing.missingOIDCClaims);
    for (const [indicator, scopes] of Object.entries(missing.missingResourceScopes ?? {})) {
      grant.addResourceScope(indicator, scopes.join(' '));
    }
    const grantId = await grant.save();
    const scopes = this.consents.requestedScopes(prompt);
    await this.consents.record(accountId, clientId, scopes);
    if (approve) {
      await this.audit.record({
        action: 'consent.granted',
        outcome: 'SUCCESS',
        actorUserId: accountId,
        targetType: 'application',
        targetId: clientId,
        metadata: { scopes },
        meta: requestMeta(req),
      });
    }
    const redirectTo = await this.interactionResult(
      req,
      res,
      { consent: { grantId } },
      {
        mergeWithLastSubmission: true,
      },
    );
    return { redirectTo };
  }

  @Post('abort')
  @HttpCode(200)
  async abort(
    @Param('uid') uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    if (details.prompt.name === 'consent' && details.session?.accountId) {
      await this.audit.record({
        action: 'consent.denied',
        outcome: 'DENIED',
        actorUserId: details.session.accountId,
        targetType: 'application',
        targetId: String(details.params.client_id),
        meta: requestMeta(req),
      });
    }
    const redirectTo = await this.interactionResult(
      req,
      res,
      { error: 'access_denied', error_description: 'End-user aborted interaction' },
      { mergeWithLastSubmission: false },
    );
    return { redirectTo };
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private async interaction(uid: string, req: Request, res: Response) {
    const details = await this.oidc.provider.interactionDetails(req, res).catch(() => null);
    if (!details || details.uid !== uid) throw expired();
    return details;
  }

  /** Completes the interaction; a concurrently consumed interaction is "expired", not a 500. */
  private interactionResult(...args: Parameters<OidcService['provider']['interactionResult']>) {
    return this.oidc.provider.interactionResult(...args).catch(() => {
      throw expired();
    });
  }

  private async interactionUser(uid: string): Promise<InteractionUser> {
    const state = await this.redis.getJson<InteractionUser>(`ix:user:${uid}`);
    if (!state) throw expired();
    return state;
  }

  private async finishLogin(
    req: Request,
    res: Response,
    details: Awaited<ReturnType<OidcService['provider']['interactionDetails']>>,
    userId: string,
    action: string,
  ) {
    const clientId = String(details.params.client_id);
    const app = await this.prisma.application.findUnique({ where: { clientId } });
    if (app && !app.firstParty) {
      await this.users.linkOrganization(
        app.organizationId,
        userId,
        this.oidc.subjectFor(app.organizationId, userId),
      );
    }
    const redirectTo = await this.interactionResult(
      req,
      res,
      { login: { accountId: userId } },
      { mergeWithLastSubmission: false },
    );
    await this.audit.record({
      action,
      outcome: 'SUCCESS',
      actorUserId: userId,
      organizationId: app?.organizationId,
      metadata: { clientId },
      meta: requestMeta(req),
    });
    return { redirectTo };
  }

  private ip(req: Request) {
    return req.ip ?? 'unknown';
  }
}
