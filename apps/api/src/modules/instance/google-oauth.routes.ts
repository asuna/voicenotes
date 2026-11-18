import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  AFTER_LOGIN_PATH,
  GOOGLE_OAUTH_COOKIE_PATH,
  GOOGLE_OAUTH_FLOW_TTL_MS,
  GOOGLE_OAUTH_STATE_COOKIE,
  GOOGLE_OAUTH_VERIFIER_COOKIE,
  SESSION_COOKIE,
  SESSION_IDLE_TTL_MS,
  loginErrorPath,
  newOAuthSecret,
  oauthSecretsMatch,
  pkceCodeChallenge,
} from '@voicenotes/domain';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import type { AppDeps } from '../../app-deps.js';
import { clientKeyOf, sessionCookieOptions } from './instance.routes.js';
import {
  GOOGLE_OAUTH_ENDPOINTS,
  GoogleOAuthFailure,
  fetchGoogleProfile,
  googleAuthorizeUrl,
  googleRedirectUri,
  loginWithGoogle,
  resolveGoogleOAuthConfig,
} from './google-oauth.service.js';

/**
 * Google sign-in endpoints. Both are plain browser navigations, so every failure
 * is a redirect back to `/login?error=<code>` — the login page already renders
 * stable codes from its dictionary; there is no JSON error envelope here.
 */
export function registerGoogleOAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, redis, env, cipher } = deps;
  const endpoints = deps.googleOAuthEndpoints ?? GOOGLE_OAUTH_ENDPOINTS;
  const fetchImpl = deps.googleOAuthFetch ?? fetch;

  const flowCookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.VN_COOKIE_SECURE,
    path: GOOGLE_OAUTH_COOKIE_PATH,
    maxAge: Math.floor(GOOGLE_OAUTH_FLOW_TTL_MS / 1000),
  } as const;

  const redirectTo = (reply: FastifyReply, location: string) =>
    reply.header('cache-control', 'no-store').redirect(location);

  function clearFlowCookies(reply: FastifyReply): void {
    reply.clearCookie(GOOGLE_OAUTH_STATE_COOKIE, { path: GOOGLE_OAUTH_COOKIE_PATH });
    reply.clearCookie(GOOGLE_OAUTH_VERIFIER_COOKIE, { path: GOOGLE_OAUTH_COOKIE_PATH });
  }

  app.get('/api/auth/google/start', async (request, reply) => {
    await enforceRateLimit(redis, RATE_LIMITS.googleOAuth, clientKeyOf(request));

    const config = await resolveGoogleOAuthConfig(db, env, cipher);
    if (!config.enabled || !config.clientId || !config.clientSecret) {
      return redirectTo(reply, loginErrorPath('google_not_configured'));
    }

    const state = newOAuthSecret();
    const verifier = newOAuthSecret();
    reply.setCookie(GOOGLE_OAUTH_STATE_COOKIE, state, flowCookieOptions);
    reply.setCookie(GOOGLE_OAUTH_VERIFIER_COOKIE, verifier, flowCookieOptions);

    return redirectTo(
      reply,
      googleAuthorizeUrl(endpoints, {
        clientId: config.clientId,
        redirectUri: googleRedirectUri(env, request),
        state,
        codeChallenge: pkceCodeChallenge(verifier),
      }),
    );
  });

  app.get('/api/auth/google/callback', async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    const expectedState = request.cookies[GOOGLE_OAUTH_STATE_COOKIE];
    const verifier = request.cookies[GOOGLE_OAUTH_VERIFIER_COOKIE];
    clearFlowCookies(reply);

    try {
      // A denied consent screen also comes back without a code.
      if (query.error || !query.code) throw new GoogleOAuthFailure('google_exchange_failed');
      if (!oauthSecretsMatch(expectedState, query.state) || !verifier) {
        throw new GoogleOAuthFailure('google_state_invalid');
      }

      const config = await resolveGoogleOAuthConfig(db, env, cipher);
      if (!config.enabled || !config.clientId || !config.clientSecret) {
        throw new GoogleOAuthFailure('google_not_configured');
      }

      const profile = await fetchGoogleProfile(endpoints, fetchImpl, {
        code: query.code,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: googleRedirectUri(env, request),
        codeVerifier: verifier,
      });

      // The only state-changing work here is an authenticated GET that follows a
      // cross-site redirect, so it is deliberately not behind the CSRF check.
      const { token } = await loginWithGoogle(db, profile);

      return reply
        .setCookie(SESSION_COOKIE, token, {
          ...sessionCookieOptions(env),
          maxAge: Math.floor(SESSION_IDLE_TTL_MS / 1000),
        })
        .header('cache-control', 'no-store')
        .redirect(AFTER_LOGIN_PATH);
    } catch (error) {
      if (error instanceof GoogleOAuthFailure) {
        request.log.info({ reason: error.reason }, 'google sign-in failed');
        return redirectTo(reply, loginErrorPath(error.reason));
      }
      throw error;
    }
  });
}
