import type { Hit } from "../types";
import { requestAdditionalQueries } from "./claude";
import { retrieveMany } from "./retriever";
import { search } from "./search";
import { mergeNewHits } from "./refinement";
import { detectJurisdiction, type JurisdictionFilter } from "./jurisdiction";

const MAX_REFINEMENT_ROUNDS = 2;
const MAX_ADDITIONAL_CHUNKS = 6;
const CHUNKS_PER_ROUND = 3;

/** Search once, then allow at most two targeted evidence-refinement rounds. */
export async function searchWithRefinement(question: string, topK: number): Promise<Hit[]> {
  const context = detectJurisdiction(question);
  if (context.kind === "ambiguous") return [];

  let hits = await search(question, topK);
  if (!hits.length) return hits;

  const maxHits = topK + MAX_ADDITIONAL_CHUNKS;
  for (let round = 0; round < MAX_REFINEMENT_ROUNDS && hits.length < maxHits; round++) {
    const queries = await requestAdditionalQueries(question, hits);
    if (!queries.length) break;

    const jurisdiction: JurisdictionFilter = context.kind === "single"
      ? (hits[0]?.jurisdiction?.jurisdiction === "central"
        ? { kind: "central" }
        : { kind: "state", states: context.states })
      : { kind: "central" };
    const additions = await retrieveMany(queries, Math.min(CHUNKS_PER_ROUND, maxHits - hits.length), { jurisdiction });
    const refined = mergeNewHits(hits, additions, maxHits);
    if (refined.length === hits.length) break;
    hits = refined;
  }

  return hits;
}
