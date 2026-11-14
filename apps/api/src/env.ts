import { z } from 'zod';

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
