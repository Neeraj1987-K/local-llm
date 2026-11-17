import { indexing } from "../config";

/** Split text into overlapping chunks, preferring to break on whitespace. */
export function chunkText(text: string, size = indexing.chunkSize, overlap = indexing.overlap): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  const out: string[] = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(i + size, clean.length);
    if (end < clean.length) {
      const brk = Math.max(clean.lastIndexOf("\n", end), clean.lastIndexOf(" ", end));
      if (brk > i + size * 0.6) end = brk;
    }
    const piece = clean.slice(i, end).trim();
    if (piece) out.push(piece);
    if (end >= clean.length) break;
    i = Math.max(end - overlap, i + 1);
  }
  return out;
}