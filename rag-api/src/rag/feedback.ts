import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { paths } from "../config";
import { buildBm25, bm25Search } from "./bm25";

export type AnswerFeedback = {
  id: string;
  question: string;
  answer: string;
  expected: string;
  createdAt: number;
};

export type BrowserFeedback = Pick<AnswerFeedback, "question" | "expected">;

const MAX_ENTRIES = 250;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_RELEVANT = 3;
let cached: AnswerFeedback[] | null = null;
let writes = Promise.resolve();

function isFeedback(value: unknown): value is AnswerFeedback {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<AnswerFeedback>;
  return typeof entry.id === "string" &&
    typeof entry.question === "string" &&
    typeof entry.answer === "string" &&
    typeof entry.expected === "string" &&
    typeof entry.createdAt === "number" &&
    Number.isFinite(entry.createdAt);
}

async function loadFeedback(): Promise<AnswerFeedback[]> {
  if (cached) return cached;
  try {
    const data: unknown = JSON.parse(await fs.readFile(paths.answerFeedback, "utf8"));
    if (!Array.isArray(data)) throw new Error("Feedback store must contain a JSON array.");
    cached = data.filter(isFeedback).filter((entry) => Date.now() - entry.createdAt <= MAX_AGE_MS);
    if (cached.length !== data.length) console.warn("[feedback] Ignoring malformed or expired records.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      cached = [];
    } else {
      throw error;
    }
  }
  return cached;
}

export async function saveAnswerFeedback(
  question: string,
  answer: string,
  expected: string
): Promise<AnswerFeedback> {
  const entry: AnswerFeedback = {
    id: randomUUID(),
    question,
    answer,
    expected,
    createdAt: Date.now(),
  };
  const operation = writes.then(async () => {
    const current = await loadFeedback();
    const next = [entry, ...current].slice(0, MAX_ENTRIES);
    await fs.mkdir(paths.data, { recursive: true });
    const temporary = `${paths.answerFeedback}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(next), "utf8");
    await fs.rename(temporary, paths.answerFeedback);
    cached = next;
  });
  writes = operation.then(() => undefined, () => undefined);
  await operation;
  return entry;
}

export function rankRelevantFeedback(
  entries: AnswerFeedback[],
  question: string,
  limit = MAX_RELEVANT,
  browserFeedback: BrowserFeedback[] = []
): AnswerFeedback[] {
  if ((!entries.length && !browserFeedback.length) || !question.trim()) return [];
  const browserEntries: AnswerFeedback[] = browserFeedback.map((entry, index) => ({
    id: `browser-${index}`,
    question: entry.question,
    answer: "",
    expected: entry.expected,
    createdAt: Date.now(),
  }));
  const candidates = [...entries, ...browserEntries];
  const index = buildBm25(candidates.map((entry) => `${entry.question}\n${entry.expected}`));
  const scores = bm25Search(index, question);
  const seen = new Set<string>();
  return [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .flatMap(([id]) => {
      const entry = candidates[id];
      const key = entry.expected.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(key)) return [];
      seen.add(key);
      return [entry];
    })
    .slice(0, limit);
}

export async function findRelevantFeedback(
  question: string,
  limit = MAX_RELEVANT,
  browserFeedback: BrowserFeedback[] = []
): Promise<AnswerFeedback[]> {
  return rankRelevantFeedback(await loadFeedback(), question, limit, browserFeedback);
}
