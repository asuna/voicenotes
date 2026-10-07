'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

/**
 * Stage controls for failed (retry) and in-flight (cancel) processing.
 * Retry always shows the effective provider/model so configuration changes
 * are explicit before they apply to the new attempt.
 */
export function StageControls({
  dict,
  sessionId,
  failed,
  running,
  effectiveProvider,
  transcriptProvider,
}: {
  dict: Dictionary;
  sessionId: string;
  failed: { code: string; summary: string; provider: string | null; model: string | null } | null;
  running: boolean;
  effectiveProvider: { provider: string; model: string } | null;
  transcriptProvider: { provider: string; model: string } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<'retry' | 'cancel' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function retry() {
    setBusy('retry');
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/stages/transcription/retry`, {
        method: 'POST',
      });
      if (response.ok) {
        router.refresh();
      } else {
        setNotice(dict.errors.fallback);
      }
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    setBusy('cancel');
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/stages/transcription/cancel`, {
        method: 'POST',
      });
      if (response.ok) {
        setNotice(dict.processing.cancelling);
        router.refresh();
      } else {
        setNotice(dict.errors.fallback);
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stage-controls" data-testid="stage-controls">
      {transcriptProvider ? (
        <p className="field-hint" data-testid="processing-provider">
          <strong>{dict.processing.providerUsed}:</strong> {transcriptProvider.provider} / {transcriptProvider.model}
        </p>
      ) : effectiveProvider ? (
        <p className="field-hint" data-testid="processing-provider">
          <strong>{dict.processing.configuredProvider}:</strong> {effectiveProvider.provider} / {effectiveProvider.model}
        </p>
      ) : (
        <p className="field-hint" data-testid="processing-provider">{dict.processing.providerNotConfigured}</p>
      )}
      {failed ? (
        <>
          <p className="error-banner" role="alert" data-testid="stage-error">
            <strong>
              {dict.processing.stageFailed} ({failed.code})
            </strong>
            <br />
            {failed.summary}
            {effectiveProvider ? (
              <>
                <br />
                <span className="field-hint">
                  {dict.processing.effectiveProvider}: {effectiveProvider.provider} /{' '}
                  {effectiveProvider.model}
                </span>
              </>
            ) : null}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void retry()} disabled={busy !== null} data-testid="retry-button">
            {dict.processing.retry}
          </button>
        </>
      ) : null}
      {running ? (
        <>
          <button type="button" className="btn" onClick={() => void cancel()} disabled={busy !== null} data-testid="cancel-button">
            {dict.processing.cancel}
          </button>
          <p className="field-hint">{dict.processing.cancelNote}</p>
        </>
      ) : null}
      {notice ? (
        <p className="field-hint" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
