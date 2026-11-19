import { ErrorCodes } from '@authaas/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppError } from './errors.js';

/** Parses untrusted input against a schema, throwing a 400 with field-level details. */
export function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      'Invalid request',
      400,
      result.error.flatten(),
    );
  }
  return result.data;
}
