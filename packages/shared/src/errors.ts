/**
 * Stable, machine-readable error codes. Clients may branch on these; never rename one.
 * Messages are safe for end users and never include internal detail.
 */
export const ErrorCodes = {
  VALIDATION_FAILED: 'validation_failed',
  UNAUTHENTICATED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  RATE_LIMITED: 'rate_limited',
  INTERACTION_EXPIRED: 'interaction_expired',
  CHALLENGE_INVALID: 'challenge_invalid',
  PASSKEY_VERIFICATION_FAILED: 'passkey_verification_failed',
  PASSKEY_NOT_RECOGNIZED: 'passkey_not_recognized',
  OTP_INVALID: 'otp_invalid',
  ACCOUNT_DISABLED: 'account_disabled',
  LAST_PASSKEY: 'last_passkey',
  CONSENT_REQUIRED: 'consent_required',
  STEP_UP_REQUIRED: 'step_up_required',
  RECOVERY_CODE_INVALID: 'recovery_code_invalid',
  DOMAIN_VERIFICATION_FAILED: 'domain_verification_failed',
  ACCESS_BLOCKED: 'access_blocked',
  LAST_OWNER: 'last_owner',
  RISK_STEP_UP_REQUIRED: 'risk_step_up_required',
  INTERNAL: 'internal_error',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; requestId?: string; details?: unknown };
}
