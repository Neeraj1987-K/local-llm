import { embedDocuments, embedQuery } from "./embeddings";
import { chooseApplicableFeedback } from "./claude";
import { feedbackVersion, loadFeedback, rankFeedbackByKeywords, type AnswerFeedback } from "./feedback";
import type { ConversationTurn } from "./prompt";
import { budgetAvailable } from "../security/budget";

/** Rules the AI reviews per question. Beyond this, the closest ones are shortlisted first. */
const MAX_AI_CANDIDATES = 40;
/** Requirements placed in the answer prompt (global ones first, then most relevant). */
const MAX_APPLIED = 10;
/** Loose cosine floor for the shortlist and the no-AI fallback: recall over precision. */
const FALLBACK_MIN_SIMILARITY = 0.55;

const ruleVectors = new Map<string, number[]>();
const selectionCache = new Map<string, AnswerFeedback[]>();

const ruleText = (entry: AnswerFeedback) => `${entry.appliesTo}\n${entry.rule}\n${entry.question}`;

async function similarityTo(question: string, entries: AnswerFeedback[]): Promise<Map<string, number>> {
  const missing = entries.filter((entry) => !ruleVectors.has(entry.id));
  if (missing.length) {
    const vectors = await embedDocuments(missing.map(ruleText));
    missing.forEach((entry, i) => ruleVectors.set(entry.id, vectors[i]));
  }
  const q = await embedQuery(question);
  const scores = new Map<string, number>();
  for (const entry of entries) {
    const v = ruleVectors.get(entry.id)!;
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += v[i] * q[i];
    scores.set(entry.id, dot);
  }
  return scores;
}

/** Closest rules first, combining meaning (embeddings) with shared keywords. */
async function shortlist(question: string, topical: AnswerFeedback[]) {
  const keywordOrder = rankFeedbackByKeywords(topical, question);
  const keywordRank = new Map(keywordOrder.map((entry, i) => [entry.id, i]));
  let similarity = new Map<string, number>();
  try {
    similarity = await similarityTo(question, topical);
  } catch (error) {
    console.warn("[feedback] Embedding comparison failed; using keywords only.", error);
  }
  const score = (entry: AnswerFeedback) =>
    (similarity.get(entry.id) ?? 0) + (keywordRank.has(entry.id) ? 0.3 - keywordRank.get(entry.id)! * 0.005 : 0);
  const ordered = [...topical].sort((a, b) => score(b) - score(a));
  const plausible = ordered.filter((entry) =>
    keywordRank.has(entry.id) || (similarity.get(entry.id) ?? 0) >= FALLBACK_MIN_SIMILARITY);
  return { ordered, plausible };
}

/**
 * Picks every stored feedback rule that should shape the answer to this question.
 * An AI step reviews the rules with a deliberately inclusive policy (related or loosely related
 * questions still get the feedback). If that step fails, a loose similarity match is used instead.
 */
export async function selectRelevantFeedback(
  question: string,
  history: ConversationTurn[] = []
): Promise<AnswerFeedback[]> {
  const entries = await loadFeedback();
  if (!entries.length || !question.trim()) return [];

  const recent = history.slice(-2).map((turn) => `${turn.role}: ${turn.content.slice(0, 300)}`).join("\n");
  const cacheKey = JSON.stringify([feedbackVersion(), question.trim().toLowerCase(), recent]);
  const hit = selectionCache.get(cacheKey);
  if (hit) return hit;

  const global = entries.filter((entry) => entry.scope === "global");
  const topical = entries.filter((entry) => entry.scope !== "global");
  const searchText = recent ? `${question}\n${recent}` : question;

  let chosen: AnswerFeedback[];
  if (!topical.length) {
    chosen = [];
  } else {
    const { ordered, plausible } = topical.length > MAX_AI_CANDIDATES
      ? await shortlist(searchText, topical)
      : { ordered: topical, plausible: null };
    const candidates = ordered.slice(0, MAX_AI_CANDIDATES);
    let picked: number[] | null = null;
    if (budgetAvailable()) {
      try {
        picked = await chooseApplicableFeedback(question, recent, candidates);
      } catch (error) {
        console.warn("[feedback] AI selection failed; using similarity fallback.", error);
      }
    }
    if (picked) {
      chosen = picked.map((i) => candidates[i]);
    } else {
      chosen = plausible ?? (await shortlist(searchText, topical)).plausible;
    }
  }

  // Newest first inside each group, so the prompt can say "on conflict, the earlier-listed one wins".
  const newestFirst = (a: AnswerFeedback, b: AnswerFeedback) => b.createdAt - a.createdAt;
  const selected = [...global.sort(newestFirst), ...chosen.sort(newestFirst)].slice(0, MAX_APPLIED);
  if (selectionCache.size >= 200) {
    const oldest = selectionCache.keys().next().value;
    if (oldest !== undefined) selectionCache.delete(oldest);
  }
  selectionCache.set(cacheKey, selected);
  return selected;
}