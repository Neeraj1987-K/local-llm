import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { embedding, paths } from "../config";
import type { Index } from "../types";
import { buildBm25, type Bm25 } from "./bm25";

/** The one place that holds the live index and indexing status. */
export const store = {
  index: { chunks: [], vecs: new Float32Array(0), dim: 0 } as Index,
  bm25: null as Bm25 | null,
  indexing: false,
  lastError: null as string | null,
  lastIndexed: null as number | null,
  indexVersion: "",
};

export const isReady = () =>
  store.index.chunks.length > 0 && store.index.vecs.length === store.index.chunks.length * store.index.dim;

/** Replace the index in one synchronous step so queries never see a half-built one. */
export function swapIndex(idx: Index) {
  store.bm25 = buildBm25(idx.chunks.map((c) => c.text)); // rebuilt in memory on every load; cheap
  const hash = createHash("sha256").update(embedding.model);
  for (const chunk of idx.chunks) hash.update(chunk.file).update("\0").update(chunk.text).update("\0")
    .update(chunk.jurisdiction).update("\0").update(chunk.states.join("|")).update("\0");
  store.indexVersion = hash.digest("hex");
  store.index = idx;
  store.lastIndexed = Date.now();
}

export async function readCache(sig: string): Promise<Index | null> {
  try {
    const meta = JSON.parse(await fs.readFile(paths.cacheMeta, "utf8"));
    if (meta.sig !== sig) return null;
    const buf = await fs.readFile(paths.cacheVecs);
    const vecs = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    if (vecs.length !== meta.chunks.length * meta.dim) return null;
    return { chunks: meta.chunks, vecs, dim: meta.dim };
  } catch {
    return null; // missing or corrupt cache: just rebuild
  }
}

export async function writeCache(sig: string, idx: Index): Promise<void> {
  await fs.mkdir(paths.cacheDir, { recursive: true });
  const tmpV = `${paths.cacheVecs}.tmp`;
  const tmpM = `${paths.cacheMeta}.tmp`;
  await fs.writeFile(tmpV, Buffer.from(idx.vecs.buffer, idx.vecs.byteOffset, idx.vecs.byteLength));
  await fs.writeFile(tmpM, JSON.stringify({ sig, dim: idx.dim, chunks: idx.chunks }));
  await fs.rename(tmpV, paths.cacheVecs);
  await fs.rename(tmpM, paths.cacheMeta);
}