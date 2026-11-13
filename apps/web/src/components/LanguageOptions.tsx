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
}: {
  dict: Dictionary;
  /** Keeps the label/select ids unique when both entry points share a page. */
  idPrefix: string;
  disabled?: boolean;
  /** 'stacked' for narrow columns (recorder, upload options), 'inline' for a card footer. */
  layout?: 'stacked' | 'inline';
  transcriptRef?: Ref<HTMLSelectElement>;
  noteRef?: Ref<HTMLSelectElement>;
}) {
  return (
    <div className={`language-options language-options-${layout}`}>
      <div className="field">
        <label htmlFor={`${idPrefix}-transcriptLanguage`}>{dict.home.transcriptLanguage}</label>
        <select
          id={`${idPrefix}-transcriptLanguage`}
          name="transcriptLanguage"
          ref={transcriptRef}
          defaultValue="auto"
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
          defaultValue=""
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
