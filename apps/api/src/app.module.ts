import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AppExceptionFilter } from './common/exception.filter.js';
import { loadEnv } from './config/env.js';
import { InfraModule } from './infra/infra.module.js';
import { AuditModule } from './modules/audit/index.js';
import { HealthModule } from './modules/health/index.js';
import { InteractionModule } from './modules/interaction/index.js';
import { ManagementModule } from './modules/management/index.js';
import { NotificationsModule } from './modules/notifications/index.js';
import { OidcModule } from './modules/oidc/index.js';

const env = loadEnv();

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        genReqId: (req: IncomingMessage) => {
          const incoming = req.headers['x-request-id'];
          return typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming)
            ? incoming
            : randomUUID();
        },
        // Never log credentials, cookies or tokens.
        redact: {
          paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          censor: '[redacted]',
        },
        serializers: {
          req: (req: { id: string; method: string; url: string }) => ({
            id: req.id,
            method: req.method,
            // Query strings can carry codes and state; log the path only.
            path: req.url.split('?')[0],
          }),
        },
        autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
        transport: env.LOG_PRETTY ? { target: 'pino-pretty' } : undefined,
      },
    }),
    InfraModule,
    AuditModule,
    NotificationsModule,
    OidcModule,
    InteractionModule,
    ManagementModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AppExceptionFilter }],
})
export class AppModule {}
