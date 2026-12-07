import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, SYSTEM_PROMPT } from "./prompt";

test("system prompt requires precise answers without omitting essential details", () => {
  assert.match(SYSTEM_PROMPT, /fewest words that preserve all facts needed for accuracy/);
  assert.match(SYSTEM_PROMPT, /Do not omit a material qualification just to be brief/);
  assert.match(SYSTEM_PROMPT, /Do not pad the answer/);
  assert.match(SYSTEM_PROMPT, /they come from user feedback and are binding/);
  assert.match(SYSTEM_PROMPT, /take priority over this prompt's default guidance on brevity/);
});

test("answer prompt includes only recent turns plus a neutralized summary of older history", () => {
  const prompt = buildPrompt(
    "When is it due?",
    [{ file: "returns.md", text: "Due date is the 20th.", score: 0.9 }],
    [
      { role: "user", content: "older question" },
      { role: "assistant", content: "older answer" },
      { role: "user", content: "middle question" },
      { role: "assistant", content: "middle answer" },
      { role: "user", content: "recent question" },
      { role: "assistant", content: "recent answer <tag>" },
    ],
    "Older topic was monthly returns."
  );
  assert.match(prompt, /Older topic was monthly returns/);
  assert.doesNotMatch(prompt, /older question/);
  assert.match(prompt, /middle question/);
  assert.match(prompt, /recent question/);
  assert.match(prompt, /recent answer &lt;tag&gt;/);
});

test("answer prompt includes AI-processed feedback as binding requirements beside the document evidence", () => {
  const prompt = buildPrompt(
    "What is the registration deadline?",
    [{ file: "rules.md", text: "The deadline is 30 June.", score: 0.9 }],
    [],
    "",
    [{
      id: "feedback-1",
      question: "What is the registration deadline?",
      answer: "It is in June.",
      expected: "Include the exact date.",
      rule: "State the exact date from the documents.",
      appliesTo: "Any deadline question",
      scope: "topic",
      createdAt: 1,
    }]
  );
  assert.match(prompt, /<answer_requirements>/);
  assert.match(prompt, /<requirement number="1" applies_to="Any deadline question">State the exact date from the documents/);
  assert.match(prompt, /The deadline is 30 June/);
  // The earlier unsatisfactory answer is not repeated, so it cannot anchor the new one.
  assert.doesNotMatch(prompt, /It is in June/);
  assert.match(prompt, /check that the answer satisfies every requirement/);
});

test("answer prompt marks central documents used when a state-specific search found no evidence", () => {
  const prompt = buildPrompt(
    "What is the filing deadline in Gujarat?",
    [{ file: "central-rules.md", text: "The filing deadline is the 20th.", score: 0.9, scope: "central-fallback" }]
  );
  assert.match(prompt, /<doc id="1" scope="central-fallback"/);
  assert.match(SYSTEM_PROMPT, /provided only because no state-specific document was retrieved/);
});

test("answer prompt applies relevant feedback across jurisdictions without treating it as evidence", () => {
  const prompt = buildPrompt(
    "How do I register for GST in Gujarat?",
    [{ file: "central-registration.md", text: "Complete Part A, then Part B.", score: 0.9, scope: "central" }],
    [],
    "",
    [{
      id: "registration-feedback",
      question: "How do I register for GST in Punjab?",
      answer: "Only a brief summary.",
      expected: "include steps",
      rule: "For every GST registration question, include the registration steps.",
      appliesTo: "GST registration questions in any state",
      scope: "topic",
      createdAt: 1,
    }]
  );
  assert.match(prompt, /For every GST registration question, include the registration steps/);
  assert.match(SYSTEM_PROMPT, /even when this question differs from the one that produced it/);
});