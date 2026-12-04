import test from "node:test";
import assert from "node:assert/strict";
import { findAnswerCacheMatch, normalizeQuestion, type AnswerCacheEntry } from "./answerCacheMatching";

const entry = (overrides: Partial<AnswerCacheEntry> = {}): AnswerCacheEntry => ({
  question: "What is the GST registration fee?",
  normalizedQuestion: normalizeQuestion("What is the GST registration fee?"),
  answer: "The fee is stated in the document. [1]",
  hits: [{ file: "fees.md", text: "GST fee", score: 0.8 }],
  questionVector: [1, 0],
  indexVersion: "index-a",
  policyVersion: "policy-a",
  topK: 10,
  createdAt: 1,
  ...overrides,
});

test("exact normalized question matches regardless of vector score", () => {
  const cached = entry();
  assert.equal(
    findAnswerCacheMatch([cached], "  WHAT is the GST registration fee ", [0, 1], "index-a", "policy-a", 10, 0.94, 0.04),
    cached
  );
});

test("semantic matches require threshold, margin, and matching numeric details", () => {
  const cached = entry();
  assert.equal(findAnswerCacheMatch([cached], "What is the GST registration fee?", [0.95, 0], "index-a", "policy-a", 10, 0.94, 0.04), cached);
  assert.equal(findAnswerCacheMatch([cached], "What was the GST registration fee in 2024?", [0.99, 0], "index-a", "policy-a", 10, 0.94, 0.04), null);
});

test("learned knowledge rejects semantically similar questions with different GST exact details", () => {
  const reg1 = entry({
    question: "What is the requirement in Gujarat for REG-01?",
    normalizedQuestion: normalizeQuestion("What is the requirement in Gujarat for REG-01?"),
    jurisdictionKey: "state:Gujarat",
  });
  assert.equal(
    findAnswerCacheMatch([reg1], "What is the requirement in Gujarat for REG-06?", [1, 0], "index-a", "policy-a", 10, 0.94, 0.04, "state:Gujarat"),
    null
  );
  assert.equal(
    findAnswerCacheMatch([reg1], "Please explain Gujarat REG-01 requirements", [0.99, 0], "index-a", "policy-a", 10, 0.94, 0.04, "state:Gujarat"),
    reg1
  );
});

test("semantic cache rejects low scores, ambiguous candidates, and stale versions", () => {
  const first = entry({ question: "GST registration fee", normalizedQuestion: "gst registration fee" });
  const nearTie = entry({ question: "GST fees for registration", normalizedQuestion: "gst fees for registration" });
  assert.equal(findAnswerCacheMatch([first], "GST registration fee question", [0.93, 0], "index-a", "policy-a", 10, 0.94, 0.04), null);
  assert.equal(findAnswerCacheMatch([first, nearTie], "GST registration fee question", [0.98, 0], "index-a", "policy-a", 10, 0.94, 0.04), null);
  assert.equal(findAnswerCacheMatch([first], "GST registration fee", [1, 0], "index-b", "policy-a", 10, 0.94, 0.04), null);
});
