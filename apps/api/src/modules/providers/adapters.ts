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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'Ocp-Apim-Subscription-Key': config.credential ?? '',
      },
      signal: controller.signal,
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
    if (error instanceof Error && error.name === 'AbortError') return providerTimeout();
    return providerUnreachable();
  } finally {
    clearTimeout(timer);
  }
}

async function probeJson(
  url: string,
  headers: Record<string, string>,
  shapeOk: (body: unknown) => boolean,
  config: NormalizedProviderConfig,
): Promise<ProviderValidationOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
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
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned a response this integration cannot read.',
      };
    }
    if (!shapeOk(body)) {
      return {
        ok: false,
        reason: 'provider_malformed_response',
        message: 'Provider returned an unexpected response shape.',
      };
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return providerTimeout();
    return providerUnreachable();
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
      return probeOpenAiModels(config);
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
      return probeOpenAiModels(config);
    },
  };
}

const ADAPTERS: ProviderAdapter[] = [
  openAiAdapter('transcription'),
  openAiAdapter('summary'),
  openAiAdapter('embedding'),
  elevenLabsAdapter(),
  microsoftAdapter(),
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
