import { retrieval } from "../config";
import type { Hit } from "../types";
import { rewriteQuery } from "./claude";
import { retrieveMany } from "./retriever";
import { detectJurisdiction } from "./jurisdiction";
import { rerankCandidates } from "./reranker";
import type { ConversationTurn } from "./prompt";

const rewriteCache = new Map<string, Awaited<ReturnType<typeof rewriteQuery>>>();

export async function search(question: string, topK = retrieval.topK, history: ConversationTurn[] = []) {
  const cacheKey = JSON.stringify([question.trim().toLowerCase(), history.slice(-8)]);
  let rewrite = rewriteCache.get(cacheKey);
  if (!rewrite) {
    rewrite = await rewriteQuery(question, history);
    if (rewriteCache.size >= 100) {
      const oldest = rewriteCache.keys().next().value;
      if (oldest !== undefined) rewriteCache.delete(oldest);
    }
    rewriteCache.set(cacheKey, rewrite);
  }
  const queries = [...new Set([
    rewrite.standaloneQuery,
    question,
    ...rewrite.queries,
  ].map((query) => query.trim()).filter(Boolean))];
  const jurisdiction = detectJurisdiction(rewrite.standaloneQuery);

  if (jurisdiction.kind === "ambiguous") {
    return {
      hits: [] as Hit[],
      effectiveQuestion: rewrite.standaloneQuery,
      historySummary: rewrite.historySummary,
      centralFallback: false,
    };
  }
  if (jurisdiction.kind === "single") {
    const stateHits = await retrieveMany(queries, topK, {
      jurisdiction: { kind: "state", states: jurisdiction.states },
    });
    const centralHits = await retrieveMany(queries, topK, { jurisdiction: { kind: "central" } });
    const supplementalCentralHits = centralHits.map((hit) => ({
      ...hit,
      scope: stateHits.length ? "central" as const : "central-fallback" as const,
    }));
    const combined = [...stateHits, ...supplementalCentralHits];
    const reranked = await rerankCandidates(rewrite.standaloneQuery, combined);
    return {
      hits: reranked.slice(0, topK),
      effectiveQuestion: rewrite.standaloneQuery,
      historySummary: rewrite.historySummary,
      centralFallback: stateHits.length === 0,
    };
  }

  const centralHits = await retrieveMany(queries, topK, { jurisdiction: { kind: "central" } });
  return {
    hits: centralHits,
    effectiveQuestion: rewrite.standaloneQuery,
    historySummary: rewrite.historySummary,
    centralFallback: false,
  };
}
