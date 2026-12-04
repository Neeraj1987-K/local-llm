import type { Hit } from "../types";

export type AnswerCacheEntry = {
  question: string;
  normalizedQuestion: string;
  answer: string;
  hits: Hit[];
  questionVector: number[];
  indexVersion: string;
  policyVersion: string;
  topK: number;
  jurisdictionKey?: string;
  createdAt: number;
};

export function normalizeQuestion(question: string): string {
  return question.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function numericDetails(question: string): string[] {
  return question.match(/\d+(?:[.,]\d+)*(?:\s*%|\s*[a-z]{1,3})?/giu)?.map((value) => value.replace(/\s+/g, "").toLowerCase()) ?? [];
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return -1;
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}

export function findAnswerCacheMatch(
  entries: AnswerCacheEntry[],
  question: string,
  questionVector: number[],
  indexVersion: string,
  policyVersion: string,
  topK: number,
  minSimilarity: number,
  minMargin: number,
  jurisdictionKey?: string
): AnswerCacheEntry | null {
  const normalized = normalizeQuestion(question);
  const valid = entries.filter((entry) =>
    entry.indexVersion === indexVersion &&
    entry.policyVersion === policyVersion &&
    entry.topK === topK &&
    (entry.jurisdictionKey ?? "") === (jurisdictionKey ?? "") &&
    entry.answer.trim() &&
    entry.questionVector.length === questionVector.length
  );
  const exact = valid.find((entry) => entry.normalizedQuestion === normalized);
  if (exact) return exact;

  const numbers = numericDetails(question);
  const ranked = valid
    .filter((entry) => {
      const cachedNumbers = numericDetails(entry.question);
      return numbers.length === cachedNumbers.length && numbers.every((number, i) => number === cachedNumbers[i]);
    })
    .map((entry) => ({ entry, score: cosineSimilarity(questionVector, entry.questionVector) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  const runnerUp = ranked[1];
  if (!best || best.score < minSimilarity) return null;
  if (runnerUp && best.score - runnerUp.score < minMargin) return null;
  return best.entry;
}
