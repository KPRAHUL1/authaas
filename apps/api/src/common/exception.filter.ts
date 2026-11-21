import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ErrorCodes, type ApiErrorBody } from '@authaas/shared';
import type { Request, Response } from 'express';
import { AppError } from './errors.js';

/** Every error leaves the API as `{ error: { code, message, requestId } }`. Internals are never exposed. */
@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = String(req.id ?? '');

    let status = 500;
    let body: ApiErrorBody['error'] = {
      code: ErrorCodes.INTERNAL,
      message: 'Something went wrong',
      requestId,
    };

    if (exception instanceof AppError) {
      status = exception.status;
      body = {
        code: exception.code,
        message: exception.message,
        requestId,
        details: exception.details,
      };
      const retryAfter = (exception.details as { retryAfterSeconds?: unknown } | undefined)
        ?.retryAfterSeconds;
      if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      body = {
        code: status === 404 ? ErrorCodes.NOT_FOUND : ErrorCodes.VALIDATION_FAILED,
        message: status === 404 ? 'Not found' : 'Invalid request',
        requestId,
      };
    } else {
      this.logger.error({ err: exception, requestId }, 'Unhandled error');
    }

    res.status(status).json({ error: body } satisfies ApiErrorBody);
  }
}
