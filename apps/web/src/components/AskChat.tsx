'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AskSource } from '@voicenotes/domain';
import { Icon } from '@/components/Icon';
import { useTranscriptPlayer } from '@/components/TranscriptPlayer';
import type { Dictionary } from '@/lib/i18n';
import { askQuestion, type AskHistoryMessage } from '@/lib/ask-stream';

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

function formatClock(ms: number | undefined): string {
  if (ms === undefined) return '';
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function sourceHref(source: AskSource): string {
  const tab = source.kind === 'note' ? 'note' : 'transcript';
  return `/sessions?selected=${source.voiceSessionId}&tab=${tab}`;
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
  onSeek,
}: {
  dict: Dictionary;
  endpoint: string;
  scope: Scope;
  onSeek?: (ms: number) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'retrieving' | 'indexing' | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const pendingIdRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, phase]);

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

  const suggestions = scope === 'session' ? dict.ask.suggestionsSession : dict.ask.suggestionsWorkspace;
  const pendingLabel =
    phase === 'indexing' ? dict.ask.indexing : phase === 'retrieving' ? dict.ask.retrieving : dict.ask.thinking;

  return (
    <div
      className="ds-card flex flex-1 min-h-0 flex-col overflow-hidden p-4"
      data-testid="ask-chat"
      data-scope={scope}
    >
      <div className="flex-1 min-h-0 overflow-y-auto pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-start justify-center gap-3 py-6">
            {scope === 'session' ? (
              <div>
                <h2 className="m-0 flex items-center gap-1.5 text-base font-semibold">
                  <Icon name="sparkles" size={17} />
                  {dict.ask.sessionTitle}
                </h2>
                <p className="field-hint mt-1 mb-0">{dict.ask.sessionHint}</p>
              </div>
            ) : (
              <p className="field-hint m-0">{dict.ask.workspaceHint}</p>
            )}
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
          </div>
        ) : (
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
                <div key={message.id} className="self-start max-w-[95%] min-w-0">
                  {message.error ? (
                    <div className="error-banner" role="alert" data-testid="ask-error">
                      <strong>{dict.ask.error}</strong>
                      <span className="block mt-1 text-xs">{message.error.message}</span>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-border bg-surface px-3 py-2">
                      {message.content ? (
                        <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed">
                          {renderAnswer(message.content, message.sources, onSeek)}
                        </p>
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
                  {message.sources.length > 0 ? (
                    <div className="mt-2">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-fg-muted">
                        <Icon name="note" size={12} />
                        {dict.ask.sources}
                        {message.mode === 'vector' ? (
                          <span className="rounded bg-surface px-1 text-[10px]">vector</span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {message.sources.map((source) => (
                          <SourceChip
                            key={`${source.index}-${source.kind}-${source.voiceSessionId}-${source.startMs ?? 0}`}
                            dict={dict}
                            source={source}
                            onSeek={onSeek}
                          />
                        ))}
                      </div>
                    </div>
                  ) : null}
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
        )}
      </div>

      <form
        className="mt-3 flex flex-none items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(input);
        }}
      >
        <textarea
          ref={textareaRef}
          className="ds-input min-h-[42px] flex-1 resize-none text-sm"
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
      <p className="field-hint mb-0 mt-2 flex-none text-[11px]">{dict.ask.disclaimer}</p>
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
      onSeek={(ms) => player.seekTo(ms)}
    />
  );
}

function SourceChip({
  dict,
  source,
  onSeek,
}: {
  dict: Dictionary;
  source: AskSource;
  onSeek?: (ms: number) => void;
}) {
  const label =
    source.kind === 'note'
      ? dict.ask.sourceNote
      : `${dict.ask.sourceTranscript} ${formatClock(source.startMs)}`;
  const title = `${source.sessionTitle} · ${label}`;
  const className =
    'inline-flex max-w-[260px] items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-muted no-underline hover:text-fg';
  if (onSeek && source.startMs !== undefined) {
    return (
      <button
        type="button"
        className={className}
        title={title}
        data-testid="ask-source"
        onClick={() => onSeek(source.startMs!)}
      >
        <span className="font-semibold text-accent">[{source.index}]</span>
        <span className="truncate">{title}</span>
      </button>
    );
  }
  return (
    <a className={className} href={sourceHref(source)} title={title} data-testid="ask-source">
      <span className="font-semibold text-accent">[{source.index}]</span>
      <span className="truncate">{title}</span>
    </a>
  );
}

/** Renders `[n]` markers as clickable citation chips, keeping the prose intact. */
function renderAnswer(
  text: string,
  sources: AskSource[],
  onSeek?: (ms: number) => void,
): ReactNode[] {
  const parts = text.split(/(\[\d+\])/g);
  return parts.map((part, index) => {
    const match = /^\[(\d+)\]$/.exec(part);
    if (!match) return part;
    const source = sources.find((candidate) => candidate.index === Number(match[1]));
    if (!source) return part;
    const className =
      'mx-0.5 inline-flex align-baseline text-[0.7rem] font-semibold text-accent hover:underline';
    // Session scope seeks the shared player; workspace scope opens the source
    // session. Note citations have no timestamp, so they always link.
    if (onSeek && source.startMs !== undefined) {
      return (
        <button
          key={`${part}-${index}`}
          type="button"
          className={className}
          title={source.sessionTitle}
          onClick={() => onSeek(source.startMs!)}
        >
          {part}
        </button>
      );
    }
    return (
      <a
        key={`${part}-${index}`}
        className={className}
        href={sourceHref(source)}
        title={source.sessionTitle}
      >
        {part}
      </a>
    );
  });
}
