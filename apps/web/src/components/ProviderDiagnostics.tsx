'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface ProviderDebugDto {
  /** The stored switch; `null` follows VN_DEBUG_PROVIDER. */
  setting: boolean | null;
  envEnabled: boolean;
  /** What the API process is doing now (the worker follows within ~5 s). */
  enabled: boolean;
}

/**
 * Provider diagnostics switch. The excerpt of a provider's failure body is a
 * debugging aid, not data: it goes to the process log only, so the panel shows
 * where to read it and lets the switch be flipped without restarting the
 * containers.
 */
export function ProviderDiagnostics({ dict, initial }: { dict: Dictionary; initial: ProviderDebugDto }) {
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const copy = dict.ops.diagnostics;

  async function send(enabled: boolean | null): Promise<void> {
    if (pending) return;
    const previous = state;
    // Optimistic: the switch answers the click, not the round trip. `null` means
    // "follow the environment", whose value the server already told us.
    setState({ ...state, setting: enabled, enabled: enabled ?? state.envEnabled });
    setPending(true);
    setFeedback(null);
    try {
      const response = await apiFetch('/api/ops/provider-debug', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) {
        setState(previous);
        setFeedback({ text: dict.errors.fallback, error: true });
        return;
      }
      const next = (await response.json()) as ProviderDebugDto;
      setState(next);
      setFeedback({ text: next.enabled ? copy.on : copy.off, error: false });
    } catch {
      setState(previous);
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="content-panel">
      <h2 className="section-title">{copy.title}</h2>
      <div className="field checkbox-field">
        <input
          id="provider-debug"
          type="checkbox"
          checked={state.enabled}
          disabled={pending}
          onChange={(event) => void send(event.target.checked)}
        />
        <label htmlFor="provider-debug">{copy.providerDebug}</label>
      </div>
      <p className="field-hint">{copy.hint}</p>
      <p className="field-hint">
        <code>{copy.command}</code>
      </p>
      {state.setting === null ? (
        <p className="field-hint" data-testid="provider-debug-follows-env">
          {copy.followingEnv}
        </p>
      ) : (
        <div className="policy-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={pending}
            onClick={() => void send(null)}
          >
            {copy.followEnv}
          </button>
        </div>
      )}
      {feedback ? (
        <p
          className={feedback.error ? 'error-banner' : 'field-hint'}
          role={feedback.error ? 'alert' : undefined}
          data-testid="provider-debug-feedback"
        >
          {feedback.text}
        </p>
      ) : null}
    </section>
  );
}
