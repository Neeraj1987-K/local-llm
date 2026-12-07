import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt } from "./prompt";
import { SYSTEM_PROMPT } from "./prompt";

test("system prompt requires detailed answers by default", () => {
  assert.match(SYSTEM_PROMPT, /detailed, well-organized answer/);
  assert.match(SYSTEM_PROMPT, /rules, definitions, steps, conditions, exceptions, examples/);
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
