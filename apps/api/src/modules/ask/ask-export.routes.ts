import { z } from 'zod';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { AppError, ErrorCode, projectNote, type NoteBlock } from '@voicenotes/domain';
import type { AppDeps } from '../../app-deps.js';
import { parseBody } from '../../lib/parse.js';
import { renderNoteDocx } from '../exports/note-docx.js';
import { renderNoteHtml } from '../exports/note-html.js';
import { renderNotePdf } from '../exports/note-pdf.js';
import { safeFileName, sendExportFile } from '../exports/export.routes.js';

/** Chat exports use the note/transcript formats minus subtitles: a Q&A log has
 * no timings to caption. */
const CHAT_EXPORT_FORMATS = ['md', 'txt', 'pdf', 'docx', 'html'] as const;
type ChatExportFormat = (typeof CHAT_EXPORT_FORMATS)[number];

/** The transcript exporter caps attachments at 80 chars; blocks cap at 4000. */
const MAX_MESSAGES = 200;
const MAX_MESSAGE_CHARS = 20_000;
const MAX_TOTAL_CHARS = 200_000;
const MAX_BLOCK_CHARS = 3_000;

const ChatExportSchema = z.object({
  title: z.string().max(200).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().min(1).max(MAX_MESSAGE_CHARS),
        /** Human-readable citation labels ("[1] 摘要 · 周会"), kept as a list. */
        sources: z.array(z.string().max(300)).max(24).optional(),
      }),
    )
    .min(1)
    .max(MAX_MESSAGES),
});

function isChatExportFormat(value: unknown): value is ChatExportFormat {
  return typeof value === 'string' && (CHAT_EXPORT_FORMATS as readonly string[]).includes(value);
}

/** Splits one message into paragraphs/bullets the renderers understand. */
function messageBlocks(message: z.infer<typeof ChatExportSchema>['messages'][number]): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  for (const line of message.text.split('\n')) {
    const text = line.trim();
    if (text === '') continue;
    const bullet = /^[-*•]\s+(.*)$/.exec(text);
    const value = (bullet?.[1] ?? text).slice(0, MAX_BLOCK_CHARS);
    blocks.push({ type: bullet ? 'bullet' : 'paragraph', text: value });
  }
  if (message.sources && message.sources.length > 0) {
    blocks.push({ type: 'heading', level: 3, text: 'Sources' });
    for (const source of message.sources) {
      blocks.push({ type: 'bullet', text: source.slice(0, MAX_BLOCK_CHARS) });
    }
  }
  return blocks;
}

/** Q&A pairs numbered per role, so a lost citation cannot renumber the log. */
function conversationBlocks(
  messages: z.infer<typeof ChatExportSchema>['messages'],
): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let questions = 0;
  let answers = 0;
  for (const message of messages) {
    const label =
      message.role === 'user' ? `Q${(questions += 1)}` : `A${(answers += 1)}`;
    blocks.push({ type: 'heading', level: 2, text: label });
    blocks.push(...messageBlocks(message));
  }
  return blocks;
}

/** Markdown output mirrors the transcript export: a title, then the blocks. */
function blocksToMarkdown(title: string, blocks: NoteBlock[]): string {
  const lines: string[] = [`# ${title}`, ''];
  for (const block of blocks) {
    if (block.type === 'heading') {
      lines.push(`${'#'.repeat(block.level ?? 2)} ${block.text}`, '');
    } else if (block.type === 'bullet') {
      lines.push(`- ${block.text}`);
    } else {
      lines.push(block.text, '');
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Export the Ask conversation as a document. The chat lives in the browser, so
 * the client posts it back; nothing is read from the database and the input is
 * capped. Formats match the transcript export minus subtitles.
 */
export function registerAskExportRoutes(app: FastifyInstance, deps: AppDeps): void {
  void deps;

  app.post('/api/ask/export', { preHandler: app.requireAuth }, async (request, reply: FastifyReply) => {
    const format = (request.query as { format?: string }).format;
    if (!isChatExportFormat(format)) {
      throw new AppError(ErrorCode.ValidationError, 'Choose a valid export format.');
    }
    const body = parseBody(request.body, ChatExportSchema);
    const totalChars = body.messages.reduce((sum, message) => sum + message.text.length, 0);
    if (totalChars > MAX_TOTAL_CHARS) {
      throw new AppError(ErrorCode.ValidationError, 'This conversation is too long to export.');
    }

    const title = (body.title?.trim() || 'Ask').slice(0, 80);
    const blocks = conversationBlocks(body.messages);
    const fileName = safeFileName(title, format);

    if (format === 'md') {
      return sendExportFile(reply, blocksToMarkdown(title, blocks), fileName);
    }
    if (format === 'txt') {
      // The blocks carry the Q&A log only; the title heads the plain text file.
      const plaintext = `${title}\n\n${projectNote(blocks).plaintext}`;
      return sendExportFile(reply, plaintext, fileName, 'text/plain; charset=utf-8');
    }
    if (format === 'html') {
      const html = renderNoteHtml({
        sessionTitle: title,
        noteTitle: title,
        blocks,
        transcript: null,
        exportedAt: new Date(),
      });
      return sendExportFile(reply, html, fileName, 'text/html; charset=utf-8');
    }

    const bytes = format === 'pdf' ? await renderNotePdf(title, blocks) : await renderNoteDocx(title, blocks);
    reply.header(
      'content-type',
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    reply.header(
      'content-disposition',
      `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    return reply.send(bytes);
  });
}
