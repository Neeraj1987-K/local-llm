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

test("feedback matches using the requested improvement across jurisdictions and deduplicates repeats", () => {
  const rows = [
    {
      ...feedback("registration-punjab", "How do I register for GST in Punjab?"),
      expected: "Any GST registration question must include the steps to register.",
    },
    {
      ...feedback("registration-haryana", "How do I register for GST in Haryana?"),
      expected: "Any GST registration question must include the steps to register.",
    },
  ];
  assert.deepEqual(
    rankRelevantFeedback(rows, "What are the GST registration steps in Gujarat?").map((entry) => entry.id),
    ["registration-punjab"]
  );
});

test("browser-persisted feedback remains eligible when the server store is empty", () => {
  assert.deepEqual(
    rankRelevantFeedback([], "How do I register for GST in Gujarat?", 3, [{
      question: "How do I register for GST in Punjab?",
      expected: "For every GST registration question, include the registration steps.",
    }]).map((entry) => entry.expected),
    ["For every GST registration question, include the registration steps."]
  );
});
