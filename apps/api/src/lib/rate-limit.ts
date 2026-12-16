import type { RedisClient } from '../redis.js';
import { ErrorCode, AppError } from '@voicenotes/domain';

export interface RateLimitRule {
  /** Stable bucket name, e.g. 'login'. */
  name: string;
  limit: number;
  windowSeconds: number;
}

export const RATE_LIMITS = {
  instanceInit: { name: 'instance_init', limit: 5, windowSeconds: 3600 },
  login: { name: 'login', limit: 20, windowSeconds: 300 },
  registration: { name: 'registration', limit: 5, windowSeconds: 3600 },
  authedWrite: { name: 'authed_write', limit: 120, windowSeconds: 60 },
  uploadCreate: { name: 'upload_create', limit: 30, windowSeconds: 3600 },
  askQuestion: { name: 'ask_question', limit: 30, windowSeconds: 300 },
  passwordChange: { name: 'password_change', limit: 10, windowSeconds: 900 },
  googleOAuth: { name: 'google_oauth', limit: 30, windowSeconds: 300 },
  mfaVerify: { name: 'mfa_verify', limit: 10, windowSeconds: 300 },
  mfaManage: { name: 'mfa_manage', limit: 10, windowSeconds: 900 },
} satisfies Record<string, RateLimitRule>;

/**
 * Fixed-window counter in Redis. Fails closed on Redis errors is intentionally
 * avoided: availability beats strict limiting for a self-hosted single node,
 * so Redis outages log and allow. Distinguish per rule name + caller key.
 */
export async function enforceRateLimit(
  redis: RedisClient,
  rule: RateLimitRule,
  callerKey: string,
): Promise<void> {
  const window = Math.floor(Date.now() / (rule.windowSeconds * 1000));
  const key = `rl:${rule.name}:${callerKey}:${window}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, rule.windowSeconds);
    }
    if (count > rule.limit) {
      throw new AppError(ErrorCode.RateLimited, 'Too many requests, try again later.', {
        rule: rule.name,
      });
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Redis unavailable: allow the request through but do not silently swallow.
    (redis as unknown as { emit?: (event: string, ...args: unknown[]) => void }).emit?.('error', error);
  }
}
