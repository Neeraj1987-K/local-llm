import fs from "node:fs/promises";
import { paths } from "../config";
import type { Index } from "../types";

/** The one place that holds the live index and indexing status. */
export const store = {
  index: { chunks: [], vecs: new Float32Array(0), dim: 0 } as Index,
  indexing: false,
  lastError: null as string | null,
  lastIndexed: null as number | null,
};

export const isReady = () =>
  store.index.chunks.length > 0 && store.index.vecs.length === store.index.chunks.length * store.index.dim;

/** Replace the index in one assignment so queries never see a half-built one. */
export function swapIndex(idx: Index) {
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