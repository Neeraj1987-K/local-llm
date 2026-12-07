import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  env as hf,
} from "@huggingface/transformers";
import { paths, retrieval } from "../config";
import type { Hit } from "../types";

hf.cacheDir = paths.modelCache;

let tokenizerPromise: ReturnType<typeof AutoTokenizer.from_pretrained> | null = null;
let modelPromise: ReturnType<typeof AutoModelForSequenceClassification.from_pretrained> | null = null;
const getTokenizer = () => (tokenizerPromise ??= AutoTokenizer.from_pretrained(retrieval.rerankerModel));
const getModel = () => (modelPromise ??= AutoModelForSequenceClassification.from_pretrained(retrieval.rerankerModel));

export function orderByRerankScore(hits: Hit[], scores: number[]): Hit[] {
  if (hits.length !== scores.length || scores.some((score) => !Number.isFinite(score))) {
    throw new Error("Cross-encoder returned invalid reranking scores.");
  }
  return hits
    .map((hit, index) => ({ ...hit, rerankScore: scores[index] }))
    .sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0));
}

export function scoresFromLogits(logits: { dims: number[]; data: ArrayLike<number> } | undefined, expectedCount: number): number[] {
  if (!logits || logits.dims[0] !== expectedCount || logits.dims[1] !== 1) {
    throw new Error("Cross-encoder returned an unexpected result.");
  }
  const scores = Array.from(logits.data, Number);
  if (scores.length !== expectedCount || scores.some((score) => !Number.isFinite(score))) {
    throw new Error("Cross-encoder returned invalid reranking scores.");
  }
  return scores;
}

export async function rerankCandidates(question: string, hits: Hit[]): Promise<Hit[]> {
  if (!hits.length) return [];
  const [tokenizer, model] = await Promise.all([getTokenizer(), getModel()]);
  const inputs = await tokenizer(
    hits.map(() => question),
    {
      text_pair: hits.map((hit) => hit.text.slice(0, 5000)),
      padding: true,
      truncation: true,
    }
  );
  const output = await model(inputs);
  const scores = scoresFromLogits(output.logits, hits.length);
  return orderByRerankScore(hits, scores);
}
