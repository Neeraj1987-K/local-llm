import path from "node:path";
import { retrieval } from "../config";
import type { Hit, SourceRef } from "../types";
import { embedQuery } from "./embeddings";
import { store } from "./store";

/** Brute-force cosine search (vectors are normalized). Fast up to ~100k chunks. */
export async function retrieve(question: string, topK = retrieval.topK): Promise<Hit[]> {
  const q = await embedQuery(question);
  const { chunks, vecs, dim } = store.index; // snapshot: a swap mid-query can't affect us
  const best: { i: number; s: number }[] = [];

  for (let i = 0; i < chunks.length; i++) {
    let s = 0;
    const off = i * dim;
    for (let d = 0; d < dim; d++) s += vecs[off + d] * q[d];
    if (best.length < topK || s > best[best.length - 1].s) {
      let j = best.length;
      best.push({ i, s });
      while (j > 0 && best[j - 1].s < s) { best[j] = best[j - 1]; j--; }
      best[j] = { i, s };
      if (best.length > topK) best.pop();
    }
  }
  return best
    .filter((b) => b.s >= retrieval.minScore)
    .map((b) => ({ file: chunks[b.i].file, text: chunks[b.i].text, score: b.s }));
}

/** One entry per file, with its best score. */
export function sourcesOf(hits: Hit[]): SourceRef[] {
  const best = new Map<string, number>();
  for (const h of hits) {
    const name = path.basename(h.file);
    best.set(name, Math.max(h.score, best.get(name) ?? -1));
  }
  return [...best]
    .sort((a, b) => b[1] - a[1])
    .map(([file, score]) => ({ file, score: Math.round(score * 1e4) / 1e4 }));
}