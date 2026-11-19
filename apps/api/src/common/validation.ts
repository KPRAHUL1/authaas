import { ErrorCodes } from '@authaas/shared';
import { z, type ZodType } from 'zod';
import { AppError } from './errors.js';

/** Parses untrusted input against a schema, throwing a 400 with field-level details. */
export function parse<S extends ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      'Invalid request',
      400,
      z.flattenError(result.error),
    );
  }
  return result.data;
}
