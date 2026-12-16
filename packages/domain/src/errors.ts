/**
 * Stable, user-visible error codes. These are part of the API contract:
 * clients branch on codes, never on message text.
 */
export const ErrorCode = {
  ValidationError: 'validation_error',
  InvalidCredentials: 'invalid_credentials',
  InvalidMfaCode: 'invalid_mfa_code',
  MfaChallengeInvalid: 'mfa_challenge_invalid',
  Unauthorized: 'unauthorized',
  CsrfInvalid: 'csrf_invalid',
  Forbidden: 'forbidden',
  NotFound: 'not_found',
  Conflict: 'conflict',
  InstanceAlreadyInitialized: 'instance_already_initialized',
  InstanceNotInitialized: 'instance_not_initialized',
  RateLimited: 'rate_limited',
  ProviderNotConfigured: 'provider_not_configured',
  ProviderRateLimited: 'provider_rate_limited',
  /** The provider answered, but not with something this integration can use. */
  ProviderError: 'provider_error',
  MediaUnsupported: 'media_unsupported',
  MediaCorrupt: 'media_corrupt',
  MediaTooLarge: 'media_too_large',
  MediaTooLong: 'media_too_long',
  MediaSizeMismatch: 'media_size_mismatch',
  ChecksumMismatch: 'checksum_mismatch',
  UploadSessionNotOpen: 'upload_session_not_open',
  UploadSessionExpired: 'upload_session_expired',
  InternalError: 'internal_error',
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

const statusByCode: Record<ErrorCodeValue, number> = {
  validation_error: 400,
  invalid_credentials: 401,
  invalid_mfa_code: 401,
  mfa_challenge_invalid: 401,
  unauthorized: 401,
  csrf_invalid: 403,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  instance_already_initialized: 409,
  instance_not_initialized: 409,
  rate_limited: 429,
  provider_not_configured: 409,
  provider_rate_limited: 429,
  provider_error: 502,
  media_unsupported: 400,
  media_corrupt: 400,
  media_too_large: 400,
  media_too_long: 400,
  media_size_mismatch: 400,
  checksum_mismatch: 400,
  upload_session_not_open: 409,
  upload_session_expired: 410,
  internal_error: 500,
};

export class AppError extends Error {
  readonly code: ErrorCodeValue;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCodeValue, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  get httpStatus(): number {
    return statusByCode[this.code];
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
