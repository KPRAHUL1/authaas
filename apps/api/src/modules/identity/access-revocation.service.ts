import { Injectable } from '@nestjs/common';
import { RedisService } from '../../infra/redis.service.js';
import { StepUpService } from './step-up.service.js';

/** Outlives every token it can affect: management access tokens live 15 minutes. */
const WATERMARK_TTL_SECONDS = 20 * 60;

interface Watermark {
  /** Epoch seconds: tokens issued (`iat`) before this are revoked. */
  before: number;
  /** The access token `jti` of the session that asked for the revocation, if any. */
  keep?: string;
}

/**
 * Portal access tokens are stateless JWTs. To end them before they expire, a per-user
 * watermark (`revoked_before:<user>`) records when the user's tokens were revoked, and
 * AccessTokenGuard rejects tokens issued before it. The watermark is whole seconds and the
 * comparison strict, so a token issued right after the revocation (the browser that just
 * completed recovery signs in again) keeps working.
 */
@Injectable()
export class AccessRevocationService {
  constructor(
    private readonly redis: RedisService,
    private readonly stepUp: StepUpService,
  ) {}

  /** Revokes the user's portal tokens, step-ups and open ceremonies; `keep` survives. */
  async revokeAll(userId: string, keep?: string) {
    const watermark: Watermark = { before: Math.floor(Date.now() / 1000), keep };
    await this.redis.putJson(`revoked_before:${userId}`, watermark, WATERMARK_TTL_SECONDS);
    await this.stepUp.revokeAll(userId);
  }

  async isRevoked(userId: string, issuedAt: number | undefined, tokenId: string | undefined) {
    const w = await this.redis.getJson<Watermark>(`revoked_before:${userId}`);
    if (!w || (w.keep && w.keep === tokenId)) return false;
    return (issuedAt ?? 0) < w.before;
  }
}
