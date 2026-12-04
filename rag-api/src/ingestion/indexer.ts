import fs from "node:fs/promises";
import path from "node:path";
import { paths, indexing, embedding } from "../config";
import type { Chunk, Index } from "../types";
import { listFiles, fileHash } from "./files";
import { chunkText } from "./chunker";
import { readText } from "./readers";
import { ocrAvailable } from "./readers/ocr";
import { embedDocuments } from "../rag/embeddings";
import { store, swapIndex, readCache, writeCache } from "../rag/store";
import { inferJurisdiction } from "../rag/jurisdiction";

/** Fingerprint of everything that affects the index. If it changes, we rebuild. */
async function signature(files: string[]): Promise<string> {
  const parts: [string, number, number][] = [];
  for (const f of files) {
    const s = await fs.stat(f);
    parts.push([f, s.size, Math.floor(s.mtimeMs / 1000)]);
  }
  return JSON.stringify({
    parts,
    settings: [indexing.chunkSize, indexing.overlap, indexing.ocrDpi, indexing.ocrLang, embedding.model, ocrAvailable(), "jurisdiction-v1"],
  });
}

async function buildIndex(files: string[]): Promise<Index> {
  const chunks: Chunk[] = [];
  const seen = new Set<string>();
  const empty: string[] = [];
  let n = 0;

  for (const file of files) {
    n++;
    const digest = await fileHash(file);
    if (seen.has(digest)) continue; // skip duplicate content
    seen.add(digest);
    console.log(`[${n}/${files.length}] ${path.basename(file)}`);
    const pieces = chunkText(await readText(file, digest));
    if (!pieces.length) { empty.push(path.basename(file)); continue; }
    const relativeFile = path.relative(paths.data, file);
    for (const text of pieces) chunks.push({ file: relativeFile, text, ...inferJurisdiction(relativeFile, text) });
  }
  if (empty.length) console.warn(`WARNING: no text could be read from ${empty.length} file(s):`, empty.slice(0, 15));
  if (!chunks.length) throw new Error("No text found in any file.");

  const vectors = await embedDocuments(
    chunks.map((c) => c.text),
    (done, total) => console.log(`Embedding ${done}/${total}`)
  );
  const dim = vectors[0].length;
  const vecs = new Float32Array(chunks.length * dim);
  vectors.forEach((v, i) => vecs.set(v, i * dim));
  return { chunks, vecs, dim };
}

/** Use the disk cache if nothing changed, otherwise rebuild and save. */
export async function loadOrBuildIndex(force = false): Promise<Index> {
  const files = await listFiles();
  if (!files.length) throw new Error(`No supported files found in ${paths.data}/`);
  const sig = await signature(files);

  if (!force) {
    const cached = await readCache(sig);
    if (cached) {
      console.log(`Loaded index from cache (${cached.chunks.length} chunks)`);
      return cached;
    }
  }
  const built = await buildIndex(files);
  await writeCache(sig, built);
  return built;
}

/** Rebuild in the background and swap the new index in atomically. */
export async function reindex(force = false): Promise<void> {
  if (store.indexing) return;
  store.indexing = true;
  store.lastError = null;
  try {
    swapIndex(await loadOrBuildIndex(force));
  } catch (e: any) {
    store.lastError = String(e?.message ?? e);
    console.error("Indexing failed:", store.lastError);
  } finally {
    store.indexing = false;
  }
}