import type { Hit } from "../types";
import { requestAdditionalQueries } from "./claude";
import { retrieveMany } from "./retriever";
import { search } from "./search";
import { mergeNewHits } from "./refinement";
import { detectJurisdiction, type JurisdictionFilter } from "./jurisdiction";
import { rerankCandidates } from "./reranker";
import type { ConversationTurn } from "./prompt";
import type { AnswerFeedback } from "./feedback";

const MAX_REFINEMENT_ROUNDS = 2;
const MAX_ADDITIONAL_CHUNKS = 6;
const CHUNKS_PER_ROUND = 3;

/** Search once, then allow at most two targeted evidence-refinement rounds guided by applicable feedback. */
export async function searchWithRefinement(
  question: string,
  topK: number,
  history: ConversationTurn[] = [],
  feedbackInput: AnswerFeedback[] | Promise<AnswerFeedback[]> = []
) {
  // Feedback selection may still be running; the first search does not need it.
  const [initial, feedback] = await Promise.all([search(question, topK, history), feedbackInput]);
  let hits = initial.hits;
  const context = detectJurisdiction(initial.effectiveQuestion);
  const centralFallback = initial.centralFallback;

  const maxHits = topK + MAX_ADDITIONAL_CHUNKS;
  for (let round = 0; round < MAX_REFINEMENT_ROUNDS && hits.length < maxHits; round++) {
    const queries = await requestAdditionalQueries(initial.effectiveQuestion, hits, feedback);
    if (!queries.length) break;

    const jurisdiction: JurisdictionFilter = context.kind === "single"
      ? (centralFallback
        ? { kind: "central" }
        : { kind: "state", states: context.states })
      : { kind: "central" };
    const retrieved = await retrieveMany(queries, Math.min(CHUNKS_PER_ROUND, maxHits - hits.length), { jurisdiction });
    const additions = centralFallback
      ? retrieved.map((hit) => ({ ...hit, scope: "central-fallback" as const }))
      : retrieved;
    const refined = mergeNewHits(hits, additions, maxHits);
    if (refined.length === hits.length) break;
    hits = refined;
  }

  const reranked = await rerankCandidates(initial.effectiveQuestion, hits);
  const perFile = new Map<string, number>();
  const finalHits = reranked.filter((hit) => {
    const count = perFile.get(hit.file) ?? 0;
    if (count >= 3) return false;
    perFile.set(hit.file, count + 1);
    return true;
  }).slice(0, topK);

  return {
    hits: finalHits,
    effectiveQuestion: initial.effectiveQuestion,
    historySummary: initial.historySummary,
    feedback,
  };
}