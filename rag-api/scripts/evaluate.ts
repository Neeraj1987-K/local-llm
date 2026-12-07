import fs from "node:fs/promises";
import path from "node:path";
import { retrieval, paths } from "../src/config";
import { loadOrBuildIndex } from "../src/ingestion/indexer";
import { store, swapIndex } from "../src/rag/store";
import { searchWithRefinement } from "../src/rag/refinedSearch";
import { ask, judgeAnswer } from "../src/rag/claude";
import { buildPrompt, NO_ANSWER } from "../src/rag/prompt";
import { recallAtK, summarizeEvaluation, type EvaluationResult } from "../src/rag/evaluation";

type EvalCase = {
  question: string;
  relevantFiles: string[];
  expectedAnswer?: string;
};

function parseCase(line: string, lineNumber: number): EvalCase {
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object") throw new Error(`Invalid evaluation row ${lineNumber}.`);
  const row = value as Record<string, unknown>;
  if (
    typeof row.question !== "string" ||
    !Array.isArray(row.relevantFiles) ||
    row.relevantFiles.some((file) => typeof file !== "string") ||
    (row.expectedAnswer !== undefined && typeof row.expectedAnswer !== "string")
  ) {
    throw new Error(`Evaluation row ${lineNumber} must include question, relevantFiles, and optional expectedAnswer.`);
  }
  return row as EvalCase;
}

async function main() {
  const args = process.argv.slice(2);
  const kIndex = args.indexOf("--k");
  const k = kIndex >= 0 ? Number(args[kIndex + 1]) : 5;
  const datasetArg = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--k");
  const datasetPath = path.resolve(datasetArg ?? "eval/questions.jsonl");
  const runAnswers = args.includes("--answers");
  const runJudge = args.includes("--judge");
  if (!Number.isInteger(k) || k < 1 || k > retrieval.candidatePool) {
    throw new Error(`--k must be an integer from 1 to ${retrieval.candidatePool}.`);
  }
  if (runJudge && !runAnswers) throw new Error("--judge requires --answers.");
  const rows = (await fs.readFile(datasetPath, "utf8"))
    .split(/\r?\n/)
    .map((line, index) => line.trim() ? parseCase(line, index + 1) : null)
    .filter((row): row is EvalCase => row !== null);
  if (!rows.length) throw new Error(`No evaluation questions found in ${datasetPath}.`);
  if (runJudge && rows.some((row) => !row.expectedAnswer)) {
    throw new Error("Every question needs expectedAnswer when --judge is enabled.");
  }

  swapIndex(await loadOrBuildIndex());
  if (!store.index.chunks.length) throw new Error(`No indexed documents found in ${paths.data}.`);
  const results: EvaluationResult[] = [];
  for (const row of rows) {
    const prepared = await searchWithRefinement(row.question, Math.max(k, retrieval.maxTopK));
    const result: EvaluationResult = {
      retrievedFiles: prepared.hits.map((hit) => hit.file),
      relevantFiles: row.relevantFiles,
    };
    if (runAnswers) {
      const generated = prepared.hits.length
        ? await ask(buildPrompt(prepared.effectiveQuestion, prepared.hits))
        : { answer: NO_ANSWER, complete: true };
      if (runJudge) {
        const referenceAnswer = row.expectedAnswer;
        if (typeof referenceAnswer !== "string") {
          throw new Error("Every question needs expectedAnswer when --judge is enabled.");
        }
        result.answerCorrect = await judgeAnswer(row.question, referenceAnswer, generated.answer);
      }
      console.log(JSON.stringify({
        question: row.question,
        retrievedFiles: result.retrievedFiles,
        [`recallAt${k}`]: recallAtK(result, k),
        answer: generated.answer,
        ...(result.answerCorrect === undefined ? {} : { answerCorrect: result.answerCorrect }),
      }));
    } else {
      console.log(JSON.stringify({
        question: row.question,
        retrievedFiles: result.retrievedFiles,
        [`recallAt${k}`]: recallAtK(result, k),
      }));
    }
    results.push(result);
  }

  const summary = summarizeEvaluation(results, k);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error: unknown) => {
  console.error("Evaluation failed:", error);
  process.exitCode = 1;
});
