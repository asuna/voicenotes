import type { NoteDraft, SummarizeInput, SummaryAdapter } from '@voicenotes/domain';
import { ProviderStageError } from './transcription-adapters.js';

function mapHttpError(status: number): ProviderStageError {
  if (status === 401 || status === 403) {
    return new ProviderStageError('provider_auth_failed', 'Provider rejected the credential.');
  }
  if (status === 429) {
    return new ProviderStageError('provider_rate_limited', 'Provider is rate limiting requests.');
  }
  if (status >= 500) {
    return new ProviderStageError('provider_unreachable', 'Provider reported a server error.');
  }
  return new ProviderStageError(
    'provider_invalid_request',
    `Provider rejected the request (HTTP ${status}).`,
  );
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
}

const SYSTEM_PROMPT =
  'You produce meeting notes as strict JSON: {"title": string, "sections": [{"heading": string, "items": string[]}], "action_items": [{"text": string, "due"?: string}]}' +
  ' Include overview, key points, decisions sections when present. "action_items" carries every concrete commitment with an optional ISO due date.';

function parseDraft(content: string): NoteDraft {
  let parsed: unknown;
  try {
    // Tolerate fenced JSON from chatty models.
    const stripped = content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    parsed = JSON.parse(stripped);
  } catch {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned a response this integration cannot read.',
    );
  }
  const payload = parsed as {
    title?: unknown;
    sections?: Array<{ heading?: unknown; items?: unknown }>;
    action_items?: unknown;
  };
  const rawItems = Array.isArray(payload.action_items) ? payload.action_items : [];
  const actionItems: Array<{ text: string; dueDate?: string }> = [];
  for (const item of rawItems) {
    const entry = item as { text?: unknown; due?: unknown };
    if (typeof entry.text !== 'string' || entry.text.trim() === '') {
      throw new ProviderStageError(
        'provider_malformed_response',
        'Provider returned an unexpected response shape.',
      );
    }
    actionItems.push({
      text: entry.text.trim().slice(0, 2000),
      ...(typeof entry.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.due)
        ? { dueDate: entry.due }
        : {}),
    });
  }
  if (
    typeof payload.title !== 'string' ||
    !Array.isArray(payload.sections) ||
    payload.sections.length === 0
  ) {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned an unexpected response shape.',
    );
  }
  const blocks: NoteDraft['blocks'] = [];
  for (const section of payload.sections) {
    if (typeof section.heading !== 'string' || !Array.isArray(section.items)) {
      throw new ProviderStageError(
        'provider_malformed_response',
        'Provider returned an unexpected response shape.',
      );
    }
    blocks.push({ type: 'heading', text: section.heading.slice(0, 300) });
    for (const item of section.items) {
      if (typeof item !== 'string' || item.trim() === '') {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }
      blocks.push({ type: 'bullet', text: item.slice(0, 2000) });
    }
  }
  const draft: NoteDraft = { title: payload.title.slice(0, 180), blocks, actionItems };
  return draft;
}

/** OpenAI chat adapter shared by openai and openai-compatible providers. */
function chatCompletionAdapter(provider: string): SummaryAdapter {
  return {
    provider,
    async summarize(input: SummarizeInput): Promise<NoteDraft> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/chat/completions`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.credential}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: input.model,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              {
                role: 'user',
                content: `Transcript:\n${input.transcriptText.slice(0, 100_000)}${
                  input.noteLanguage ? `\n\nWrite the notes in language code: ${input.noteLanguage}.` : ''
                }`,
              },
            ],
          }),
          signal: input.signal ?? controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError('provider_unreachable', 'Provider could not be reached.');
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) throw mapHttpError(response.status);

      let body: ChatCompletionResponse;
      try {
        body = (await response.json()) as ChatCompletionResponse;
      } catch {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }
      return parseDraft(content);
    },
  };
}

export function getSummaryAdapter(provider: string): SummaryAdapter | null {
  if (provider === 'openai') return chatCompletionAdapter('openai');
  if (provider === 'openai-compatible') return chatCompletionAdapter('openai-compatible');
  return null;
}
