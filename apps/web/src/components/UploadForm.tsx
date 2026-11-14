'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, readWorkspaceCookie } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { LanguageOptions } from '@/components/LanguageOptions';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { SelectCombobox } from '@/components/ui/select-combobox';

const ACCEPT = '.mp3,.m4a,.wav,.ogg,.flac,.mp4,.mov,.webm';
const ACTIVE_SESSION_KEY = 'vn_active_upload';

interface ActiveUpload {
  sessionId: string;
  filename: string;
  size: number;
  options: Record<string, unknown>;
}

function readActiveUpload(): ActiveUpload | null {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    return raw ? (JSON.parse(raw) as ActiveUpload) : null;
  } catch {
    return null;
  }
}

function writeActiveUpload(active: ActiveUpload | null): void {
  try {
    if (active) localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(active));
    else localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // storage unavailable: resume-after-reload degrades gracefully
  }
}

async function csrfHeader(): Promise<Record<string, string>> {
  const csrf = document.cookie
    .split('; ')
    .find((row) => row.startsWith('vn_csrf='))
    ?.split('=')[1];
  return {
    ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}),
    // Raw fetches must target the same workspace context as apiFetch calls.
    ...(readWorkspaceCookie() ? { 'x-workspace-id': readWorkspaceCookie()! } : {}),
  };
}

/**
 * Resumable uploader: persists an upload session server-side, sends fixed-size
 * parts, survives page reloads (resume from server-reported progress), and
 * supports pause/cancel without losing confirmed bytes.
 */
export function UploadForm({
  dict,
  effectiveTranscription,
  compact = false,
  stayOnPage = false,
  onUploaded,
}: {
  dict: Dictionary;
  effectiveTranscription: { provider: string; model: string } | null;
  /** Dropzone layout for the home dashboard (no processing options). */
  compact?: boolean;
  /**
   * Sessions page quick capture: a finished upload is announced with a toast and
   * the list refreshes in place, instead of navigating to the new session.
   */
  stayOnPage?: boolean;
  /** Called after a background (stayOnPage) upload lands; e.g. to close the panel. */
  onUploaded?: () => void;
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [progress, setProgress] = useState<{ received: number; total: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resumable, setResumable] = useState<ActiveUpload | null>(null);
  const [busy, setBusy] = useState(false);
  // Quick-capture flow: dropping a file opens a Popover with the options.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [transcriptLanguage, setTranscriptLanguage] = useState('auto');
  const [noteLanguage, setNoteLanguage] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const pauseRef = useRef(false);
  const configured = effectiveTranscription !== null;

  useEffect(() => {
    const active = readActiveUpload();
    if (!active) return;
    // Verify the stored session is still open before offering resume.
    void apiFetch(`/api/uploads/sessions/${active.sessionId}`)
      .then(async (response) => {
        if (!response?.ok) {
          writeActiveUpload(null);
          return;
        }
        const body = (await response.json()) as { status: string };
        if (body.status === 'open') setResumable(active);
        else writeActiveUpload(null);
      })
      .catch(() => undefined);
  }, []);

  const uploadChunks = useCallback(
    async (file: File, sessionId: string, chunkSize: number, options: Record<string, unknown>) => {
      pauseRef.current = false;
      let offset = 0;
      for (;;) {
        if (pauseRef.current) return 'paused' as const;
        const end = Math.min(offset + chunkSize, file.size);
        const part = file.slice(offset, end);
        let lastError: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const response = await fetch(`/api/uploads/sessions/${sessionId}/parts?offset=${offset}`, {
              method: 'PUT',
              headers: {
                'content-type': 'application/octet-stream',
                ...(await csrfHeader()),
              },
              body: part,
            });
            if (response.ok) {
              const body = (await response.json()) as { storedBytes: number; duplicate: boolean };
              offset = body.duplicate ? offset + part.size : body.storedBytes;
              lastError = null;
              break;
            }
            if (response.status === 409 || response.status === 410) {
              // Session went away; restart the whole transfer from progress.
              const progressResponse = await apiFetch(`/api/uploads/sessions/${sessionId}`);
              const progressBody = progressResponse?.ok
                ? ((await progressResponse.json()) as { receivedBytes: number | null })
                : null;
              offset = progressBody?.receivedBytes ?? 0;
              lastError = null;
              break;
            }
            lastError = new Error(`part failed: ${response.status}`);
          } catch (networkError) {
            lastError = networkError;
          }
          await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        }
        if (lastError !== null) throw lastError;
        setProgress({ received: offset, total: file.size });
        if (offset >= file.size) break;
      }

      const complete = await fetch(`/api/uploads/sessions/${sessionId}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(await csrfHeader()) },
        body: JSON.stringify({ options }),
      });
      if (!complete.ok) {
        const errorBody = (await complete.json().catch(() => null)) as
          | { error?: { code?: string } }
          | null;
        throw new Error(errorBody?.error?.code ?? 'complete_failed');
      }
      writeActiveUpload(null);
      return (await complete.json()) as { voiceSessionId: string };
    },
    [],
  );

  function collectOptions(form: HTMLFormElement): Record<string, unknown> {
    const data = new FormData(form);
    return {
      transcriptLanguage: data.get('transcriptLanguage') ?? 'auto',
      speakerMode: data.get('speakerMode') ?? 'auto',
      expectedSpeakers: data.get('expectedSpeakers') ? Number(data.get('expectedSpeakers')) : null,
      noteLanguage: data.get('noteLanguage') || null,
      autoNote: data.get('autoNote') === null ? true : data.get('autoNote') === 'on',
    };
  }

  async function startUpload(file: File, options: Record<string, unknown>, existingSessionId?: string) {
    setBusy(true);
    setError(null);
    try {
      let sessionId = existingSessionId;
      let chunkSize = 8 * 1024 * 1024;
      if (!sessionId) {
        const created = await apiFetch('/api/uploads/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: file.name, sizeBytes: file.size, options }),
        });
        if (!created?.ok) {
          const errorBody = (await created?.json().catch(() => null)) as
            | { error?: { code?: string } }
            | null;
          throw new Error(errorBody?.error?.code ?? 'session_failed');
        }
        const body = (await created.json()) as { id: string; chunkSize: number };
        sessionId = body.id;
        chunkSize = body.chunkSize;
      } else {
        const progressResponse = await apiFetch(`/api/uploads/sessions/${sessionId}`);
        const progressBody = progressResponse?.ok
          ? ((await progressResponse.json()) as { chunkSize: number; receivedBytes: number | null })
          : null;
        if (!progressBody) throw new Error('session_lost');
        chunkSize = progressBody.chunkSize;
      }

      writeActiveUpload({ sessionId, filename: file.name, size: file.size, options });
      const result = await uploadChunks(file, sessionId, chunkSize, options);
      if (result === 'paused') return;
      setProgress(null);
      if (stayOnPage) {
        // Background upload: clear the picker, tell the user, refresh the list.
        setFileMeta(null);
        setNotice(null);
        if (fileInput.current) fileInput.current.value = '';
        showToast(dict.home.uploaded);
        router.refresh();
        onUploaded?.();
        return;
      }
      router.push(`/sessions/${(result as { voiceSessionId: string }).voiceSessionId}`);
    } catch (uploadError) {
      const code = uploadError instanceof Error ? uploadError.message : 'error';
      if (code === 'paused') return;
      setError(dict.home.uploadError);
      setProgress(null);
    } finally {
      setBusy(false);
      pauseRef.current = false;
    }
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    // The compact form keeps its language selects in a portal (outside the form
    // element), so FormData cannot see them: take them from state instead.
    const options = compact
      ? {
          ...collectOptions(event.currentTarget),
          transcriptLanguage,
          noteLanguage: noteLanguage || null,
        }
      : collectOptions(event.currentTarget);
    setOptionsOpen(false);
    void startUpload(file, options);
  }

  async function onResumeBanner() {
    if (!resumable) return;
    const file = fileInput.current?.files?.[0];
    if (!file || file.name !== resumable.filename || file.size !== resumable.size) {
      setError(dict.home.resumableFound);
      return;
    }
    await startUpload(file, resumable.options, resumable.sessionId);
  }

  async function onDiscard() {
    if (!resumable) return;
    await apiFetch(`/api/uploads/sessions/${resumable.sessionId}/cancel`, { method: 'POST' });
    writeActiveUpload(null);
    setResumable(null);
    setNotice(dict.home.cancelled);
  }

  function onCancel() {
    pauseRef.current = true;
    setPaused(true);
    void apiFetch(
      `/api/uploads/sessions/${readActiveUpload()?.sessionId ?? ''}/cancel`,
      { method: 'POST' },
    ).then(() => {
      writeActiveUpload(null);
      setResumable(null);
      setProgress(null);
      setNotice(dict.home.cancelled);
    });
  }

  function onPauseToggle() {
    if (paused && progress) {
      // Resume from the last confirmed byte via a fresh progress query.
      setPaused(false);
      const file = fileInput.current?.files?.[0];
      const active = readActiveUpload();
      if (file && active) void startUpload(file, active.options, active.sessionId);
      return;
    }
    pauseRef.current = true;
    setPaused(true);
  }

  const percent =
    progress && progress.total > 0 ? Math.round((progress.received / progress.total) * 100) : 0;

  const [dragOver, setDragOver] = useState(false);
  function onDropzoneDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (!file || !fileInput.current) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.current.files = dt.files;
    setFileMeta({ name: file.name, size: file.size });
    setOptionsOpen(true);
  }

  if (compact) {
    return (
      <form ref={formRef} onSubmit={onSubmit} aria-label={dict.home.uploadCta} className="upload-form upload-form-compact">
        {progress || busy ? (
          // While the bytes are moving the row itself is the progress bar (it
          // switches as soon as the upload starts, before the first part lands).
          <div className="upload-progress-row" data-testid="upload-progress-row" role="status">
            <span className="section-icon" aria-hidden="true">
              <Icon name="upload" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="upload-hero-title">{fileMeta?.name ?? dict.home.uploading}</span>
              <span className="upload-progress-track" aria-hidden="true">
                <span style={{ width: `${percent}%` }} />
              </span>
            </span>
            <span className="mono flex-none text-xs" data-testid="upload-progress-percent">
              {progress ? `${percent}%` : dict.home.uploading}
            </span>
          </div>
        ) : (
          <div
            className={`upload-dropzone upload-dropzone-compact ${dragOver ? 'dragover' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDropzoneDrop}
            onClick={() => {
              if (configured && !busy) fileInput.current?.click();
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' || event.key === ' ') && configured && !busy) {
                event.preventDefault();
                fileInput.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            aria-disabled={!configured || busy || undefined}
            data-testid="upload-dropzone"
          >
            <span className="section-icon" aria-hidden="true">
              <Icon name="upload" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="upload-hero-title">{dict.home.dropTitle}</span>
              {configured ? (
                <span className="field-hint upload-hero-hint">{dict.home.uploadHint}</span>
              ) : (
                <span className="field-hint upload-hero-hint upload-hero-warning" role="alert">
                  <strong>{dict.home.providerMissing}</strong> · {dict.home.providerMissingDetail}
                </span>
              )}
            </span>
            {/* Provider in use rides at the end of the row (the live rail keeps a
                badge there too) so the collapsed card stays two lines tall. */}
            {configured ? (
              <span className="field-hint upload-hero-provider max-sm:hidden">
                {dict.home.providerUsing} {effectiveTranscription!.provider} / {effectiveTranscription!.model}
              </span>
            ) : null}
          </div>
        )}
        {/* Kept outside the row: pause/resume read this input's File. */}
        <input
          id="upload-file"
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          required
          disabled={!configured || busy}
          aria-label={dict.home.fileLabel}
          onClick={(event) => event.stopPropagation()}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 1,
            height: 1,
            padding: 0,
            margin: 0,
            border: 'none',
            overflow: 'hidden',
            clip: 'rect(0 0 0 0)',
          }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            setFileMeta(file ? { name: file.name, size: file.size } : null);
          }}
        />

        {/* Picking a file (or resuming, progressing, failing) opens this panel.
            It floats over the list below instead of growing the row, so the
            dashboard top strip keeps the height of the live rail card. */}
        {resumable || progress || error || notice || fileMeta ? (
          <div className="upload-float-panel" data-testid="upload-panel">

          {resumable ? (
            <div className="resumable-banner" role="status">
              <span>{dict.home.resumableFound}</span>
              <button type="button" className="btn" onClick={() => void onResumeBanner()}>
                {dict.home.resumeUpload}
              </button>
              <button type="button" className="btn" onClick={() => void onDiscard()}>
                {dict.home.discardUpload}
              </button>
            </div>
          ) : null}

          {progress ? (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              data-testid="upload-progress"
              style={{ margin: '0.75rem 0' }}
            >
              <div
                style={{
                  height: '0.5rem',
                  borderRadius: 999,
                  background: 'var(--surface-muted)',
                  overflow: 'hidden',
                }}
              >
                <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent)' }} />
              </div>
              <p className="field-hint">
                {dict.home.progress} {percent}%
              </p>
            </div>
          ) : null}

          {error ? (
            <p className="error-banner" role="alert" style={{ marginTop: '1rem' }}>
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="field-hint" role="status" style={{ marginTop: '0.5rem' }}>
              {notice}
            </p>
          ) : null}

          {/* Dropping or choosing a file opens these options in a popover; the
              selects live in a portal, so the form reads their values from state. */}
          <Popover open={optionsOpen && configured && !busy} onOpenChange={setOptionsOpen}>
            {fileMeta ? (
              <PopoverAnchor asChild>
                <div className="upload-file-row">
                  <span className="min-w-0 flex-1 truncate" data-testid="file-meta">
                    <Icon name="recording" size={14} />
                    <span className="truncate">{fileMeta.name}</span>
                    <span className="text-fg-muted">({Math.ceil(fileMeta.size / 1024)} KB)</span>
                  </span>
                  <button
                    type="button"
                    className="ds-btn ds-btn-ghost ds-btn-sm"
                    onClick={() => setOptionsOpen(true)}
                    data-testid="upload-options-button"
                  >
                    {dict.home.optionsTitle}
                    <Icon name="caretDown" size={12} />
                  </button>
                </div>
              </PopoverAnchor>
            ) : null}
            <PopoverContent align="center" width={360} data-testid="upload-options-popover">
              <p className="page-description mt-0 mb-2">{dict.home.optionsTitle}</p>
              <LanguageOptions
                dict={dict}
                idPrefix="upload-card"
                disabled={!configured || busy}
                transcriptValue={transcriptLanguage}
                onTranscriptChange={setTranscriptLanguage}
                noteValue={noteLanguage}
                onNoteChange={setNoteLanguage}
              />
              <div className="upload-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-busy"
                  onClick={() => formRef.current?.requestSubmit()}
                  disabled={!configured || busy}
                  data-testid="upload-start"
                >
                  <Icon name="upload" size={18} />
                  {dict.home.uploadStart}
                </button>
                <button type="button" className="btn" onClick={() => setOptionsOpen(false)}>
                  {dict.home.cancel}
                </button>
              </div>
            </PopoverContent>
          </Popover>

          {fileMeta || progress ? (
            <div className="upload-actions">
              {progress === null ? (
                <button
                  type="button"
                  className="btn btn-primary btn-busy"
                  disabled={!configured || busy}
                  onClick={() => formRef.current?.requestSubmit()}
                >
                  <Icon name="upload" size={18} />
                  {busy ? dict.home.uploading : dict.home.uploadCta}
                </button>
              ) : (
                <>
                  <button type="button" className="btn" onClick={onPauseToggle}>
                    {paused ? dict.home.resume : dict.home.pause}
                  </button>
                  <button type="button" className="btn" onClick={onCancel}>
                    {dict.home.cancelUpload}
                  </button>
                </>
              )}
            </div>
          ) : null}
          </div>
        ) : null}
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} aria-labelledby="upload-cta-title" className="upload-form">
      <div
        className={`upload-dropzone ${dragOver ? 'dragover' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDropzoneDrop}
        data-testid="upload-dropzone"
      >
        <div className="upload-heading">
          <span className="section-icon"><Icon name="upload" size={22} /></span>
          <h2 id="upload-cta-title" className="section-title">{dict.home.uploadCta}</h2>
        </div>
        <p className="field-hint">{dict.home.uploadHint}</p>

        {configured ? (
          <p className="field-hint upload-provider">
            {dict.home.providerUsing}: {effectiveTranscription!.provider} / {effectiveTranscription!.model}
          </p>
        ) : (
          <div className="error-banner" role="alert">
            <strong>{dict.home.providerMissing}</strong>
            <br />
            {dict.home.providerMissingDetail}
          </div>
        )}

        {resumable ? (
          <div className="resumable-banner" role="status">
            <span>{dict.home.resumableFound}</span>
            <button type="button" className="btn" onClick={() => void onResumeBanner()}>
              {dict.home.resumeUpload}
            </button>
            <button type="button" className="btn" onClick={() => void onDiscard()}>
              {dict.home.discardUpload}
            </button>
          </div>
        ) : null}

        <div className="field upload-file-field">
          <label htmlFor="upload-file"><Icon name="recording" size={18} />{dict.home.fileLabel}</label>
          <input
            id="upload-file"
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            required
            disabled={!configured || busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              setFileMeta(file ? { name: file.name, size: file.size } : null);
            }}
          />
          <p className="field-hint">{dict.home.fileHint}</p>
          {fileMeta ? (
            <p className="field-hint" data-testid="file-meta">
              {dict.home.selectedFile}: {fileMeta.name} ({Math.ceil(fileMeta.size / 1024)} KB)
            </p>
          ) : null}
        </div>

        {progress ? (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            data-testid="upload-progress"
            style={{ margin: '0.75rem 0' }}
          >
            <div
              style={{
                height: '0.5rem',
                borderRadius: 999,
                background: 'var(--surface-muted)',
                overflow: 'hidden',
              }}
            >
              <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent)' }} />
            </div>
            <p className="field-hint">
              {dict.home.progress} {percent}%
            </p>
          </div>
        ) : null}

        <fieldset
          className="upload-options"
          disabled={!configured || busy}
        >
          <legend>{dict.home.optionsTitle}</legend>
          <LanguageOptions dict={dict} idPrefix="upload" disabled={!configured || busy} />
          <div className="field">
            <label htmlFor="speakerMode">{dict.home.speakerMode}</label>
            <SelectCombobox
              id="speakerMode"
              name="speakerMode"
              defaultValue="auto"
              ariaLabel={dict.home.speakerMode}
              testId="upload-speaker-mode"
              options={[
                { value: 'auto', label: dict.home.speakerAuto },
                { value: 'on', label: dict.home.speakerOn },
                { value: 'off', label: dict.home.speakerOff },
              ]}
            />
          </div>
          <div className="field">
            <label htmlFor="expectedSpeakers">{dict.home.expectedSpeakers}</label>
            <input
              id="expectedSpeakers"
              name="expectedSpeakers"
              type="number"
              min={1}
              max={12}
              aria-describedby="expected-speakers-hint"
            />
            <p className="field-hint" id="expected-speakers-hint">
              {dict.home.expectedSpeakersHint}
            </p>
          </div>
          <div className="field checkbox-field">
            <input id="autoNote" name="autoNote" type="checkbox" defaultChecked />
            <label htmlFor="autoNote">
              {dict.home.autoNote}
            </label>
          </div>
        </fieldset>

        {error ? (
          <p className="error-banner" role="alert" style={{ marginTop: '1rem' }}>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="field-hint" role="status" style={{ marginTop: '0.5rem' }}>
            {notice}
          </p>
        ) : null}

        <div className="upload-actions">
          {progress === null ? (
            <button
              type="submit"
              className="btn btn-primary btn-busy"
              disabled={!configured || busy}
            >
              <Icon name="upload" size={18} />
              {busy ? dict.home.uploading : dict.home.uploadCta}
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={onPauseToggle}>
                {paused ? dict.home.resume : dict.home.pause}
              </button>
              <button type="button" className="btn" onClick={onCancel}>
                {dict.home.cancelUpload}
              </button>
            </>
          )}
        </div>
      </div>
    </form>
  );
}
