import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { paths, fileTypes } from "../../config";
import { readPdf } from "./pdf";
import { ocrAvailable, ocrImage } from "./ocr";

/**
 * Extract text from any supported file. Results are cached by content hash, and the cache
 * key records whether OCR was on, so adding OCR later re-reads scanned files.
 */
export async function readText(file: string, digest: string): Promise<string> {
  await fs.mkdir(paths.textCache, { recursive: true });
  const cachePath = path.join(paths.textCache, `${digest}.${ocrAvailable() ? "ocr" : "noocr"}.v2.txt`);
  if (existsSync(cachePath)) return fs.readFile(cachePath, "utf8");

  const ext = path.extname(file).toLowerCase();
  let text = "";
  if (ext === ".pdf") text = await readPdf(file);
  else if (fileTypes.image.includes(ext)) text = ocrAvailable() ? await ocrImage(await fs.readFile(file)) : "";
  else text = await fs.readFile(file, "utf8");

  if (text.trim()) await fs.writeFile(cachePath, text, "utf8");
  return text;
}