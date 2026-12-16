/**
 * TOTP-based multi-factor authentication. A user enrolls a 6-digit authenticator
 * app code and receives one-time recovery codes for a lost device.
 */
export const MFA_TOTP_PERIOD_SECONDS = 30;
export const MFA_TOTP_DIGITS = 6;
export const MFA_SETUP_TTL_MS = 10 * 60 * 1000;
export const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MFA_RECOVERY_CODE_COUNT = 8;
export const MFA_ISSUER = 'Voice Notes';
