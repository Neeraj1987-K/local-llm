import { existsSync } from "node:fs";
import path from "node:path";
import { createWorker, type Worker } from "tesseract.js";
import { paths, indexing } from "../../config";

let available: boolean | null = null;

/** True only if every OCR language file exists locally (no network needed). */
export function ocrAvailable(): boolean {
  if (available === null) {
    available = indexing.ocrLang.split("+").every((l) => existsSync(path.join(paths.tessdata, `${l}.traineddata`)));
    if (!available) console.warn(`OCR disabled: put ${indexing.ocrLang}.traineddata in ${paths.tessdata}/`);
  }
  return available;
}

let workerPromise: Promise<Worker> | null = null;

export async function ocrImage(img: Buffer): Promise<string> {
  workerPromise ??= createWorker(indexing.ocrLang, 1, {
    langPath: paths.tessdata,
    gzip: false,
    cacheMethod: "none",
  });
  const worker = await workerPromise;
  const { data } = await worker.recognize(img);
  return data.text;
}

export async function terminateOcr(): Promise<void> {
  if (workerPromise) {
    const w = await workerPromise;
    await w.terminate();
    workerPromise = null;
  }
}