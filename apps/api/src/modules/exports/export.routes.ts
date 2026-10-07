import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { AppError, ErrorCode, type NoteBlock } from '@voicenotes/domain';
import {
  notes,
  recordings,
  speakers as speakersTable,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import type { AppDeps } from '../../app-deps.js';
import { renderNotePdf } from './note-pdf.js';
import { renderNoteDocx } from './note-docx.js';

function safeFileName(title: string, extension: string): string {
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

async function loadOwnedTranscriptText(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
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
    return `[${clock}] ${segment.speaker ?? segment.speakerLabel ?? 'speaker'}: ${segment.text}`;
  });
  return { sessionTitle: session.sessionTitle, text: lines.join('\n\n') };
}

function sendText(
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
    '/api/sessions/:id/export/note.md',
    { preHandler: app.requireAuth },
    async (request, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const note = await loadOwnedSessionNote(db, id, workspaceId);
      if (!note) throw new AppError(ErrorCode.NotFound, 'Note not available for export.');
      return sendText(reply, note.markdown, safeFileName(note.noteTitle, 'md'));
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
      return sendText(reply, transcript.text, safeFileName(transcript.sessionTitle, 'txt'), 'text/plain; charset=utf-8');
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


  function escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  void recordings;
}
