'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AskSource } from '@voicenotes/domain';
import { Icon } from '@/components/Icon';
import { useTranscriptPlayer } from '@/components/TranscriptPlayer';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { apiFetch, readWorkspaceCookie } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { fileNameFromDisposition, saveBlob } from '@/lib/download';
import type { Dictionary } from '@/lib/i18n';
import { askQuestion, type AskHistoryMessage } from '@/lib/ask-stream';
import { showToast } from '@/lib/toast';

type Scope = 'session' | 'workspace';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: AskSource[];
  mode?: 'keyword' | 'vector';
  phase?: 'retrieving' | 'indexing' | 'streaming';
  stopped?: boolean;
  error?: { code: string; message: string };
}

/**
 * The conversation outlives the component: a citation jumps to the transcript or
 * note tab, which unmounts this chat, so the messages and the unsent draft are
 * kept in sessionStorage under the scope they belong to. A restored message is
 * settled (a stream cannot resume), and storage failures never block chatting.
 */
const CHAT_STORAGE_VERSION = 1;

interface StoredChat {
  version: number;
  messages: ChatMessage[];
  draft: string;
}

function chatStorageKey(scope: Scope, sessionId: string | undefined): string {
  // A session id is already unique; the workspace scope needs the active
  // workspace so switching workspaces does not restore another one's chat.
  if (sessionId) return `vn.ask.session.${sessionId}`;
  return `vn.ask.workspace.${readWorkspaceCookie() ?? 'default'}`;
}

function readStoredChat(key: string): StoredChat | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as StoredChat | null;
    if (!parsed || parsed.version !== CHAT_STORAGE_VERSION || !Array.isArray(parsed.messages)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredChat(key: string, messages: ChatMessage[], draft: string): void {
  if (typeof window === 'undefined') return;
  try {
    const settled = messages
      .filter((message) => message.content.trim() !== '' || message.error)
      .map((message) => ({ ...message, phase: undefined }));
    if (settled.length === 0 && draft.trim() === '') {
      window.sessionStorage.removeItem(key);
      return;
    }
    const stored: StoredChat = { version: CHAT_STORAGE_VERSION, messages: settled, draft };
    window.sessionStorage.setItem(key, JSON.stringify(stored));
  } catch {
    // Storage disabled or full: the chat still works, it just will not survive.
  }
}

/** Chat exports use the note/transcript formats minus subtitles. */
const EXPORT_FORMATS = ['md', 'txt', 'pdf', 'docx', 'html'] as const;
type ChatExportFormat = (typeof EXPORT_FORMATS)[number];

function exportLabel(format: ChatExportFormat, dict: Dictionary): string {
  if (format === 'md') return dict.export.markdown;
  if (format === 'txt') return dict.export.plainText;
  if (format === 'pdf') return dict.export.pdf;
  if (format === 'docx') return dict.export.word;
  return dict.export.html;
}

/** Citation label carried into the exported document. */
function sourceLabel(dict: Dictionary, source: AskSource): string {
  const clock = formatClock(source.startMs);
  const label = source.kind === 'note' ? dict.ask.sourceNote : clock || dict.ask.sourceTranscript;
  // A note passage can carry the moment it paraphrases, so the exported
  // citation records where it is in the recording too.
  const at = clock ? ` ${clock}` : '';
  return `[${source.index}] ${label}${at} · ${source.sessionTitle}`;
}

function conversationTitle(messages: ChatMessage[]): string {
  const first = messages.find((message) => message.role === 'user' && message.content.trim() !== '');
  const title = first?.content.replace(/\s+/g, ' ').trim() ?? '';
  return title.slice(0, 80);
}

/** `[n]` markers the answer actually points at. */
function citedIndices(content: string): Set<number> {
  const indices = new Set<number>();
  for (const match of content.matchAll(/\[(\d+)\]/g)) indices.add(Number(match[1]));
  return indices;
}

/**
 * The sources worth listing under an answer: the ones its `[n]` markers point
 * at. Retrieval hands the model more passages than it cites, so listing them
 * all made the panel claim fifteen sources for a two-citation answer; a model
 * that cites nothing falls back to the full list.
 */
function listedSources(message: ChatMessage): AskSource[] {
  if (message.sources.length === 0) return [];
  const cited = citedIndices(message.content);
  if (cited.size === 0) return message.sources;
  return message.sources.filter((source) => cited.has(source.index));
}

function formatClock(ms: number | undefined): string {
  if (ms === undefined) return '';
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Where a citation goes. A transcript source lands on its moment (`t`); a note
 * source carries the cited excerpt (`hl`) so the note view can point at the
 * paragraph the answer came from. The excerpt is capped: it only has to be long
 * enough to find the block, not to reproduce it in the address bar.
 */
const NOTE_HIGHLIGHT_CHARS = 400;

function sourceHref(source: AskSource): string {
  const tab = source.kind === 'note' ? 'note' : 'transcript';
  const moment =
    source.startMs !== undefined ? `&t=${Math.max(0, Math.round(source.startMs))}` : '';
  const highlight =
    source.kind === 'note' && source.excerpt
      ? `&hl=${encodeURIComponent(source.excerpt.slice(0, NOTE_HIGHLIGHT_CHARS))}`
      : '';
  return `/sessions?selected=${source.voiceSessionId}&tab=${tab}${moment}${highlight}`;
}

/**
 * One shared Ask AI surface: session scope reads that transcript, workspace
 * scope reads the whole knowledge base. Answers stream in; numbered citations
 * link back to the session (or seek the current player in session scope).
 */
export function AskChat({
  dict,
  endpoint,
  scope,
  sessionId,
  onSeek,
}: {
  dict: Dictionary;
  endpoint: string;
  scope: Scope;
  /** Session scope only: keys the stored conversation. */
  sessionId?: string;
  onSeek?: (ms: number) => void;
}) {
  const storageKey = chatStorageKey(scope, sessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [phase, setPhase] = useState<'retrieving' | 'indexing' | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const pendingIdRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Restore once, after hydration (sessionStorage does not exist on the server).
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const stored = readStoredChat(storageKey);
    if (!stored) return;
    setMessages(stored.messages.map((message) => ({ ...message, phase: undefined })));
    setInput(stored.draft);
    counter.current = stored.messages.length;
  }, [storageKey]);

  useEffect(() => {
    if (!restoredRef.current) return;
    writeStoredChat(storageKey, messages, input);
  }, [storageKey, messages, input]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, phase]);

  // The composer is a one-line textarea that grows with its content: height is
  // derived from scrollHeight, so a single line stays centred in its 42px box
  // and a long question never scrolls inside a stub of a field. Clearing the
  // field (send) also has to shrink it back, hence the `input` dependency.
  useEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = 'auto';
    const border = field.offsetHeight - field.clientHeight;
    field.style.height = `${field.scrollHeight + border}px`;
  }, [input]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const nextId = useCallback(() => {
    counter.current += 1;
    return `ask-${counter.current}`;
  }, []);

  const submit = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || busy || abortRef.current) return;
      const history: AskHistoryMessage[] = messages
        .filter((message) => message.content.trim() !== '' && !message.error)
        .slice(-8)
        .map((message) => ({ role: message.role, content: message.content }));
      const userMessage: ChatMessage = {
        id: nextId(),
        role: 'user',
        content: trimmed,
        sources: [],
      };
      const assistantId = nextId();
      const assistantMessage: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        sources: [],
        phase: 'retrieving',
      };
      pendingIdRef.current = assistantId;
      setMessages((current) => [...current, userMessage, assistantMessage]);
      setInput('');
      setBusy(true);
      setPhase('retrieving');
      const controller = new AbortController();
      abortRef.current = controller;

      const patch = (update: (message: ChatMessage) => ChatMessage) => {
        setMessages((current) =>
          current.map((message) => (message.id === assistantId ? update(message) : message)),
        );
      };

      const errorText = (code: string): string => {
        if (code === 'no_content') {
          return scope === 'session' ? dict.ask.emptySession : dict.ask.emptyWorkspace;
        }
        if (code === 'provider_not_configured') return dict.ask.notConfigured;
        return dict.ask.error;
      };

      try {
        await askQuestion(
          endpoint,
          { question: trimmed, history },
          {
            onStatus: (nextPhase) => {
              setPhase(nextPhase);
              patch((message) => ({ ...message, phase: nextPhase }));
            },
            onSources: (mode, sources) => {
              setPhase(null);
              patch((message) => ({ ...message, mode, sources, phase: 'streaming' }));
            },
            onDelta: (text) => {
              setPhase(null);
              patch((message) => ({
                ...message,
                content: message.content + text,
                phase: 'streaming',
              }));
            },
            onError: (code, serverMessage) => {
              patch((message) => ({
                ...message,
                error: { code, message: serverMessage || errorText(code) },
                phase: undefined,
              }));
            },
          },
          controller.signal,
        );
      } catch {
        patch((message) => ({
          ...message,
          error: { code: 'network', message: dict.ask.error },
          phase: undefined,
        }));
      } finally {
        pendingIdRef.current = null;
        abortRef.current = null;
        setBusy(false);
        setPhase(null);
        patch((message) => ({ ...message, phase: undefined }));
        textareaRef.current?.focus();
      }
    },
    [busy, dict, endpoint, messages, nextId, scope],
  );

  const stop = () => {
    const pendingId = pendingIdRef.current;
    if (pendingId) {
      setMessages((current) =>
        current.map((message) =>
          message.id === pendingId ? { ...message, stopped: true, phase: undefined } : message,
        ),
      );
    }
    pendingIdRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setPhase(null);
  };

  const exportable = messages.filter(
    (message) => message.content.trim() !== '' && !message.error,
  );

  /**
   * Exports the conversation through the same renderers as a note: the chat only
   * lives in the browser, so it is posted back and the server returns the file.
   */
  async function downloadConversation(format: ChatExportFormat): Promise<void> {
    if (exporting || exportable.length === 0) return;
    setExporting(true);
    try {
      const response = await apiFetch(`/api/ask/export?format=${format}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: conversationTitle(exportable) || dict.ask.title,
          messages: exportable.map((message) => ({
            role: message.role,
            text: message.content,
            ...(listedSources(message).length > 0
              ? { sources: listedSources(message).map((source) => sourceLabel(dict, source)) }
              : {}),
          })),
        }),
      });
      if (!response.ok) {
        showToast(dict.ask.exportFailed, 'error');
        return;
      }
      const blob = await response.blob();
      const fileName = fileNameFromDisposition(response.headers.get('content-disposition'));
      saveBlob(blob, fileName ?? `ask.${format}`);
    } catch {
      showToast(dict.ask.exportFailed, 'error');
    } finally {
      setExporting(false);
    }
  }

  const exportMenu =
    messages.length === 0 ? null : (
      <div className="mb-2 flex flex-none items-center justify-end">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="ds-btn ds-btn-ghost ds-btn-sm"
              disabled={exporting || exportable.length === 0}
              data-testid="ask-export"
            >
              <Icon name="download" size={13} />
              <span>{exporting ? dict.ask.exporting : dict.ask.exportChat}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-44 p-1" data-testid="ask-export-menu">
            {EXPORT_FORMATS.map((format) => (
              <button
                key={format}
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm w-full justify-start"
                disabled={exporting}
                onClick={() => void downloadConversation(format)}
                data-testid={`ask-export-${format}`}
              >
                {exportLabel(format, dict)}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      </div>
    );

  const suggestions = scope === 'session' ? dict.ask.suggestionsSession : dict.ask.suggestionsWorkspace;
  const pendingLabel =
    phase === 'indexing' ? dict.ask.indexing : phase === 'retrieving' ? dict.ask.retrieving : dict.ask.thinking;

  // One composer for both layouts: pinned under the conversation, or centred
  // with the suggestions while the chat is empty. The send button rides the
  // field's vertical centre, not its bottom edge, so it stays centred as the
  // composer grows with a longer question.
  const composer = (
    <form
      className="flex w-full flex-none items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(input);
      }}
    >
      <textarea
        ref={textareaRef}
        className="ds-input ask-composer-input min-h-[42px] flex-1 resize-none text-sm"
        style={{ fontFamily: 'inherit' }}
        rows={1}
        value={input}
        maxLength={2000}
        placeholder={dict.ask.placeholder}
        aria-label={dict.ask.placeholder}
        disabled={busy}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit(input);
          }
        }}
        data-testid="ask-input"
      />
      {busy ? (
        <button type="button" className="ds-btn ds-btn-outline ds-btn-sm" onClick={stop}>
          <Icon name="stop" size={14} />
          {dict.ask.stop}
        </button>
      ) : (
        <button
          type="submit"
          className="ds-btn ds-btn-primary ds-btn-sm"
          disabled={input.trim() === ''}
          data-testid="ask-send"
        >
          <Icon name="sparkles" size={14} />
          {dict.ask.send}
        </button>
      )}
    </form>
  );

  return (
    <div
      className="ds-card flex flex-1 min-h-0 flex-col overflow-hidden p-4"
      data-testid="ask-chat"
      data-scope={scope}
    >
      {messages.length === 0 ? (
        // Empty state: the whole ask box is one block in the middle of the
        // card, so the composer is where the eye lands instead of floating at
        // the bottom of an empty pane.
        <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-1">
          <div className="mx-auto flex w-full max-w-[680px] flex-col gap-3 py-6">
            {scope === 'session' ? (
              <div>
                <h2 className="m-0 flex items-center gap-1.5 text-base font-semibold">
                  <Icon name="sparkles" size={17} />
                  {dict.ask.sessionTitle}
                </h2>
                <p className="field-hint mt-1 mb-0">{dict.ask.sessionHint}</p>
              </div>
            ) : null}
            {composer}
            <div className="flex flex-wrap gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="ds-btn ds-btn-outline ds-btn-sm"
                  onClick={() => void submit(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <p className="field-hint m-0 text-[11px]">{dict.ask.disclaimer}</p>
          </div>
        </div>
      ) : (
        <>
          {exportMenu}
          <div className="min-h-0 flex-1 overflow-y-auto pr-1" aria-live="polite">
            <div className="flex flex-col gap-4">
              {messages.map((message) =>
                message.role === 'user' ? (
                  <div
                    key={message.id}
                    className="self-end max-w-[85%] rounded-2xl bg-accent px-3 py-2 text-sm text-accent-fg"
                  >
                    {message.content}
                  </div>
                ) : (
                  <div key={message.id} className="min-w-0 max-w-[95%] self-start">
                    {message.error ? (
                      <div className="error-banner" role="alert" data-testid="ask-error">
                        <strong>{dict.ask.error}</strong>
                        <span className="mt-1 block text-xs">{message.error.message}</span>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-border bg-surface px-3 py-2">
                        {message.content ? (
                          <AnswerBody content={message.content} sources={message.sources} />
                        ) : message.stopped ? (
                          <span className="text-xs text-fg-muted">{dict.ask.stop}</span>
                        ) : (
                          <span className="inline-flex items-center gap-2 text-xs text-fg-muted">
                            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
                            {message.phase === 'indexing'
                              ? dict.ask.indexing
                              : message.phase === 'retrieving'
                                ? dict.ask.retrieving
                                : dict.ask.thinking}
                          </span>
                        )}
                      </div>
                    )}
                    <SourcesPanel dict={dict} message={message} onSeek={onSeek} />
                  </div>
                ),
              )}
              {busy && phase ? (
                <div className="inline-flex items-center gap-2 text-xs text-fg-muted" role="status">
                  <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
                  {pendingLabel}
                </div>
              ) : null}
              <div ref={bottomRef} />
            </div>
          </div>
          <div className="mt-3 flex-none">{composer}</div>
          <p className="field-hint mb-0 mt-2 flex-none text-[11px]">{dict.ask.disclaimer}</p>
        </>
      )}
    </div>
  );
}

/** Session scope also has a player on the page, so a citation can seek it. */
export function SessionAskChat({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const player = useTranscriptPlayer();
  return (
    <AskChat
      dict={dict}
      endpoint={`/api/sessions/${sessionId}/ask`}
      scope="session"
      sessionId={sessionId}
      onSeek={(ms) => player.seekTo(ms)}
    />
  );
}

/**
 * Sources under an answer: the cited passages first, then the rest of what
 * retrieval handed the model behind a toggle. The extra passages stay one click
 * away on purpose — a conclusion the answer did not quote may still need its
 * recording, and a transcript chip seeks the player.
 */
function SourcesPanel({
  dict,
  message,
  onSeek,
}: {
  dict: Dictionary;
  message: ChatMessage;
  onSeek?: (ms: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listed = listedSources(message);
  const uncited = message.sources.filter(
    (source) => !listed.some((cited) => cited.index === source.index),
  );
  if (message.sources.length === 0) return null;

  const chipKey = (source: AskSource) =>
    `${source.index}-${source.kind}-${source.voiceSessionId}-${source.startMs ?? 0}`;

  return (
    <div className="mt-2" data-testid="ask-sources">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-fg-muted">
        <Icon name="note" size={12} />
        {dict.ask.sources}
        {message.mode === 'vector' ? (
          <span className="rounded bg-surface px-1 text-[10px]">vector</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {listed.map((source) => (
          <span key={chipKey(source)} className="inline-flex items-center gap-1">
            <SourceChip dict={dict} source={source} />
            <AudioChip dict={dict} source={source} onSeek={onSeek} />
          </span>
        ))}
      </div>
      {uncited.length === 0 ? null : expanded ? (
        <>
          <p className="mb-1 mt-2 text-[11px] text-fg-muted">
            {fill(dict.ask.uncitedSources, { count: uncited.length })}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {uncited.map((source) => (
              <span key={chipKey(source)} className="inline-flex items-center gap-1">
                <SourceChip dict={dict} source={source} />
                <AudioChip dict={dict} source={source} onSeek={onSeek} />
              </span>
            ))}
          </div>
          <button
            type="button"
            className="mt-1 cursor-pointer appearance-none border-0 bg-transparent p-0 text-[11px] font-semibold text-accent hover:underline"
            onClick={() => setExpanded(false)}
            data-testid="ask-sources-collapse"
          >
            {dict.ask.hideUncitedSources}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="mt-1 cursor-pointer appearance-none border-0 bg-transparent p-0 text-[11px] font-semibold text-accent hover:underline"
          onClick={() => setExpanded(true)}
          data-testid="ask-sources-expand"
        >
          {fill(dict.ask.showUncitedSources, { count: uncited.length })}
        </button>
      )}
    </div>
  );
}

function SourceChip({ dict, source }: { dict: Dictionary; source: AskSource }) {
  const clock = source.startMs === undefined ? null : formatClock(source.startMs);
  // A transcript citation is the moment it came from; the kind and session name
  // stay in the tooltip, so the chip is just the time you can jump to.
  const label = source.kind === 'note' ? dict.ask.sourceNote : (clock ?? dict.ask.sourceTranscript);
  const title = `${source.sessionTitle} · ${
    source.kind === 'note' ? dict.ask.sourceNote : `${dict.ask.sourceTranscript} ${clock ?? ''}`.trim()
  }`;
  const className =
    'inline-flex max-w-[260px] items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-muted no-underline hover:text-fg';
  return (
    <a className={className} href={sourceHref(source)} title={title} data-testid="ask-source">
      <span className="font-semibold text-accent">[{source.index}]</span>
      <span className="truncate">{label}</span>
    </a>
  );
}

/**
 * The recording side of a source. Note passages get the moment they paraphrase
 * (matched server-side), so every cited passage can be listened to next to the
 * text chip without the two sharing one click.
 */
function AudioChip({
  dict,
  source,
  onSeek,
}: {
  dict: Dictionary;
  source: AskSource;
  onSeek?: (ms: number) => void;
}) {
  if (source.startMs === undefined) return null;
  const clock = formatClock(source.startMs);
  const title = `${dict.ask.playMoment} · ${source.sessionTitle} ${clock}`;
  const className =
    'inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-accent no-underline hover:text-fg';
  if (onSeek) {
    return (
      <button
        type="button"
        className={className}
        title={title}
        onClick={() => onSeek(source.startMs!)}
        data-testid="ask-audio"
      >
        <Icon name="play" size={11} />
        <span>{clock}</span>
      </button>
    );
  }
  return (
    <a className={className} href={sourceHref(source)} title={title} data-testid="ask-audio">
      <Icon name="play" size={11} />
      <span>{clock}</span>
    </a>
  );
}

/**
 * Turns `[n]` markers into in-document links before Markdown parsing, so a
 * citation inside bold text, a bullet or a paragraph still becomes a chip.
 * Code keeps its brackets, fenced or inline: `[0]` in a snippet is not a
 * citation.
 */
function linkCitations(text: string): string {
  let fenced = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      // Inline code keeps its brackets too: `[8]` in a snippet is not a citation.
      return line
        .split(/(`+[^`]*`+)/)
        .map((segment, position) =>
          position % 2 === 1
            ? segment
            : segment.replace(/\[(\d+)\](?!\()/g, (_match, index: string) => `[\\[${index}\\]](#cite-${index})`),
        )
        .join('');
    })
    .join('\n');
}

const CITATION_HREF = '#cite-';
/** One look for a citation link and an unlinked marker (see .ask-citation). */
const CITATION_CLASS = 'ask-citation';

/**
 * Assistant answers arrive as Markdown (models emit bullets, bold and tables
 * even when asked for plain text), so the text is rendered with GFM. Citation
 * markers stay interactive: session scope seeks the shared player, workspace
 * scope opens the cited session. Ordinary links open outside the app.
 */
function AnswerBody({ content, sources }: { content: string; sources: AskSource[] }) {
  const markdown = useMemo(() => linkCitations(content), [content]);
  return (
    <div className="markdown-body ask-answer" data-testid="ask-answer">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            if (href?.startsWith(CITATION_HREF)) {
              const index = Number(href.slice(CITATION_HREF.length));
              const source = sources.find((candidate) => candidate.index === index);
              // A marker the model invented has nothing to open: keep the text.
              if (!source) return <span className={CITATION_CLASS}>{children}</span>;
              // The citation points at the TEXT it came from (note excerpt or
              // transcript moment); listening is a separate control, so the two
              // are never conflated.
              return (
                <a
                  className={CITATION_CLASS}
                  href={sourceHref(source)}
                  title={source.sessionTitle}
                  data-testid="ask-citation"
                >
                  {children}
                </a>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
