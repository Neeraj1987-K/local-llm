import path from "node:path";
import { retrieval } from "../config";
import type { Hit, SourceRef } from "../types";
import { embedQuery } from "./embeddings";
import { bm25Search } from "./bm25";
import { store } from "./store";
import { isStateEligible, type JurisdictionFilter } from "./jurisdiction";

const POOL = 30;  // candidates taken from each ranking before merging
const RRF_K = 60; // reciprocal-rank-fusion constant

/**
 * Hybrid retrieval over one or more queries. For every query we rank chunks by vector similarity and
 * by keyword match; all rankings are merged with reciprocal rank fusion. The first query is the user's
 * own wording and counts a little more. A chunk is kept if it is semantically close to ANY query, or is
 * a top keyword match for the original question. debug=true skips that filter.
 */
export async function retrieveMany(
  queries: string[],
  topK = retrieval.topK,
  opts: { debug?: boolean; jurisdiction?: JurisdictionFilter } = {}
): Promise<Hit[]> {
  const { chunks, vecs, dim } = store.index; // snapshot: a swap mid-query can't affect us
  const n = chunks.length;
  if (!n || !queries.length) return [];

  const bestCos = new Float32Array(n).fill(-1); // best cosine across all queries
  const bestKw = new Map<number, number>();     // best BM25 score across all queries
  const fused = new Map<number, number>();
  const topKeyword = new Set<number>();         // top keyword matches for the original question

  for (let qi = 0; qi < queries.length; qi++) {
    const weight = qi === 0 ? 1.5 : 1;
    const q = await embedQuery(queries[qi]);

    const cos = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const off = i * dim;
      for (let d = 0; d < dim; d++) s += vecs[off + d] * q[d];
      cos[i] = s;
      if (s > bestCos[i]) bestCos[i] = s;
    }
    const vecRank = Array.from({ length: n }, (_, i) => i).sort((a, b) => cos[b] - cos[a]).slice(0, POOL);

    const kw = store.bm25 ? bm25Search(store.bm25, queries[qi]) : new Map<number, number>();
    const kwRank = [...kw.entries()].sort((a, b) => b[1] - a[1]).slice(0, POOL).map(([id]) => id);

    vecRank.forEach((id, r) => fused.set(id, (fused.get(id) ?? 0) + weight / (RRF_K + r + 1)));
    kwRank.forEach((id, r) => fused.set(id, (fused.get(id) ?? 0) + weight / (RRF_K + r + 1)));
    for (const [id, s] of kw) if (s > (bestKw.get(id) ?? 0)) bestKw.set(id, s);
    if (qi === 0) kwRank.slice(0, 3).forEach((id) => topKeyword.add(id));
  }

  const jurisdiction = opts.jurisdiction ?? { kind: "all" } as JurisdictionFilter;

  for (let id = 0; id < n; id++) {
    const metadata = chunks[id];
    if (jurisdiction.kind === "state" && !isStateEligible(metadata, jurisdiction.states)) {
      fused.delete(id);
      continue;
    }
    if (jurisdiction.kind === "central" && metadata.jurisdiction === "state") {
      fused.delete(id);
      continue;
    }

    if (jurisdiction.kind === "state" && jurisdiction.states.some((state) => metadata.states.includes(state))) {
      fused.set(id, (fused.get(id) ?? 0) + 0.03);
    }

    const combinedQuery = queries.join(" ").toUpperCase();
    const normalizedQuery = combinedQuery.replace(/[- ]+/g, "-");
    if (metadata.forms.some((form) => combinedQuery.includes(form) || normalizedQuery.includes(form))) {
      fused.set(id, (fused.get(id) ?? 0) + 0.08);
    }
    if (metadata.gstCodes.some((code) => new RegExp(`\\b${code}[A-Z]{5}`, "i").test(combinedQuery))) {
      fused.set(id, (fused.get(id) ?? 0) + 0.08);
    }
    if (metadata.sections.some((section) => combinedQuery.includes(section))) {
      fused.set(id, (fused.get(id) ?? 0) + 0.05);
    }
  }

  const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const keep = opts.debug
    ? ranked
    : ranked.filter((id) => bestCos[id] >= retrieval.minScore || topKeyword.has(id));

  const perFile = new Map<string, number>();
  const selected: number[] = [];
  for (const id of keep) {
    const count = perFile.get(chunks[id].file) ?? 0;
    if (count >= 3) continue;
    selected.push(id);
    perFile.set(chunks[id].file, count + 1);
    if (selected.length >= topK) break;
  }

  return selected.map((id) => ({
    file: chunks[id].file,
    text: chunks[id].text,
    score: bestCos[id],
    bm25: bestKw.get(id),
    jurisdiction: {
      jurisdiction: chunks[id].jurisdiction,
      states: chunks[id].states,
      gstCodes: chunks[id].gstCodes,
      forms: chunks[id].forms,
      sections: chunks[id].sections,
    },
  }));
}

/** Single-query version, kept for convenience. */
export const retrieve = (question: string, topK = retrieval.topK, opts: { debug?: boolean } = {}) =>
  retrieveMany([question], topK, opts);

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