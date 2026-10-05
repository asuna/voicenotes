import { AppError, ErrorCode } from '@voicenotes/domain';
import type { ZodType } from 'zod';

/** Parses JSON bodies with zod, mapping failures to stable validation errors. */
export function parseBody<T>(body: unknown, schema: ZodType<T>): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const flat = result.error.flatten();
    throw new AppError(ErrorCode.ValidationError, 'Request validation failed.', {
      fieldErrors: flat.fieldErrors,
    });
  }
  return result.data;
}
