import { z } from 'zod';

/** Capabilities are resolved independently; never merge into one implicit choice. */
export const CAPABILITIES = ['transcription', 'summary', 'embedding'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const TRANSCRIPTION_PROVIDERS = ['openai', 'elevenlabs', 'microsoft', 'assemblyai'] as const;
export const SUMMARY_PROVIDERS = ['openai', 'openai-compatible'] as const;
export const EMBEDDING_PROVIDERS = ['openai', 'openai-compatible'] as const;
export type TranscriptionProviderName = (typeof TRANSCRIPTION_PROVIDERS)[number];
export type SummaryProviderName = (typeof SUMMARY_PROVIDERS)[number];
export type EmbeddingProviderName = (typeof EMBEDDING_PROVIDERS)[number];

export function providersForCapability(capability: Capability): readonly string[] {
  if (capability === 'transcription') return TRANSCRIPTION_PROVIDERS;
  if (capability === 'embedding') return EMBEDDING_PROVIDERS;
  return SUMMARY_PROVIDERS;
}

export const CONFIG_SCOPE_INSTANCE = 'instance';
export type ConfigScope = 'instance' | 'workspace';

/**
 * A configuration's place in the pipeline. Transcription and summary resolve a
 * primary provider and an optional fallback provider independently; embedding
 * only ever uses `primary`.
 */
export const PROVIDER_ROLES = ['primary', 'fallback'] as const;
export type ProviderRole = (typeof PROVIDER_ROLES)[number];

/** Non-sensitive options adapters may accept; sensitive values never live here. */
export const ProviderOptionsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
export type ProviderOptions = Record<string, string | number | boolean>;

const HttpsUrl = z
  .string()
  .trim()
  .url()
  .refine((value) => value.startsWith('http://') || value.startsWith('https://'), {
    message: 'must be an http(s) URL',
  });

export const ProviderConfigInputSchema = z.object({
  provider: z.string().min(1).max(40),
  model: z.string().trim().min(1).max(120),
  baseUrl: HttpsUrl.optional(),
  credential: z.string().max(4096).optional(),
  options: ProviderOptionsSchema.optional(),
  /** Which pipeline slot the configuration fills; fallback is for transcription and summary. */
  role: z.enum(PROVIDER_ROLES).optional(),
});
export type ProviderConfigInput = z.infer<typeof ProviderConfigInputSchema>;

export const ValidateProviderConfigSchema = ProviderConfigInputSchema;
export const SaveProviderConfigSchema = ProviderConfigInputSchema;

/**
 * Safe validation outcomes. Details never include the credential, full
 * provider response bodies, or user content.
 */
export type ProviderValidationOutcome =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'provider_auth_failed'
        | 'provider_rate_limited'
        | 'provider_unreachable'
        | 'provider_timeout'
        | 'provider_malformed_response'
        | 'provider_invalid_config';
      message: string;
    };

export const ProviderConfigMetaSchema = z.object({
  scope: z.enum(['instance', 'workspace']),
  capability: z.enum(CAPABILITIES),
  role: z.enum(PROVIDER_ROLES),
  provider: z.string(),
  model: z.string(),
  baseUrl: z.string().nullable(),
  hasCredential: z.boolean(),
  options: ProviderOptionsSchema,
  updatedAt: z.string(),
});
export type ProviderConfigMeta = z.infer<typeof ProviderConfigMetaSchema>;

/**
 * Effective configuration resolution: workspace override first, then instance
 * default, then nothing (callers must refuse to start processing).
 */
export interface ResolvedProviderConfig extends ProviderConfigMeta {
  scope: ConfigScope;
}

export function selectEffectiveConfig<T extends { scope: ConfigScope }>(
  workspaceConfig: T | null,
  instanceConfig: T | null,
): T | null {
  return workspaceConfig ?? instanceConfig;
}
