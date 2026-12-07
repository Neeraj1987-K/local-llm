import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { embedding, paths } from "../config";
import type { Index } from "../types";
import { buildBm25, type Bm25 } from "./bm25";

/** The one place that holds the live index and indexing status. */
export const store = {
  index: {
    chunks: [],
    vecs: new Float32Array(0),
    dim: 0,
    documents: [],
    documentVecs: new Float32Array(0),
  } as Index,
  bm25: null as Bm25 | null,
  documentBm25: null as Bm25 | null,
  indexing: false,
  lastError: null as string | null,
  lastIndexed: null as number | null,
  indexVersion: "",
};

export const isReady = () =>
  store.index.chunks.length > 0 &&
  store.index.dim > 0 &&
  store.index.vecs.length === store.index.chunks.length * store.index.dim &&
  store.index.documents.length > 0 &&
  store.index.documentVecs.length === store.index.documents.length * store.index.dim;

/** Replace the index in one synchronous step so queries never see a half-built one. */
export function swapIndex(idx: Index) {
  store.bm25 = buildBm25(idx.chunks.map((c) => c.text)); // rebuilt in memory on every load; cheap
  store.documentBm25 = buildBm25(idx.documents.map((document) => document.text));
  const hash = createHash("sha256").update(embedding.model);
  for (const chunk of idx.chunks) hash.update(chunk.file).update("\0").update(chunk.text).update("\0")
    .update(chunk.jurisdiction).update("\0").update(chunk.states.join("|")).update("\0")
    .update(chunk.heading ?? "").update("\0").update(chunk.page?.toString() ?? "").update("\0")
    .update(chunk.title ?? "").update("\0").update(chunk.documentType ?? "").update("\0")
    .update(chunk.documentDate ?? "").update("\0");
  for (const document of idx.documents) hash.update(document.file).update("\0").update(document.text).update("\0");
  store.indexVersion = hash.digest("hex");
  store.index = idx;
  store.lastIndexed = Date.now();
}

export async function readCache(sig: string): Promise<Index | null> {
  try {
    const meta = JSON.parse(await fs.readFile(paths.cacheMeta, "utf8"));
    if (meta.sig !== sig) return null;
    const buf = await fs.readFile(paths.cacheVecs);
    const allVecs = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    if (
      !Array.isArray(meta.chunks) ||
      !Array.isArray(meta.documents) ||
      !Number.isInteger(meta.dim) ||
      meta.dim < 1 ||
      !meta.chunks.length ||
      !meta.documents.length
    ) return null;
    const chunkVectorCount = meta.chunks.length * meta.dim;
    const documentVectorCount = meta.documents.length * meta.dim;
    if (
      allVecs.length !== chunkVectorCount + documentVectorCount
    ) return null;
    const vecs = allVecs.slice(0, chunkVectorCount);
    const documentVecs = allVecs.slice(chunkVectorCount);
    return { chunks: meta.chunks, vecs, dim: meta.dim, documents: meta.documents, documentVecs };
  } catch {
    return null; // missing or corrupt cache: just rebuild
  }
}

export async function writeCache(sig: string, idx: Index): Promise<void> {
  await fs.mkdir(paths.cacheDir, { recursive: true });
  const tmpV = `${paths.cacheVecs}.tmp`;
  const tmpM = `${paths.cacheMeta}.tmp`;
  const allVecs = new Float32Array(idx.vecs.length + idx.documentVecs.length);
  allVecs.set(idx.vecs);
  allVecs.set(idx.documentVecs, idx.vecs.length);
  await fs.writeFile(tmpV, Buffer.from(allVecs.buffer));
  await fs.writeFile(tmpM, JSON.stringify({
    sig,
    dim: idx.dim,
    chunks: idx.chunks,
    documents: idx.documents,
  }));
  await fs.rename(tmpV, paths.cacheVecs);
  await fs.rename(tmpM, paths.cacheMeta);
}