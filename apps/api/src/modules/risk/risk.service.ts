import { Injectable } from '@nestjs/common';
import type { Prisma, RiskAction, RiskLevel } from '@authaas/db';
import type { RiskEventQuery } from '@authaas/shared';
import type { Request } from 'express';
import { AppError } from '../../common/errors.js';
import { requestMeta } from '../../common/request-meta.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { RedisService } from '../../infra/redis.service.js';
import { WebhookService } from '../webhooks/index.js';

const FAILURE_WINDOW_SECONDS = 15 * 60;
const EARTH_RADIUS_KM = 6371;
const MIN_IMPOSSIBLE_DISTANCE_KM = 500;
const IMPOSSIBLE_SPEED_KMH = 800;
const RAPID_COUNTRY_CHANGE_HOURS = 2;

export interface RiskSignal {
  type: 'new_device' | 'new_ip' | 'new_country' | 'impossible_travel' | 'recent_failures';
  weight: number;
  detail?: string;
}

export interface RiskContext {
  ip?: string;
  userAgent?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
}

const RISK_EVENT_SELECT = {
  id: true,
  subject: true,
  clientId: true,
  score: true,
  level: true,
  action: true,
  status: true,
  signals: true,
  ip: true,
  country: true,
  latitude: true,
  longitude: true,
  userAgent: true,
  resolvedNote: true,
  resolvedAt: true,
  createdAt: true,
} as const;

const parseHeaderCoord = (raw: string | string[] | undefined, min: number, max: number) => {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
};

const parseCountry = (req: Request): string | undefined => {
  const raw =
    req.headers['cf-ipcountry'] ??
    req.headers['cloudfront-viewer-country'] ??
    req.headers['x-country'];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
  if (!value || !/^[A-Z]{2}$/.test(value) || value === 'XX' || value === 'T1') return undefined;
  return value;
};

const toRad = (deg: number) => (deg * Math.PI) / 180;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Evaluates sign-in risk from device/IP novelty, impossible travel, and recent auth failures,
 * persists an audit-ready assessment, and triggers forced step-up or org webhook alerts.
 */
@Injectable()
export class RiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly webhooks: WebhookService,
  ) {}

  extractContext(req: Request): RiskContext {
    const meta = requestMeta(req);
    return {
      ip: meta.ip,
      userAgent: meta.userAgent,
      country: parseCountry(req),
      latitude: parseHeaderCoord(req.headers['x-geo-lat'], -90, 90),
      longitude: parseHeaderCoord(req.headers['x-geo-lon'], -180, 180),
    };
  }

  async recordFailure(input: { userId?: string; ip?: string }): Promise<void> {
    const keys = [
      ...(input.userId ? [`risk:fail:user:${input.userId}`] : []),
      ...(input.ip && input.ip !== 'unknown' ? [`risk:fail:ip:${input.ip}`] : []),
    ];
    if (keys.length === 0) return;
    const tx = this.redis.multi();
    for (const key of keys) {
      tx.incr(key);
      tx.expire(key, FAILURE_WINDOW_SECONDS);
    }
    await tx.exec();
  }

  async assessLogin(params: {
    userId: string;
    organizationId: string | null;
    subject: string | null;
    clientId: string;
    req: Request;
    hasVerifiedContact: boolean;
  }) {
    const ctx = this.extractContext(params.req);
    const baselines = await this.prisma.riskAssessment.findMany({
      where: {
        userId: params.userId,
        OR: [{ action: { in: ['ALLOW', 'REVIEW'] } }, { status: 'RESOLVED' }],
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    const signals: RiskSignal[] = [];

    if (baselines.length > 0) {
      if (ctx.userAgent && !baselines.some((b) => b.userAgent === ctx.userAgent)) {
        signals.push({ type: 'new_device', weight: 25, detail: 'Unseen user-agent' });
      }
      if (ctx.ip && ctx.ip !== 'unknown' && !baselines.some((b) => b.ip === ctx.ip)) {
        signals.push({ type: 'new_ip', weight: 15, detail: 'Unseen IP address' });
      }
      if (ctx.country && !baselines.some((b) => b.country === ctx.country)) {
        signals.push({
          type: 'new_country',
          weight: 20,
          detail: `First sign-in from ${ctx.country}`,
        });
      }

      const latest = baselines[0];
      if (latest) {
        const travelSignal = this.detectImpossibleTravel(ctx, latest);
        if (travelSignal) signals.push(travelSignal);
      }

      const failures = await this.recentFailures(params.userId, ctx.ip);
      if (failures >= 3) {
        signals.push({
          type: 'recent_failures',
          weight: 30,
          detail: `${failures} recent failed attempts`,
        });
      }
    }

    const score = Math.min(
      100,
      signals.reduce((sum, s) => sum + s.weight, 0),
    );
    const level: RiskLevel = score >= 70 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';
    const action: RiskAction =
      score >= 70 && params.hasVerifiedContact ? 'STEP_UP' : score >= 40 ? 'REVIEW' : 'ALLOW';

    const assessment = await this.prisma.riskAssessment.create({
      data: {
        organizationId: params.organizationId,
        userId: params.userId,
        subject: params.subject,
        clientId: params.clientId,
        score,
        level,
        action,
        status: action === 'ALLOW' ? 'RESOLVED' : 'OPEN',
        signals: signals as unknown as Prisma.InputJsonValue,
        ip: ctx.ip ?? null,
        country: ctx.country ?? null,
        latitude: ctx.latitude ?? null,
        longitude: ctx.longitude ?? null,
        userAgent: ctx.userAgent ?? null,
        ...(action === 'ALLOW' ? { resolvedAt: new Date() } : {}),
      },
    });

    if (action !== 'ALLOW' && params.organizationId) {
      this.webhooks.emit(params.organizationId, 'auth.risk_flagged', {
        assessmentId: assessment.id,
        subject: params.subject,
        clientId: params.clientId,
        score,
        level,
        action,
        signals,
        ip: ctx.ip ?? null,
        country: ctx.country ?? null,
      });
    }

    return assessment;
  }

  /** Marks a `STEP_UP` assessment verified once OTP confirmation succeeds. */
  async completeStepUp(assessmentId: string): Promise<void> {
    await this.prisma.riskAssessment.updateMany({
      where: { id: assessmentId },
      data: {
        status: 'RESOLVED',
        resolvedNote: 'Completed forced OTP step-up',
        resolvedAt: new Date(),
      },
    });
  }

  async listOrgEvents(organizationId: string, query: RiskEventQuery) {
    const where: Prisma.RiskAssessmentWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.level ? { level: query.level } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.riskAssessment.findMany({
        where,
        select: RISK_EVENT_SELECT,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
        skip: query.offset,
      }),
      this.prisma.riskAssessment.count({ where }),
    ]);
    return { items, total };
  }

  async resolveOrgEvent(organizationId: string, id: string, actorUserId: string, note?: string) {
    const existing = await this.prisma.riskAssessment.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });
    if (!existing) throw AppError.notFound('Risk event');

    return this.prisma.riskAssessment.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        resolvedById: actorUserId,
        resolvedNote: note ?? 'Reviewed by organization administrator',
        resolvedAt: new Date(),
      },
      select: RISK_EVENT_SELECT,
    });
  }

  private detectImpossibleTravel(
    ctx: RiskContext,
    latest: {
      latitude: number | null;
      longitude: number | null;
      country: string | null;
      createdAt: Date;
    },
  ): RiskSignal | null {
    const hours = Math.max((Date.now() - latest.createdAt.getTime()) / 3_600_000, 1 / 60);

    if (
      ctx.latitude !== undefined &&
      ctx.longitude !== undefined &&
      latest.latitude !== null &&
      latest.longitude !== null
    ) {
      const distanceKm = Math.round(
        haversineKm(latest.latitude, latest.longitude, ctx.latitude, ctx.longitude),
      );
      const speedKmh = Math.round(distanceKm / hours);
      if (distanceKm > MIN_IMPOSSIBLE_DISTANCE_KM && speedKmh > IMPOSSIBLE_SPEED_KMH) {
        return {
          type: 'impossible_travel',
          weight: 55,
          detail: `${distanceKm} km in ${hours.toFixed(2)}h (${speedKmh} km/h)`,
        };
      }
    }

    if (
      ctx.country &&
      latest.country &&
      ctx.country !== latest.country &&
      hours < RAPID_COUNTRY_CHANGE_HOURS
    ) {
      return {
        type: 'impossible_travel',
        weight: 55,
        detail: `${latest.country} -> ${ctx.country} in ${hours.toFixed(2)}h`,
      };
    }

    return null;
  }

  private async recentFailures(userId: string, ip?: string): Promise<number> {
    const values = await Promise.all([
      this.redis.get(`risk:fail:user:${userId}`),
      ip && ip !== 'unknown' ? this.redis.get(`risk:fail:ip:${ip}`) : Promise.resolve(null),
    ]);
    return Math.max(...values.map((v) => Number(v ?? 0)));
  }
}
