'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { VersionHistory } from '@/components/VersionHistory';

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
/** Case- and whitespace-insensitive text, for excerpt matching. */
function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Blocks covered by a cited excerpt (`?hl=` from an Ask source). A note chunk is
 * a run of blocks, so a block counts as cited when the excerpt contains it; a
 * block cut by the excerpt boundary still counts on a long enough prefix.
 */
function citedBlocks(blocks: Array<{ text: string }>, excerpt: string | null | undefined): Set<number> {
  const needle = normalizeText(excerpt ?? '');
  const hits = new Set<number>();
  if (needle.length < 8) return hits;
  blocks.forEach((block, index) => {
    const text = normalizeText(block.text);
    if (text.length >= 8 && needle.includes(text)) {
      hits.add(index);
      return;
    }
    const prefix = text.slice(0, 24);
    if (prefix.length === 24 && needle.includes(prefix)) hits.add(index);
  });
  return hits;
}

export function NoteEditor({
  dict,
  sessionId,
  initial,
  highlight = null,
}: {
  dict: Dictionary;
  sessionId: string;
  initial: NoteDto;
  /** Excerpt cited by an Ask answer; its blocks are marked and scrolled to. */
  highlight?: string | null;
}) {
  const router = useRouter();
  const initialText = blocksToText(initial.blocks);
  const [version, setVersion] = useState(initial.version);
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(initialText);
  const [savedTitle, setSavedTitle] = useState(initial.title);
  const [savedText, setSavedText] = useState(initialText);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'conflict'>('idle');
  const hitRef = useRef<HTMLElement | null>(null);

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
      setSavedTitle(title);
      setSavedText(text);
      setState('saved');
      setEditing(false);
      router.refresh();
    } else if (response?.status === 409) {
      setState('conflict');
    } else {
      setState('conflict');
    }
  }

  const blocks = useMemo(() => textToBlocks(savedText), [savedText]);
  const hits = useMemo(() => citedBlocks(blocks, highlight), [blocks, highlight]);

  // A citation link should land on the paragraph, not the top of a long note.
  useEffect(() => {
    if (hits.size === 0) return;
    hitRef.current?.scrollIntoView({ block: 'center' });
  }, [hits]);

  return (
    <section data-testid="note" className="note-editor" aria-label={dict.note.title}>
      <header className="note-toolbar">
        <div className="note-heading">
          <h3 className="note-title">{editing ? title : savedTitle}</h3>
          <p className="field-hint note-provenance">
            {initial.provider} / {initial.model} · {dict.note.generatedFrom} #{initial.generatedFromTranscriptRevision}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <VersionHistory versions={dict.versions} sessionId={sessionId} kind="note" />
          {editing ? null : (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setTitle(savedTitle);
                setText(savedText);
                setState('idle');
                setEditing(true);
              }}
              data-testid="note-edit"
            >
              {dict.note.edit}
            </button>
          )}
        </div>
      </header>

      {state === 'saved' && !editing ? <p className="field-hint" role="status" data-testid="note-saved">{dict.note.saved}</p> : null}

      {state === 'conflict' ? (
        <div className="error-banner" role="alert" data-testid="note-conflict">
          {dict.note.conflict}{' '}
          <button type="button" className="btn" onClick={() => router.refresh()}>{dict.note.reload}</button>
        </div>
      ) : null}

      {editing ? (
        <>
          <div className="field">
            <label htmlFor="note-title">Title</label>
            <input
              id="note-title"
              value={title}
              onChange={(event) => { setTitle(event.target.value); setState('idle'); }}
              maxLength={180}
              data-testid="note-title-input"
            />
          </div>
          <div className="field">
            <label htmlFor="note-body">Body</label>
            <textarea
              id="note-body"
              value={text}
              rows={Math.max(8, text.split('\n').length + 2)}
              onChange={(event) => { setText(event.target.value); setState('idle'); }}
              data-testid="note-body-input"
            />
            <p className="field-hint"># heading · - list item</p>
          </div>
          <div className="note-actions">
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={state === 'saving'} data-testid="note-save">
              {state === 'saving' ? dict.note.saving : dict.note.save}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => { setTitle(savedTitle); setText(savedText); setState('idle'); setEditing(false); }}
              disabled={state === 'saving'}
              data-testid="note-cancel"
            >
              {dict.transcriptEdit.cancel}
            </button>
          </div>
        </>
      ) : (
        <div className="markdown-body" data-testid="note-markdown">
          {(() => {
            // The first cited block owns the scroll target.
            const firstHit = hits.size > 0 ? Math.min(...hits) : -1;
            const cited = (index: number) => ({
              ...(hits.has(index) ? { className: 'note-hit' } : {}),
              ...(index === firstHit
                ? {
                    ref: (element: HTMLElement | null) => {
                      hitRef.current = element;
                    },
                  }
                : {}),
            });
            return blocks.map((block, index) => {
              if (block.type === 'heading') {
                return (
                  <h4 key={index} {...cited(index)}>
                    {block.text}
                  </h4>
                );
              }
              if (block.type === 'bullet') {
                if (index > 0 && blocks[index - 1]?.type === 'bullet') return null;
                const items: Array<{ text: string; index: number }> = [];
                for (let cursor = index; cursor < blocks.length; cursor += 1) {
                  const current = blocks[cursor];
                  if (!current || current.type !== 'bullet') break;
                  items.push({ text: current.text, index: cursor });
                }
                return (
                  <ul key={index}>
                    {items.map((item) => (
                      <li key={item.index} {...cited(item.index)}>
                        {item.text}
                      </li>
                    ))}
                  </ul>
                );
              }
              return (
                <p key={index} {...cited(index)}>
                  {block.text}
                </p>
              );
            });
          })()}
        </div>
      )}
    </section>
  );
}
