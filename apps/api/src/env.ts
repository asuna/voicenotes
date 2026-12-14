import { z } from 'zod';

/** Compose renders unset variables as empty strings; treat those as absent. */
function emptyToUndefined<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema);
}

export const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(0).default(8080),
  HOST: z.string().default('0.0.0.0'),
  MEDIA_ROOT: z.string().default('/data/media'),
  /**
   * Comma-separated roots searched (read-only) when an object is not in
   * MEDIA_ROOT — for deployments whose media volume moved between releases.
   */
  VN_MEDIA_LEGACY_ROOTS: z.string().optional(),
  /** Cookies are Secure unless explicitly disabled (tests / plain-HTTP deployments). */
  VN_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  VN_TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NODE_ENV: z.string().default('production'),
  /** Versioned credential master keys: "1:<base64 32B>,2:<base64 32B>". */
  VN_CREDENTIAL_MASTER_KEYS: z.string().optional(),
  /** Upload limits (System-Administrator-adjustable via env in the MVP). */
  VN_MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(2 * 1024 * 1024 * 1024),
  VN_MAX_MEDIA_DURATION_MS: z.coerce.number().int().min(1000).default(6 * 60 * 60 * 1000),
  VN_UPLOAD_CHUNK_BYTES: z.coerce.number().int().min(1024).default(8 * 1024 * 1024),
  /** Login attempts per IP per 5-minute window (RATE_LIMITS.login default). */
  VN_LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(20),
  /**
   * Provider call budgets (ms). These are hard caps on one request body, and
   * they always apply — a stage cancel signal no longer displaces them.
   */
  VN_SUMMARY_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10 * 60 * 1000),
  VN_TRANSCRIPTION_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10 * 60 * 1000),
  /**
   * Transcription resilience: how many provider attempts a run spends on the
   * primary before the configured fallback takes over (2 means the third
   * attempt runs the fallback), and the pause between automatic retries. A
   * failure the provider will repeat (bad credential, rejected request) skips
   * straight to the fallback instead of using these attempts up.
   */
  VN_TRANSCRIPTION_FALLBACK_AFTER: z.coerce.number().int().min(1).max(10).default(2),
  VN_TRANSCRIPTION_RETRY_DELAY_MS: z.coerce.number().int().min(0).max(300_000).default(2_000),
  /** Summary resilience: same retry-then-fallback budget as transcription. */
  VN_SUMMARY_FALLBACK_AFTER: z.coerce.number().int().min(1).max(10).default(2),
  VN_SUMMARY_RETRY_DELAY_MS: z.coerce.number().int().min(0).max(300_000).default(2_000),
  VN_ASK_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  /** A streaming answer aborts when no chunk arrives for this long. */
  VN_ASK_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  VN_EMBEDDING_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  /**
   * Ops request log (instance administrator view). Failures are always
   * available from the processing attempts; this switch covers request rows.
   */
  VN_REQUEST_LOG_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  VN_REQUEST_LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /**
   * Google sign-in defaults. A System Administrator can override all three from
   * the operations page; these values apply until they do.
   */
  VN_GOOGLE_CLIENT_ID: emptyToUndefined(z.string().trim().min(1).optional()),
  VN_GOOGLE_CLIENT_SECRET: emptyToUndefined(z.string().trim().min(1).optional()),
  /** Must match the Google console redirect URI; derived from the request when unset. */
  VN_GOOGLE_REDIRECT_URI: emptyToUndefined(z.string().url().optional()),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(source);
}

/** Offline media tooling only needs the database and the media roots. */
export const mediaToolEnvSchema = envSchema.pick({
  DATABASE_URL: true,
  MEDIA_ROOT: true,
  VN_MEDIA_LEGACY_ROOTS: true,
});

/** Splits VN_MEDIA_LEGACY_ROOTS into a clean list of directories. */
export function legacyMediaRoots(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((root) => root.trim())
    .filter(Boolean);
}
