'use client';

import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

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
        <SelectCombobox
          id={`${idPrefix}-transcriptLanguage`}
          name="transcriptLanguage"
          testId={`${idPrefix}-transcriptLanguage`}
          {...(transcriptControlled
            ? { value: transcriptValue, onChange: onTranscriptChange }
            : { defaultValue: 'auto' })}
          disabled={disabled}
          ariaLabel={dict.home.transcriptLanguage}
          options={[
            { value: 'auto', label: dict.home.languageAuto },
            { value: 'zh', label: '中文' },
            { value: 'en', label: 'English' },
          ]}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-noteLanguage`}>{dict.home.noteLanguage}</label>
        <SelectCombobox
          id={`${idPrefix}-noteLanguage`}
          name="noteLanguage"
          testId={`${idPrefix}-noteLanguage`}
          {...(noteControlled
            ? { value: noteValue, onChange: onNoteChange }
            : { defaultValue: '' })}
          disabled={disabled}
          ariaLabel={dict.home.noteLanguage}
          options={[
            { value: '', label: dict.home.noteLanguageNone },
            { value: 'zh', label: '中文' },
            { value: 'en', label: 'English' },
          ]}
        />
      </div>
    </div>
  );
}
