import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { ErrorCodes } from '@authaas/shared';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RedisService } from '../../infra/redis.service.js';

const CHALLENGE_TTL_SECONDS = 300;

export interface NewCredential {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  aaguid: string;
}

const challengeExpired = () =>
  new AppError(ErrorCodes.CHALLENGE_INVALID, 'This sign-in attempt expired. Please try again.');
const verificationFailed = () =>
  new AppError(ErrorCodes.PASSKEY_VERIFICATION_FAILED, 'We could not verify your passkey.');

/**
 * WebAuthn ceremonies. Every challenge is random, server-generated, bound to a caller-chosen
 * `binding` (an interaction uid or user ceremony id), expires in 5 minutes, and is consumed
 * atomically before verification, so it can never be replayed, even after a failure.
 */
@Injectable()
export class PasskeyService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  async registrationOptions(
    binding: string,
    user: { userHandle: Uint8Array; name: string; existingUserId?: string },
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const existing = user.existingUserId
      ? await this.prisma.passkeyCredential.findMany({
          where: { userId: user.existingUserId, revokedAt: null },
          select: { credentialId: true, transports: true },
        })
      : [];
    const options = await generateRegistrationOptions({
      rpName: this.env.WEBAUTHN_RP_NAME,
      rpID: this.env.WEBAUTHN_RP_ID,
      userID: new Uint8Array(user.userHandle),
      userName: user.name,
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({
        id: c.credentialId,
        transports: c.transports as AuthenticatorTransportFuture[],
      })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await this.redis.putJson(`webauthn:reg:${binding}`, options.challenge, CHALLENGE_TTL_SECONDS);
    return options;
  }

  async verifyRegistration(
    binding: string,
    response: RegistrationResponseJSON,
  ): Promise<NewCredential> {
    const expectedChallenge = await this.redis.takeJson<string>(`webauthn:reg:${binding}`);
    if (!expectedChallenge) throw challengeExpired();

    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.env.AUTH_ORIGIN,
      expectedRPID: this.env.WEBAUTHN_RP_ID,
      requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified) throw verificationFailed();

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } =
      result.registrationInfo;
    if (
      await this.prisma.passkeyCredential.findUnique({ where: { credentialId: credential.id } })
    ) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'This passkey is already registered.',
        HttpStatus.CONFLICT,
      );
    }
    return {
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      aaguid,
    };
  }

  /**
   * Discoverable-credential (username-less) authentication options, or, for a step-up of a
   * known user, options limited to that user's passkeys.
   */
  async authenticationOptions(
    binding: string,
    userId?: string,
  ): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const allowed = userId
      ? await this.prisma.passkeyCredential.findMany({
          where: { userId, revokedAt: null },
          select: { credentialId: true, transports: true },
        })
      : [];
    const options = await generateAuthenticationOptions({
      rpID: this.env.WEBAUTHN_RP_ID,
      userVerification: 'required',
      allowCredentials: allowed.map((c) => ({
        id: c.credentialId,
        transports: c.transports as AuthenticatorTransportFuture[],
      })),
    });
    await this.redis.putJson(`webauthn:auth:${binding}`, options.challenge, CHALLENGE_TTL_SECONDS);
    return options;
  }

  /** Returns the authenticated user id. Throws on any cryptographic or status failure. */
  async verifyAuthentication(
    binding: string,
    response: AuthenticationResponseJSON,
  ): Promise<string> {
    const expectedChallenge = await this.redis.takeJson<string>(`webauthn:auth:${binding}`);
    if (!expectedChallenge) throw challengeExpired();

    const stored = await this.prisma.passkeyCredential.findUnique({
      where: { credentialId: response.id },
      include: { user: { select: { status: true } } },
    });
    if (!stored || stored.revokedAt) {
      throw new AppError(ErrorCodes.PASSKEY_NOT_RECOGNIZED, 'This passkey is not recognized.');
    }

    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.env.AUTH_ORIGIN,
      expectedRPID: this.env.WEBAUTHN_RP_ID,
      requireUserVerification: true,
      credential: {
        id: stored.credentialId,
        publicKey: new Uint8Array(stored.publicKey),
        counter: Number(stored.counter),
        transports: stored.transports as AuthenticatorTransportFuture[],
      },
    }).catch(() => null);
    if (!result?.verified) throw verificationFailed();

    if (stored.user.status !== 'ACTIVE') {
      throw new AppError(
        ErrorCodes.ACCOUNT_DISABLED,
        'This account is disabled.',
        HttpStatus.FORBIDDEN,
      );
    }

    await this.prisma.passkeyCredential.update({
      where: { id: stored.id },
      data: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() },
    });
    return stored.userId;
  }
}
