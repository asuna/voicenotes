import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { newId, type AskSource } from '@voicenotes/domain';
import {
  askChunks,
  notes,
  transcripts,
  voiceSessions,
  workspaceSettings,
  type Db,
} from '@voicenotes/db';
import {
  AskError,
  EXCERPT_CHARS,
  buildSessionChunks,
  loadSessionContent,
  renderSources,
  type AskContext,
} from './ask-context.js';

/** Embedding call injected by the service so this module owns no provider I/O. */
export type EmbedTexts = (texts: string[]) => Promise<number[][]>;

/** Chunks one request may embed before it answers with a partial index. */
const MAX_CHUNKS_PER_REQUEST = 1_800;
const EMBED_BATCH_SIZE = 32;
const VECTOR_RESULT_LIMIT = 24;
const MAX_VECTOR_SOURCES = 12;
const MAX_SOURCES_PER_SESSION = 4;

export interface IndexResult {
  indexedChunks: number;
  complete: boolean;
}

export interface VectorContextInput {
  db: Db;
  workspaceId: string;
  question: string;
  embed: EmbedTexts;
  /** Provider + model identity; a change invalidates every stored vector. */
  fingerprintKey: string;
  onIndexing?: () => void;
}

/**
 * pgvector is optional. A stock PostgreSQL image skips the chunks table in the
 * migration, so vector mode reports a clear setup error instead of a 500.
 */
export async function assertVectorReady(db: Db): Promise<void> {
  const rows = await db.execute(sql`
    select to_regclass('public.ask_chunks') as table_name,
           exists(select 1 from pg_extension where extname = 'vector') as has_extension
  `);
  const row = rows[0] as { table_name: string | null; has_extension: boolean } | undefined;
  if (!row?.has_extension) {
    throw new AskError(
      'vector_unavailable',
      'Vector retrieval is not available on this database. Use a pgvector-enabled PostgreSQL image or switch to keyword retrieval in settings.',
    );
  }
  if (row.table_name) return;
  // A deployment that migrated on stock PostgreSQL and later switched to a
  // pgvector image has the extension but never ran the conditional table
  // creation; create it once here so vector mode works without a manual step.
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS ask_chunks (
        id uuid PRIMARY KEY NOT NULL,
        workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        voice_session_id uuid NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
        source_kind text NOT NULL,
        ord integer NOT NULL,
        text text NOT NULL,
        start_ms integer,
        end_ms integer,
        fingerprint text NOT NULL,
        embedding vector NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS ask_chunks_workspace_idx ON ask_chunks (workspace_id)`,
    );
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS ask_chunks_session_source_ord_key ON ask_chunks (voice_session_id, source_kind, ord)`,
    );
  } catch {
    throw new AskError(
      'vector_unavailable',
      'The pgvector extension is installed but the Ask AI index could not be created. Check the database user privileges.',
    );
  }
}

function fingerprintFor(
  source: {
    transcriptId: string | null;
    transcriptRevision: number | null;
    noteId: string | null;
    noteVersion: number | null;
  },
  fingerprintKey: string,
): string {
  return createHash('sha256')
    .update(
      `t:${source.transcriptId ?? '-'}:${source.transcriptRevision ?? '-'}|n:${source.noteId ?? '-'}:${source.noteVersion ?? '-'}|e:${fingerprintKey}`,
    )
    .digest('hex');
}

/**
 * Brings the workspace vector index up to date, newest sessions first. Work is
 * budgeted per request: a large workspace finishes indexing across a few asks
 * (the UI shows an indexing phase) instead of timing out the first one.
 */
export async function ensureWorkspaceIndex(
  db: Db,
  workspaceId: string,
  embed: EmbedTexts,
  fingerprintKey: string,
): Promise<IndexResult> {
  await assertVectorReady(db);

  // A different embedding provider/model means a different vector space: drop
  // every stored vector before indexing new ones, so a budget-limited rebuild
  // can never mix the two.
  const keyRows = await db
    .select({ key: workspaceSettings.askEmbeddingKey })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  if ((keyRows[0]?.key ?? '') !== fingerprintKey) {
    await db.delete(askChunks).where(eq(askChunks.workspaceId, workspaceId));
    await db
      .insert(workspaceSettings)
      .values({ workspaceId, askEmbeddingKey: fingerprintKey, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: { askEmbeddingKey: fingerprintKey, updatedAt: new Date() },
      });
  }

  const sessions = await db
    .select({
      id: voiceSessions.id,
      transcriptId: transcripts.id,
      transcriptRevision: transcripts.revision,
      noteId: notes.id,
      noteVersion: notes.version,
    })
    .from(voiceSessions)
    .leftJoin(transcripts, eq(transcripts.voiceSessionId, voiceSessions.id))
    .leftJoin(notes, eq(notes.voiceSessionId, voiceSessions.id))
    .where(and(eq(voiceSessions.workspaceId, workspaceId), isNull(voiceSessions.deletedAt)))
    .orderBy(desc(voiceSessions.createdAt));

  const stateRows = await db.execute(sql`
    select voice_session_id as "sessionId", min(fingerprint) as "fingerprint"
    from ask_chunks
    where workspace_id = ${workspaceId}
    group by voice_session_id
  `);
  const states = new Map(
    (stateRows as unknown as Array<{ sessionId: string; fingerprint: string }>).map((row) => [
      row.sessionId,
      row.fingerprint,
    ]),
  );

  let indexedChunks = 0;
  for (const session of sessions) {
    if (!session.transcriptId && !session.noteId) continue;
    const fingerprint = fingerprintFor(session, fingerprintKey);
    if (states.get(session.id) === fingerprint) continue;
    if (indexedChunks >= MAX_CHUNKS_PER_REQUEST) {
      return { indexedChunks, complete: false };
    }

    const content = await loadSessionContent(db, session.id);
    const drafts = content ? buildSessionChunks(content) : [];
    if (drafts.length === 0) {
      await db.delete(askChunks).where(eq(askChunks.voiceSessionId, session.id));
      continue;
    }

    // Embed before touching stored rows: a provider failure must leave the
    // previous index (or its absence) intact, never a half-written session.
    const vectors: number[][] = [];
    for (let offset = 0; offset < drafts.length; offset += EMBED_BATCH_SIZE) {
      const batch = drafts.slice(offset, offset + EMBED_BATCH_SIZE);
      const embedded = await embed(batch.map((draft) => draft.text));
      if (embedded.length !== batch.length) {
        throw new AskError(
          'provider_malformed_response',
          'The embedding provider returned an unexpected number of vectors.',
        );
      }
      vectors.push(...embedded);
    }

    await db.transaction(async (tx) => {
      await tx.delete(askChunks).where(eq(askChunks.voiceSessionId, session.id));
      await tx.insert(askChunks).values(
        drafts.map((draft, index) => ({
          id: newId(),
          workspaceId,
          voiceSessionId: session.id,
          sourceKind: draft.sourceKind,
          ord: draft.ord,
          text: draft.text,
          startMs: draft.startMs ?? null,
          endMs: draft.endMs ?? null,
          fingerprint,
          embedding: vectors[index]!,
        })),
      );
    });
    indexedChunks += drafts.length;
  }

  return { indexedChunks, complete: true };
}

/** Semantic retrieval over the whole workspace index. */
export async function buildVectorWorkspaceContext(
  input: VectorContextInput,
): Promise<AskContext> {
  await assertVectorReady(input.db);
  input.onIndexing?.();
  await ensureWorkspaceIndex(input.db, input.workspaceId, input.embed, input.fingerprintKey);

  const [vector] = await input.embed([input.question]);
  if (!vector || vector.length === 0) {
    throw new AskError('provider_malformed_response', 'The embedding provider returned no vector.');
  }
  const literal = `[${vector.join(',')}]`;
  const rows = await input.db.execute(sql`
    select
      c.voice_session_id as "sessionId",
      vs.title as "sessionTitle",
      c.source_kind as "kind",
      c.text as "text",
      c.start_ms as "startMs",
      c.end_ms as "endMs",
      c.embedding <=> ${literal}::vector as "distance"
    from ask_chunks c
    inner join voice_sessions vs on vs.id = c.voice_session_id
    where c.workspace_id = ${input.workspaceId}
      and vs.deleted_at is null
      and vector_dims(c.embedding) = vector_dims(${literal}::vector)
    order by c.embedding <=> ${literal}::vector
    limit ${VECTOR_RESULT_LIMIT}
  `);

  const sources: AskSource[] = [];
  const perSession = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of rows as unknown as Array<{
    sessionId: string;
    sessionTitle: string;
    kind: 'transcript' | 'note';
    text: string;
    startMs: number | null;
    endMs: number | null;
    distance: number;
  }>) {
    if (sources.length >= MAX_VECTOR_SOURCES) break;
    const used = perSession.get(row.sessionId) ?? 0;
    if (used >= MAX_SOURCES_PER_SESSION) continue;
    const key = `${row.sessionId}:${row.kind}:${row.text.slice(0, 80)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    perSession.set(row.sessionId, used + 1);
    sources.push({
      index: sources.length + 1,
      kind: row.kind,
      voiceSessionId: row.sessionId,
      sessionTitle: row.sessionTitle,
      ...(row.startMs !== null ? { startMs: row.startMs } : {}),
      ...(row.endMs !== null ? { endMs: row.endMs } : {}),
      excerpt: row.text.slice(0, EXCERPT_CHARS),
    });
  }
  if (sources.length === 0) {
    throw new AskError('no_content', 'This workspace has no indexed content yet.');
  }
  return { sources, context: renderSources(sources) };
}

/** Drops the workspace index; the next ask rebuilds it with the current model. */
export async function dropWorkspaceIndex(db: Db, workspaceId: string): Promise<number> {
  await assertVectorReady(db);
  const deleted = await db
    .delete(askChunks)
    .where(eq(askChunks.workspaceId, workspaceId))
    .returning({ id: askChunks.id });
  return deleted.length;
}
