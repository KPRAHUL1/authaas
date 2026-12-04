import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import {
  ErrorCodes,
  type CreateWebhookInput,
  type UpdateWebhookInput,
  type WebhookDeliveryQuery,
  type WebhookEvent,
} from '@authaas/shared';
import { AppError } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { KEY_ENCRYPTER, type KeyEncrypter } from '../keys/index.js';

export const WEBHOOK_FETCH = Symbol('WEBHOOK_FETCH');
export type WebhookFetch = typeof fetch;

const MAX_ATTEMPTS = 3;
const DELIVERY_TIMEOUT_MS = 5_000;
const DEV_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const ENDPOINT_PUBLIC_SELECT = {
  id: true,
  organizationId: true,
  url: true,
  description: true,
  events: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const isPrivateIpv4 = (ip: string): boolean => {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a = 0, b = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
};

const isPrivateIpv6 = (raw: string): boolean => {
  const ip = raw.toLowerCase();
  return (
    ip === '::' ||
    ip === '::1' ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:') ||
    ip.startsWith('::ffff:127.') ||
    ip.startsWith('::ffff:10.') ||
    ip.startsWith('::ffff:192.168.')
  );
};

export const signWebhookPayload = (secret: string, timestamp: string, rawBody: string): string =>
  `v1=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;

/**
 * Organization webhooks: stores per-endpoint HMAC-SHA256 signing secrets encrypted at rest,
 * enforces SSRF/scheme validation, delivers signed JSON events with retries, and tracks outcomes.
 */
@Injectable()
export class WebhookService implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookService.name);
  private readonly fetchImpl: WebhookFetch;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(KEY_ENCRYPTER) private readonly encrypter: KeyEncrypter,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(WEBHOOK_FETCH) fetchImpl?: WebhookFetch,
  ) {
    this.fetchImpl = fetchImpl ?? globalThis.fetch;
  }

  async onModuleDestroy() {
    await this.flush();
  }

  /** Waits for all queued webhook deliveries to finish (used by graceful shutdown and tests). */
  async flush(): Promise<void> {
    while (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  list(organizationId: string) {
    return this.prisma.webhookEndpoint.findMany({
      where: { organizationId },
      select: ENDPOINT_PUBLIC_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(organizationId: string, id: string) {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({
      where: { id, organizationId },
      select: ENDPOINT_PUBLIC_SELECT,
    });
    if (!endpoint) throw AppError.notFound('Webhook endpoint');
    return endpoint;
  }

  async create(organizationId: string, input: CreateWebhookInput) {
    const url = this.validateUrl(input.url);
    const secret = `whsec_${randomToken(32)}`;
    const encryptedSecret = await this.encrypter.encrypt(secret);
    const events = [...new Set(input.events)];

    const endpoint = await this.prisma.webhookEndpoint.create({
      data: {
        organizationId,
        url,
        description: input.description ?? null,
        encryptedSecret,
        events,
      },
      select: ENDPOINT_PUBLIC_SELECT,
    });

    return { ...endpoint, secret };
  }

  async update(organizationId: string, id: string, input: UpdateWebhookInput) {
    await this.assertExists(organizationId, id);
    return this.prisma.webhookEndpoint.update({
      where: { id },
      data: {
        ...(input.url !== undefined ? { url: this.validateUrl(input.url) } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.events !== undefined ? { events: [...new Set(input.events)] } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      select: ENDPOINT_PUBLIC_SELECT,
    });
  }

  async rotateSecret(organizationId: string, id: string) {
    await this.assertExists(organizationId, id);
    const secret = `whsec_${randomToken(32)}`;
    const encryptedSecret = await this.encrypter.encrypt(secret);
    await this.prisma.webhookEndpoint.update({
      where: { id },
      data: { encryptedSecret },
    });
    return { secret };
  }

  async remove(organizationId: string, id: string) {
    const res = await this.prisma.webhookEndpoint.deleteMany({ where: { id, organizationId } });
    if (res.count === 0) throw AppError.notFound('Webhook endpoint');
  }

  async listDeliveries(organizationId: string, endpointId: string, query: WebhookDeliveryQuery) {
    await this.assertExists(organizationId, endpointId);
    return this.prisma.webhookDelivery.findMany({
      where: {
        endpointId,
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });
  }

  /** Queues signed delivery to every active organization endpoint subscribed to `event`. */
  emit(organizationId: string, event: WebhookEvent, data: Record<string, unknown>): void {
    const task = this.dispatch(organizationId, event, data).catch((err: unknown) => {
      this.logger.error({ err, organizationId, event }, 'Webhook dispatch failed');
    });
    this.inFlight.add(task);
    void task.finally(() => this.inFlight.delete(task));
  }

  private async dispatch(
    organizationId: string,
    event: WebhookEvent,
    data: Record<string, unknown>,
  ): Promise<void> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        events: { has: event },
      },
    });
    if (endpoints.length === 0) return;

    await Promise.allSettled(
      endpoints.map((endpoint) => this.deliverToEndpoint(endpoint, organizationId, event, data)),
    );
  }

  private async deliverToEndpoint(
    endpoint: { id: string; url: string; encryptedSecret: string },
    organizationId: string,
    event: WebhookEvent,
    data: Record<string, unknown>,
  ): Promise<void> {
    const occurredAt = new Date().toISOString();
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        endpointId: endpoint.id,
        event,
        payload: { event, organizationId, occurredAt, data } as never,
      },
    });

    const rawBody = JSON.stringify({
      id: delivery.id,
      event,
      organizationId,
      occurredAt,
      data,
    });

    let secret: string;
    try {
      secret = await this.encrypter.decrypt(endpoint.encryptedSecret);
    } catch (err) {
      await this.markFailed(
        delivery.id,
        1,
        null,
        err instanceof Error ? err.message : 'Decrypt failed',
      );
      return;
    }

    let lastStatus: number | null = null;
    let lastError = 'Delivery failed';

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const signature = signWebhookPayload(secret, timestamp, rawBody);

      try {
        const res = await this.fetchImpl(endpoint.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Authora-Webhooks/1.0',
            'X-Authora-Id': delivery.id,
            'X-Authora-Timestamp': timestamp,
            'X-Authora-Signature': signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        });
        lastStatus = res.status;

        if (res.ok) {
          await this.prisma.webhookDelivery.update({
            where: { id: delivery.id },
            data: {
              status: 'DELIVERED',
              attempts: attempt,
              responseCode: res.status,
              errorMessage: null,
              deliveredAt: new Date(),
            },
          });
          return;
        }

        lastError = `HTTP ${res.status}`;
        const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
        if (!retryable) {
          await this.markFailed(delivery.id, attempt, res.status, lastError);
          return;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Request failed';
      }

      if (attempt < MAX_ATTEMPTS) {
        const delayMs = this.env.NODE_ENV === 'test' ? 10 : 250 * attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    await this.markFailed(delivery.id, MAX_ATTEMPTS, lastStatus, lastError);
  }

  private async markFailed(
    deliveryId: string,
    attempts: number,
    responseCode: number | null,
    errorMessage: string,
  ) {
    await this.prisma.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'FAILED',
        attempts,
        responseCode,
        errorMessage: errorMessage.slice(0, 500),
      },
    });
  }

  private async assertExists(organizationId: string, id: string) {
    const found = await this.prisma.webhookEndpoint.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });
    if (!found) throw AppError.notFound('Webhook endpoint');
  }

  private validateUrl(raw: string): string {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Invalid webhook URL',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (url.username || url.password || url.hash) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Webhook URL must not contain credentials or fragments',
        HttpStatus.BAD_REQUEST,
      );
    }

    const host = url.hostname.toLowerCase();
    const isDevOrTest = this.env.NODE_ENV === 'development' || this.env.NODE_ENV === 'test';
    const isDevLoopback = isDevOrTest && DEV_LOOPBACK_HOSTS.has(host);

    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isDevLoopback)) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Webhook URL must use https',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!isDevLoopback) {
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
        throw new AppError(
          ErrorCodes.VALIDATION_FAILED,
          'Webhook URL cannot target internal hosts',
          HttpStatus.BAD_REQUEST,
        );
      }
      const bareHost = host.replace(/^\[|\]$/g, '');
      const ipVersion = isIP(bareHost);
      if (
        (ipVersion === 4 && isPrivateIpv4(bareHost)) ||
        (ipVersion === 6 && isPrivateIpv6(bareHost))
      ) {
        throw new AppError(
          ErrorCodes.VALIDATION_FAILED,
          'Webhook URL cannot target private IP addresses',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    return url.toString();
  }
}
