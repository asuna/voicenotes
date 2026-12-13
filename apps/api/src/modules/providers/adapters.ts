import {
  isAbortError,
  logProviderBody,
  providerFetch,
  readProviderJson,
} from '../../lib/provider-call.js';
import type { Capability, ProviderConfigInput, ProviderValidationOutcome } from '@voicenotes/domain';

/**
 * Configuration shape one adapter understands. `credential` is the decrypted
 * secret at runtime and never logged or returned.
 */
export interface NormalizedProviderConfig {
  provider: string;
  model: string;
  baseUrl: string;
  credential?: string;
  options: Record<string, string | number | boolean>;
}

export interface ProviderAdapter {
  provider: string;
  capability: Capability;
  /** Endpoint shape check + optional live probe. Must never throw; returns a
   * safe outcome instead. Probes use short timeouts and send no user content. */
  validate(config: NormalizedProviderConfig): Promise<ProviderValidationOutcome>;
  /** Decrypts and normalizes stored config into adapter input. */
}

export const DEFAULT_BASE_URLS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  elevenlabs: 'https://api.elevenlabs.io',
  microsoft: '',
  assemblyai: 'https://api.assemblyai.com',
  'openai-compatible': '',
};

const PROBE_TIMEOUT_MS = 5_000;

function providerRateLimited(): ProviderValidationOutcome {
  return {
    ok: false,
    reason: 'provider_rate_limited',
    message: 'Provider is rate limiting requests. The configuration can be saved.',
  };
}

function providerTimeout(): ProviderValidationOutcome {
  return { ok: false, reason: 'provider_timeout', message: 'Provider did not respond in time.' };
}

function providerUnreachable(): ProviderValidationOutcome {
  return {
    ok: false,
    reason: 'provider_unreachable',
    message: 'Provider endpoint could not be reached. Check the URL and network.',
  };
}

/** GET {baseUrl}/models with a Bearer credential; validates JSON shape loosely. */
export function probeOpenAiModels(
  config: NormalizedProviderConfig,
  authStyle: 'bearer' = 'bearer',
): Promise<ProviderValidationOutcome> {
  const url = `${config.baseUrl.replace(/\/$/, '')}/models`;
  return probeJson(
    url,
    { authorization: `Bearer ${config.credential ?? ''}` },
    (body) => typeof body === 'object' && body !== null && 'data' in (body as Record<string, unknown>),
    config,
  );
}

/** GET {baseUrl}/v1/user with xi-api-key header (ElevenLabs account probe). */
export function probeElevenLabsAccount(config: NormalizedProviderConfig): Promise<ProviderValidationOutcome> {
  const url = `${config.baseUrl.replace(/\/$/, '')}/v1/user`;
  return probeJson(
    url,
    { 'xi-api-key': config.credential ?? '' },
    (body) => typeof body === 'object' && body !== null,
    config,
  );
}
/** GET {baseUrl}/v2/transcript?limit=1 with the raw API key — the list route
 * proves the credential and endpoint without submitting audio. */
export function probeAssemblyAi(config: NormalizedProviderConfig): Promise<ProviderValidationOutcome> {
  const url = `${config.baseUrl.replace(/\/$/, '')}/v2/transcript?limit=1`;
  return probeJson(
    url,
    { authorization: config.credential ?? '' },
    (body) =>
      typeof body === 'object' && body !== null && Array.isArray((body as { transcripts?: unknown }).transcripts),
    config,
  );
}
/** POST {baseUrl}/sts/v1.0/issueToken to validate an Azure Speech resource key. */
export async function probeMicrosoftSpeech(
  config: NormalizedProviderConfig,
): Promise<ProviderValidationOutcome> {
  if (!config.baseUrl) {
    return {
      ok: false,
      reason: 'provider_invalid_config',
      message: 'A Microsoft Speech resource endpoint is required.',
    };
  }
  const url = `${config.baseUrl.replace(/\/$/, '')}/sts/v1.0/issueToken`;
  // Probes are internal (no caller signal), and the budget covers reading the
  // response body too.
  const call = { operation: 'validation', provider: config.provider, model: config.model };
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  try {
    const response = await providerFetch(call, url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'Ocp-Apim-Subscription-Key': config.credential ?? '',
      },
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        reason: 'provider_auth_failed',
        message: 'Provider rejected the credential. Check the Speech resource key.',
      };
    }
    if (response.status === 429) return providerRateLimited();
    if (response.status >= 500) return providerUnreachable();
    if (!response.ok) {
      return {
        ok: false,
        reason: 'provider_invalid_config',
        message: `Provider rejected the request (HTTP ${response.status}). Check the Speech resource endpoint.`,
      };
    }
    const token = await response.text();
    if (token.trim() === '') {
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned an unexpected response shape.',
      };
    }
    return { ok: true };
  } catch (error) {
    if (isAbortError(error)) return providerTimeout();
    return providerUnreachable();
  }
}

async function probeJson(
  url: string,
  headers: Record<string, string>,
  shapeOk: (body: unknown) => boolean,
  config: NormalizedProviderConfig,
): Promise<ProviderValidationOutcome> {
  // Probes are internal (no caller signal), and the budget covers reading the
  // response body too.
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const call = { operation: 'validation', provider: config.provider, model: config.model };
  try {
    const response = await providerFetch(call, url, { headers, signal });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        reason: 'provider_auth_failed',
        message: 'Provider rejected the credential. Check the API key.',
      };
    }
    if (response.status === 429) {
      return providerRateLimited();
    }
    if (response.status >= 500) {
      return {
        ok: false,
        reason: 'provider_unreachable',
        message: 'Provider reported a server error. Try again later.',
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: 'provider_invalid_config',
        message: `Provider rejected the request (HTTP ${response.status}). Check model and options.`,
      };
    }
    const parsed = await readProviderJson(response, call);
    if (!parsed.readable) {
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned a response this integration cannot read.',
      };
    }
    const body = parsed.body;
    if (!shapeOk(body)) {
      logProviderBody('provider_body_unexpected', call, body);
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned an unexpected response shape.',
      };
    }
    return { ok: true };
  } catch (error) {
    if (isAbortError(error)) return providerTimeout();
    return providerUnreachable();
  }
}

/** A real model answer takes longer than a model-list probe; keep the test
 * honest but bounded. */
const CHAT_PROBE_TIMEOUT_MS = 20_000;

/**
 * POST {baseUrl}/chat/completions with a one-token prompt — the path the summary
 * pipeline actually uses. A model-list probe alone passes on endpoints that
 * cannot serve chat (a proxy whose upstream chat route is broken, a key without
 * chat permission, an unknown model), which is how a "test passed" ends in
 * provider_unreachable at generation time.
 */
export async function probeChatCompletion(
  config: NormalizedProviderConfig,
): Promise<ProviderValidationOutcome> {
  if (!config.model) {
    return { ok: false, reason: 'provider_invalid_config', message: 'A model is required.' };
  }
  const url = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const call = { operation: 'validation', provider: config.provider, model: config.model };
  try {
    const response = await providerFetch(call, url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.credential ?? ''}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(CHAT_PROBE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        reason: 'provider_auth_failed',
        message: 'Provider rejected the credential. Check the API key.',
      };
    }
    if (response.status === 429) return providerRateLimited();
    if (response.status >= 500) {
      return {
        ok: false,
        reason: 'provider_unreachable',
        message: `Provider reported a server error (HTTP ${response.status}) on the chat endpoint.`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        reason: 'provider_invalid_config',
        message: `Chat completion was rejected (HTTP ${response.status}). Check the model and the key's permissions.`,
      };
    }
    const parsed = await readProviderJson(response, call);
    if (!parsed.readable) {
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned a response this integration cannot read.',
      };
    }
    const body = parsed.body;
    if (!Array.isArray((body as { choices?: unknown }).choices)) {
      logProviderBody('provider_body_unexpected', call, body);
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned an unexpected chat response shape.',
      };
    }
    return { ok: true };
  } catch (error) {
    if (isAbortError(error)) {
      return {
        ok: false,
        reason: 'provider_timeout',
        message: `Provider did not answer the chat endpoint within ${CHAT_PROBE_TIMEOUT_MS / 1000}s.`,
      };
    }
    return {
      ok: false,
      reason: 'provider_unreachable',
      message: 'Provider chat endpoint could not be reached. Check the base URL and network.',
    };
  }
}

export function openAiAdapter(capability: Capability): ProviderAdapter {
  return {
    provider: 'openai',
    capability,
    async validate(config) {
      if (!config.credential) {
        return { ok: false, reason: 'provider_invalid_config', message: 'API key is required.' };
      }
      // Summary is the capability with a usable probe: a real (tiny) completion
      // proves the credential, model and chat route together.
      return capability === 'summary' ? probeChatCompletion(config) : probeOpenAiModels(config);
    },
  };
}

export function elevenLabsAdapter(): ProviderAdapter {
  return {
    provider: 'elevenlabs',
    capability: 'transcription',
    async validate(config) {
      if (!config.credential) {
        return { ok: false, reason: 'provider_invalid_config', message: 'API key is required.' };
      }
      return probeElevenLabsAccount(config);
    },
  };
}

export function assemblyAiAdapter(): ProviderAdapter {
  return {
    provider: 'assemblyai',
    capability: 'transcription',
    async validate(config) {
      if (!config.credential) {
        return { ok: false, reason: 'provider_invalid_config', message: 'API key is required.' };
      }
      return probeAssemblyAi(config);
    },
  };
}

export function microsoftAdapter(): ProviderAdapter {
  return {
    provider: 'microsoft',
    capability: 'transcription',
    async validate(config) {
      if (!config.credential) {
        return { ok: false, reason: 'provider_invalid_config', message: 'Speech resource key is required.' };
      }
      return probeMicrosoftSpeech(config);
    },
  };
}

export function openAiCompatibleAdapter(capability: 'summary' | 'embedding' = 'summary'): ProviderAdapter {
  return {
    provider: 'openai-compatible',
    capability,
    async validate(config) {
      if (!config.baseUrl) {
        return {
          ok: false,
          reason: 'provider_invalid_config',
          message: 'A base URL is required for OpenAI-compatible endpoints.',
        };
      }
      if (!config.credential) {
        return { ok: false, reason: 'provider_invalid_config', message: 'API key is required.' };
      }
      return capability === 'summary' ? probeChatCompletion(config) : probeOpenAiModels(config);
    },
  };
}

const ADAPTERS: ProviderAdapter[] = [
  openAiAdapter('transcription'),
  openAiAdapter('summary'),
  openAiAdapter('embedding'),
  elevenLabsAdapter(),
  microsoftAdapter(),
  assemblyAiAdapter(),
  openAiCompatibleAdapter('summary'),
  openAiCompatibleAdapter('embedding'),
];

export function getAdapter(provider: string, capability: Capability): ProviderAdapter | null {
  return ADAPTERS.find((a) => a.provider === provider && a.capability === capability) ?? null;
}

export function inputToNormalized(
  input: ProviderConfigInput,
  defaults: { baseUrl: string },
): NormalizedProviderConfig {
  return {
    provider: input.provider,
    model: input.model,
    baseUrl: input.baseUrl ?? defaults.baseUrl,
    credential: input.credential,
    options: input.options ?? {},
  };
}
