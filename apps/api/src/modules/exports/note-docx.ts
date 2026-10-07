import { Document, HeadingLevel, Packer, Paragraph } from 'docx';
import type { NoteBlock } from '@voicenotes/domain';

/** Render the current saved note as a native Word document (.docx). */
export async function renderNoteDocx(title: string, blocks: NoteBlock[]): Promise<Buffer> {
  const children = [
    new Paragraph({ text: title, heading: HeadingLevel.TITLE, spacing: { after: 240 } }),
    ...blocks.map((block) => {
      if (block.type === 'heading') {
        const heading = block.level === 1
          ? HeadingLevel.HEADING_1
          : block.level === 3
            ? HeadingLevel.HEADING_3
            : HeadingLevel.HEADING_2;
        return new Paragraph({ text: block.text, heading, spacing: { before: 180, after: 100 } });
      }
      if (block.type === 'bullet') {
        return new Paragraph({ text: block.text, bullet: { level: 0 }, spacing: { after: 80 } });
      }
      return new Paragraph({ text: block.text, spacing: { after: 120 } });
    }),
  ];

  const document = new Document({
    creator: 'Voice Notes',
    title,
    sections: [{ properties: {}, children }],
  });
  return Packer.toBuffer(document);
}
