import fs from "node:fs/promises";
import { paths } from "../src/config";
import { loadOrBuildIndex } from "../src/ingestion/indexer";
import { terminateOcr } from "../src/ingestion/readers/ocr";

// Usage: npm run ingest            (uses cache if nothing changed)
//        npm run ingest -- --force (rebuild everything)
const force = process.argv.includes("--force");

try {
  await fs.mkdir(paths.data, { recursive: true });
  const idx = await loadOrBuildIndex(force);
  console.log(`Done: ${idx.chunks.length} chunks (dimension ${idx.dim})`);
} catch (e: any) {
  console.error("Ingest failed:", e?.message ?? e);
  process.exitCode = 1;
} finally {
  try {
    await terminateOcr();
  } catch (e) {
    console.error("Failed to stop OCR:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}