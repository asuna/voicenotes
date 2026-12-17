import { createServer, type Server } from 'node:http';

export interface MockProviderServer {
  baseUrl: string;
  close: () => Promise<void>;
}


const TRANSCRIPTION_OK = {
  task: 'transcribe',
  language: 'en',
  duration: 4.5,
  text: 'Good morning everyone. Let us begin the review.',
  segments: [
    { id: 0, start: 0, end: 2, text: ' Good morning everyone.', speaker: 'spk_0' },
    { id: 1, start: 2, end: 4.5, text: " Let's begin the review.", speaker: 'spk_1' },
  ],
};

const SCRIBE_OK = {
  language_code: 'zh',
  language_probability: 0.98,
  text: '大家好。我们开始吧。',
  words: [
    { text: '大', start: 0, end: 0.4, type: 'word', speaker_id: 'spk_A' },
    { text: '家', start: 0.4, end: 0.8, type: 'word', speaker_id: 'spk_A' },
    { text: '好', start: 0.8, end: 1.2, type: 'word', speaker_id: 'spk_A' },
    { text: '。', start: 1.2, end: 1.3, type: 'spacing', speaker_id: 'spk_A' },
    { text: '我', start: 2.2, end: 2.6, type: 'word', speaker_id: 'spk_B' },
    { text: '们', start: 2.6, end: 3.0, type: 'word', speaker_id: 'spk_B' },
    { text: '开', start: 3.0, end: 3.4, type: 'word', speaker_id: 'spk_B' },
    { text: '始', start: 3.4, end: 3.8, type: 'word', speaker_id: 'spk_B' },
    { text: '吧', start: 3.8, end: 4.2, type: 'word', speaker_id: 'spk_B' },
    { text: '。', start: 4.2, end: 4.3, type: 'spacing', speaker_id: 'spk_B' },
  ],
};

const MICROSOFT_TRANSCRIPTION_OK = {
  durationMilliseconds: 4_500,
  combinedPhrases: [{ text: 'Good morning everyone. Let us begin the review.' }],
  phrases: [
    {
      channel: 0,
      speaker: 0,
      offsetMilliseconds: 0,
      durationMilliseconds: 2_000,
      text: 'Good morning everyone.',
      locale: 'en-US',
      confidence: 0.97,
    },
    {
      channel: 0,
      speaker: 1,
      offsetMilliseconds: 2_000,
      durationMilliseconds: 2_500,
      text: 'Let us begin the review.',
      locale: 'en-US',
      confidence: 0.96,
    },
  ],
};

/** AssemblyAI's polled job shape: utterances carry speaker + millisecond spans. */
const ASSEMBLYAI_TRANSCRIPT_OK = {
  id: 'mock-transcript-id',
  status: 'completed',
  language_code: 'en',
  audio_duration: 4.5,
  text: 'Good morning everyone. Let us begin the review.',
  utterances: [
    { speaker: 'A', start: 0, end: 2_000, text: 'Good morning everyone.', confidence: 0.99 },
    { speaker: 'B', start: 2_000, end: 4_500, text: 'Let us begin the review.', confidence: 0.98 },
  ],
};

/**
 * Deterministic 16-dimension bag-of-tokens vector. Texts that share tokens
 * score higher cosine similarity, which is enough to prove retrieval ranking
 * without shipping a real embedding model to tests.
 */
function mockEmbedding(text: string): number[] {
  const vector = new Array<number>(16).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]{1,2}/g) ?? [];
  for (const token of tokens) {
    let hash = 0;
    for (const char of token) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
    const bucket = hash % 16;
    vector[bucket] = (vector[bucket] ?? 0) + 1;
  }
  if (tokens.length === 0) vector[0] = 1;
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => Number((value / norm).toFixed(6)));
}

/**
 * Controlled provider endpoints for contract tests. Scenario prefixes
 * (/slowtx/, /slow/, /ratelimited/, /malformed/, /wrongshape/) compose with
 * provider paths; auth is accepted only for the literal key "good-key".
 *
 * Provider paths:
 *   POST|GET …/v1/models                    Bearer auth; model list
 *   POST …/v1/audio/transcriptions          OpenAI verbose_json (EN segments)
 *   POST …/v1/chat/completions (stream)     SSE deltas for Ask AI
 *   POST …/v1/embeddings                    deterministic 16-dim vectors
 *   POST …/v1/speech-to-text/convert        ElevenLabs scribe JSON (ZH segments)
 *   GET|POST …/v1/user                      ElevenLabs account probe
 *   POST …/sts/v1.0/issueToken             Microsoft Speech key probe
 *   POST …/speechtotext/transcriptions:transcribe  MAI-Transcribe phrase JSON
 *   POST …/v2/upload                        AssemblyAI staged-audio URL
 *   POST|GET …/v2/transcript, GET …/v2/transcript/:id  AssemblyAI job JSON
 * Scenario behavior:
 *   /slowtx/    delays ONLY speech endpoints (8s) — validation stays instant
 *   /slow/      delays everything 6s (probe timeout is 5s)
 *   /ratelimited/ 429; /malformed/ non-JSON 200; /wrongshape/ unexpected shape
 *   /messyspeakers/  summary JSON whose speaker guesses are partly unusable
 *   /echoprompt/     transcription echoes the `prompt` field (workspace hotwords)
 *   /echoterms/      summary echoes the user prompt (transcript + workspace terms)
 *   /objectitems/    summary whose note items use the poster's {"text", "detail"} shape
 *   /junkitems/      summary whose note items are all unusable
 *   /failsjob/       AssemblyAI job settles as status=error
 *   /nouspeech/      AssemblyAI job completes with no text or words
 *   /unreachable/  connection reset
 */
export function startMockProviderServer(): Promise<MockProviderServer> {
  const server: Server = createServer((request, response) => {
    const url = request.url ?? '';
    const respond = (status: number, body: unknown, type = 'application/json') => {
      response.writeHead(status, { 'content-type': type });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    };

    const bearer = request.headers.authorization ?? '';
    const xiKey = request.headers['xi-api-key'] ?? '';
    const microsoftKey = request.headers['ocp-apim-subscription-key'] ?? '';
    // AssemblyAI sends the API key as the raw Authorization value (no scheme).
    const authorized = bearer === 'Bearer good-key' || bearer === 'good-key' || xiKey === 'good-key' || microsoftKey === 'good-key';

    const isSlowSpeech = url.includes('/slowtx/');
    const isSlowAll = url.includes('/slow/');
    const respondLater = (status: number, body: unknown) => {
      if (isSlowSpeech || isSlowAll) {
        setTimeout(() => respond(status, body), 8_000);
        return;
      }
      respond(status, body);
    };

    if (url.includes('/unreachable/')) {
      response.destroy();
      return;
    }

    // OpenAI-compatible model list (used by config validation probes).
    if (url.endsWith('/v1/models')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      // /nomodels/ serves chat but no model list: a summary probe must still pass.
      if (url.includes('/nomodels/')) return respond(404, { error: { message: 'not found' } });
      if (isSlowAll) {
        setTimeout(() => respond(200, { object: 'list', data: [{ id: 'whisper-1' }] }), 6_000);
        return;
      }
      return respond(200, { object: 'list', data: [{ id: 'whisper-1' }, { id: 'gpt-4o-mini' }] });
    }

    // OpenAI transcriptions.
    if (url.endsWith('/v1/audio/transcriptions')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      // Echoes the prompt (workspace hotwords) back in the transcript, so a
      // test can prove which workspace's term list reached the provider.
      if (url.includes('/echoprompt/')) {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const match = /name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw);
          const prompt = match ? match[1]!.trim() : '';
          respond(200, {
            ...TRANSCRIPTION_OK,
            text: `${TRANSCRIPTION_OK.text} Prompt: ${prompt}`,
            segments: [
              ...TRANSCRIPTION_OK.segments,
              { id: 2, start: 4.5, end: 6, text: ` Prompt: ${prompt}`, speaker: 'spk_1' },
            ],
          });
        });
        return;
      }
      return respondLater(200, TRANSCRIPTION_OK);
    }

    // OpenAI chat completions streamed as SSE (Ask AI). The real client asks
    // with `accept: text/event-stream`; the summary pipeline never does.
    if (url.endsWith('/chat/completions') && request.headers.accept === 'text/event-stream') {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      // /askstall/ sends one delta, then only keep-alive comments: the client's
      // idle guard must abort instead of waiting forever.
      if (url.includes('/askstall/')) {
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial ' } }] })}\n\n`);
        const keepAlive = setInterval(() => {
          if (!response.writableEnded) response.write(': keep-alive\n\n');
        }, 150);
        request.on('close', () => clearInterval(keepAlive));
        return;
      }
      // /askcode/ streams a marker inside inline code, which must stay literal;
      // /asksources/ cites one passage while retrieval returns several.
      const chunks = url.includes('/askcode/')
        ? ['项目白板 [1] 与代码 `[8]`。']
        : url.includes('/asksources/')
          ? ['Only the first passage is cited [1].']
          : ['This is the ', 'mock answer. ', '[1] [2]'];
      for (const text of chunks) {
        response.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
        );
      }
      response.write('data: [DONE]\n\n');
      response.end();
      return;
    }

    // OpenAI embeddings (Workspace Ask AI vector retrieval). Deterministic
    // 16-dimension bag-of-tokens vectors so cosine ranking is meaningful in
    // tests: texts sharing tokens land close together.
    if (url.endsWith('/embeddings')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            input?: string | string[];
          };
          const texts = Array.isArray(body.input) ? body.input : [body.input ?? ''];
          respond(200, {
            object: 'list',
            model: 'mock-embedding',
            data: texts.map((text, index) => ({ index, embedding: mockEmbedding(text) })),
          });
        } catch {
          respond(400, { error: { message: 'bad request' } });
        }
      });
      return;
    }

    // OpenAI chat completions (summary providers).
    if (url.endsWith('/chat/completions')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      // /chatfails/ answers the model list but not chat: the exact shape of a
      // provider whose validation passes and whose generation fails.
      if (url.includes('/chatfails/')) return respond(500, { error: { message: 'upstream unavailable' } });
      if (url.includes('/slowtx/')) {
        setTimeout(
          () =>
            respond(200, {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      title: '会议摘要',
                      sections: [
                        { heading: '概述', items: ['团队审阅了转录链路。'] },
                        { heading: '待办事项', items: ['确认发布时间。'] },
                      ],
                      mindmap: {
                        label: '会议主题',
                        children: [
                          { label: '概述', children: [{ label: '团队审阅了转录链路' }] },
                          { label: '待办事项', children: [{ label: '确认发布时间' }] },
                        ],
                      },
                      poster: {
                        headline: '会议主题',
                        quotes: ['团队审阅了转录链路'],
                        actions: ['确认发布时间'],
                        sections: [
                          {
                            heading: '概述',
                            items: [{ text: '团队审阅了转录链路', detail: '记录了每个待办的负责人' }],
                          },
                          { heading: '决策', items: [{ text: '确认发布时间', detail: '下个发布窗口' }] },
                        ],
                      },
                      speakers: [
                        { label: 'spk_A', name: '陈晨' },
                        { label: 'spk_B', name: '李雷' },
                      ],
                    }),
                  },
                },
              ],
            }),
          8_000,
        );
        return;
      }
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      // Echoes the user prompt back as note content, so a test can prove which
      // workspace terms were handed to the summary model.
      if (url.includes('/echoterms/')) {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          let prompt = '';
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              messages?: Array<{ role?: string; content?: string }>;
            };
            prompt = body.messages?.find((message) => message.role === 'user')?.content ?? '';
          } catch {
            prompt = '';
          }
          respond(200, {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'Meeting Notes',
                    sections: [{ heading: 'Prompt', items: [prompt] }],
                  }),
                },
              },
            ],
          });
        });
        return;
      }
      // Transcript proofreading scenario: echoes the workspace terms into the
      // first segment so a test can prove the correction call ran after ASR.
      if (url.includes('/correctterms/')) {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          let payload: { workspace_terms?: string[]; segments?: Array<{ index?: number; text?: string }> } = {};
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              messages?: Array<{ role?: string; content?: string }>;
            };
            const prompt = body.messages?.find((message) => message.role === 'user')?.content ?? '{}';
            payload = JSON.parse(prompt) as typeof payload;
          } catch {
            payload = {};
          }
          const terms = Array.isArray(payload.workspace_terms) ? payload.workspace_terms : [];
          const corrections = (payload.segments ?? [])
            .filter((segment) => segment.index === 0 && typeof segment.text === 'string')
            .map((segment) => ({
              index: 0,
              text: terms.length > 0 ? `${segment.text} [${terms.join(', ')}]` : segment.text,
            }));
          respond(200, {
            choices: [{ message: { content: JSON.stringify({ corrections }) } }],
          });
        });
        return;
      }
      // Speaker guesses a real model actually produces: duplicated labels,
      // missing/blank names, junk entries, and the same person twice.
      if (url.includes('/messyspeakers/')) {
        return respond(200, {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Meeting Notes',
                  sections: [{ heading: 'Overview', items: ['The team reviewed the transcript pipeline.'] }],
                  speakers: [
                    { label: 'spk_0', name: '  Alex Chen ' },
                    { label: 'spk_0', name: 'Duplicate label' },
                    { label: 'spk_1' },
                    { label: 'spk_2', name: '   ' },
                    'not an object',
                    { label: 'spk_1', name: 'Robin' },
                    { label: 'spk_3', name: 'alex chen' },
                  ],
                }),
              },
            },
          ],
        });
      }
      // A model that also builds the poster reuses its {"text", "detail"} item
      // shape inside the note, which the prompt asks for as plain strings. The
      // answer is still usable, so the note must survive with the detail kept.
      if (url.includes('/objectitems/')) {
        return respond(200, {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '灯具选型确认会',
                  sections: [
                    {
                      heading: '概述',
                      items: [
                        { text: '米家超薄轨道灯已停产', detail: '工厂系统查无此款' },
                        { text: '改用明装轨道方案', detail: '轨道厚5.8公分' },
                      ],
                    },
                    { heading: '空章节', items: [{ text: '   ' }, 42] },
                    { heading: '价格', items: ['灯具报价修正'] },
                  ],
                  poster: {
                    headline: '灯具调整',
                    layout: 'timeline',
                    palette: 'amber',
                    sections: [
                      { heading: '概述', items: [{ text: '轨道灯停产', detail: '查无此款' }] },
                    ],
                  },
                }),
              },
            },
          ],
        });
      }
      // Every section item is junk: nothing usable, so the note must fail with a
      // named reason instead of shipping an empty document.
      if (url.includes('/junkitems/')) {
        return respond(200, {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Meeting Notes',
                  sections: [
                    { heading: 'Overview', items: [{ text: '  ' }, 42, null] },
                    { heading: 'Action Items', items: [] },
                  ],
                }),
              },
            },
          ],
        });
      }
      // Poster fields a real model gets wrong: an unknown template, an unknown
      // palette, and stat tiles that are blank or not objects.
      if (url.includes('/badposterstyle/')) {
        return respond(200, {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Meeting Notes',
                  sections: [{ heading: 'Overview', items: ['The team reviewed the transcript pipeline.'] }],
                  poster: {
                    headline: 'Meeting topic',
                    layout: 'carousel',
                    palette: 'neon',
                    stats: [{ value: '', label: 'blank' }, { value: '42', label: 'budget' }, 'junk'],
                    quotes: ['ok quote', 42, '  spaced   out  '],
                    actions: ['a1', 'a2', 'a3', 'a4', 'a5'],
                    sections: [
                      {
                        heading: 'Overview',
                        items: [
                          'plain string point',
                          { text: 'object point', detail: '  spaced   detail  ' },
                          { text: '   ' },
                          42,
                        ],
                      },
                    ],
                  },
                }),
              },
            },
          ],
        });
      }
      return respond(200, {
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: 'Meeting Notes',
                sections: [
                  { heading: 'Overview', items: ['The team reviewed the transcript pipeline.'] },
                  { heading: 'Action Items', items: ['Confirm the release window.'] },
                ],
                mindmap: {
                  label: 'Meeting topic',
                  children: [
                    { label: 'Overview', children: [{ label: 'Transcript pipeline review and rollout checklist for the next release window with owner follow-ups recorded for every team' }] },
                    { label: 'Action Items', children: [{ label: "Let's begin the review" }] },
                  ],
                },
                poster: {
                  headline: 'Meeting topic',
                  // Fixed picks on purpose: the server must rotate away from
                  // them when the same session is regenerated.
                  layout: 'stack',
                  palette: 'indigo',
                  stats: [{ value: '2', label: 'Decisions' }],
                  quotes: ["Let's begin the review"],
                  actions: ['Confirm the release window', 'Draft the rollout checklist'],
                  sections: [
                    {
                      heading: 'Overview',
                      items: [
                        { text: 'Team reviewed the pipeline', detail: 'Owner follow-ups recorded' },
                        { text: 'Rollout checklist drafted', detail: 'Every item has an owner' },
                      ],
                    },
                    {
                      heading: 'Decisions',
                      items: [{ text: 'Ship in the next release window', detail: 'No blockers raised' }],
                    },
                  ],
                },
                speakers: [
                  { label: 'spk_0', name: 'Alex Chen' },
                  { label: 'spk_1', name: 'Robin' },
                ],
              }),
            },
          },
        ],
      });
    }

    // ElevenLabs scribe (word-level response, as the real API returns).
    if (url.endsWith('/v1/speech-to-text')) {
      if (!authorized) return respond(401, { detail: { status: 'invalid_api_key' } });
      if (url.includes('/ratelimited/')) return respond(429, { detail: { status: 'rate_limit_exceeded' } });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      if (url.includes('/nospeech/')) {
        return respond(200, { language_code: 'en', language_probability: 0.9, text: '', words: [] });
      }
      if (url.includes('/audioeventonly/')) {
        return respond(200, {
          language_code: 'en',
          language_probability: 0.9,
          text: '',
          words: [{ text: '[laughter]', start: 1, end: 2, type: 'audio_event' }],
        });
      }
      if (url.includes('/textonly/')) {
        return respond(200, {
          language_code: 'en',
          language_probability: 0.9,
          text: 'Hello there.',
          audio_duration_secs: 12.5,
          words: [],
        });
      }
      return respondLater(200, SCRIBE_OK);
    }

    // ElevenLabs account probe.
    if (url.endsWith('/v1/user')) {
      if (!authorized) return respond(401, { detail: { status: 'invalid_api_key' } });
      if (isSlowAll) {
        setTimeout(() => respond(200, { subscription: { tier: 'mock' } }), 6_000);
        return;
      }
      return respond(200, { subscription: { tier: 'mock' } });
    }

    // Microsoft Speech resource key probe.
    if (url.endsWith('/sts/v1.0/issueToken')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (isSlowAll) {
        setTimeout(() => respond(200, 'mock-access-token', 'text/plain'), 6_000);
        return;
      }
      return respond(200, 'mock-access-token', 'text/plain');
    }

    // Microsoft MAI-Transcribe fast transcription.
    if (url.includes('/speechtotext/transcriptions:transcribe')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      if (url.includes('/ratelimited/')) return respond(429, { error: { message: 'rate limited' } });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      return respondLater(200, MICROSOFT_TRANSCRIPTION_OK);
    }

    // AssemblyAI: stage the audio, submit a job, poll it to completion.
    const pathname = new URL(url, 'http://mock').pathname;
    if (pathname.endsWith('/v2/upload')) {
      if (!authorized) return respond(401, { error: 'bad key' });
      if (url.includes('/ratelimited/')) return respond(429, { error: 'rate limited' });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      return respondLater(200, { upload_url: `https://cdn.assemblyai.mock/upload/media.wav` });
    }
    if (pathname.endsWith('/v2/transcript')) {
      if (!authorized) return respond(401, { error: 'bad key' });
      if (url.includes('/ratelimited/')) return respond(429, { error: 'rate limited' });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      if (request.method === 'GET') {
        // Credential probe: an empty but well-shaped transcript list.
        return respond(200, { page_details: { limit: 1 }, transcripts: [] });
      }
      return respondLater(200, { id: ASSEMBLYAI_TRANSCRIPT_OK.id, status: 'queued' });
    }
    if (/\/v2\/transcript\/[^/]+$/.test(pathname)) {
      if (!authorized) return respond(401, { error: 'bad key' });
      if (url.includes('/ratelimited/')) return respond(429, { error: 'rate limited' });
      if (url.includes('/malformed/')) return respond(200, 'this is not json', 'text/plain');
      if (url.includes('/wrongshape/')) return respond(200, { unexpected: true });
      if (url.includes('/failsjob/')) {
        return respond(200, { id: ASSEMBLYAI_TRANSCRIPT_OK.id, status: 'error', error: 'audio could not be decoded' });
      }
      if (url.includes('/nouspeech/')) {
        return respond(200, {
          id: ASSEMBLYAI_TRANSCRIPT_OK.id,
          status: 'completed',
          language_code: 'en',
          audio_duration: 4.5,
          text: '',
          utterances: [],
          words: [],
        });
      }
      return respond(200, ASSEMBLYAI_TRANSCRIPT_OK);
    }
    respond(404, { error: 'not found' });
  });

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('no address'));
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((resolveClose) => {
            server.closeAllConnections?.();
            server.close(() => resolveClose());
          }),
      });
    });
    server.on('error', reject);
  });
}
