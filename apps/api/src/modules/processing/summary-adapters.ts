import {
  IMAGE_SUMMARY_LAYOUTS,
  IMAGE_SUMMARY_PALETTES,
  resolveImageSummaryStyle,
  type ImageSummaryDraft,
  type ImageSummaryPoint,
  type ImageSummarySection,
  type ImageSummaryStat,
  type MindMapDraft,
  type MindMapNode,
  type NoteDraft,
  type SpeakerNameGuess,
  type SummarizeInput,
  type SummaryAdapter,
  type SummaryResult,
} from '@voicenotes/domain';
import {
  isAbortError,
  logProviderBody,
  networkErrorDetail,
  providerFetch,
  providerSignal,
  readProviderJson,
  type ProviderJson,
} from '../../lib/provider-call.js';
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
  'You produce meeting notes as strict JSON: {"title": string, "sections": [{"heading": string, "items": string[]}], "mindmap": {"label": string, "children": [{"label": string, "children": []}]}, "poster": {"headline": string, "layout": "stack|split|timeline|spotlight", "palette": "indigo|teal|amber|rose", "stats": [{"value": string, "label": string}], "quotes": [string], "actions": [string], "sections": [{"heading": string, "items": [{"text": string, "detail": string}]}]}, "speakers": [{"label": string, "name": string}]}' +
  ' Note "sections" items are plain strings — the {"text", "detail"} object shape belongs to "poster" only.' +
  ' Include overview, key points, decisions sections when present. "mindmap" is a detailed outline of the discussion:' +
  ' level 1 root = the meeting topic; level 2 = one node per major theme or section, covering every major part of' +
  ' the discussion (3-6 themes); level 3 = concrete points under each theme with specifics the transcript actually' +
  ' contains - decisions, numbers, dates, owners, deadlines, blockers; level 4 = optional supporting details or' +
  ' examples. A substantive meeting should yield at least 12 leaf nodes in total; never invent content that is not' +
  ' in the transcript; at most 4 levels deep, at most 8 children per node; short labels in the same language as' +
  ' the notes).' +
  ' "poster" is a shareable summary-card image of the same discussion, built from four content blocks plus the' +
  ' headline. "headline" is the meeting topic in at most 20 characters. "sections" is the outline of the meeting:' +
  ' 2-4 chapters in the order they were discussed ("overview", "key points", "decisions" — only the ones that' +
  ' apply), each with 2-3 items; every item is {"text", "detail"}: "text" is ONE short line of at most 24' +
  ' characters, self-contained and readable at a glance, and "detail" is one supporting clause of at most 30' +
  ' characters carrying the specifics (numbers, names, dates) the transcript states — never a restatement of' +
  ' "text", and never invented; both in the same language as the notes. "quotes" is 1-2 golden lines: sentences copied' +
  ' VERBATIM from the transcript (you may trim filler words and punctuation, never rewrite the wording), the most' +
  ' memorable or load-bearing sentence the speaker actually said, at most 40 characters each; an empty list is' +
  ' correct when nothing stands out. "actions" is 0-4 concrete follow-ups agreed or clearly implied in the' +
  ' transcript ("confirm the release window", "Ana sends the pricing"), each at most 24 characters, owner or' +
  ' deadline included only when the transcript states it; leave it empty rather than padding it, and do not' +
  ' repeat the action chapters in "sections". Never invent content that is not in the transcript.' +
  ' The card is laid out from a template chosen per card, so each one looks different: "layout" is "stack" for a' +
  ' plain top-down recap, "split" when the discussion centres on figures (pair it with "stats"), "timeline" when' +
  ' the content is a sequence, a plan or a list of action items, "spotlight" when one conclusion carries the card.' +
  ' "stats" is 0-2 tiles of a figure the transcript actually says plus the words that name it ("value" at most 8' +
  ' characters, "label" at most 10), never a number you computed or estimated; omit it when the discussion has no' +
  ' real figures. "palette" is the accent colour mood of the card: "indigo" neutral, "teal" calm/technical,' +
  ' "amber" urgent/cost, "rose" people/risk; follow any instruction in the user message about avoiding the' +
  ' previous card\'s layout and palette.' +
  ' "speakers" names the people in the transcript: copy the speaker label exactly as it is written in brackets' +
  ' ("spk_0") and give the name or clear role the text itself supports (self-introduction, being addressed by' +
  ' name). Only list speakers the text actually identifies — an empty list is the correct answer when no name' +
  ' is evident, and a guessed or placeholder name is worse than none.';
/** Reads a template/palette field, dropping anything outside the known set so a
 * chatty model cannot send the renderer an unknown template. */
function readChoice<T extends string>(values: readonly T[], raw: unknown): T | undefined {
  return typeof raw === 'string' && (values as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

/** Big-number tiles: only well-formed, short entries survive, at most two. */
function readPosterStats(raw: unknown): ImageSummaryStat[] {
  if (!Array.isArray(raw)) return [];
  const stats: ImageSummaryStat[] = [];
  for (const entry of raw.slice(0, 4)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const value = (entry as { value?: unknown }).value;
    const label = (entry as { label?: unknown }).label;
    if (typeof value !== 'string' || typeof label !== 'string') continue;
    const trimmedValue = value.trim().slice(0, 12);
    const trimmedLabel = label.trim().slice(0, 16);
    if (!trimmedValue || !trimmedLabel) continue;
    stats.push({ value: trimmedValue, label: trimmedLabel });
    if (stats.length === 2) break;
  }
  return stats;
}

/** Short lines (quotes, follow-ups): trimmed, whitespace-collapsed, capped in
 * both length and count, with anything that is not a string dropped. */
function readPosterLines(raw: unknown, max: number, maxChars: number): string[] {
  if (!Array.isArray(raw)) return [];
  const lines: string[] = [];
  for (const entry of raw.slice(0, max * 2)) {
    if (typeof entry !== 'string') continue;
    const line = entry.trim().replace(/\s+/g, ' ').slice(0, maxChars);
    if (!line) continue;
    lines.push(line);
    if (lines.length === max) break;
  }
  return lines;
}

/**
 * One note bullet. The prompt asks for plain strings, but a model that also
 * builds the poster's `{"text", "detail"}` items routinely reuses that shape in
 * the note — the same answer is still readable, so both are accepted and the
 * detail rides along as a sub-clause instead of failing the whole note. Anything
 * else is dropped, as the poster and mind-map readers already do.
 */
function readSectionItem(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, 2000);
    return text === '' ? null : text;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const rawText = (raw as { text?: unknown }).text;
  if (typeof rawText !== 'string') return null;
  const text = rawText.trim().slice(0, 2000);
  if (text === '') return null;
  const rawDetail = (raw as { detail?: unknown }).detail;
  const detail = typeof rawDetail === 'string' ? rawDetail.trim().replace(/\s+/g, ' ').slice(0, 200) : '';
  return detail === '' ? text : `${text} — ${detail}`;
}
/** One point: `text` is the line, `detail` the optional supporting clause. A
 * terse model may still send a bare string, and so do rows written before the
 * detail line existed, so both shapes are accepted. */
function readPosterPoint(raw: unknown): ImageSummaryPoint | null {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, 120);
    return text ? { text } : null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const rawText = (raw as { text?: unknown }).text;
  if (typeof rawText !== 'string' || rawText.trim() === '') return null;
  const text = rawText.trim().slice(0, 120);
  const rawDetail = (raw as { detail?: unknown }).detail;
  const detail =
    typeof rawDetail === 'string' ? rawDetail.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
  return detail ? { text, detail } : { text };
}

function parseDraft(content: string, previousPoster?: ImageSummaryDraft | null): SummaryResult {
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
    poster?: unknown;
    speakers?: unknown;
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
    // Name the gap in the message and put the raw observation in `detail`: the
    // attempt summary appends it, and "unexpected shape" alone leaves nobody
    // able to tell a truncated answer from a provider that answered elsewhere.
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned a response without a title or sections.',
      `title=${typeof payload.title}, sections=${Array.isArray(payload.sections) ? payload.sections.length : 'missing'}`,
    );
  }
  const blocks: NoteDraft['blocks'] = [];
  for (const section of payload.sections) {
    if (typeof section.heading !== 'string' || !Array.isArray(section.items)) {
      throw new ProviderStageError(
        'provider_malformed_response',
        'Provider returned a section without a heading and an item list.',
      );
    }
    const items = section.items
      .map(readSectionItem)
      .filter((line): line is string => line !== null)
      .map((line) => ({ type: 'bullet' as const, text: line }));
    // A section that lost every item is dropped rather than shipped as a lone
    // heading; the ones that survived still make the note.
    if (items.length === 0) continue;
    blocks.push({ type: 'heading', text: section.heading.slice(0, 300) }, ...items);
  }
  if (blocks.length === 0) {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned sections without a single usable item.',
    );
  }
  // Speaker naming is best effort: anything malformed is dropped rather than
  // failing the note, and the transcript only applies names to speakers a
  // person has not renamed anyway.
  const speakerNames: SpeakerNameGuess[] = [];
  if (Array.isArray(payload.speakers)) {
    const seenLabels = new Set<string>();
    const seenNames = new Set<string>();
    for (const raw of payload.speakers.slice(0, 24)) {
      if (typeof raw !== 'object' || raw === null) continue;
      const label = (raw as { label?: unknown }).label;
      const name = (raw as { name?: unknown }).name;
      if (typeof label !== 'string' || typeof name !== 'string') continue;
      const trimmedLabel = label.trim();
      const trimmedName = name.trim().slice(0, 120);
      if (!trimmedLabel || !trimmedName) continue;
      const nameKey = trimmedName.toLowerCase();
      if (seenLabels.has(trimmedLabel) || seenNames.has(nameKey)) continue;
      seenLabels.add(trimmedLabel);
      seenNames.add(nameKey);
      speakerNames.push({ label: trimmedLabel, name: trimmedName });
    }
  }
  // The poster rides along like the mind map: a missing or malformed card must
  // not fail the whole summary — the session just ships without one.
  let imageSummary: ImageSummaryDraft | undefined;
  if (typeof payload.poster === 'object' && payload.poster !== null) {
    const poster = payload.poster as {
      headline?: unknown;
      layout?: unknown;
      palette?: unknown;
      stats?: unknown;
      quotes?: unknown;
      actions?: unknown;
      sections?: unknown;
    };
    const rawHeadline = poster.headline;
    if (typeof rawHeadline === 'string' && rawHeadline.trim() !== '') {
      const posterSections: ImageSummarySection[] = [];
      const rawSections = poster.sections;
      if (Array.isArray(rawSections)) {
        for (const raw of rawSections.slice(0, 6)) {
          if (typeof raw !== 'object' || raw === null) continue;
          const heading = (raw as { heading?: unknown }).heading;
          const items = (raw as { items?: unknown }).items;
          if (typeof heading !== 'string' || heading.trim() === '') continue;
          if (!Array.isArray(items)) continue;
          const clean = items
            .map(readPosterPoint)
            .filter((point): point is ImageSummaryPoint => point !== null)
            .slice(0, 8);
          if (clean.length > 0) {
            posterSections.push({ heading: heading.trim().slice(0, 60), items: clean });
          }
        }
      }
      if (posterSections.length > 0) {
        const stats = readPosterStats(poster.stats);
        const quotes = readPosterLines(poster.quotes, 2, 80);
        const actions = readPosterLines(poster.actions, 4, 60);
        imageSummary = {
          headline: rawHeadline.trim().slice(0, 60),
          sections: posterSections,
          ...(quotes.length > 0 ? { quotes } : {}),
          ...(actions.length > 0 ? { actions } : {}),
          ...(stats.length > 0 ? { stats } : {}),
          ...resolveImageSummaryStyle(
            {
              layout: readChoice(IMAGE_SUMMARY_LAYOUTS, poster.layout),
              palette: readChoice(IMAGE_SUMMARY_PALETTES, poster.palette),
            },
            previousPoster,
          ),
        };
      }
    }
  }

  const draft: SummaryResult = {
    title: payload.title.slice(0, 180),
    blocks,
    ...(mindMap ? { mindMap } : {}),
    ...(imageSummary ? { imageSummary } : {}),
    ...(speakerNames.length > 0 ? { speakerNames } : {}),
  };
  return draft;
}

/**
 * User message for the summary call: the workspace's terminology first (so the
 * note spells products and people the same way the transcript should), then the
 * transcript, then the requested note language.
 */
function summarizePrompt(input: SummarizeInput): string {
  const terms = input.workspaceTerms
    ?.split('\n')
    .map((term) => term.trim())
    .filter(Boolean)
    .join(', ');
  const parts: string[] = [];
  if (terms) {
    parts.push(`Workspace terms — use these spellings exactly when they appear: ${terms}.`);
  }
  parts.push(`Transcript:\n${input.transcriptText.slice(0, 100_000)}`);
  if (input.noteLanguage) parts.push(`Write the notes in language code: ${input.noteLanguage}.`);
  if (input.previousPoster?.layout) {
    // Same session, regenerated: the card must not look like the one it
    // replaces. The server enforces this too (resolveImageSummaryStyle).
    parts.push(
      `The previous version of the summary card used layout "${input.previousPoster.layout}" and palette "${input.previousPoster.palette ?? 'indigo'}"; choose a different layout and a different palette this time.`,
    );
  }
  return parts.join('\n\n');
}

/** OpenAI chat adapter shared by openai and openai-compatible providers. */
function chatCompletionAdapter(provider: string): SummaryAdapter {
  return {
    provider,
    async summarize(input: SummarizeInput): Promise<SummaryResult> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/chat/completions`;
      // The budget stays wired to the request even when a stage cancel signal
      // is attached, and it covers reading the body too.
      const call = { operation: 'summary', provider, model: input.model };
      const signal = providerSignal(input.timeoutMs, input.signal);
      let response: Response;
      try {
        response = await providerFetch(call, url, {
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
              { role: 'user', content: summarizePrompt(input) },
            ],
          }),
          signal,
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
      }

      if (!response.ok) throw mapHttpError(response.status);

      let parsed: ProviderJson;
      try {
        parsed = await readProviderJson(response, call);
      } catch (error) {
        // The budget covers the body: a slow provider times out here instead of
        // hanging, and the abort must not read as a malformed response.
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      if (!parsed.readable) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const body = parsed.body as ChatCompletionResponse;
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }
      try {
        return parseDraft(content, input.previousPoster);
      } catch (error) {
        // A 200 whose content this integration cannot use is the failure a
        // status code never explains: log the model's own text, which is what
        // "unexpected response shape" is actually about.
        if (error instanceof ProviderStageError) {
          logProviderBody('provider_body_unexpected', call, content);
        }
        throw error;
      }
    },
  };
}

export function getSummaryAdapter(provider: string): SummaryAdapter | null {
  if (provider === 'openai') return chatCompletionAdapter('openai');
  if (provider === 'openai-compatible') return chatCompletionAdapter('openai-compatible');
  return null;
}
