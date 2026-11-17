import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { paths, fileTypes } from "../config";

/** Recursively list supported files. Symlinks are ignored on purpose. */
export async function listFiles(dir = paths.data): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else if (e.isFile() && fileTypes.all.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out.sort();
}

export async function fileHash(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const block of createReadStream(file)) h.update(block);
  return h.digest("hex");
}

export const hashBuffer = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Strip an uploaded name down to safe characters (no path traversal possible). */
export function safeFileName(original: string) {
  const ext = path.extname(original).toLowerCase();
  const base =
    path
      .basename(original, path.extname(original))
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 80) || "file";
  return { base, ext };
}

/** Check the real content of an upload, not just its extension. */
export function sniffOk(buf: Buffer, ext: string): boolean {
  if (buf.length === 0) return false;
  const starts = (sig: number[], at = 0) => sig.every((b, i) => buf[at + i] === b);
  switch (ext) {
    case ".pdf":
      return buf.subarray(0, 5).toString("latin1") === "%PDF-";
    case ".png":
      return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case ".jpg":
    case ".jpeg":
      return starts([0xff, 0xd8, 0xff]);
    case ".bmp":
      return starts([0x42, 0x4d]);
    case ".webp":
      return buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP";
    default: // text types: reject binary data
      return !buf.subarray(0, 8192).includes(0);
  }
}