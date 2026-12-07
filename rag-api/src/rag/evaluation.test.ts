import test from "node:test";
import assert from "node:assert/strict";
import { recallAtK, summarizeEvaluation } from "./evaluation";

test("Recall@k measures relevant source coverage and answer accuracy only across judged rows", () => {
  const rows = [
    { retrievedFiles: ["a.md", "b.md"], relevantFiles: ["a.md", "c.md"], answerCorrect: true },
    { retrievedFiles: ["c.md"], relevantFiles: ["c.md"], answerCorrect: false },
  ];
  assert.equal(recallAtK(rows[0], 1), 0.5);
  assert.deepEqual(summarizeEvaluation(rows, 1), {
    questions: 2,
    recallAtK: 0.75,
    judgedAnswers: 2,
    answerAccuracy: 0.5,
  });
});
