'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

export interface ProviderConfigMetaDto {
  scope: string;
  capability: 'transcription' | 'summary' | 'embedding';
  provider: string;
  model: string;
  baseUrl: string | null;
  hasCredential: boolean;
  options: Record<string, string | number | boolean>;
  updatedAt: string;
}

const PROVIDERS_BY_CAPABILITY: Record<
  'transcription' | 'summary' | 'embedding',
  Array<{ value: string; label: string }>
> = {
  transcription: [
    { value: 'openai', label: 'OpenAI' },
    { value: 'elevenlabs', label: 'ElevenLabs' },
    { value: 'microsoft', label: 'Microsoft (MAI-Transcribe)' },
  ],
  summary: [
    { value: 'openai', label: 'OpenAI' },
    { value: 'openai-compatible', label: 'OpenAI-compatible' },
  ],
  embedding: [
    { value: 'openai', label: 'OpenAI' },
    { value: 'openai-compatible', label: 'OpenAI-compatible' },
  ],
};

function capabilityLabel(
  dict: Dictionary,
  capability: 'transcription' | 'summary' | 'embedding',
): string {
  if (capability === 'transcription') return dict.providers.transcription;
  if (capability === 'embedding') return dict.providers.embedding;
  return dict.providers.summary;
}
function outcomeMessage(dict: Dictionary, reason?: string): string {
  switch (reason) {
    case 'provider_auth_failed':
      return dict.errors.invalid_credentials;
    case 'provider_timeout':
      return dict.providers.validating;
    default:
      return dict.errors.fallback;
  }
}

function CapabilityForm({
  dict,
  capability,
  initial,
  onCleared,
}: {
  dict: Dictionary;
  capability: 'transcription' | 'summary' | 'embedding';
  initial: ProviderConfigMetaDto | null;
  onCleared: () => void;
}) {
  const router = useRouter();
  const [provider, setProvider] = useState(initial?.provider ?? PROVIDERS_BY_CAPABILITY[capability][0]!.value);
  const [model, setModel] = useState(initial?.model ?? '');
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '');
  const [credential, setCredential] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<'save' | 'validate' | 'clear' | null>(null);

  const payload = () => ({
    scope: 'instance',
    capability,
    provider,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(credential !== '' ? { credential } : {}),
  });

  async function handle(kind: 'validate' | 'save' | 'clear') {
    setStatus(null);
    setBusy(kind);
    try {
      if (kind === 'validate') {
        const response = await apiFetch('/api/settings/provider-configs/validate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload(), ...(credential !== '' ? {} : {}) }),
        });
        const body = (await response.json()) as { ok: boolean; reason?: string };
        setStatus(
          body.ok
            ? { kind: 'ok', text: dict.providers.validatedOk }
            : { kind: 'error', text: outcomeMessage(dict, body.reason) },
        );
        return;
      }
      if (kind === 'save') {
        const response = await apiFetch('/api/settings/provider-configs', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload()),
        });
        if (response.ok) {
          setStatus({ kind: 'ok', text: dict.providers.savedOk });
          setCredential('');
          router.refresh();
        } else {
          const body = (await response.json().catch(() => null)) as
            | { error?: { details?: { reason?: string } } }
            | null;
          setStatus({ kind: 'error', text: outcomeMessage(dict, body?.error?.details?.reason) });
        }
        return;
      }
      const response = await apiFetch(
        `/api/settings/provider-configs?scope=instance&capability=${capability}`,
        { method: 'DELETE' },
      );
      if (response.ok) {
        setStatus({ kind: 'ok', text: dict.providers.clearedOk });
        onCleared();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      className="provider-capability"
      aria-label={capabilityLabel(dict, capability)}
      onSubmit={(event) => {
        event.preventDefault();
        void handle('save');
      }}
    >
      <h3 className="section-title">
        {capabilityLabel(dict, capability)}
        <span
          className="config-state"
          data-state={initial ? 'configured' : 'unset'}
        >
          {initial ? dict.providers.stored : dict.providers.notConfigured}
        </span>
      </h3>
      {status ? (
        <p
          className={status.kind === 'ok' ? 'field-hint' : 'error-banner'}
          role={status.kind === 'error' ? 'alert' : undefined}
          data-testid="provider-status"
        >
          {status.text}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor={`${capability}-provider`}>{dict.providers.provider}</label>
        <SelectCombobox
          id={`${capability}-provider`}
          value={provider}
          onChange={(next) => {
            setProvider(next);
            if (next === 'microsoft') setModel('MAI-Transcribe-2');
          }}
          ariaLabel={dict.providers.provider}
          testId={`${capability}-provider`}
          searchable={false}
          options={PROVIDERS_BY_CAPABILITY[capability].map((option) => ({
            value: option.value,
            label: option.label,
          }))}
        />
      </div>
      <div className="field">
        <label htmlFor={`${capability}-model`}>{dict.providers.model}</label>
        <input
          id={`${capability}-model`}
          value={model}
          onChange={(event) => setModel(event.target.value)}
          required
          maxLength={120}
        />
      </div>
      <div className="field">
        <label htmlFor={`${capability}-url`}>{dict.providers.baseUrl}</label>
        <input
          id={`${capability}-url`}
          type="url"
          inputMode="url"
          value={baseUrl}
          placeholder={
            provider === 'microsoft'
              ? 'https://<resource>.cognitiveservices.azure.com'
              : capability !== 'transcription' && provider === 'openai-compatible'
                ? 'https://'
                : ''
          }
          required={provider === 'microsoft' || (capability !== 'transcription' && provider === 'openai-compatible')}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${capability}-key`}>{dict.providers.credential}</label>
        <input
          id={`${capability}-key`}
          type="password"
          value={credential}
          autoComplete="off"
          onChange={(event) => setCredential(event.target.value)}
          aria-describedby={`${capability}-key-hint`}
        />
        <p className="field-hint" id={`${capability}-key-hint`}>
          {initial?.hasCredential ? dict.providers.credentialHint : ''}
        </p>
      </div>
      <div className="form-actions">
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => void handle('validate')}
        >
          {busy === 'validate' ? dict.providers.validating : dict.providers.validate}
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy !== null}>
          {busy === 'save' ? dict.providers.saving : dict.providers.save}
        </button>
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void handle('clear')}>
          {dict.providers.clear}
        </button>
      </div>
      <p className="field-hint m-0">{dict.providers.validateHint}</p>
    </form>
  );
}

export function ProviderSettings({
  dict,
  initial,
}: {
  dict: Dictionary;
  initial: {
    transcription: ProviderConfigMetaDto | null;
    summary: ProviderConfigMetaDto | null;
    embedding: ProviderConfigMetaDto | null;
  };
}) {
  const router = useRouter();
  const [configs, setConfigs] = useState(initial);

  return (
    <section className="providers-section" aria-labelledby="providers-title">
      <h2 id="providers-title" className="section-title">
        {dict.providers.title}
      </h2>
      <p className="hint">{dict.providers.description}</p>
      <div className="provider-grid">
        <CapabilityForm
          dict={dict}
          capability="transcription"
          initial={configs.transcription}
          onCleared={() => {
            setConfigs((current) => ({ ...current, transcription: null }));
            router.refresh();
          }}
        />
        <CapabilityForm
          dict={dict}
          capability="summary"
          initial={configs.summary}
          onCleared={() => {
            setConfigs((current) => ({ ...current, summary: null }));
            router.refresh();
          }}
        />
        <CapabilityForm
          dict={dict}
          capability="embedding"
          initial={configs.embedding}
          onCleared={() => {
            setConfigs((current) => ({ ...current, embedding: null }));
            router.refresh();
          }}
        />
      </div>
    </section>
  );
}
