'use client';

import type { Ref } from 'react';
import type { Dictionary } from '@/lib/i18n';

/**
 * Language choices for a new voice session: transcription language and note
 * language are separate — the note may be written in another language than the
 * recording, and an empty note language follows the transcript. Rendered by
 * both the upload card and the recorder card so the two entry points offer the
 * same options; the select values are submitted under `transcriptLanguage` and
 * `noteLanguage`.
 */
export function LanguageOptions({
  dict,
  idPrefix,
  disabled = false,
  layout = 'stacked',
  transcriptRef,
  noteRef,
  transcriptValue,
  onTranscriptChange,
  noteValue,
  onNoteChange,
}: {
  dict: Dictionary;
  /** Keeps the label/select ids unique when both entry points share a page. */
  idPrefix: string;
  disabled?: boolean;
  /** 'stacked' for narrow columns (recorder, upload options), 'inline' for a card footer. */
  layout?: 'stacked' | 'inline';
  transcriptRef?: Ref<HTMLSelectElement>;
  noteRef?: Ref<HTMLSelectElement>;
  /** Controlled mode: keep the choice in React state so it survives a closed popover. */
  transcriptValue?: string;
  onTranscriptChange?: (value: string) => void;
  noteValue?: string;
  onNoteChange?: (value: string) => void;
}) {
  const transcriptControlled = transcriptValue !== undefined;
  const noteControlled = noteValue !== undefined;
  return (
    <div className={`language-options language-options-${layout}`}>
      <div className="field">
        <label htmlFor={`${idPrefix}-transcriptLanguage`}>{dict.home.transcriptLanguage}</label>
        <select
          id={`${idPrefix}-transcriptLanguage`}
          name="transcriptLanguage"
          ref={transcriptRef}
          {...(transcriptControlled
            ? { value: transcriptValue, onChange: (event) => onTranscriptChange?.(event.target.value) }
            : { defaultValue: 'auto' })}
          disabled={disabled}
        >
          <option value="auto">{dict.home.languageAuto}</option>
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-noteLanguage`}>{dict.home.noteLanguage}</label>
        <select
          id={`${idPrefix}-noteLanguage`}
          name="noteLanguage"
          ref={noteRef}
          {...(noteControlled
            ? { value: noteValue, onChange: (event) => onNoteChange?.(event.target.value) }
            : { defaultValue: '' })}
          disabled={disabled}
        >
          <option value="">{dict.home.noteLanguageNone}</option>
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </div>
    </div>
  );
}
