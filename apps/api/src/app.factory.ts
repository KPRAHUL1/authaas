import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { ENV, type Env } from './config/env.js';
import { RateLimiter } from './infra/rate-limiter.js';
import { OidcService } from './modules/oidc/index.js';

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
  app.useLogger(app.get(Logger));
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
  app.use(
    '/oidc/token',
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      limiter
        .consume({ name: 'oidc:token', key: req.ip ?? 'unknown', max: 120, windowSeconds: 60 })
        .then(() => next())
        .catch(() =>
          res.status(429).json({ error: 'slow_down', error_description: 'Too many requests' }),
        );
    },
  );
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
