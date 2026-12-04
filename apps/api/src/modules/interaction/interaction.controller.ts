import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import {
  ErrorCodes,
  otpCodeSchema,
  recoveryCodeSchema,
  riskVerifySchema,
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
import {
  OtpService,
  PasskeyService,
  RecoveryService,
  UserService,
  type OtpTarget,
} from '../identity/index.js';
import { BLOCKED_REASON, OidcService } from '../oidc/index.js';
import { RiskService } from '../risk/index.js';
import { WebhookService } from '../webhooks/index.js';
import { credentialBody, loginOptionsBody, loginVerifyBody } from './credential.js';

const STATE_TTL_SECONDS = 600;
const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

interface PendingRiskStepUp {
  userId: string;
  assessmentId: string;
  action: string;
}

const maskContact = (type: 'EMAIL' | 'PHONE', value: string): string => {
  if (type === 'EMAIL') {
    const [local = '', domain = ''] = value.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
};

interface SignupState {
  userHandle: string;
  displayName?: string;
}
/** A user who proved control of this interaction (new sign-up or completed recovery). */
interface InteractionUser {
  userId: string;
}
/** Recovery that may now enroll a passkey: a recovery code, or a ready email/phone request. */
interface RecoveryGrant extends InteractionUser {
  requestId?: string;
}

const blocked = (organization: string) =>
  new AppError(
    ErrorCodes.ACCESS_BLOCKED,
    `${organization} has blocked your access to its applications. Your Authora account and ` +
      'other apps are not affected. Contact them if you think this is a mistake.',
    HttpStatus.FORBIDDEN,
  );

const expired = () =>
  new AppError(ErrorCodes.INTERACTION_EXPIRED, 'This sign-in session expired. Please start again.');

/** The autofill (conditional mediation) challenge has its own slot; see loginOptions. */
const loginBinding = (uid: string, mediation?: 'conditional') =>
  mediation ? `${uid}:${mediation}` : uid;

/**
 * Where "back to the app" links point: the origin of the request's redirect URI, which the
 * provider matched exactly against the app's registered list before the interaction began.
 */
const webOrigin = (redirectUri: unknown) => {
  try {
    const url = new URL(String(redirectUri));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Backend for the hosted login UI. Every route lives under /interaction/:uid so the
 * provider's interaction cookie (path-scoped to that prefix) binds requests to the browser
 * that started the flow; a leaked uid alone is useless.
 */
@Controller('interaction/:uid/api')
export class InteractionController {
  private readonly logger = new Logger(InteractionController.name);

  constructor(
    private readonly oidc: OidcService,
    private readonly passkeys: PasskeyService,
    private readonly otp: OtpService,
    private readonly users: UserService,
    private readonly recovery: RecoveryService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly consents: ConsentService,
    private readonly risk: RiskService,
    private readonly webhooks: WebhookService,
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
      select: { name: true, type: true, organization: { select: { name: true } } },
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
      client: {
        name: app?.name ?? 'Application',
        organization: app?.organization.name,
        homeUrl: app && app.type !== 'NATIVE' ? webOrigin(details.params.redirect_uri) : undefined,
      },
      signedUp: Boolean(await this.redis.exists(`ix:user:${uid}`)),
      // The signed-in user is blocked by this app's organization (ADR 0010).
      blocked: prompt.name === 'login' && prompt.reasons.includes(BLOCKED_REASON),
      consent,
    };
  }

  // ─── Sign in with an existing passkey ─────────────────────────────────────

  /**
   * Discoverable-credential options. `{ mediation: 'conditional' }` asks for the challenge of
   * the passkey autofill request the page keeps open in the background; it is stored apart
   * from the "Continue with a passkey" challenge, so neither ceremony overwrites the other's.
   * Both stay single-use and bound to this interaction.
   */
  @Post('login/options')
  @HttpCode(200)
  async loginOptions(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const { mediation } = parse(loginOptionsBody, body ?? {});
    await this.limiter.consume({
      name: 'login:options',
      key: this.ip(req),
      max: 30,
      windowSeconds: MINUTE,
    });
    return this.passkeys.authenticationOptions(loginBinding(uid, mediation));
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
    const { credential, mediation } = parse(loginVerifyBody, body);
    let userId: string;
    try {
      userId = await this.passkeys.verifyAuthentication(
        loginBinding(uid, mediation),
        credential as unknown as AuthenticationResponseJSON,
      );
    } catch (err) {
      await this.risk.recordFailure({ ip: this.ip(req) });
      await this.audit.record({
        action: 'auth.passkey_login',
        outcome: 'FAILURE',
        metadata: {
          reason: err instanceof AppError ? err.code : 'error',
          clientId: String(details.params.client_id),
          ...(mediation ? { mediation } : {}),
        },
        meta: requestMeta(req),
      });
      throw err;
    }
    await this.cancelPendingRecovery(req, userId, 'passkey');

    const clientId = String(details.params.client_id);
    const app = await this.prisma.application.findUnique({
      where: { clientId },
      include: { organization: { select: { name: true } } },
    });
    if (app && !app.firstParty && (await this.oidc.isBlocked(app.organizationId, userId))) {
      await this.audit.record({
        action: 'auth.blocked',
        outcome: 'DENIED',
        actorUserId: userId,
        organizationId: app.organizationId,
        metadata: { clientId, via: 'auth.passkey_login' },
        meta: requestMeta(req),
      });
      throw blocked(app.organization.name);
    }

    const contacts = await this.users.listContacts(userId);
    const contact = contacts.find((c) => c.type === 'EMAIL') ?? contacts[0];
    const subject =
      app && !app.firstParty ? this.oidc.subjectFor(app.organizationId, userId) : null;
    const assessment = await this.risk.assessLogin({
      userId,
      organizationId: app?.organizationId ?? null,
      subject,
      clientId,
      req,
      hasVerifiedContact: Boolean(contact),
    });

    if (assessment.action === 'STEP_UP' && contact) {
      await this.redis.putJson(
        `ix:risk:${uid}`,
        {
          userId,
          assessmentId: assessment.id,
          action: 'auth.passkey_login',
        } satisfies PendingRiskStepUp,
        STATE_TTL_SECONDS,
      );
      await this.otp.send(
        `risk:${uid}`,
        { type: contact.type, value: contact.value, userId },
        'sign-in verification',
      );
      await this.audit.record({
        action: 'auth.risk_step_up_challenged',
        outcome: 'SUCCESS',
        actorUserId: userId,
        organizationId: app?.organizationId,
        metadata: { clientId, assessmentId: assessment.id, score: assessment.score },
        meta: requestMeta(req),
      });
      return {
        stepUpRequired: true as const,
        channel: contact.type,
        maskedTarget: maskContact(contact.type, contact.value),
        score: assessment.score,
        signals: assessment.signals,
      };
    }

    return this.finishLogin(req, res, details, userId, 'auth.passkey_login');
  }

  @Post('login/risk-verify')
  @HttpCode(200)
  async loginRiskVerify(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const details = await this.interaction(uid, req, res);
    await this.limiter.consume({
      name: 'login:risk-verify',
      key: this.ip(req),
      max: 10,
      windowSeconds: MINUTE,
    });
    const { code } = parse(riskVerifySchema, body);
    const pending = await this.redis.getJson<PendingRiskStepUp>(`ix:risk:${uid}`);
    if (!pending) throw expired();

    try {
      await this.otp.verify(`risk:${uid}`, code);
    } catch (err) {
      await this.risk.recordFailure({ userId: pending.userId, ip: this.ip(req) });
      await this.audit.record({
        action: 'auth.risk_step_up',
        outcome: 'FAILURE',
        actorUserId: pending.userId,
        metadata: {
          clientId: String(details.params.client_id),
          assessmentId: pending.assessmentId,
        },
        meta: requestMeta(req),
      });
      throw err;
    }

    await this.redis.del(`ix:risk:${uid}`);
    await this.risk.completeStepUp(pending.assessmentId);
    return this.finishLogin(req, res, details, pending.userId, pending.action);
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

  /**
   * Always answers 202 after the same work, so neither the status nor the timing reveals
   * whether an address is registered: delivery runs in the background and its errors are
   * only logged.
   */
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
    // Remembered either way: the daily cap on wrong codes applies per address (recoveryVerify).
    await this.redis.set(`ix:recovery:target:${uid}`, target.value, 'EX', STATE_TTL_SECONDS);
    if (userId) {
      void this.otp
        .send(`recovery:${uid}`, { ...target, userId }, 'account recovery')
        .catch((err: unknown) => this.logger.error({ err }, 'Recovery code delivery failed'));
    }
    return { sent: true };
  }

  /**
   * Email/phone recovery never grants access on the spot: the first verified code opens a
   * 24-hour waiting period (contacts are alerted and can cancel). A code verified after the
   * wait lets this interaction enroll a new passkey.
   */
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
    // Across interactions and IPs, at most 20 wrong codes per recovery address a day.
    const address = await this.redis.get(`ix:recovery:target:${uid}`);
    const failures = address && {
      name: 'recovery:verify:failed',
      key: address,
      max: 20,
      windowSeconds: DAY,
    };
    if (failures) await this.limiter.assertBelow(failures);
    let target: OtpTarget;
    try {
      target = await this.otp.verify(`recovery:${uid}`, code);
    } catch (err) {
      if (failures) await this.limiter.consume(failures);
      throw err;
    }
    const user = await this.users.getActive(target.userId!);
    const state = await this.recovery.request(user.id, target.type);
    if (state.status === 'pending') {
      if (state.created) {
        await this.audit.record({
          action: 'recovery.requested',
          outcome: 'SUCCESS',
          actorUserId: user.id,
          metadata: { channel: target.type, availableAt: state.availableAt.toISOString() },
          meta: requestMeta(req),
        });
      }
      return { status: 'pending', availableAt: state.availableAt };
    }
    return {
      status: 'ready',
      options: await this.grantRecovery(uid, { userId: user.id, requestId: state.requestId }),
    };
  }

  /** A saved recovery code works immediately, once; the user must then enroll a passkey. */
  @Post('recovery/code')
  @HttpCode(200)
  async recoveryCode(
    @Param('uid') uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    await this.limiter.consume({
      name: 'recovery:code',
      key: this.ip(req),
      max: 10,
      windowSeconds: 10 * MINUTE,
    });
    const { code } = parse(recoveryCodeSchema, body);
    let userId: string;
    try {
      userId = (await this.users.getActive(await this.recovery.redeemCode(code))).id;
    } catch (err) {
      await this.audit.record({
        action: 'recovery.code_used',
        outcome: 'FAILURE',
        metadata: { reason: err instanceof AppError ? err.code : 'error' },
        meta: requestMeta(req),
      });
      throw err;
    }
    await this.audit.record({
      action: 'recovery.code_used',
      outcome: 'SUCCESS',
      actorUserId: userId,
      meta: requestMeta(req),
    });
    await this.cancelPendingRecovery(req, userId, 'recovery_code');
    return { status: 'ready', options: await this.grantRecovery(uid, { userId }) };
  }

  /** New registration options for a granted recovery (e.g. the passkey prompt was closed). */
  @Post('recovery/options')
  @HttpCode(200)
  async recoveryOptions(
    @Param('uid') uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.interaction(uid, req, res);
    const state = await this.redis.getJson<RecoveryGrant>(`ix:recovery:${uid}`);
    if (!state) throw expired();
    return this.grantRecovery(uid, state);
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
    const state = await this.redis.getJson<RecoveryGrant>(`ix:recovery:${uid}`);
    if (!state) throw expired();
    const newCredential = await this.passkeys.verifyRegistration(
      uid,
      credential as unknown as RegistrationResponseJSON,
    );
    if ((await this.redis.del(`ix:recovery:${uid}`)) !== 1) throw expired();
    // The owner may have cancelled the request since the code was verified.
    if (state.requestId && !(await this.recovery.complete(state.requestId))) {
      throw new AppError(
        ErrorCodes.INTERACTION_EXPIRED,
        'This recovery request was cancelled. Please start again.',
      );
    }
    const passkey = await this.users.addPasskey(state.userId, newCredential);
    const keep = details.session?.accountId === state.userId ? details.session.cookie : undefined;
    const revoked = await this.recovery.revokeOtherSessions(state.userId, keep);
    await this.audit.record({
      action: 'recovery.completed',
      outcome: 'SUCCESS',
      actorUserId: state.userId,
      targetType: 'passkey',
      targetId: passkey.id,
      metadata: { method: state.requestId ? 'contact' : 'recovery_code' },
      meta: requestMeta(req),
    });
    await this.audit.record({
      action: 'session.revoked_all',
      outcome: 'SUCCESS',
      actorUserId: state.userId,
      metadata: { reason: 'recovery', records: revoked },
      meta: requestMeta(req),
    });
    await this.users.notifySecurityEvent(
      state.userId,
      'Your account was recovered and a new passkey was added. You were signed out on every ' +
        'other device. If this was not you, contact support immediately.',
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

  /** Recovery grants exactly one thing: enrolling a new passkey. */
  private async grantRecovery(uid: string, grant: RecoveryGrant) {
    const user = await this.users.getActive(grant.userId);
    await this.redis.putJson(`ix:recovery:${uid}`, grant, STATE_TTL_SECONDS);
    return this.passkeys.registrationOptions(uid, {
      userHandle: new Uint8Array(user.userHandle),
      name: user.displayName ?? 'Authora account',
      existingUserId: user.id,
    });
  }

  private async cancelPendingRecovery(
    req: Request,
    userId: string,
    reason: 'passkey' | 'recovery_code',
  ) {
    if (await this.recovery.cancelPending(userId, reason)) {
      await this.audit.record({
        action: 'recovery.cancelled',
        outcome: 'SUCCESS',
        actorUserId: userId,
        metadata: { reason },
        meta: requestMeta(req),
      });
    }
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
    const app = await this.prisma.application.findUnique({
      where: { clientId },
      include: { organization: { select: { name: true } } },
    });
    if (app && !app.firstParty && (await this.oidc.isBlocked(app.organizationId, userId))) {
      await this.audit.record({
        action: 'auth.blocked',
        outcome: 'DENIED',
        actorUserId: userId,
        organizationId: app.organizationId,
        metadata: { clientId, via: action },
        meta: requestMeta(req),
      });
      throw blocked(app.organization.name);
    }
    const meta = requestMeta(req);
    const subject =
      app && !app.firstParty ? this.oidc.subjectFor(app.organizationId, userId) : null;
    if (app && !app.firstParty && subject) {
      await this.users.linkOrganization(app.organizationId, userId, subject);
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
      meta,
    });
    if (app && !app.firstParty && subject) {
      this.webhooks.emit(app.organizationId, 'auth.login', {
        subject,
        clientId,
        via: action,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      });
    }
    return { redirectTo };
  }

  private ip(req: Request) {
    return req.ip ?? 'unknown';
  }
}
