import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { findTextMoment, type AskSource } from '@voicenotes/domain';
import {
  notes,
  speakers,
  transcriptSegments,
  transcripts,
  voiceSessionSearch,
  voiceSessions,
  type Db,
} from '@voicenotes/db';

/** Safe, user-displayable Ask AI failure. */
export class AskError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'AskError';
  }
}

export interface SessionSegment {
  text: string;
  startMs: number;
  endMs: number;
  speaker: string | null;
}

export interface SessionContent {
  id: string;
  title: string;
  createdAt: Date;
  transcript: { id: string; revision: number; segments: SessionSegment[] } | null;
  note: { id: string; version: number; title: string; plaintext: string } | null;
}

export interface ChunkDraft {
  sourceKind: 'transcript' | 'note';
  ord: number;
  text: string;
  startMs?: number;
  endMs?: number;
}

export interface AskContext {
  sources: AskSource[];
  context: string;
}

const NOTE_CHUNK_CHARS = 900;
const TRANSCRIPT_CHUNK_CHARS = 900;
export const EXCERPT_CHARS = 1200;

const STOPWORDS = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '们', '这', '那', '有', '和', '与',
  '就', '都', '而', '及', '或', '被', '把', '对', '从', '到', '为', '以', '于', '上', '下',
  '中', '什么', '怎么', '如何', '哪些', '哪个', '多少', '是否', '可以', '能否', '请问',
  '一下', '帮我', '总结', '告诉', '我们', '你们', '他们', '这个', '那个', '以及', '还有',
  '并且', '但是', '因为', '所以', '如果', '然后', '现在', '时候',
  'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'the', 'a', 'an', 'of', 'in',
  'on', 'at', 'to', 'for', 'with', 'about', 'and', 'or', 'but', 'not', 'no', 'yes', 'can',
  'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'i', 'we', 'you', 'he', 'she',
  'it', 'they', 'me', 'us', 'them', 'my', 'our', 'your', 'their', 'this', 'that', 'these',
  'those', 'from', 'by', 'as', 'if', 'then', 'than', 'there', 'here', 'please', 'tell',
  'summarize', 'summary',
]);

/**
 * Query terms for keyword retrieval. Latin words are taken whole; CJK runs are
 * cut into overlapping bigrams, which is the smallest unit a substring match
 * can reliably hit without a Chinese tokenizer.
 */
export function extractTerms(question: string): string[] {
  const lower = question.toLowerCase();
  const words = (lower.match(/[a-z0-9][a-z0-9_'-]*/g) ?? []).filter(
    (word) => word.length >= 2 && !STOPWORDS.has(word),
  );
  const cjkRuns = lower.match(/[\u3400-\u9fff]+/g) ?? [];
  const cjk: string[] = [];
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      if (!STOPWORDS.has(run)) cjk.push(run);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      const bigram = run.slice(index, index + 2);
      if (!STOPWORDS.has(bigram)) cjk.push(bigram);
    }
  }
  return [...new Set([...words, ...cjk])].slice(0, 12);
}

function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function scoreText(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (lower.includes(term)) score += 1;
  }
  return score;
}

function hardSplit(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const pieces: string[] = [];
  for (let index = 0; index < text.length; index += size) {
    pieces.push(text.slice(index, index + size));
  }
  return pieces;
}

/** Note prose becomes paragraph-shaped chunks; each carries the note title. */
export function buildNoteChunks(title: string, plaintext: string): string[] {
  const text = plaintext.trim();
  if (!text) return [];
  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph) => hardSplit(paragraph, NOTE_CHUNK_CHARS));
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > NOTE_CHUNK_CHARS) {
      chunks.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) chunks.push(current);
  const heading = title.trim();
  return chunks.map((chunk) => (heading ? `${heading}\n${chunk}` : chunk));
}

/** Consecutive transcript segments grouped into windows of ~900 characters. */
export function buildTranscriptChunks(segments: SessionSegment[]): ChunkDraft[] {
  const chunks: ChunkDraft[] = [];
  let current: ChunkDraft | null = null;
  for (const segment of segments) {
    const text = segment.speaker ? `${segment.speaker}: ${segment.text}` : segment.text;
    if (!text.trim()) continue;
    if (current && current.text.length + text.length + 1 > TRANSCRIPT_CHUNK_CHARS) {
      chunks.push(current);
      current = null;
    }
    if (!current) {
      current = {
        sourceKind: 'transcript',
        ord: chunks.length,
        text,
        startMs: segment.startMs,
        endMs: segment.endMs,
      };
    } else {
      current.text = `${current.text} ${text}`;
      current.endMs = segment.endMs;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function buildSessionChunks(content: SessionContent): ChunkDraft[] {
  const chunks: ChunkDraft[] = [];
  if (content.note) {
    buildNoteChunks(content.note.title, content.note.plaintext).forEach((text, ord) => {
      chunks.push({ sourceKind: 'note', ord, text: text.slice(0, EXCERPT_CHARS) });
    });
  }
  if (content.transcript) {
    chunks.push(...buildTranscriptChunks(content.transcript.segments));
  }
  return chunks;
}

/**
 * Picks windows for one session: everything when it fits, otherwise the
 * best-matching windows plus head/tail and evenly spaced coverage so a broad
 * question ("what was decided?") still sees the whole meeting.
 */
function pickChunks(chunks: ChunkDraft[], terms: string[], max: number): ChunkDraft[] {
  if (chunks.length <= max) return chunks;
  const picked = new Map<number, ChunkDraft>();
  const add = (index: number) => {
    if (picked.size < max && chunks[index]) picked.set(index, chunks[index]!);
  };
  add(0);
  add(chunks.length - 1);
  const coverage = Math.min(4, max - picked.size);
  for (let step = 1; step <= coverage; step += 1) {
    add(Math.floor(((chunks.length - 1) * step) / (coverage + 1)));
  }
  if (terms.length > 0) {
    const ranked = chunks
      .map((chunk, index) => ({ chunk, index, score: scoreText(chunk.text, terms) }))
      .sort((a, b) => b.score - a.score);
    for (const entry of ranked) {
      if (picked.size >= max) break;
      if (entry.score === 0) break;
      add(entry.index);
    }
  }
  return [...picked.entries()].sort((a, b) => a[0] - b[0]).map(([, chunk]) => chunk);
}

export function formatClock(ms: number | undefined): string {
  const total = Math.floor((ms ?? 0) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function renderSources(sources: AskSource[]): string {
  return sources
    .map((source) => {
      const heading =
        source.kind === 'note'
          ? `[${source.index}] Session "${source.sessionTitle}" — note`
          : `[${source.index}] Session "${source.sessionTitle}" — transcript ${formatClock(source.startMs)}–${formatClock(source.endMs)}`;
      return `${heading}\n${source.excerpt}`;
    })
    .join('\n\n');
}

export async function loadSessionContent(
  db: Db,
  sessionId: string,
): Promise<SessionContent | null> {
  const rows = await db
    .select({ id: voiceSessions.id, title: voiceSessions.title, createdAt: voiceSessions.createdAt })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, sessionId), isNull(voiceSessions.deletedAt)))
    .limit(1);
  const session = rows[0];
  if (!session) return null;

  const transcriptRows = await db
    .select({
      id: transcripts.id,
      revision: transcripts.revision,
    })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, sessionId))
    .limit(1);
  const transcript = transcriptRows[0];
  let segments: SessionSegment[] = [];
  if (transcript) {
    const segmentRows = await db
      .select({
        text: transcriptSegments.text,
        startMs: transcriptSegments.startMs,
        endMs: transcriptSegments.endMs,
        speakerLabel: speakers.providerLabel,
        speakerName: speakers.displayName,
      })
      .from(transcriptSegments)
      .leftJoin(speakers, eq(speakers.id, transcriptSegments.speakerId))
      .where(eq(transcriptSegments.transcriptId, transcript.id))
      .orderBy(asc(transcriptSegments.seq));
    segments = segmentRows.map((segment) => ({
      text: segment.text,
      startMs: segment.startMs,
      endMs: segment.endMs,
      speaker: segment.speakerName ?? segment.speakerLabel,
    }));
  }

  const noteRows = await db
    .select({
      id: notes.id,
      version: notes.version,
      title: notes.title,
      plaintext: notes.plaintext,
    })
    .from(notes)
    .where(eq(notes.voiceSessionId, sessionId))
    .limit(1);
  const note = noteRows[0];

  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    transcript: transcript ? { id: transcript.id, revision: transcript.revision, segments } : null,
    note: note
      ? { id: note.id, version: note.version, title: note.title, plaintext: note.plaintext }
      : null,
  };
}

/** Lines too short to anchor: a heading or a single word also appears by
 * accident, and a citation must not point at the wrong minute. */
const MIN_ANCHOR_CHARS = 10;

/**
 * The recording moment a note excerpt came from. The note is generated from the
 * same transcript, so its bullet lines are paraphrases the matcher can anchor;
 * the first line that clears the bar wins, and an excerpt nothing matches stays
 * without a moment (a citation must not invent one).
 */
function noteMoment(excerpt: string, content: SessionContent): number | null {
  const segments = content.transcript?.segments;
  if (!segments || segments.length === 0) return null;
  const sources = segments.map((segment) => ({ text: segment.text, startMs: segment.startMs }));
  for (const line of excerpt.split('\n')) {
    const text = line.replace(/^[-*•]\s*/, '').trim();
    if ([...text].length < MIN_ANCHOR_CHARS) continue;
    const moment = findTextMoment(text, sources);
    if (moment !== null) return moment;
  }
  return null;
}

function sourcesForSession(
  content: SessionContent,
  terms: string[],
  noteLimit: number,
  transcriptLimit: number,
  startIndex: number,
): AskSource[] {
  const sources: AskSource[] = [];
  let index = startIndex;
  if (content.note) {
    const noteChunks = buildNoteChunks(content.note.title, content.note.plaintext);
    const ranked =
      terms.length > 0
        ? [...noteChunks].sort((a, b) => scoreText(b, terms) - scoreText(a, terms))
        : noteChunks;
    for (const chunk of ranked.slice(0, noteLimit)) {
      // A note passage carries the moment it paraphrases, so its citation can
      // be listened to as well as read.
      const moment = noteMoment(chunk, content);
      sources.push({
        index,
        kind: 'note',
        voiceSessionId: content.id,
        sessionTitle: content.title,
        ...(moment !== null ? { startMs: moment } : {}),
        excerpt: chunk.slice(0, EXCERPT_CHARS),
      });
      index += 1;
    }
  }
  if (content.transcript) {
    const chunks = buildTranscriptChunks(content.transcript.segments);
    for (const chunk of pickChunks(chunks, terms, transcriptLimit)) {
      sources.push({
        index,
        kind: 'transcript',
        voiceSessionId: content.id,
        sessionTitle: content.title,
        ...(chunk.startMs !== undefined ? { startMs: chunk.startMs } : {}),
        ...(chunk.endMs !== undefined ? { endMs: chunk.endMs } : {}),
        excerpt: chunk.text.slice(0, EXCERPT_CHARS),
      });
      index += 1;
    }
  }
  return sources;
}

/** One transcript (and its note) as the only knowledge base. */
export async function buildSessionAskContext(
  db: Db,
  sessionId: string,
  question: string,
): Promise<AskContext> {
  const content = await loadSessionContent(db, sessionId);
  if (!content) throw new AskError('no_content', 'Voice session not found.');
  const terms = extractTerms(question);
  const sources = sourcesForSession(content, terms, 4, 24, 1);
  if (sources.length === 0) {
    throw new AskError('no_content', 'This voice session has no transcript or note yet.');
  }
  return { sources, context: renderSources(sources) };
}

interface Candidate {
  id: string;
  title: string;
}

/**
 * Workspace keyword retrieval: the search projection ranks sessions by term
 * hits (title weighs most), then recent sessions fill in when nothing matches.
 * Content stays authoritative — the projection only chooses candidates.
 */
async function findCandidates(db: Db, workspaceId: string, terms: string[]): Promise<Candidate[]> {
  if (terms.length > 0) {
    const titleScore = terms.map(
      (term) =>
        sql`(CASE WHEN lower(${voiceSessionSearch.title}) LIKE ${likePattern(term)} THEN 3 ELSE 0 END)`,
    );
    const noteScore = terms.map(
      (term) =>
        sql`(CASE WHEN lower(${voiceSessionSearch.noteText}) LIKE ${likePattern(term)} THEN 2 ELSE 0 END)`,
    );
    const transcriptScore = terms.map(
      (term) =>
        sql`(CASE WHEN lower(${voiceSessionSearch.transcriptText}) LIKE ${likePattern(term)} THEN 1 ELSE 0 END)`,
    );
    const score = sql`${sql.join([...titleScore, ...noteScore, ...transcriptScore], sql` + `)}`;
    const matching = or(
      ...terms.map((term) => sql`${voiceSessionSearch.searchText} LIKE ${likePattern(term)}`),
    );
    const rows = await db
      .select({ id: voiceSessionSearch.voiceSessionId, title: voiceSessionSearch.title })
      .from(voiceSessionSearch)
      .innerJoin(voiceSessions, eq(voiceSessions.id, voiceSessionSearch.voiceSessionId))
      .where(
        and(
          eq(voiceSessionSearch.workspaceId, workspaceId),
          isNull(voiceSessions.deletedAt),
          matching,
        ),
      )
      .orderBy(desc(score), desc(voiceSessionSearch.updatedAt))
      .limit(6);
    if (rows.length > 0) return rows;
  }
  const recent = await db
    .select({ id: voiceSessions.id, title: voiceSessions.title })
    .from(voiceSessions)
    .innerJoin(transcripts, eq(transcripts.voiceSessionId, voiceSessions.id))
    .where(and(eq(voiceSessions.workspaceId, workspaceId), isNull(voiceSessions.deletedAt)))
    .orderBy(desc(voiceSessions.createdAt))
    .limit(5);
  return recent;
}

const MAX_WORKSPACE_SOURCES = 18;

/** Whole-workspace keyword retrieval. */
export async function buildKeywordWorkspaceContext(
  db: Db,
  workspaceId: string,
  question: string,
): Promise<AskContext> {
  const terms = extractTerms(question);
  const candidates = await findCandidates(db, workspaceId, terms);
  const sources: AskSource[] = [];
  for (const candidate of candidates) {
    if (sources.length >= MAX_WORKSPACE_SOURCES) break;
    const content = await loadSessionContent(db, candidate.id);
    if (!content) continue;
    const remaining = MAX_WORKSPACE_SOURCES - sources.length;
    const noteLimit = Math.min(2, remaining);
    const transcriptLimit = Math.max(0, Math.min(3, remaining - noteLimit));
    sources.push(
      ...sourcesForSession(content, terms, noteLimit, transcriptLimit, sources.length + 1),
    );
  }
  if (sources.length === 0) {
    throw new AskError('no_content', 'This workspace has no transcribed sessions yet.');
  }
  return { sources, context: renderSources(sources) };
}
