import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { paths } from "../config";
import { buildBm25, bm25Search } from "./bm25";

/**
 * One piece of user feedback, stored on the server only (DATA_DIR/answer-feedback.json) so every
 * device and browser gets the same behaviour.
 *
 * `expected` is what the user typed. `rule` is the reusable instruction an AI step derived from it
 * when it was saved; `appliesTo` describes the kinds of questions it covers; `scope` is "global"
 * when the feedback is about every answer (e.g. "always use a table").
 */
export type AnswerFeedback = {
  id: string;
  question: string;
  answer: string;
  expected: string;
  rule: string;
  appliesTo: string;
  scope: FeedbackScope;
  createdAt: number;
};

export type FeedbackScope = "global" | "topic";

/** What the AI produces from raw feedback. `accepted: false` means it is not a usable instruction. */
export type DistilledFeedback = {
  accepted: boolean;
  rule: string;
  appliesTo: string;
  scope: FeedbackScope;
  reason?: string;
};

const MAX_ENTRIES = 250;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
let cached: AnswerFeedback[] | null = null;
let writes = Promise.resolve();
let version = 0;

/** Changes whenever the stored feedback changes; used to invalidate selection caches. */
export const feedbackVersion = () => version;

type StoredFeedback = Omit<AnswerFeedback, "rule" | "appliesTo" | "scope"> &
  Partial<Pick<AnswerFeedback, "rule" | "appliesTo" | "scope">>;

function isStoredFeedback(value: unknown): value is StoredFeedback {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<AnswerFeedback>;
  return typeof entry.id === "string" &&
    typeof entry.question === "string" &&
    typeof entry.answer === "string" &&
    typeof entry.expected === "string" &&
    typeof entry.createdAt === "number" &&
    Number.isFinite(entry.createdAt) &&
    (entry.rule === undefined || typeof entry.rule === "string") &&
    (entry.appliesTo === undefined || typeof entry.appliesTo === "string") &&
    (entry.scope === undefined || entry.scope === "global" || entry.scope === "topic");
}

/** Records saved before AI processing existed fall back to the user's own words. */
function normalizeStored(entry: StoredFeedback): AnswerFeedback {
  return {
    ...entry,
    rule: entry.rule?.trim() || entry.expected,
    appliesTo: entry.appliesTo?.trim() || `Questions like: ${entry.question}`,
    scope: entry.scope ?? "topic",
  };
}

export async function loadFeedback(): Promise<AnswerFeedback[]> {
  if (cached) return cached;
  try {
    const data: unknown = JSON.parse(await fs.readFile(paths.answerFeedback, "utf8"));
    if (!Array.isArray(data)) throw new Error("Feedback store must contain a JSON array.");
    cached = data.filter(isStoredFeedback)
      .filter((entry) => Date.now() - entry.createdAt <= MAX_AGE_MS)
      .map(normalizeStored);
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

async function writeFeedback(update: (current: AnswerFeedback[]) => AnswerFeedback[]): Promise<void> {
  const operation = writes.then(async () => {
    const next = update(await loadFeedback()).slice(0, MAX_ENTRIES);
    await fs.mkdir(paths.data, { recursive: true });
    const temporary = `${paths.answerFeedback}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(next), "utf8");
    await fs.rename(temporary, paths.answerFeedback);
    cached = next;
    version++;
  });
  writes = operation.then(() => undefined, () => undefined);
  await operation;
}

export const ruleKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export async function saveAnswerFeedback(
  question: string,
  answer: string,
  expected: string,
  distilled: Pick<DistilledFeedback, "rule" | "appliesTo" | "scope">
): Promise<AnswerFeedback> {
  const entry: AnswerFeedback = {
    id: randomUUID(),
    question,
    answer,
    expected,
    rule: distilled.rule,
    appliesTo: distilled.appliesTo,
    scope: distilled.scope,
    createdAt: Date.now(),
  };
  // Newest first; an identical rule replaces the older copy instead of piling up.
  await writeFeedback((current) => [entry, ...current.filter((item) => ruleKey(item.rule) !== ruleKey(entry.rule))]);
  return entry;
}

export async function deleteAnswerFeedback(id: string): Promise<boolean> {
  let removed = false;
  await writeFeedback((current) => {
    const next = current.filter((item) => item.id !== id);
    removed = next.length !== current.length;
    return next;
  });
  return removed;
}

/**
 * Parses the AI's processing of raw feedback. Anything unusable falls back to the user's own
 * words so feedback is never silently lost.
 */
export function parseDistilledFeedback(response: string, question: string, expected: string): DistilledFeedback {
  const fallback: DistilledFeedback = {
    accepted: true,
    rule: expected,
    appliesTo: `Questions like: ${question}`,
    scope: "topic",
  };
  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end <= start) return fallback;
  try {
    const value = JSON.parse(response.slice(start, end + 1)) as Record<string, unknown>;
    if (value.accepted === false) {
      return {
        ...fallback,
        accepted: false,
        reason: typeof value.reason === "string" ? value.reason.slice(0, 300) : undefined,
      };
    }
    const rule = typeof value.rule === "string" ? value.rule.trim().slice(0, 1200) : "";
    const appliesTo = typeof value.applies_to === "string" ? value.applies_to.trim().slice(0, 400) : "";
    return {
      accepted: true,
      rule: rule || fallback.rule,
      appliesTo: appliesTo || fallback.appliesTo,
      scope: value.scope === "global" ? "global" : "topic",
    };
  } catch {
    return fallback;
  }
}

/** Parses the AI's choice of applicable feedback; unknown numbers are ignored. */
export function parseSelectedFeedback(response: string, candidateCount: number): number[] | null {
  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(response.slice(start, end + 1)) as Record<string, unknown>;
    if (!Array.isArray(value.apply)) return null;
    const picked = value.apply
      .map((item) => typeof item === "number" ? item : Number(item))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= candidateCount)
      .map((n) => n - 1);
    return [...new Set(picked)];
  } catch {
    return null;
  }
}

/**
 * Keyword ranking used to shortlist candidates when there are many rules, and as the fallback
 * when the AI selection step is unavailable. It deliberately leans towards including feedback.
 */
export function rankFeedbackByKeywords(entries: AnswerFeedback[], question: string): AnswerFeedback[] {
  if (!entries.length || !question.trim()) return [];
  const index = buildBm25(entries.map((entry) => `${entry.question}\n${entry.appliesTo}\n${entry.rule}`));
  const scores = bm25Search(index, question);
  return [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => entries[id]);
}