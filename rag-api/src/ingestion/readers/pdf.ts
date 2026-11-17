import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { indexing } from "../../config";
import { ocrAvailable, ocrImage } from "./ocr";

/** Extract text page by page; OCR any page that has (almost) no text layer. */
export async function readPdf(file: string): Promise<string> {
  const data = new Uint8Array(await fs.readFile(file));
  // isEvalSupported:false hardens pdf.js against malicious PDFs
  const pdf = await getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
  const pages: string[] = [];
  let scanned = 0;
  try {
    const total = Math.min(pdf.numPages, indexing.maxPdfPages);
    for (let n = 1; n <= total; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      let text = tc.items.map((it: any) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : "")).join("");

      if (text.trim().length < indexing.minTextPerPage && ocrAvailable()) {
        const viewport = page.getViewport({ scale: indexing.ocrDpi / 72 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext("2d") as any, viewport }).promise;
        text = await ocrImage(canvas.toBuffer("image/png"));
        scanned++;
      }
      pages.push(text);
      page.cleanup();
    }
    if (scanned) console.log(`  OCR used on ${scanned}/${total} pages: ${path.basename(file)}`);
  } finally {
    await pdf.destroy();
  }
  return pages.join("\n");
}