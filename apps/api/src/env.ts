import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(0).default(8080),
  HOST: z.string().default('0.0.0.0'),
  MEDIA_ROOT: z.string().default('/data/media'),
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
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(source);
}
