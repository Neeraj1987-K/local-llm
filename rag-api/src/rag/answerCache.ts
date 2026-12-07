import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { answerCache as cacheConfig, claude, embedding, paths, retrieval } from "../config";
import type { Hit } from "../types";
import { embedQuery } from "./embeddings";
import { SYSTEM_PROMPT } from "./prompt";
import { findAnswerCacheMatch, normalizeQuestion, type AnswerCacheEntry } from "./answerCacheMatching";
import { store } from "./store";
import { detectJurisdiction, jurisdictionKey } from "./jurisdiction";

const policyVersion = createHash("sha256")
  .update(SYSTEM_PROMPT)
  .update(embedding.model)
  .update(retrieval.rerankerModel)
  .update(retrieval.candidatePool.toString())
  .update(claude.maxAnswerWords.toString())
  .update(process.env.CLAUDE_MODEL ?? "")
  .update("rag-policy-v4-cross-jurisdiction-feedback")
  .digest("hex");

let loadedEntries: AnswerCacheEntry[] | null = null;
let writes = Promise.resolve();

function isEntry(value: unknown): value is AnswerCacheEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<AnswerCacheEntry>;
  return typeof entry.question === "string" &&
    typeof entry.normalizedQuestion === "string" &&
    typeof entry.answer === "string" &&
    Array.isArray(entry.hits) &&
    Array.isArray(entry.questionVector) &&
    entry.questionVector.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    Array.isArray(entry.hits) &&
    entry.hits.every((hit) =>
      hit && typeof hit === "object" &&
      typeof hit.file === "string" &&
      typeof hit.text === "string" &&
      typeof hit.score === "number" && Number.isFinite(hit.score)
    ) &&
    typeof entry.indexVersion === "string" &&
    typeof entry.policyVersion === "string" &&
    typeof entry.topK === "number" && Number.isInteger(entry.topK) &&
    typeof entry.createdAt === "number";
}

async function loadEntries(): Promise<AnswerCacheEntry[]> {
  if (loadedEntries) return loadedEntries;
  try {
    const raw: unknown = JSON.parse(await fs.readFile(paths.answerCache, "utf8"));
    loadedEntries = Array.isArray(raw) ? raw.filter(isEntry) : [];
    if (!Array.isArray(raw) || loadedEntries.length !== raw.length) {
      console.warn("[answer-cache] Invalid entries found; ignoring malformed records.");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[answer-cache] Could not read cache; starting empty.", error);
    }
    loadedEntries = [];
  }
  return loadedEntries;
}

function persist(entries: AnswerCacheEntry[]): Promise<void> {
  const snapshot = JSON.stringify(entries);
  writes = writes.then(async () => {
    await fs.mkdir(paths.data, { recursive: true });
    const temporary = `${paths.answerCache}.${process.pid}.tmp`;
    await fs.writeFile(temporary, snapshot, "utf8");
    await fs.rename(temporary, paths.answerCache);
  }).catch((error: unknown) => {
    console.error("[answer-cache] Could not persist cache.", error);
  });
  return writes;
}

export async function findCachedAnswer(question: string, topK: number): Promise<AnswerCacheEntry | null> {
  const entries = (await loadEntries()).filter((entry) =>
    Date.now() - entry.createdAt <= cacheConfig.maxAgeMs &&
    entry.indexVersion === store.indexVersion &&
    entry.policyVersion === policyVersion &&
    entry.topK === topK
  );
  const key = jurisdictionKey(detectJurisdiction(question));
  const jurisdictionEntries = entries.filter((entry) => (entry.jurisdictionKey ?? "") === key);
  const normalized = normalizeQuestion(question);
  const exact = jurisdictionEntries.find((entry) => entry.normalizedQuestion === normalized);
  if (exact) return exact;
  if (!jurisdictionEntries.length) return null;

  try {
    const vector = await embedQuery(question);
    return findAnswerCacheMatch(
      entries,
      question,
      vector,
      store.indexVersion,
      policyVersion,
      topK,
      cacheConfig.minSimilarity,
      cacheConfig.minMargin,
      key
    );
  } catch (error) {
    console.warn("[answer-cache] Could not embed question for semantic lookup; using normal retrieval.", error);
    return null;
  }
}

export async function saveAnswerToCache(question: string, answer: string, hits: Hit[], topK: number): Promise<void> {
  if (!answer.trim() || !hits.length) return;
  try {
    const entries = (await loadEntries()).filter((entry) =>
      Date.now() - entry.createdAt <= cacheConfig.maxAgeMs &&
      entry.indexVersion === store.indexVersion &&
      entry.policyVersion === policyVersion &&
      entry.topK === topK
    );
    const vector = await embedQuery(question);
    const next: AnswerCacheEntry = {
      question,
      normalizedQuestion: normalizeQuestion(question),
      answer,
      hits,
      questionVector: vector,
      indexVersion: store.indexVersion,
      policyVersion,
      topK,
      jurisdictionKey: jurisdictionKey(detectJurisdiction(question)),
      createdAt: Date.now(),
    };
    const currentEntries = (loadedEntries ?? entries).filter((entry) =>
      Date.now() - entry.createdAt <= cacheConfig.maxAgeMs &&
      entry.indexVersion === store.indexVersion &&
      entry.policyVersion === policyVersion &&
      entry.topK === topK
    );
    const deduplicated = currentEntries.filter((entry) => entry.normalizedQuestion !== next.normalizedQuestion);
    loadedEntries = [next, ...deduplicated].slice(0, cacheConfig.maxEntries);
    await persist(loadedEntries);
  } catch (error) {
    console.warn("[answer-cache] Could not cache completed answer.", error);
  }
}
