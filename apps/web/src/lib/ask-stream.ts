'use client';

import type { AskSource } from '@voicenotes/domain';
import { apiFetch } from './api-client';

export interface AskHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskStreamHandlers {
  onStatus?: (phase: 'retrieving' | 'indexing') => void;
  onSources?: (mode: 'keyword' | 'vector', sources: AskSource[]) => void;
  onDelta?: (text: string) => void;
  onError?: (code: string, message: string) => void;
}

interface AskFrame {
  type?: string;
  phase?: 'retrieving' | 'indexing';
  mode?: 'keyword' | 'vector';
  sources?: AskSource[];
  text?: string;
  code?: string;
  message?: string;
}

/**
 * POSTs one question and consumes the answer as server-sent events. Returns
 * false when the request failed before the stream started (the caller shows
 * the localized error); mid-stream failures arrive through `onError`.
 */
export async function askQuestion(
  endpoint: string,
  body: { question: string; history?: AskHistoryMessage[] },
  handlers: AskStreamHandlers,
  signal?: AbortSignal,
): Promise<boolean> {
  let response: Response;
  try {
    response = await apiFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) return true;
    throw error;
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string } }
      | null;
    handlers.onError?.(payload?.error?.code ?? 'network', payload?.error?.message ?? '');
    return false;
  }
  if (!response.body) {
    handlers.onError?.('network', '');
    return false;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  const dispatch = (frame: string): void => {
    const eventName = /^event: (.+)$/m.exec(frame)?.[1]?.trim();
    const dataLine = /^data: (.+)$/m.exec(frame)?.[1]?.trim();
    if (!eventName || !dataLine) return;
    let data: AskFrame;
    try {
      data = JSON.parse(dataLine) as AskFrame;
    } catch {
      return;
    }
    if (eventName === 'status' && data.phase) {
      handlers.onStatus?.(data.phase);
    } else if (eventName === 'sources' && data.mode && data.sources) {
      handlers.onSources?.(data.mode, data.sources);
    } else if (eventName === 'delta' && typeof data.text === 'string') {
      handlers.onDelta?.(data.text);
    } else if (eventName === 'error') {
      handlers.onError?.(data.code ?? 'internal_error', data.message ?? '');
      finished = true;
    } else if (eventName === 'done') {
      finished = true;
    }
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0 && !finished) {
        const frame = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 2);
        if (frame) dispatch(frame);
        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    if (!signal?.aborted) throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return true;
}
