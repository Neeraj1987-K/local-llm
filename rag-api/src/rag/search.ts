import { retrieval } from "../config";
import type { Hit } from "../types";
import { rewriteQuery } from "./claude";
import { retrieveMany } from "./retriever";
import { detectJurisdiction } from "./jurisdiction";

const rewriteCache = new Map<string, string[]>();

/** The search used by the chat routes: the question plus up to 3 AI-written alternative queries. */
export async function search(question: string, topK = retrieval.topK): Promise<Hit[]> {
  const cacheKey = question.trim().toLowerCase();
  let extra = rewriteCache.get(cacheKey);
  if (!extra) {
    extra = await rewriteQuery(question);
    if (rewriteCache.size >= 100) rewriteCache.delete(rewriteCache.keys().next().value as string);
    rewriteCache.set(cacheKey, extra);
  }
  const queries = [question, ...extra.filter((q) => q.toLowerCase() !== question.toLowerCase())];
  const jurisdiction = detectJurisdiction(question);

  if (jurisdiction.kind === "ambiguous") return [];
  if (jurisdiction.kind === "single") {
    const stateHits = await retrieveMany(queries, topK, {
      jurisdiction: { kind: "state", states: jurisdiction.states },
    });
    if (stateHits.length) return stateHits;
  }

  return retrieveMany(queries, topK, {
    jurisdiction: { kind: "central" },
  });
}