import path from "node:path";
import { retrieval } from "../config";
import type { Hit, SourceRef } from "../types";
import { embedQuery } from "./embeddings";
import { bm25Search } from "./bm25";
import { store } from "./store";
import { isStateEligible, type JurisdictionFilter } from "./jurisdiction";
import { rerankCandidates } from "./reranker";

const RRF_K = 60; // reciprocal-rank-fusion constant

/**
 * Shortlist documents using their deterministic summaries, fuse vector and BM25 chunk rankings,
 * then rerank the candidate pool with a local cross-encoder.
 */
export async function retrieveMany(
  queries: string[],
  topK = retrieval.topK,
  opts: { debug?: boolean; jurisdiction?: JurisdictionFilter } = {}
): Promise<Hit[]> {
  const { index, bm25: chunkBm25, documentBm25 } = store;
  const { chunks, vecs, dim, documents, documentVecs } = index;
  const n = chunks.length;
  if (!n || !queries.length) return [];

  const queryVectors = await Promise.all(queries.map(embedQuery));
  const documentRanking = new Map<number, number>();
  const docCount = documents.length;
  const docDim = dim;
  const fileMetadata = new Map<string, typeof chunks>();
  for (const chunk of chunks) {
    const items = fileMetadata.get(chunk.file) ?? [];
    items.push(chunk);
    fileMetadata.set(chunk.file, items);
  }
  const eligibleFile = (file: string) => {
    const metadata = fileMetadata.get(file);
    if (!metadata) return false;
    if (opts.jurisdiction?.kind === "state") {
      const states = opts.jurisdiction.states;
      return metadata.some((chunk) => isStateEligible(chunk, states));
    }
    if (opts.jurisdiction?.kind === "central") {
      return metadata.some((chunk) => chunk.jurisdiction === "central");
    }
    return true;
  };
  const eligibleDocumentIds = new Set(documents
    .map((document, id) => eligibleFile(document.file) ? id : -1)
    .filter((id) => id >= 0));

  if (docCount > retrieval.documentCount) {
    for (let qi = 0; qi < queries.length; qi++) {
      const q = queryVectors[qi];
      const similarities = Array.from({ length: docCount }, (_, id) => {
        let score = 0;
        const offset = id * docDim;
        for (let d = 0; d < docDim; d++) score += documentVecs[offset + d] * q[d];
        return { id, score };
      }).sort((a, b) => b.score - a.score);
      const keyword = documentBm25
        ? [...bm25Search(documentBm25, queries[qi]).entries()].sort((a, b) => b[1] - a[1])
        : [];
      const weight = qi === 0 ? 1.5 : 1;
      similarities.filter(({ id }) => eligibleDocumentIds.has(id))
        .slice(0, retrieval.candidatePool)
        .forEach(({ id }, rank) =>
          documentRanking.set(id, (documentRanking.get(id) ?? 0) + weight / (RRF_K + rank + 1)));
      keyword.filter(([id]) => eligibleDocumentIds.has(id))
        .slice(0, retrieval.candidatePool)
        .forEach(([id], rank) =>
          documentRanking.set(id, (documentRanking.get(id) ?? 0) + weight / (RRF_K + rank + 1)));
    }
  }
  const allowedFiles = docCount <= retrieval.documentCount
    ? new Set(documents.filter((document) => eligibleFile(document.file)).map((document) => document.file))
    : new Set([...documentRanking.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, retrieval.documentCount)
      .map(([id]) => documents[id].file));
  const candidateIds = Array.from({ length: n }, (_, id) => id)
    .filter((id) => allowedFiles.has(chunks[id].file));
  if (!candidateIds.length) return [];

  const bestCos = new Float32Array(n).fill(-1); // best cosine across all queries
  const bestKw = new Map<number, number>();     // best BM25 score across all queries
  const fused = new Map<number, number>();
  const topKeyword = new Set<number>();         // top keyword matches for the original question

  for (let qi = 0; qi < queries.length; qi++) {
    const weight = qi === 0 ? 1.5 : 1;
    const q = queryVectors[qi];

    const cos = new Float32Array(n).fill(-1);
    for (const i of candidateIds) {
      let s = 0;
      const off = i * dim;
      for (let d = 0; d < dim; d++) s += vecs[off + d] * q[d];
      cos[i] = s;
      if (s > bestCos[i]) bestCos[i] = s;
    }
    const vecRank = candidateIds
      .slice()
      .sort((a, b) => cos[b] - cos[a])
      .slice(0, retrieval.candidatePool);

    const kw = chunkBm25 ? bm25Search(chunkBm25, queries[qi]) : new Map<number, number>();
    const kwRank = [...kw.entries()]
      .filter(([id]) => allowedFiles.has(chunks[id].file))
      .sort((a, b) => b[1] - a[1])
      .slice(0, retrieval.candidatePool)
      .map(([id]) => id);

    vecRank.forEach((id, r) => fused.set(id, (fused.get(id) ?? 0) + weight / (RRF_K + r + 1)));
    kwRank.forEach((id, r) => fused.set(id, (fused.get(id) ?? 0) + weight / (RRF_K + r + 1)));
    for (const [id, s] of kw) {
      if (allowedFiles.has(chunks[id].file) && s > (bestKw.get(id) ?? 0)) bestKw.set(id, s);
    }
    if (qi === 0) kwRank.slice(0, 3).forEach((id) => topKeyword.add(id));
  }

  const jurisdiction = opts.jurisdiction ?? { kind: "all" } as JurisdictionFilter;
  const combinedQuery = queries.join(" ").toUpperCase();
  const normalizedQuery = combinedQuery.replace(/[- ]+/g, "-");

  for (let id = 0; id < n; id++) {
    const metadata = chunks[id];
    if (!allowedFiles.has(metadata.file)) continue;
    if (jurisdiction.kind === "state" && !isStateEligible(metadata, jurisdiction.states)) {
      fused.delete(id);
      continue;
    }
    if (jurisdiction.kind === "central" && metadata.jurisdiction !== "central") {
      fused.delete(id);
      continue;
    }

    if (jurisdiction.kind === "state" && jurisdiction.states.some((state) => metadata.states.includes(state))) {
      fused.set(id, (fused.get(id) ?? 0) + 0.03);
    }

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

  const candidateHits: Hit[] = keep.slice(0, retrieval.candidatePool).map((id) => ({
    file: chunks[id].file,
    text: chunks[id].text,
    score: bestCos[id],
    bm25: bestKw.get(id),
    title: chunks[id].title,
    heading: chunks[id].heading,
    page: chunks[id].page,
    documentType: chunks[id].documentType,
    documentDate: chunks[id].documentDate,
    jurisdiction: {
      jurisdiction: chunks[id].jurisdiction,
      states: chunks[id].states,
      gstCodes: chunks[id].gstCodes,
      forms: chunks[id].forms,
      sections: chunks[id].sections,
    },
  }));
  const reranked = await rerankCandidates(queries[0], candidateHits);
  const perFile = new Map<string, number>();
  const selectedHits: Hit[] = [];
  for (const hit of reranked) {
    const count = perFile.get(hit.file) ?? 0;
    if (count >= 3) continue;
    selectedHits.push(hit);
    perFile.set(hit.file, count + 1);
    if (selectedHits.length >= topK) break;
  }
  return selectedHits;
}

/** Single-query version, kept for convenience. */
export const retrieve = (question: string, topK = retrieval.topK, opts: { debug?: boolean } = {}) =>
  retrieveMany([question], topK, opts);

/** One entry per file, with its best score. */
export function sourcesOf(hits: Hit[]): SourceRef[] {
  const grouped = new Map<string, { score: number; ids: number[] }>();
  hits.forEach((hit, index) => {
    const source = grouped.get(hit.file) ?? { score: -1, ids: [] };
    source.score = Math.max(source.score, hit.score);
    source.ids.push(index + 1);
    grouped.set(hit.file, source);
  });
  return [...grouped]
    .sort((a, b) => b[1].score - a[1].score)
    .map(([file, source]) => ({
      file,
      score: Math.round(source.score * 1e4) / 1e4,
      ids: source.ids,
      url: `/ask/source?file=${encodeURIComponent(file)}`,
    }));
}