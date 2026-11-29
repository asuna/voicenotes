import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { AppError, ErrorCode, projectNote, type NoteBlock } from '@voicenotes/domain';
import {
  notes,
  recordings,
  speakers as speakersTable,
  tags,
  transcriptSegments,
  transcripts,
  voiceSessionTags,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import type { AppDeps } from '../../app-deps.js';
import { renderNotePdf } from './note-pdf.js';
import { renderNoteDocx } from './note-docx.js';
import { renderNoteHtml } from './note-html.js';

export function safeFileName(title: string, extension: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'voice-notes'}.${extension}`;
}

async function loadOwnedSessionNote(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
): Promise<{ sessionTitle: string; noteTitle: string; markdown: string; blocks: unknown } | null> {
  const rows = await db
    .select({
      sessionTitle: voiceSessions.title,
      deletedAt: voiceSessions.deletedAt,
      noteTitle: notes.title,
      markdown: notes.markdown,
      blocks: notes.blocks,
    })
    .from(voiceSessions)
    .leftJoin(notes, eq(notes.voiceSessionId, voiceSessions.id))
    .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  const row = rows[0];
  if (!row || row.deletedAt !== null || row.noteTitle === null || row.markdown === null) return null;
  return {
    sessionTitle: row.sessionTitle,
    markdown: row.markdown,
    noteTitle: row.noteTitle,
    blocks: row.blocks,
  };
}

async function loadOwnedTranscriptSrt(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
): Promise<{ sessionTitle: string; text: string } | null> {
  const rows = await db
    .select({ sessionTitle: voiceSessions.title, deletedAt: voiceSessions.deletedAt })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  const session = rows[0];
  if (!session || session.deletedAt !== null) return null;

  const transcriptRows = await db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  if (!transcriptRows[0]) return null;

  const segments = await db
    .select({
      startMs: transcriptSegments.startMs,
      endMs: transcriptSegments.endMs,
      text: transcriptSegments.text,
      speaker: speakersTable.displayName,
      speakerLabel: speakersTable.providerLabel,
    })
    .from(transcriptSegments)
    .leftJoin(speakersTable, eq(speakersTable.id, transcriptSegments.speakerId))
    .where(eq(transcriptSegments.transcriptId, transcriptRows[0].id))
    .orderBy(transcriptSegments.seq);
  if (segments.length === 0) return null;

  const timestamp = (milliseconds: number) => {
    const total = Math.max(0, Math.floor(milliseconds));
    const hours = Math.floor(total / 3_600_000);
    const minutes = Math.floor((total % 3_600_000) / 60_000);
    const seconds = Math.floor((total % 60_000) / 1_000);
    const millis = total % 1_000;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
  };
  const cues = segments.map((segment, index) => {
    const speaker = segment.speaker ?? segment.speakerLabel;
    const text = speaker ? `${speaker}: ${segment.text}` : segment.text;
    return `${index + 1}\n${timestamp(segment.startMs)} --> ${timestamp(Math.max(segment.startMs, segment.endMs))}\n${text}`;
  });
  return { sessionTitle: session.sessionTitle, text: `${cues.join('\n\n')}\n` };
}

async function loadOwnedTranscriptText(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
  includeTimestamps = true,
): Promise<{ sessionTitle: string; text: string } | null> {
  const rows = await db
    .select({ deletedAt: voiceSessions.deletedAt, sessionTitle: voiceSessions.title })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  const session = rows[0];
  if (!session || session.deletedAt !== null) return null;

  const transcriptRows = await db
    .select({ id: transcripts.id, language: transcripts.language })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  if (!transcriptRows[0]) return null;
  const segments = await db
    .select({
      startMs: transcriptSegments.startMs,
      text: transcriptSegments.text,
      speaker: speakersTable.displayName,
      speakerLabel: speakersTable.providerLabel,
    })
    .from(transcriptSegments)
    .leftJoin(speakersTable, eq(speakersTable.id, transcriptSegments.speakerId))
    .where(eq(transcriptSegments.transcriptId, transcriptRows[0].id))
    .orderBy(transcriptSegments.seq);
  if (segments.length === 0) return null;

  const lines = segments.map((segment) => {
    const clock = `${Math.floor(segment.startMs / 60000)}:${String(Math.floor((segment.startMs % 60000) / 1000)).padStart(2, '0')}`;
    const speaker = segment.speaker ?? segment.speakerLabel ?? 'speaker';
    return includeTimestamps ? `[${clock}] ${speaker}: ${segment.text}` : `${speaker}: ${segment.text}`;
  });
  return { sessionTitle: session.sessionTitle, text: lines.join('\n\n') };
}

/** Structured shape for the JSON export: times in milliseconds, names resolved. */
async function loadOwnedTranscriptSegments(
  db: Db,
  voiceSessionId: string,
): Promise<Array<{ startMs: number; endMs: number; speaker: string | null; text: string }> | null> {
  const transcriptRows = await db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  if (!transcriptRows[0]) return null;

  const segments = await db
    .select({
      startMs: transcriptSegments.startMs,
      endMs: transcriptSegments.endMs,
      text: transcriptSegments.text,
      speaker: speakersTable.displayName,
      speakerLabel: speakersTable.providerLabel,
    })
    .from(transcriptSegments)
    .leftJoin(speakersTable, eq(speakersTable.id, transcriptSegments.speakerId))
    .where(eq(transcriptSegments.transcriptId, transcriptRows[0].id))
    .orderBy(transcriptSegments.seq);

  return segments.map((segment) => ({
    startMs: segment.startMs,
    endMs: segment.endMs,
    speaker: segment.speaker ?? segment.speakerLabel ?? null,
    text: segment.text,
  }));
}

export function sendExportFile(
  reply: FastifyReply,
  content: string,
  fileName: string,
  contentType = 'text/markdown; charset=utf-8',
): FastifyReply {
  reply.header('content-type', contentType);
  reply.header('content-disposition', `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  return reply.send(content);
}

/**
 * Exports read the CURRENT saved versions only — unsaved editor state and old
 * previews cannot pollute output. Recycle-bin/unauthorized sessions 404.
 */
export function registerExportRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  app.get(
    '/api/sessions/:id/export',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const query = request.query as { format?: string; content?: string; timestamps?: string };
      const format = query.format;
      const content = query.content;
      if (
        !['md', 'txt', 'pdf', 'docx', 'html', 'srt'].includes(format ?? '') ||
        !['note', 'transcript', 'both'].includes(content ?? '')
      ) {
        throw new AppError(ErrorCode.ValidationError, 'Choose a valid export format and content.');
      }

      const workspaceId = request.workspaceContext!.workspaceId;
      const wantsNote = content === 'note' || content === 'both';
      const wantsTranscript = content === 'transcript' || content === 'both';
      const includeTimestamps = query.timestamps === 'true' || query.timestamps === '1';
      const note = wantsNote ? await loadOwnedSessionNote(db, id, workspaceId) : null;
      const transcript = wantsTranscript ? await loadOwnedTranscriptText(db, id, workspaceId, includeTimestamps) : null;
      if ((wantsNote && !note) || (wantsTranscript && !transcript)) {
        throw new AppError(ErrorCode.NotFound, 'Selected content is not available for export.');
      }
      if (format === 'srt') {
        const subtitle = wantsTranscript ? await loadOwnedTranscriptSrt(db, id, workspaceId) : null;
        if (!subtitle) throw new AppError(ErrorCode.NotFound, 'Transcript not available for export.');
        return sendExportFile(reply, subtitle.text, safeFileName(subtitle.sessionTitle, 'srt'), 'application/x-subrip; charset=utf-8');
      }

      const title = note?.noteTitle ?? transcript!.sessionTitle;
      const filename = safeFileName(title, format!);
      const transcriptHeading: NoteBlock = { type: 'heading', level: 1, text: 'Transcript' };
      const transcriptBlocks: NoteBlock[] = transcript
        ? [transcriptHeading, ...transcript.text.split('\n\n').map((text) => ({ type: 'paragraph' as const, text }))]
        : [];
      const blocks: NoteBlock[] = [...(note ? note.blocks as NoteBlock[] : []), ...transcriptBlocks];

      if (format === 'md') {
        const sections = [
          note ? `# ${note.noteTitle}\n\n${note.markdown}` : '',
          transcript ? `## Transcript\n\n${transcript.text}` : '',
        ].filter(Boolean);
        return sendExportFile(reply, sections.join('\n\n'), filename);
      }
      if (format === 'txt') {
        const sections = [
          note ? `${note.noteTitle}\n\n${projectNote(note.blocks as NoteBlock[]).plaintext}` : '',
          transcript ? `Transcript\n\n${transcript.text}` : '',
        ].filter(Boolean);
        return sendExportFile(reply, sections.join('\n\n'), filename, 'text/plain; charset=utf-8');
      }

      if (format === 'html') {
        const html = renderNoteHtml({
          sessionTitle: transcript?.sessionTitle ?? title,
          noteTitle: note?.noteTitle ?? null,
          blocks: note ? (note.blocks as NoteBlock[]) : [],
          transcript: transcript?.text ?? null,
          exportedAt: new Date(),
        });
        return sendExportFile(reply, html, filename, 'text/html; charset=utf-8');
      }

      const bytes = format === 'pdf'
        ? await renderNotePdf(title, blocks)
        : await renderNoteDocx(title, blocks);
      const contentType = format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      reply.header('content-type', contentType);
      reply.header(
        'content-disposition',
        `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      return reply.send(bytes);
    },
  );

  app.get(
    '/api/sessions/:id/export/note.md',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const note = await loadOwnedSessionNote(db, id, workspaceId);
      if (!note) throw new AppError(ErrorCode.NotFound, 'Note not available for export.');
      return sendExportFile(reply, note.markdown, safeFileName(note.noteTitle, 'md'));
    },
  );

  app.get(
    '/api/sessions/:id/export/transcript.txt',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const transcript = await loadOwnedTranscriptText(db, id, workspaceId);
      if (!transcript) throw new AppError(ErrorCode.NotFound, 'Transcript not available for export.');
      return sendExportFile(reply, transcript.text, safeFileName(transcript.sessionTitle, 'txt'), 'text/plain; charset=utf-8');
    },
  );

  // PDF: rendered server-side with pdfkit (embedded Noto Sans SC subset
  // fonts) so browsers download a real, print-ready .pdf file.
  app.get(
    '/api/sessions/:id/export/note.pdf',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const note = await loadOwnedSessionNote(db, id, workspaceId);
      if (!note) throw new AppError(ErrorCode.NotFound, 'Note not available for export.');
      const pdf = await renderNotePdf(note.noteTitle, note.blocks as NoteBlock[]);
      const fileName = safeFileName(note.noteTitle, 'pdf');
      reply.header('content-type', 'application/pdf');
      reply.header(
        'content-disposition',
        `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return reply.send(pdf);
    },
  );
  app.get(
    '/api/sessions/:id/export/note.docx',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const note = await loadOwnedSessionNote(db, id, workspaceId);
      if (!note) throw new AppError(ErrorCode.NotFound, 'Note not available for export.');
      const docx = await renderNoteDocx(note.noteTitle, note.blocks as NoteBlock[]);
      const fileName = safeFileName(note.noteTitle, 'docx');
      reply.header('content-type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      reply.header(
        'content-disposition',
        `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return reply.send(docx);
    },
  );


  /**
   * Structured export: session metadata, the saved note and the transcript as
   * JSON. No audio and no media URLs — this is the text record, meant for
   * scripts, backups and re-import.
   */
  app.get(
    '/api/sessions/:id/export/session.json',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;

      const rows = await db
        .select({
          id: voiceSessions.id,
          title: voiceSessions.title,
          createdAt: voiceSessions.createdAt,
          transcriptLanguage: voiceSessions.transcriptLanguage,
          noteLanguage: voiceSessions.noteLanguage,
          deletedAt: voiceSessions.deletedAt,
        })
        .from(voiceSessions)
        .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId)))
        .limit(1);
      const session = rows[0];
      if (!session || session.deletedAt !== null) {
        throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
      }

      const [note, transcript, tagRows] = await Promise.all([
        loadOwnedSessionNote(db, id, workspaceId),
        loadOwnedTranscriptSegments(db, id),
        db
          .select({ name: tags.name })
          .from(voiceSessionTags)
          .innerJoin(tags, eq(tags.id, voiceSessionTags.tagId))
          .where(eq(voiceSessionTags.voiceSessionId, id))
          .orderBy(asc(tags.name)),
      ]);

      const payload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        session: {
          id: session.id,
          title: session.title,
          createdAt: session.createdAt.toISOString(),
          transcriptLanguage: session.transcriptLanguage,
          noteLanguage: session.noteLanguage,
          tags: tagRows.map((row) => row.name),
        },
        note: note ? { title: note.noteTitle, markdown: note.markdown, blocks: note.blocks } : null,
        transcript: transcript ? { segments: transcript } : null,
      };

      const fileName = safeFileName(note?.noteTitle ?? session.title, 'json');
      reply.header('content-type', 'application/json; charset=utf-8');
      reply.header(
        'content-disposition',
        `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return reply.send(`${JSON.stringify(payload, null, 2)}\n`);
    },
  );

  function escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  void recordings;
}
