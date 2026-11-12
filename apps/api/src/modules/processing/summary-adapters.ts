import type {
  MindMapDraft,
  MindMapNode,
  NoteDraft,
  SummarizeInput,
  SummaryAdapter,
} from '@voicenotes/domain';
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
  'You produce meeting notes as strict JSON: {"title": string, "sections": [{"heading": string, "items": string[]}], "mindmap": {"label": string, "children": [{"label": string, "children": []}]}}' +
  ' Include overview, key points, decisions sections when present. "mindmap" is an outline of the discussion' +
  ' (root label = meeting topic, then themes, then concrete points; at most 4 levels deep, at most 8 children per node,' +
  ' labels in the same language as the notes).';
function parseDraft(content: string): NoteDraft & { mindMap?: MindMapDraft } {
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
    mindmap?: unknown;
  };
  // Tolerant mind-map extraction: a missing or malformed outline must not
  // fail the whole summary — the session just ships without a mind map.
  let mindMap: MindMapDraft | undefined;
  const maxNodes = 200;
  const parseNode = (raw: unknown, depth: number, budget: { left: number }): MindMapNode | null => {
    if (typeof raw !== 'object' || raw === null || budget.left <= 0) return null;
    const label = (raw as { label?: unknown }).label;
    if (typeof label !== 'string' || label.trim() === '') return null;
    budget.left -= 1;
    const node: MindMapNode = { label: label.trim().slice(0, 300) };
    const children = (raw as { children?: unknown }).children;
    if (Array.isArray(children) && depth < 3) {
      const parsedChildren: MindMapNode[] = [];
      for (const child of children.slice(0, 8)) {
        const parsedChild = parseNode(child, depth + 1, budget);
        if (parsedChild) parsedChildren.push(parsedChild);
      }
      if (parsedChildren.length > 0) node.children = parsedChildren;
    }
    return node;
  };
  if (typeof payload.mindmap === 'object' && payload.mindmap !== null) {
    const root = parseNode(payload.mindmap, 0, { left: maxNodes });
    if (root) mindMap = { root };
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
  const draft: NoteDraft & { mindMap?: MindMapDraft } = {
    title: payload.title.slice(0, 180),
    blocks,
    ...(mindMap ? { mindMap } : {}),
  };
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
