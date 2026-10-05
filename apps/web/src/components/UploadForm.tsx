'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

const ACCEPT = '.mp3,.m4a,.wav,.ogg,.flac,.mp4,.mov,.webm';

export function UploadForm({
  dict,
  effectiveTranscription,
}: {
  dict: Dictionary;
  effectiveTranscription: { provider: string; model: string } | null;
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setFileMeta(file ? { name: file.name, size: file.size } : null);
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = fileInput.current?.files?.[0];
    if (!file) return;

    const payload = new FormData();
    payload.append('file', file);
    payload.append(
      'options',
      JSON.stringify({
        transcriptLanguage: data.get('transcriptLanguage'),
        speakerMode: data.get('speakerMode'),
        expectedSpeakers: data.get('expectedSpeakers') ? Number(data.get('expectedSpeakers')) : null,
        noteLanguage: data.get('noteLanguage') || null,
        autoNote: data.get('autoNote') === 'on',
      }),
    );

    setUploading(true);
    try {
      const csrf = document.cookie
        .split('; ')
        .find((row) => row.startsWith('vn_csrf='))
        ?.split('=')[1];
      const response = await fetch('/api/uploads', {
        method: 'POST',
        headers: csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : undefined,
        body: payload,
      });
      if (response.ok) {
        const body = (await response.json()) as { voiceSessionId: string };
        router.push(`/sessions/${body.voiceSessionId}`);
        return;
      }
      const errorBody = (await response.json().catch(() => null)) as
        | { error?: { code?: string } }
        | null;
      setError(errorBody?.error?.code === 'media_unsupported' ? dict.home.uploadHint : dict.home.uploadError);
    } catch {
      setError(dict.home.uploadError);
    } finally {
      setUploading(false);
    }
  }

  const configured = effectiveTranscription !== null;

  return (
    <form onSubmit={onSubmit} aria-labelledby="upload-cta-title" className="upload-form">
      <h2 id="upload-cta-title" className="section-title" style={{ margin: 0 }}>
        {dict.home.uploadCta}
      </h2>
      <p>{dict.home.uploadHint}</p>

      {configured ? (
        <p className="field-hint">
          {dict.home.providerUsing}: {effectiveTranscription!.provider} / {effectiveTranscription!.model}
        </p>
      ) : (
        <div className="error-banner" role="alert">
          <strong>{dict.home.providerMissing}</strong>
          <br />
          {dict.home.providerMissingDetail}
        </div>
      )}

      <div className="field">
        <label htmlFor="upload-file">{dict.home.fileLabel}</label>
        <input
          id="upload-file"
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          required
          disabled={!configured || uploading}
          onChange={onFileChange}
        />
        <p className="field-hint">{dict.home.fileHint}</p>
        {fileMeta ? (
          <p className="field-hint" data-testid="file-meta">
            {dict.home.selectedFile}: {fileMeta.name} ({Math.ceil(fileMeta.size / 1024)} KB)
          </p>
        ) : null}
      </div>

      <fieldset
        style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '0.75rem 1rem' }}
        disabled={!configured || uploading}
      >
        <legend>{dict.home.optionsTitle}</legend>
        <div className="field">
          <label htmlFor="transcriptLanguage">{dict.home.transcriptLanguage}</label>
          <select id="transcriptLanguage" name="transcriptLanguage" defaultValue="auto">
            <option value="auto">{dict.home.languageAuto}</option>
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="speakerMode">{dict.home.speakerMode}</label>
          <select id="speakerMode" name="speakerMode" defaultValue="auto">
            <option value="auto">{dict.home.speakerAuto}</option>
            <option value="on">{dict.home.speakerOn}</option>
            <option value="off">{dict.home.speakerOff}</option>
          </select>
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
        <div className="field">
          <label htmlFor="noteLanguage">{dict.home.noteLanguage}</label>
          <select id="noteLanguage" name="noteLanguage" defaultValue="">
            <option value="">{dict.home.noteLanguageNone}</option>
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>
        <div className="field" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input id="autoNote" name="autoNote" type="checkbox" defaultChecked />
          <label htmlFor="autoNote" style={{ marginBottom: 0 }}>
            {dict.home.autoNote}
          </label>
        </div>
      </fieldset>

      {error ? (
        <p className="error-banner" role="alert" style={{ marginTop: '1rem' }}>
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        className="btn btn-primary btn-busy"
        disabled={!configured || uploading}
        style={{ marginTop: '1rem' }}
      >
        {uploading ? dict.home.uploading : dict.home.uploadCta}
      </button>
    </form>
  );
}
