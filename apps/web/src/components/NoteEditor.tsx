'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface NoteDto {
  id: string;
  title: string;
  blocks: Array<{ type: string; text: string; level?: number }>;
  markdown: string;
  version: number;
  generatedFromTranscriptRevision: number | null;
  provider: string | null;
  model: string | null;
}

/** Text ↔ block mapping: "# " makes headings, "- " makes bullets. */
function textToBlocks(text: string): Array<{ type: 'heading' | 'paragraph' | 'bullet'; text: string }> {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .map((line) => {
      if (line.startsWith('# ')) return { type: 'heading' as const, text: line.slice(2).trim() };
      if (line.startsWith('- ')) return { type: 'bullet' as const, text: line.slice(2).trim() };
      return { type: 'paragraph' as const, text: line };
    });
}

function blocksToText(blocks: Array<{ type: string; text: string }>): string {
  return blocks
    .map((block) => (block.type === 'heading' ? `# ${block.text}` : block.type === 'bullet' ? `- ${block.text}` : block.text))
    .join('\n');
}

/**
 * Current-note editor: structured blocks are authoritative; the textarea is a
 * line-based projection. Save state shows 保存中/已保存/冲突 explicitly.
 */
export function NoteEditor({
  dict,
  sessionId,
  initial,
}: {
  dict: Dictionary;
  sessionId: string;
  initial: NoteDto;
}) {
  const router = useRouter();
  const [version, setVersion] = useState(initial.version);
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(blocksToText(initial.blocks));
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'conflict'>('idle');

  async function save() {
    setState('saving');
    const response = await apiFetch(`/api/sessions/${sessionId}/note`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, blocks: textToBlocks(text), expectedVersion: version }),
    });
    if (response?.ok) {
      const body = (await response.json()) as { version: number };
      setVersion(body.version);
      setState('saved');
      router.refresh();
    } else if (response?.status === 409) {
      setState('conflict');
    } else {
      setState('conflict');
    }
  }

  return (
    <div data-testid="note" className="note-editor">
      <p className="field-hint">
        {initial.provider} / {initial.model} · {dict.note.generatedFrom} #
        {initial.generatedFromTranscriptRevision}
      </p>
      {state === 'conflict' ? (
        <div className="error-banner" role="alert" data-testid="note-conflict">
          {dict.note.conflict}{' '}
          <button type="button" className="btn" onClick={() => router.refresh()}>
            {dict.note.reload}
          </button>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="note-title">Title</label>
        <input
          id="note-title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setState('idle');
          }}
          maxLength={180}
          data-testid="note-title-input"
        />
      </div>
      <div className="field">
        <label htmlFor="note-body">Body</label>
        <textarea
          id="note-body"
          value={text}
          rows={Math.max(6, text.split('\n').length + 1)}
          onChange={(event) => {
            setText(event.target.value);
            setState('idle');
          }}
          data-testid="note-body-input"
        />
        <p className="field-hint"># heading · - list item</p>
      </div>
      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={state === 'saving'} data-testid="note-save">
          {state === 'saving' ? dict.note.saving : dict.note.save}
        </button>
        {state === 'saved' ? (
          <span className="field-hint" role="status" data-testid="note-saved">
            {dict.note.saved}
          </span>
        ) : null}
      </div>
    </div>
  );
}
