import { HttpStatus } from '@nestjs/common';
import { ErrorCodes, type ErrorCode } from '@authaas/shared';

/** Domain error carrying a stable error code. Mapped to the HTTP response by AppExceptionFilter. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: HttpStatus = HttpStatus.BAD_REQUEST,
    readonly details?: unknown,
  ) {
    super(message);
  }

  static notFound(what = 'Resource') {
    return new AppError(ErrorCodes.NOT_FOUND, `${what} not found`, HttpStatus.NOT_FOUND);
  }
  static forbidden() {
    return new AppError(
      ErrorCodes.FORBIDDEN,
      'You do not have access to this resource',
      HttpStatus.FORBIDDEN,
    );
  }
  static unauthenticated() {
    return new AppError(
      ErrorCodes.UNAUTHENTICATED,
      'Authentication required',
      HttpStatus.UNAUTHORIZED,
    );
  }
}
