import test from "node:test";
import assert from "node:assert/strict";
import { rankRelevantFeedback, type AnswerFeedback } from "./feedback";

const feedback = (id: string, question: string): AnswerFeedback => ({
  id,
  question,
  answer: "A previous answer.",
  expected: "Include the key deadline and exceptions.",
  createdAt: 1,
});

test("feedback memory selects relevant previous corrections and leaves unrelated topics out", () => {
  const rows = [
    feedback("registration", "What is the registration filing deadline?"),
    feedback("weather", "What causes seasonal weather changes?"),
  ];
  assert.deepEqual(
    rankRelevantFeedback(rows, "registration deadline and filing date").map((entry) => entry.id),
    ["registration"]
  );
  assert.deepEqual(rankRelevantFeedback(rows, "unrelated cooking question"), []);
});
