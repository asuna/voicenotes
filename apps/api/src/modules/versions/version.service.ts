import { and, desc, eq, sql } from 'drizzle-orm';
import {
  artifactVersions,
  imageSummaries,
  mindMaps,
  notes,
  speakers,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { newId, type MindMapNode, type NoteBlock } from '@voicenotes/domain';
import type { AppDeps } from '../../app-deps.js';
import { AppError, ErrorCode } from '@voicenotes/domain';
import { projectNote } from '@voicenotes/domain';
import { reindexSession } from '../discovery/discovery.routes.js';

/**
 * Version history for the four artifacts a Voice Session produces.
 *
 * Every write of a transcript, note or mind map leaves an immutable snapshot
 * behind, so any earlier state can be read back and restored. Snapshots are
 * pruned to the newest `MAX_VERSIONS_PER_ARTIFACT` per (session, kind): the
 * history is a safety net, not an archive.
 */

export const ARTIFACT_KINDS = ['transcript', 'note', 'mindmap', 'imgsummary'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const MAX_VERSIONS_PER_ARTIFACT = 20;

/** Why a snapshot exists, as shown in the history list. */
export const VERSION_SOURCES = ['transcribed', 'generated', 'edited', 'accepted', 'restored'] as const;
export type VersionSource = (typeof VERSION_SOURCES)[number];

export interface TranscriptVersionPayload {
  language: string;
  segments: Array<{
    id: string;
    speakerId: string | null;
    speakerLabel: string | null;
    speakerName: string | null;
    seq: number;
    startMs: number;
    endMs: number;
    text: string;
  }>;
}

export interface NoteVersionPayload {
  title: string;
  blocks: NoteBlock[];
}

export interface MindMapVersionPayload {
  root: MindMapNode;
}

export interface ImageSummaryVersionPayload {
  headline: string;
  sections: Array<{ heading: string; items: string[] }>;
}

export type VersionPayload =
  | TranscriptVersionPayload
  | NoteVersionPayload
  | MindMapVersionPayload
  | ImageSummaryVersionPayload;
/** Either the pooled client or a `db.transaction` callback. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return typeof value === 'string' && (ARTIFACT_KINDS as readonly string[]).includes(value);
}

async function readPayload(
  tx: Executor,
  input: { voiceSessionId: string; workspaceId: string; kind: ArtifactKind },
): Promise<VersionPayload | null> {
  if (input.kind === 'transcript') {
    const rows = await tx
      .select({ language: transcripts.language })
      .from(transcripts)
      .where(
        and(
          eq(transcripts.voiceSessionId, input.voiceSessionId),
          eq(transcripts.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!rows[0]) return null;
    const segments = await tx
      .select({
        id: transcriptSegments.id,
        speakerId: transcriptSegments.speakerId,
        speakerLabel: speakers.providerLabel,
        speakerName: speakers.displayName,
        seq: transcriptSegments.seq,
        startMs: transcriptSegments.startMs,
        endMs: transcriptSegments.endMs,
        text: transcriptSegments.text,
      })
      .from(transcriptSegments)
      .innerJoin(transcripts, eq(transcripts.id, transcriptSegments.transcriptId))
      .leftJoin(speakers, eq(speakers.id, transcriptSegments.speakerId))
      .where(eq(transcripts.voiceSessionId, input.voiceSessionId))
      .orderBy(transcriptSegments.seq);
    return { language: rows[0].language, segments } satisfies TranscriptVersionPayload;
  }

  if (input.kind === 'note') {
    const rows = await tx
      .select({ title: notes.title, blocks: notes.blocks })
      .from(notes)
      .where(and(eq(notes.voiceSessionId, input.voiceSessionId), eq(notes.workspaceId, input.workspaceId)))
      .limit(1);
    if (!rows[0]) return null;
    return { title: rows[0].title, blocks: rows[0].blocks as NoteBlock[] } satisfies NoteVersionPayload;
  }

  if (input.kind === 'imgsummary') {
    const rows = await tx
      .select({ poster: imageSummaries.poster })
      .from(imageSummaries)
      .where(
        and(
          eq(imageSummaries.voiceSessionId, input.voiceSessionId),
          eq(imageSummaries.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!rows[0]) return null;
    return rows[0].poster as ImageSummaryVersionPayload;
  }

  const rows = await tx
    .select({ root: mindMaps.root })
    .from(mindMaps)
    .where(
      and(eq(mindMaps.voiceSessionId, input.voiceSessionId), eq(mindMaps.workspaceId, input.workspaceId)),
    )
    .limit(1);
  if (!rows[0]) return null;
  return { root: rows[0].root as MindMapNode } satisfies MindMapVersionPayload;
}

/**
 * Snapshots the artifact as it stands now. Call it inside the transaction that
 * wrote the artifact so the snapshot and the write commit together; a missing
 * artifact (nothing to snapshot) is a no-op.
 */
export async function captureVersion(
  tx: Executor,
  input: {
    workspaceId: string;
    voiceSessionId: string;
    kind: ArtifactKind;
    source: VersionSource;
    provider?: string | null;
    model?: string | null;
  },
): Promise<number | null> {
  const payload = await readPayload(tx, input);
  if (!payload) return null;

  // One statement, so the revision is allocated atomically even when two writes
  // race; the unique index is the backstop.
  const inserted = await tx.execute(sql`
    insert into artifact_versions
      (id, voice_session_id, workspace_id, kind, revision, source, payload, provider, model)
    values (
      ${newId()}::uuid,
      ${input.voiceSessionId}::uuid,
      ${input.workspaceId}::uuid,
      ${input.kind}::artifact_kind,
      (
        select coalesce(max(revision), 0) + 1
        from artifact_versions
        where voice_session_id = ${input.voiceSessionId}::uuid
          and kind = ${input.kind}::artifact_kind
      ),
      ${input.source},
      ${JSON.stringify(payload)}::jsonb,
      ${input.provider ?? null},
      ${input.model ?? null}
    )
    returning revision
  `);
  const revision = (inserted[0] as { revision: number } | undefined)?.revision ?? null;

  // Keep only the newest snapshots for this artifact.
  await tx.execute(sql`
    delete from artifact_versions
    where voice_session_id = ${input.voiceSessionId}::uuid
      and kind = ${input.kind}::artifact_kind
      and revision <= (
        select coalesce(max(revision), 0) - ${MAX_VERSIONS_PER_ARTIFACT}
        from artifact_versions
        where voice_session_id = ${input.voiceSessionId}::uuid
          and kind = ${input.kind}::artifact_kind
      )
  `);
  return revision;
}

export interface VersionSummary {
  id: string;
  revision: number;
  source: VersionSource;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

/** Ownership check shared by every version route. */
async function assertOwnedSession(db: Db, sessionId: string, workspaceId: string): Promise<void> {
  const rows = await db
    .select({ id: voiceSessions.id })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, sessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  if (!rows[0]) {
    throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
  }
}

export async function listVersions(
  db: Db,
  input: { sessionId: string; workspaceId: string; kind: ArtifactKind },
): Promise<VersionSummary[]> {
  await assertOwnedSession(db, input.sessionId, input.workspaceId);
  const rows = await db
    .select({
      id: artifactVersions.id,
      revision: artifactVersions.revision,
      source: artifactVersions.source,
      provider: artifactVersions.provider,
      model: artifactVersions.model,
      createdAt: artifactVersions.createdAt,
    })
    .from(artifactVersions)
    .where(
      and(
        eq(artifactVersions.voiceSessionId, input.sessionId),
        eq(artifactVersions.workspaceId, input.workspaceId),
        eq(artifactVersions.kind, input.kind),
      ),
    )
    .orderBy(desc(artifactVersions.revision))
    .limit(MAX_VERSIONS_PER_ARTIFACT);
  return rows.map((row) => ({
    ...row,
    source: row.source as VersionSource,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function getVersion(
  db: Db,
  input: { sessionId: string; workspaceId: string; versionId: string },
): Promise<{ summary: VersionSummary; kind: ArtifactKind; payload: VersionPayload }> {
  await assertOwnedSession(db, input.sessionId, input.workspaceId);
  const rows = await db
    .select()
    .from(artifactVersions)
    .where(
      and(
        eq(artifactVersions.id, input.versionId),
        eq(artifactVersions.voiceSessionId, input.sessionId),
        eq(artifactVersions.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw new AppError(ErrorCode.NotFound, 'Version not found.');
  }
  return {
    kind: row.kind as ArtifactKind,
    payload: row.payload as VersionPayload,
    summary: {
      id: row.id,
      revision: row.revision,
      source: row.source as VersionSource,
      provider: row.provider,
      model: row.model,
      createdAt: row.createdAt.toISOString(),
    },
  };
}

/**
 * Writes an old snapshot back as the current artifact, then records that write
 * as a new version (`restored`) — so a restore is itself undoable.
 */
export async function restoreVersion(
  deps: AppDeps,
  input: { sessionId: string; workspaceId: string; versionId: string; actorUserId: string },
): Promise<{ kind: ArtifactKind; revision: number }> {
  const version = await getVersion(deps.db, input);

  const revision = await deps.db.transaction(async (tx) => {
    // The session row serializes concurrent restores and processing writes.
    await tx
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, input.sessionId))
      .for('update');

    if (version.kind === 'transcript') {
      const payload = version.payload as TranscriptVersionPayload;
      const existing = await tx
        .select({ id: transcripts.id })
        .from(transcripts)
        .where(eq(transcripts.voiceSessionId, input.sessionId))
        .for('update')
        .limit(1);
      if (!existing[0]) {
        throw new AppError(ErrorCode.Conflict, 'This session has no transcript to restore into.');
      }
      const transcriptId = existing[0].id;
      await tx.delete(transcriptSegments).where(eq(transcriptSegments.transcriptId, transcriptId));
      await tx.delete(speakers).where(eq(speakers.voiceSessionId, input.sessionId));
      // Speakers carry both the provider label and any display name the user
      // set, so a restore brings back the names as well as the wording.
      const speakerRows = new Map<string, { label: string; displayName: string | null }>();
      for (const segment of payload.segments) {
        if (!segment.speakerId || speakerRows.has(segment.speakerId)) continue;
        speakerRows.set(segment.speakerId, {
          label: segment.speakerLabel ?? `speaker_${speakerRows.size + 1}`,
          displayName: segment.speakerName,
        });
      }
      for (const [index, [speakerId, speaker]] of [...speakerRows.entries()].entries()) {
        await tx.insert(speakers).values({
          id: speakerId,
          voiceSessionId: input.sessionId,
          providerLabel: speaker.label,
          displayName: speaker.displayName,
          sortOrder: index,
        });
      }
      if (payload.segments.length > 0) {
        await tx.insert(transcriptSegments).values(
          payload.segments.map((segment) => ({
            id: segment.id,
            transcriptId,
            speakerId: segment.speakerId,
            seq: segment.seq,
            startMs: segment.startMs,
            endMs: segment.endMs,
            text: segment.text,
          })),
        );
      }
      const next = await tx
        .update(transcripts)
        .set({ revision: sql`${transcripts.revision} + 1`, language: payload.language, updatedAt: new Date() })
        .where(eq(transcripts.id, transcriptId))
        .returning({ revision: transcripts.revision });
      await captureVersion(tx, {
        workspaceId: input.workspaceId,
        voiceSessionId: input.sessionId,
        kind: 'transcript',
        source: 'restored',
      });
      return next[0]!.revision;
    }

    if (version.kind === 'note') {
      const payload = version.payload as NoteVersionPayload;
      const projections = projectNote(payload.blocks);
      const next = await tx
        .update(notes)
        .set({
          title: payload.title,
          blocks: payload.blocks,
          markdown: projections.markdown,
          plaintext: projections.plaintext,
          version: sql`${notes.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(eq(notes.voiceSessionId, input.sessionId), eq(notes.workspaceId, input.workspaceId)),
        )
        .returning({ version: notes.version });
      if (!next[0]) {
        throw new AppError(ErrorCode.Conflict, 'This session has no note to restore into.');
      }
      await captureVersion(tx, {
        workspaceId: input.workspaceId,
        voiceSessionId: input.sessionId,
        kind: 'note',
        source: 'restored',
      });
      return next[0].version;
    }

    if (version.kind === 'imgsummary') {
      const payload = version.payload as ImageSummaryVersionPayload;
      const next = await tx
        .insert(imageSummaries)
        .values({
          id: newId(),
          voiceSessionId: input.sessionId,
          workspaceId: input.workspaceId,
          poster: payload,
          revision: 1,
        })
        .onConflictDoUpdate({
          target: imageSummaries.voiceSessionId,
          set: {
            poster: payload,
            revision: sql`${imageSummaries.revision} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning({ revision: imageSummaries.revision });
      await captureVersion(tx, {
        workspaceId: input.workspaceId,
        voiceSessionId: input.sessionId,
        kind: 'imgsummary',
        source: 'restored',
      });
      return next[0]!.revision;
    }

    const payload = version.payload as MindMapVersionPayload;
    const next = await tx
      .insert(mindMaps)
      .values({
        id: newId(),
        voiceSessionId: input.sessionId,
        workspaceId: input.workspaceId,
        root: payload.root as unknown as Record<string, unknown>,
        revision: 1,
      })
      .onConflictDoUpdate({
        target: mindMaps.voiceSessionId,
        set: {
          root: payload.root as unknown as Record<string, unknown>,
          revision: sql`${mindMaps.revision} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ revision: mindMaps.revision });
    await captureVersion(tx, {
      workspaceId: input.workspaceId,
      voiceSessionId: input.sessionId,
      kind: 'mindmap',
      source: 'restored',
    });
    return next[0]!.revision;
  });

  // Neither the mind map nor the poster is searchable content, so a restore of
  // either skips the discovery reindex the transcript and note need.
  if (version.kind !== 'mindmap' && version.kind !== 'imgsummary') {
    await reindexSession(deps.db, input.sessionId, input.workspaceId);
  }
  return { kind: version.kind, revision };
}
