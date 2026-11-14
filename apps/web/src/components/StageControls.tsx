'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import type { SpeakerMode, TranscriptLanguage } from '@voicenotes/domain';
import { SelectCombobox } from '@/components/ui/select-combobox';

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${totalMinutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Stage controls for retries, retranscription settings, and in-flight cancellation.
 */
export function StageControls({
  dict,
  sessionId,
  failed,
  running,
  effectiveProvider,
  transcriptProvider,
  durations,
  hasTranscript,
  retranscriptionBusy,
  transcriptionSettings,
}: {
  dict: Dictionary;
  sessionId: string;
  failed: { code: string; summary: string; provider: string | null; model: string | null } | null;
  running: boolean;
  effectiveProvider: { provider: string; model: string } | null;
  transcriptProvider: { provider: string; model: string } | null;
  durations: { transcriptionMs: number | null; noteMs: number | null };
  hasTranscript: boolean;
  retranscriptionBusy: boolean;
  transcriptionSettings: { transcriptLanguage: TranscriptLanguage; speakerMode: SpeakerMode; expectedSpeakers: number | null };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<'retry' | 'cancel' | 'retranscribe' | null>(null);
  const [transcriptLanguage, setTranscriptLanguage] = useState(transcriptionSettings.transcriptLanguage);
  const [speakerMode, setSpeakerMode] = useState(transcriptionSettings.speakerMode);
  const [expectedSpeakers, setExpectedSpeakers] = useState<number | null>(transcriptionSettings.expectedSpeakers);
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
  async function retranscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('retranscribe');
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/transcription/retranscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transcriptLanguage, speakerMode, expectedSpeakers }),
      });
      if (response.ok) {
        setNotice(dict.processing.retranscribeQueued);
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
      {durations.transcriptionMs !== null ? (
        <p className="field-hint" data-testid="transcription-duration">
          <strong>{dict.processing.transcriptionDuration}:</strong> {formatElapsed(durations.transcriptionMs)}
        </p>
      ) : null}
      {durations.noteMs !== null ? (
        <p className="field-hint" data-testid="note-duration">
          <strong>{dict.processing.noteDuration}:</strong> {formatElapsed(durations.noteMs)}
        </p>
      ) : null}
      {hasTranscript && !retranscriptionBusy ? (
        <details className="retranscribe-options" data-testid="retranscribe-options">
          <summary className="btn">{dict.processing.retranscribe}</summary>
          <form className="retranscribe-form" onSubmit={(event) => void retranscribe(event)}>
            <p className="field-hint">{dict.processing.retranscribeHint}</p>
            <label className="field">
              <span>{dict.home.transcriptLanguage}</span>
              <SelectCombobox
                value={transcriptLanguage}
                onChange={(next) => setTranscriptLanguage(next as TranscriptLanguage)}
                ariaLabel={dict.home.transcriptLanguage}
                testId="retranscribe-transcript-language"
                options={[
                  { value: 'auto', label: dict.home.languageAuto },
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </label>
            <label className="field">
              <span>{dict.home.speakerMode}</span>
              <SelectCombobox
                value={speakerMode}
                onChange={(next) => setSpeakerMode(next as SpeakerMode)}
                ariaLabel={dict.home.speakerMode}
                testId="retranscribe-speaker-mode"
                options={[
                  { value: 'auto', label: dict.home.speakerAuto },
                  { value: 'on', label: dict.home.speakerOn },
                  { value: 'off', label: dict.home.speakerOff },
                ]}
              />
            </label>
            <label className="field">
              <span>{dict.home.expectedSpeakers}</span>
              <input
                type="number"
                min={1}
                max={12}
                value={expectedSpeakers ?? ''}
                onChange={(event) => setExpectedSpeakers(event.target.value === '' ? null : Number(event.target.value))}
              />
              <span className="field-hint">{dict.home.expectedSpeakersHint}</span>
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy !== null || !effectiveProvider} data-testid="retranscribe-button">
              {busy === 'retranscribe' ? dict.processing.retranscribing : dict.processing.retranscribe}
            </button>
          </form>
        </details>
      ) : null}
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
