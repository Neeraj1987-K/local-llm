import { indexing } from "../config";

export type TextChunk = { text: string; heading?: string; page?: number };

function splitLongParagraph(text: string, size: number, overlap: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + size * 0.6) end = boundary;
    }
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

/** Split on headings and paragraphs first; overlap is used only inside oversized paragraphs. */
export function chunkText(text: string, size = indexing.chunkSize, overlap = indexing.overlap): TextChunk[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/^[\t\n ]+|[\t\n ]+$/g, "");
  const pages = clean.split("\f");
  const out: TextChunk[] = [];
  let heading = "";

  pages.forEach((pageText, pageIndex) => {
    const page = pages.length > 1 ? pageIndex + 1 : undefined;
    const paragraphs: string[] = [];
    let current = "";
    const flushParagraph = () => {
      const value = current.trim();
      if (value) paragraphs.push(value);
      current = "";
    };

    for (const line of pageText.split("\n")) {
      const title = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1];
      if (title) {
        flushParagraph();
        paragraphs.push(`\u0000HEADING:${title.trim()}`);
      } else if (line.trim()) {
        current += `${current ? "\n" : ""}${line.trim()}`;
      } else {
        flushParagraph();
      }
    }
    flushParagraph();

    let pending = "";
    let pendingPage: number | undefined;
    const flushPending = () => {
      if (!pending) return;
      const context = [heading && `Section: ${heading}`, page && `Page: ${page}`]
        .filter(Boolean)
        .join(" | ");
      out.push({
        text: `${context ? `[${context}]\n` : ""}${pending}`,
        ...(heading ? { heading } : {}),
        ...(pendingPage ? { page: pendingPage } : {}),
      });
      pending = "";
      pendingPage = undefined;
    };

    for (const paragraph of paragraphs) {
      if (paragraph.startsWith("\u0000HEADING:")) {
        flushPending();
        heading = paragraph.slice("\u0000HEADING:".length);
        continue;
      }
      if (paragraph.length > size) {
        flushPending();
        for (const part of splitLongParagraph(paragraph, size, overlap)) {
          const context = [heading && `Section: ${heading}`, page && `Page: ${page}`]
            .filter(Boolean)
            .join(" | ");
          out.push({
            text: `${context ? `[${context}]\n` : ""}${part}`,
            ...(heading ? { heading } : {}),
            ...(page ? { page } : {}),
          });
        }
        continue;
      }
      if (pending && pending.length + paragraph.length + 2 > size) flushPending();
      if (!pending) pendingPage = page;
      pending = pending ? `${pending}\n\n${paragraph}` : paragraph;
    }
    flushPending();
  });

  return out;
}
