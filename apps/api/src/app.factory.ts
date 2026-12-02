import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ErrorCodes } from '@authaas/shared';
import express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { AppError } from './common/errors.js';
import { ENV, type Env } from './config/env.js';
import { RateLimiter } from './infra/rate-limiter.js';
import { OidcService } from './modules/oidc/index.js';

function oidcRateLimit(
  limiter: RateLimiter,
  logger: Logger,
  name: string,
  max: number,
  windowSeconds: number,
): express.RequestHandler {
  return (req, res, next) => {
    limiter
      .consume({ name, key: req.ip ?? 'unknown', max, windowSeconds })
      .then(() => next())
      .catch((err: unknown) => {
        if (err instanceof AppError && err.code === ErrorCodes.RATE_LIMITED) {
          const retryAfter = (err.details as { retryAfterSeconds?: unknown } | undefined)
            ?.retryAfterSeconds;
          if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
          res.status(429).json({ error: 'slow_down', error_description: 'Too many requests' });
          return;
        }
        // Never turn a transient Redis error into a false 429 on OIDC protocol endpoints.
        logger.warn({ err, bucket: name }, 'Rate limiter unavailable; allowing request');
        next();
      });
  };
}

export async function createApp() {
  // Body parsing is registered manually: oidc-provider must receive raw request bodies.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: true,
  });
  return configureApp(app);
}

/** Middleware shared by the server and the integration tests. */
export function configureApp(app: NestExpressApplication) {
  const env = app.get<Env>(ENV);
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.enableShutdownHooks();

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          styleSrc: ["'unsafe-inline'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
        },
      },
      strictTransportSecurity: env.NODE_ENV !== 'development',
    }),
  );

  const limiter = app.get(RateLimiter);
  app.use('/oidc/token', oidcRateLimit(limiter, logger, 'oidc:token', 120, 60));
  app.use('/oidc/auth', oidcRateLimit(limiter, logger, 'oidc:auth', 120, 60));
  app.use('/oidc/userinfo', oidcRateLimit(limiter, logger, 'oidc:userinfo', 240, 60));
  app.use('/oidc/token/revocation', oidcRateLimit(limiter, logger, 'oidc:revoke', 60, 60));
  // The provider is built in OidcService.onModuleInit (during app.init), so resolve lazily.
  const oidc = app.get(OidcService);
  let oidcHandler: ReturnType<OidcService['provider']['callback']> | undefined;
  app.use('/oidc', (req: express.Request, res: express.Response) => {
    oidcHandler ??= oidc.provider.callback();
    return oidcHandler(req, res);
  });
  app.use(express.json({ limit: '64kb' }));

  return app;
}
