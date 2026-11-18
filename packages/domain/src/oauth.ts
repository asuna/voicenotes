import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Google sign-in rules shared by the API (which runs the flow) and the web app
 * (which only renders the button and the failure reasons).
 *
 * The flow is OAuth 2.0 authorization code + PKCE against Google's OpenID
 * Connect surface. Nothing provider-specific leaks past this module: the API
 * turns a verified Google profile into the same session cookie a password login
 * issues.
 */

/** Short-lived CSRF state and PKCE verifier, scoped to the callback path. */
export const GOOGLE_OAUTH_STATE_COOKIE = 'vn_google_state';
export const GOOGLE_OAUTH_VERIFIER_COOKIE = 'vn_google_verifier';
export const GOOGLE_OAUTH_COOKIE_PATH = '/api/auth/google';
export const GOOGLE_OAUTH_FLOW_TTL_MS = 10 * 60 * 1000;
export const GOOGLE_OAUTH_SCOPE = 'openid email profile';

/** Where the browser is sent when the flow cannot complete. */
export const LOGIN_PATH = '/login';
export const AFTER_LOGIN_PATH = '/home';

/**
 * A Google account as the API needs it. `subject` is the OIDC `sub`: the stable
 * key an identity is stored under, because an address can change hands.
 */
export interface GoogleProfile {
  subject: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
}

/**
 * Failure reasons appended to the login URL as `?error=<code>`. They are part of
 * the UI contract: the login page looks each one up in its dictionary.
 */
export const GOOGLE_OAUTH_ERROR_CODES = [
  'google_not_configured',
  'google_state_invalid',
  'google_exchange_failed',
  'google_email_unverified',
  'google_registration_disabled',
  'google_account_disabled',
] as const;

export type GoogleOAuthErrorCode = (typeof GOOGLE_OAUTH_ERROR_CODES)[number];

export function isGoogleOAuthErrorCode(value: string): value is GoogleOAuthErrorCode {
  return (GOOGLE_OAUTH_ERROR_CODES as readonly string[]).includes(value);
}

export function newOAuthSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** S256 challenge: base64url(SHA-256(verifier)). */
export function pkceCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

/** Constant-time comparison for the round-tripped OAuth state. */
export function oauthSecretsMatch(cookieValue: string | undefined, returned: string | undefined): boolean {
  if (!cookieValue || !returned) return false;
  const a = Buffer.from(cookieValue, 'utf8');
  const b = Buffer.from(returned, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Builds the `?error=` redirect target the login page renders. */
export function loginErrorPath(code: GoogleOAuthErrorCode): string {
  return `${LOGIN_PATH}?error=${code}`;
}
